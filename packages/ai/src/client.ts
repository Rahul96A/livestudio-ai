import { backoffDelayMs, sleep } from "@livestudio/shared/utils";
import { ProviderHttpError } from "./providers/anthropic";
import { providerForModel } from "./registry";
import type {
  CompletionRequest,
  CompletionResult,
  StreamChunk,
  Usage,
} from "./types";

/**
 * High-level entry points used by the chat service and the agent engine.
 *
 * - streamCompletion: retries transient failures *before first token*,
 *   then hands off the live stream (a stream that dies mid-flight is
 *   surfaced to the caller, which owns resume semantics).
 * - complete: accumulates a full result for non-interactive callers.
 */

const MAX_RETRIES = 3;

export async function* streamCompletion(
  req: CompletionRequest,
  signal?: AbortSignal,
): AsyncGenerator<StreamChunk> {
  let attempt = 0;
  for (;;) {
    const provider = providerForModel(req.modelId);
    const stream = provider.stream(req, signal);
    let yieldedAny = false;
    try {
      for await (const chunk of stream) {
        yieldedAny = true;
        yield chunk;
      }
      return;
    } catch (err) {
      const retryable =
        !yieldedAny &&
        attempt < MAX_RETRIES &&
        err instanceof ProviderHttpError &&
        err.retryable &&
        !signal?.aborted;
      if (!retryable) throw err;
      attempt += 1;
      await sleep(backoffDelayMs(attempt));
    }
  }
}

export async function complete(
  req: CompletionRequest,
  signal?: AbortSignal,
): Promise<CompletionResult> {
  let text = "";
  let reasoning = "";
  const toolArgs = new Map<string, { name: string; argsJson: string }>();
  const order: string[] = [];
  let finishReason: CompletionResult["finishReason"] = "stop";
  let usage: Usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };

  for await (const chunk of streamCompletion(req, signal)) {
    switch (chunk.type) {
      case "text":
        text += chunk.delta;
        break;
      case "reasoning":
        reasoning += chunk.delta;
        break;
      case "tool_call_start":
        toolArgs.set(chunk.id, { name: chunk.name, argsJson: "" });
        order.push(chunk.id);
        break;
      case "tool_call_delta": {
        const entry = toolArgs.get(chunk.id);
        if (entry) entry.argsJson += chunk.argsDelta;
        break;
      }
      case "finish":
        finishReason = chunk.reason;
        usage = chunk.usage;
        break;
    }
  }

  return {
    text,
    reasoning,
    toolCalls: order.map((id) => {
      const entry = toolArgs.get(id)!;
      return { id, name: entry.name, argsJson: entry.argsJson || "{}" };
    }),
    finishReason,
    usage,
  };
}

/**
 * Extract the first JSON object/array from model output that may be
 * wrapped in prose or a ```json fence. Agents use this for structured
 * plans; throws if nothing parseable is found.
 */
export function extractJson<T>(raw: string): T {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced?.[1] ?? raw;
  const start = candidate.search(/[\[{]/);
  if (start === -1) throw new Error("No JSON found in model output");

  // Scan for the matching close bracket, respecting strings.
  const open = candidate[start]!;
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        return JSON.parse(candidate.slice(start, i + 1)) as T;
      }
    }
  }
  throw new Error("Unbalanced JSON in model output");
}
