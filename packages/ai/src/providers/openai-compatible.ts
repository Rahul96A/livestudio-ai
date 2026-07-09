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
 * Adapter for the OpenAI Chat Completions wire format, shared by
 * OpenAI, DeepSeek, and OpenRouter (all expose /chat/completions).
 * Handles streaming deltas, parallel tool calls, and reasoning content
 * (DeepSeek R1 `reasoning_content`, OpenRouter `reasoning`).
 */

interface OaiToolCallDelta {
  index: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface OaiChoiceDelta {
  content?: string | null;
  reasoning_content?: string | null;
  reasoning?: string | null;
  tool_calls?: OaiToolCallDelta[];
}

interface OaiStreamChunk {
  choices?: Array<{
    delta?: OaiChoiceDelta;
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
  };
}

function toOaiMessages(
  messages: ChatMessage[],
  system: string | undefined,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  if (system) out.push({ role: "system", content: system });

  for (const msg of messages) {
    if (msg.role === "system") {
      const text = msg.parts
        .filter((p) => p.type === "text")
        .map((p) => (p.type === "text" ? p.text : ""))
        .join("\n");
      if (text) out.push({ role: "system", content: text });
      continue;
    }

    if (msg.role === "assistant") {
      const text = msg.parts
        .filter((p) => p.type === "text")
        .map((p) => (p.type === "text" ? p.text : ""))
        .join("");
      const toolCalls = msg.parts
        .filter((p) => p.type === "tool_call")
        .map((p) =>
          p.type === "tool_call"
            ? {
                id: p.id,
                type: "function" as const,
                function: { name: p.name, arguments: p.argsJson },
              }
            : null,
        )
        .filter(Boolean);
      const entry: Record<string, unknown> = { role: "assistant" };
      entry.content = text.length > 0 ? text : null;
      if (toolCalls.length > 0) entry.tool_calls = toolCalls;
      out.push(entry);
      continue;
    }

    // user / tool role
    const toolResults = msg.parts.filter((p) => p.type === "tool_result");
    for (const tr of toolResults) {
      if (tr.type === "tool_result") {
        out.push({
          role: "tool",
          tool_call_id: tr.toolCallId,
          content: tr.isError ? `ERROR: ${tr.content}` : tr.content,
        });
      }
    }

    const contentParts: Array<Record<string, unknown>> = [];
    for (const part of msg.parts) {
      if (part.type === "text" && part.text.length > 0) {
        contentParts.push({ type: "text", text: part.text });
      } else if (part.type === "image") {
        contentParts.push({
          type: "image_url",
          image_url: { url: `data:${part.mimeType};base64,${part.dataBase64}` },
        });
      }
    }
    if (contentParts.length > 0) {
      const onlyText = contentParts.every((p) => p.type === "text");
      out.push({
        role: "user",
        content: onlyText
          ? contentParts.map((p) => p.text as string).join("\n")
          : contentParts,
      });
    }
  }
  return out;
}

export interface OpenAiCompatibleOptions {
  id: string;
  baseUrl: string;
  apiKey: string;
  extraHeaders?: Record<string, string>;
}

export class OpenAiCompatibleProvider implements ChatProvider {
  readonly id: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly extraHeaders: Record<string, string>;

  constructor(opts: OpenAiCompatibleOptions) {
    this.id = opts.id;
    this.baseUrl = opts.baseUrl.replace(/\/$/, "");
    this.apiKey = opts.apiKey;
    this.extraHeaders = opts.extraHeaders ?? {};
  }

  async *stream(req: CompletionRequest, signal?: AbortSignal): AsyncGenerator<StreamChunk> {
    const model = getModel(req.modelId);

    const body: Record<string, unknown> = {
      model: model.providerModelId,
      messages: toOaiMessages(req.messages, req.system),
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: Math.min(req.maxOutputTokens ?? model.maxOutputTokens, model.maxOutputTokens),
    };
    if (req.temperature !== undefined) body.temperature = req.temperature;
    if (req.stopSequences?.length) body.stop = req.stopSequences;
    if (req.tools?.length && model.supportsTools) {
      body.tools = req.tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        },
      }));
      if (req.toolChoice === "required") body.tool_choice = "required";
      else if (req.toolChoice === "none") body.tool_choice = "none";
    }
    // o-series reasoning effort passthrough
    if (model.supportsReasoning && this.id === "openai" && req.reasoningEffort !== "off") {
      body.reasoning_effort = req.reasoningEffort;
      delete body.temperature;
      delete body.max_tokens;
      body.max_completion_tokens = Math.min(
        req.maxOutputTokens ?? model.maxOutputTokens,
        model.maxOutputTokens,
      );
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
        ...this.extraHeaders,
      },
      body: JSON.stringify(body),
      signal: signal ?? null,
    });

    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      throw new ProviderHttpError(this.id, res.status, text);
    }

    const usage: Usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
    let finishReason: string | null = null;
    // OpenAI streams tool calls keyed by index; ids arrive on first delta
    const toolCallsByIndex = new Map<number, { id: string; started: boolean }>();

    for await (const rec of parseSseStream(res.body, signal)) {
      if (rec.data === "[DONE]") break;
      let chunk: OaiStreamChunk;
      try {
        chunk = JSON.parse(rec.data) as OaiStreamChunk;
      } catch {
        continue;
      }

      if (chunk.usage) {
        usage.inputTokens = chunk.usage.prompt_tokens ?? usage.inputTokens;
        usage.outputTokens = chunk.usage.completion_tokens ?? usage.outputTokens;
        usage.reasoningTokens =
          chunk.usage.completion_tokens_details?.reasoning_tokens ?? usage.reasoningTokens;
      }

      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason) finishReason = choice.finish_reason;

      const delta = choice.delta;
      if (!delta) continue;

      const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
      if (reasoningDelta) {
        yield { type: "reasoning", delta: reasoningDelta };
      }
      if (delta.content) {
        yield { type: "text", delta: delta.content };
      }
      for (const tc of delta.tool_calls ?? []) {
        let entry = toolCallsByIndex.get(tc.index);
        if (!entry) {
          entry = { id: tc.id ?? `call_${tc.index}`, started: false };
          toolCallsByIndex.set(tc.index, entry);
        }
        if (tc.id) entry.id = tc.id;
        if (tc.function?.name && !entry.started) {
          entry.started = true;
          yield { type: "tool_call_start", id: entry.id, name: tc.function.name };
        }
        if (tc.function?.arguments) {
          yield { type: "tool_call_delta", id: entry.id, argsDelta: tc.function.arguments };
        }
      }
    }

    for (const entry of toolCallsByIndex.values()) {
      if (entry.started) yield { type: "tool_call_end", id: entry.id };
    }

    yield {
      type: "finish",
      reason:
        finishReason === "tool_calls"
          ? "tool_calls"
          : finishReason === "length"
            ? "length"
            : finishReason === "content_filter"
              ? "content_filter"
              : "stop",
      usage,
    };
  }
}
