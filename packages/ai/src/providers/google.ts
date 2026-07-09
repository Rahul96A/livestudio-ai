import { getModel } from "@livestudio/shared/models";
import { parseSseStream } from "../sse";
import { ProviderHttpError } from "./anthropic";
import type {
  ChatMessage,
  ChatProvider,
  CompletionRequest,
  StreamChunk,
  Usage,
} from "../types";

/**
 * Google Gemini adapter using the streamGenerateContent SSE endpoint.
 * Supports text, vision, and function calling.
 */

const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { name: string; args: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

function toGeminiContents(messages: ChatMessage[]): Array<{
  role: "user" | "model";
  parts: GeminiPart[];
}> {
  const out: Array<{ role: "user" | "model"; parts: GeminiPart[] }> = [];
  // Gemini function responses need the function *name*; map from call ids.
  const callNames = new Map<string, string>();

  for (const msg of messages) {
    if (msg.role === "system") continue;
    const role = msg.role === "assistant" ? "model" : "user";
    const parts: GeminiPart[] = [];

    for (const part of msg.parts) {
      switch (part.type) {
        case "text":
          if (part.text) parts.push({ text: part.text });
          break;
        case "image":
          parts.push({ inlineData: { mimeType: part.mimeType, data: part.dataBase64 } });
          break;
        case "tool_call": {
          callNames.set(part.id, part.name);
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(part.argsJson) as Record<string, unknown>;
          } catch {
            args = {};
          }
          parts.push({ functionCall: { name: part.name, args } });
          break;
        }
        case "tool_result": {
          const name = callNames.get(part.toolCallId) ?? "tool";
          parts.push({
            functionResponse: {
              name,
              response: part.isError
                ? { error: part.content }
                : { result: part.content },
            },
          });
          break;
        }
      }
    }
    if (parts.length === 0) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else out.push({ role, parts });
  }
  return out;
}

interface GeminiStreamResponse {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

export class GoogleProvider implements ChatProvider {
  readonly id = "google";

  constructor(private readonly apiKey: string) {}

  async *stream(req: CompletionRequest, signal?: AbortSignal): AsyncGenerator<StreamChunk> {
    const model = getModel(req.modelId);

    const body: Record<string, unknown> = {
      contents: toGeminiContents(req.messages),
      generationConfig: {
        maxOutputTokens: Math.min(
          req.maxOutputTokens ?? model.maxOutputTokens,
          model.maxOutputTokens,
        ),
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        ...(req.stopSequences?.length ? { stopSequences: req.stopSequences } : {}),
      },
    };
    if (req.system) {
      body.systemInstruction = { parts: [{ text: req.system }] };
    }
    if (req.tools?.length && model.supportsTools) {
      body.tools = [
        {
          functionDeclarations: req.tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: sanitizeSchemaForGemini(t.inputSchema),
          })),
        },
      ];
      if (req.toolChoice === "required") {
        body.toolConfig = { functionCallingConfig: { mode: "ANY" } };
      } else if (req.toolChoice === "none") {
        body.toolConfig = { functionCallingConfig: { mode: "NONE" } };
      }
    }

    const url = `${BASE_URL}/models/${model.providerModelId}:streamGenerateContent?alt=sse&key=${this.apiKey}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: signal ?? null,
    });

    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      throw new ProviderHttpError("google", res.status, text);
    }

    const usage: Usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
    let finish: string | undefined;
    let toolCallCounter = 0;
    let sawToolCall = false;

    for await (const rec of parseSseStream(res.body, signal)) {
      let chunk: GeminiStreamResponse;
      try {
        chunk = JSON.parse(rec.data) as GeminiStreamResponse;
      } catch {
        continue;
      }

      if (chunk.usageMetadata) {
        usage.inputTokens = chunk.usageMetadata.promptTokenCount ?? usage.inputTokens;
        usage.outputTokens = chunk.usageMetadata.candidatesTokenCount ?? usage.outputTokens;
        usage.reasoningTokens =
          chunk.usageMetadata.thoughtsTokenCount ?? usage.reasoningTokens;
      }

      const candidate = chunk.candidates?.[0];
      if (!candidate) continue;
      if (candidate.finishReason) finish = candidate.finishReason;

      for (const part of candidate.content?.parts ?? []) {
        if (part.text) {
          yield { type: "text", delta: part.text };
        } else if (part.functionCall) {
          // Gemini delivers complete function calls (not streamed args)
          sawToolCall = true;
          const id = `gemini_call_${toolCallCounter++}`;
          yield { type: "tool_call_start", id, name: part.functionCall.name };
          yield {
            type: "tool_call_delta",
            id,
            argsDelta: JSON.stringify(part.functionCall.args ?? {}),
          };
          yield { type: "tool_call_end", id };
        }
      }
    }

    yield {
      type: "finish",
      reason: sawToolCall
        ? "tool_calls"
        : finish === "MAX_TOKENS"
          ? "length"
          : finish === "SAFETY" || finish === "PROHIBITED_CONTENT"
            ? "content_filter"
            : "stop",
      usage,
    };
  }
}

/**
 * Gemini's schema dialect rejects several JSON Schema keywords
 * (additionalProperties, $schema, etc.) — strip them recursively.
 */
function sanitizeSchemaForGemini(schema: Record<string, unknown>): Record<string, unknown> {
  const banned = new Set([
    "additionalProperties",
    "$schema",
    "$id",
    "$ref",
    "default",
    "examples",
    "const",
  ]);
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (banned.has(k)) continue;
        out[k] = walk(v);
      }
      return out;
    }
    return node;
  };
  return walk(schema) as Record<string, unknown>;
}
