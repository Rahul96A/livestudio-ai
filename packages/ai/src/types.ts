/**
 * Provider-agnostic chat types. Each provider adapter translates these
 * to/from its wire format; nothing outside packages/ai/src/providers
 * ever touches a provider-specific shape.
 */

export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface TextPart {
  type: "text";
  text: string;
}

export interface ImagePart {
  type: "image";
  mimeType: string; // image/png, image/jpeg, image/webp, image/gif
  dataBase64: string;
}

export interface ToolCallPart {
  type: "tool_call";
  id: string;
  name: string;
  /** Raw JSON string of the arguments as produced by the model */
  argsJson: string;
}

export interface ToolResultPart {
  type: "tool_result";
  toolCallId: string;
  content: string;
  isError: boolean;
}

export type ContentPart = TextPart | ImagePart | ToolCallPart | ToolResultPart;

export interface ChatMessage {
  role: ChatRole;
  parts: ContentPart[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema for the arguments object */
  inputSchema: Record<string, unknown>;
}

export type ReasoningEffort = "off" | "low" | "medium" | "high";

export interface CompletionRequest {
  modelId: string;
  messages: ChatMessage[];
  system?: string;
  tools?: ToolDefinition[];
  /** Force / forbid tool use where the provider supports it */
  toolChoice?: "auto" | "none" | "required";
  maxOutputTokens?: number;
  temperature?: number;
  reasoningEffort?: ReasoningEffort;
  stopSequences?: string[];
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

export type FinishReason = "stop" | "length" | "tool_calls" | "content_filter" | "error";

export type StreamChunk =
  | { type: "text"; delta: string }
  | { type: "reasoning"; delta: string }
  | { type: "tool_call_start"; id: string; name: string }
  | { type: "tool_call_delta"; id: string; argsDelta: string }
  | { type: "tool_call_end"; id: string }
  | { type: "finish"; reason: FinishReason; usage: Usage };

export interface ChatProvider {
  readonly id: string;
  stream(req: CompletionRequest, signal?: AbortSignal): AsyncGenerator<StreamChunk>;
}

/** Fully accumulated (non-streaming) result, built from the stream. */
export interface CompletionResult {
  text: string;
  reasoning: string;
  toolCalls: Array<{ id: string; name: string; argsJson: string }>;
  finishReason: FinishReason;
  usage: Usage;
}
