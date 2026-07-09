import {
  streamCompletion,
  type ChatMessage,
  type ContentPart,
  type Usage,
} from "@livestudio/ai";
import {
  toAiToolDefinitions,
  type RegisteredTool,
  type ToolContext,
} from "@livestudio/mcp-tools";

/**
 * The core engineer loop: stream an LLM turn, execute any tool calls,
 * feed results back, repeat — until the model stops calling tools or
 * budget/iteration limits are hit. Fully streaming: text and tool
 * activity are emitted as they happen.
 */

export interface AgentLoopEvents {
  onText?: (delta: string) => void | Promise<void>;
  onReasoning?: (delta: string) => void | Promise<void>;
  onToolCall?: (toolName: string, args: unknown) => void | Promise<void>;
  onToolResult?: (
    toolName: string,
    result: string,
    isError: boolean,
  ) => void | Promise<void>;
}

export interface AgentLoopOptions {
  modelId: string;
  system: string;
  userMessage: string;
  tools: RegisteredTool[];
  toolCtx: ToolContext;
  events?: AgentLoopEvents;
  signal?: AbortSignal;
  maxIterations?: number;
  maxOutputTokens?: number;
  temperature?: number;
}

export interface AgentLoopResult {
  finalText: string;
  usage: Usage;
  iterations: number;
  aborted: boolean;
}

const TOOL_RESULT_MAX_CHARS = 40_000;

export async function runAgentLoop(opts: AgentLoopOptions): Promise<AgentLoopResult> {
  const maxIterations = opts.maxIterations ?? 30;
  const toolDefs = toAiToolDefinitions(opts.tools);
  const toolByName = new Map(opts.tools.map((t) => [t.name, t]));

  const messages: ChatMessage[] = [
    { role: "user", parts: [{ type: "text", text: opts.userMessage }] },
  ];

  const totalUsage: Usage = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
  let finalText = "";
  let iterations = 0;

  while (iterations < maxIterations) {
    if (opts.signal?.aborted) {
      return { finalText, usage: totalUsage, iterations, aborted: true };
    }
    iterations += 1;

    let turnText = "";
    const toolCalls: Array<{ id: string; name: string; argsJson: string }> = [];
    const argBuffers = new Map<string, { name: string; argsJson: string }>();
    let finishReason = "stop";

    for await (const chunk of streamCompletion(
      {
        modelId: opts.modelId,
        system: opts.system,
        messages,
        tools: toolDefs,
        toolChoice: "auto",
        maxOutputTokens: opts.maxOutputTokens,
        temperature: opts.temperature ?? 0.2,
      },
      opts.signal,
    )) {
      switch (chunk.type) {
        case "text":
          turnText += chunk.delta;
          await opts.events?.onText?.(chunk.delta);
          break;
        case "reasoning":
          await opts.events?.onReasoning?.(chunk.delta);
          break;
        case "tool_call_start":
          argBuffers.set(chunk.id, { name: chunk.name, argsJson: "" });
          break;
        case "tool_call_delta": {
          const buf = argBuffers.get(chunk.id);
          if (buf) buf.argsJson += chunk.argsDelta;
          break;
        }
        case "tool_call_end": {
          const buf = argBuffers.get(chunk.id);
          if (buf) {
            toolCalls.push({ id: chunk.id, name: buf.name, argsJson: buf.argsJson || "{}" });
          }
          break;
        }
        case "finish":
          finishReason = chunk.reason;
          totalUsage.inputTokens += chunk.usage.inputTokens;
          totalUsage.outputTokens += chunk.usage.outputTokens;
          totalUsage.reasoningTokens += chunk.usage.reasoningTokens;
          break;
      }
    }

    finalText = turnText;

    // Record the assistant turn (text + tool calls) in history
    const assistantParts: ContentPart[] = [];
    if (turnText) assistantParts.push({ type: "text", text: turnText });
    for (const call of toolCalls) {
      assistantParts.push({
        type: "tool_call",
        id: call.id,
        name: call.name,
        argsJson: call.argsJson,
      });
    }
    if (assistantParts.length > 0) {
      messages.push({ role: "assistant", parts: assistantParts });
    }

    if (toolCalls.length === 0 || finishReason !== "tool_calls") {
      return { finalText, usage: totalUsage, iterations, aborted: false };
    }

    // Execute tool calls sequentially (they mutate shared project state)
    const resultParts: ContentPart[] = [];
    for (const call of toolCalls) {
      if (opts.signal?.aborted) {
        return { finalText, usage: totalUsage, iterations, aborted: true };
      }
      let args: unknown = {};
      let parseError: string | null = null;
      try {
        args = JSON.parse(call.argsJson);
      } catch {
        parseError = `Malformed JSON arguments for ${call.name}`;
      }

      await opts.events?.onToolCall?.(call.name, args);

      let content: string;
      let isError: boolean;
      if (parseError) {
        content = parseError;
        isError = true;
      } else {
        const tool = toolByName.get(call.name);
        if (!tool) {
          content = `Unknown tool: ${call.name}`;
          isError = true;
        } else {
          const result = await tool.execute(args, opts.toolCtx);
          content =
            result.content.length > TOOL_RESULT_MAX_CHARS
              ? `${result.content.slice(0, TOOL_RESULT_MAX_CHARS)}\n… (truncated)`
              : result.content;
          isError = result.isError;
        }
      }

      await opts.events?.onToolResult?.(call.name, content, isError);
      resultParts.push({
        type: "tool_result",
        toolCallId: call.id,
        content,
        isError,
      });
    }
    messages.push({ role: "user", parts: resultParts });
  }

  return { finalText, usage: totalUsage, iterations, aborted: false };
}
