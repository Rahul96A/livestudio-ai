import { getModel } from "@livestudio/shared/models";
import { parseSseStream } from "../sse";
import type {
  ChatMessage,
  ChatProvider,
  CompletionRequest,
  ContentPart,
  StreamChunk,
  Usage,
} from "../types";

/**
 * Anthropic Messages API adapter with full streaming, tool use, vision
 * and extended-thinking support.
 */

const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2023-06-01";

interface AnthropicContentBlock {
  type: string;
  [key: string]: unknown;
}

function toAnthropicContent(parts: ContentPart[]): AnthropicContentBlock[] {
  const blocks: AnthropicContentBlock[] = [];
  for (const part of parts) {
    switch (part.type) {
      case "text":
        if (part.text.length > 0) blocks.push({ type: "text", text: part.text });
        break;
      case "image":
        blocks.push({
          type: "image",
          source: { type: "base64", media_type: part.mimeType, data: part.dataBase64 },
        });
        break;
      case "tool_call":
        blocks.push({
          type: "tool_use",
          id: part.id,
          name: part.name,
          input: safeParseJson(part.argsJson),
        });
        break;
      case "tool_result":
        blocks.push({
          type: "tool_result",
          tool_use_id: part.toolCallId,
          content: part.content,
          is_error: part.isError,
        });
        break;
    }
  }
  return blocks;
}

function safeParseJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return {};
  }
}

function toAnthropicMessages(messages: ChatMessage[]): Array<{
  role: "user" | "assistant";
  content: AnthropicContentBlock[];
}> {
  const out: Array<{ role: "user" | "assistant"; content: AnthropicContentBlock[] }> = [];
  for (const msg of messages) {
    if (msg.role === "system") continue; // handled via top-level system param
    const role = msg.role === "assistant" ? "assistant" : "user"; // tool results go in user turns
    const content = toAnthropicContent(msg.parts);
    if (content.length === 0) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) {
      last.content.push(...content);
    } else {
      out.push({ role, content });
    }
  }
  return out;
}

function thinkingBudget(effort: CompletionRequest["reasoningEffort"]): number | null {
  switch (effort) {
    case "low":
      return 4_000;
    case "medium":
      return 12_000;
    case "high":
      return 32_000;
    default:
      return null;
  }
}

export class AnthropicProvider implements ChatProvider {
  readonly id = "anthropic";

  constructor(private readonly apiKey: string) {}

  async *stream(req: CompletionRequest, signal?: AbortSignal): AsyncGenerator<StreamChunk> {
    const model = getModel(req.modelId);
    const budget = model.supportsReasoning ? thinkingBudget(req.reasoningEffort) : null;
    const maxTokens = Math.min(
      req.maxOutputTokens ?? model.maxOutputTokens,
      model.maxOutputTokens,
    );

    const body: Record<string, unknown> = {
      model: model.providerModelId,
      max_tokens: budget ? Math.max(maxTokens, budget + 1_000) : maxTokens,
      stream: true,
      messages: toAnthropicMessages(req.messages),
    };
    if (req.system) body.system = req.system;
    if (req.temperature !== undefined && !budget) body.temperature = req.temperature;
    if (req.stopSequences?.length) body.stop_sequences = req.stopSequences;
    if (budget) body.thinking = { type: "enabled", budget_tokens: budget };
    if (req.tools?.length) {
      body.tools = req.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema,
      }));
      if (req.toolChoice === "required") body.tool_choice = { type: "any" };
      else if (req.toolChoice === "none") body.tool_choice = { type: "none" };
      else body.tool_choice = { type: "auto" };
    }

    const res = await fetch(API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": API_VERSION,
      },
      body: JSON.stringify(body),
      signal: signal ?? null,
    });

    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      throw new ProviderHttpError("anthropic", res.status, text);
    }

    const usage: Usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
    // Maps streamed content-block index -> tool call id
    const toolBlockIds = new Map<number, string>();
    let stopReason = "end_turn";

    for await (const rec of parseSseStream(res.body, signal)) {
      if (rec.data === "" || rec.event === "ping") continue;
      const evt = JSON.parse(rec.data) as {
        type: string;
        index?: number;
        message?: { usage?: { input_tokens?: number; output_tokens?: number } };
        content_block?: { type: string; id?: string; name?: string };
        delta?: {
          type?: string;
          text?: string;
          thinking?: string;
          partial_json?: string;
          stop_reason?: string;
        };
        usage?: { output_tokens?: number };
      };

      switch (evt.type) {
        case "message_start":
          usage.inputTokens = evt.message?.usage?.input_tokens ?? 0;
          break;
        case "content_block_start": {
          const block = evt.content_block;
          if (block?.type === "tool_use" && block.id && block.name) {
            toolBlockIds.set(evt.index ?? 0, block.id);
            yield { type: "tool_call_start", id: block.id, name: block.name };
          }
          break;
        }
        case "content_block_delta": {
          const d = evt.delta;
          if (d?.type === "text_delta" && d.text) {
            yield { type: "text", delta: d.text };
          } else if (d?.type === "thinking_delta" && d.thinking) {
            yield { type: "reasoning", delta: d.thinking };
          } else if (d?.type === "input_json_delta" && d.partial_json !== undefined) {
            const id = toolBlockIds.get(evt.index ?? 0);
            if (id) yield { type: "tool_call_delta", id, argsDelta: d.partial_json };
          }
          break;
        }
        case "content_block_stop": {
          const id = toolBlockIds.get(evt.index ?? 0);
          if (id) yield { type: "tool_call_end", id };
          break;
        }
        case "message_delta":
          if (evt.delta?.stop_reason) stopReason = evt.delta.stop_reason;
          if (evt.usage?.output_tokens !== undefined) {
            usage.outputTokens = evt.usage.output_tokens;
          }
          break;
        case "message_stop":
          yield {
            type: "finish",
            reason:
              stopReason === "tool_use"
                ? "tool_calls"
                : stopReason === "max_tokens"
                  ? "length"
                  : "stop",
            usage,
          };
          return;
        case "error": {
          const err = evt as unknown as { error?: { message?: string } };
          throw new ProviderHttpError("anthropic", 502, err.error?.message ?? "stream error");
        }
      }
    }
    // Stream ended without message_stop (connection drop)
    yield { type: "finish", reason: "error", usage };
  }
}

export class ProviderHttpError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(`[${provider}] HTTP ${status}: ${body.slice(0, 500)}`);
    this.name = "ProviderHttpError";
  }

  get retryable(): boolean {
    return this.status === 429 || this.status === 529 || this.status >= 500;
  }
}
