/**
 * Event contracts shared by the SSE chat stream, the agent engine,
 * the realtime WebSocket service, and the frontend consumers.
 * Every payload crossing a process boundary is typed here.
 */

// ------------------------------------------------------------
// Chat streaming events (Server-Sent Events)
// ------------------------------------------------------------

export type ChatStreamEvent =
  | { type: "message_start"; messageId: string; modelId: string }
  | { type: "text_delta"; delta: string }
  | { type: "reasoning_delta"; delta: string }
  | { type: "tool_call_start"; toolCallId: string; toolName: string }
  | { type: "tool_call_delta"; toolCallId: string; argsDelta: string }
  | { type: "tool_result"; toolCallId: string; result: unknown; isError: boolean }
  | { type: "artifact"; artifact: ArtifactPayload }
  | {
      type: "message_end";
      messageId: string;
      finishReason: string;
      usage: TokenUsage;
    }
  | { type: "error"; message: string; code: string };

export interface ArtifactPayload {
  id: string;
  kind: "code" | "markdown" | "html" | "react" | "mermaid" | "svg" | "json";
  title: string;
  language?: string;
  content: string;
  version: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

// ------------------------------------------------------------
// Agent run events (SSE + persisted to AgentStep.output)
// ------------------------------------------------------------

export type AgentName =
  | "planner"
  | "architect"
  | "frontend"
  | "backend"
  | "database"
  | "devops"
  | "qa"
  | "security"
  | "reviewer"
  | "refactor";

export interface PlanStep {
  id: string;
  title: string;
  agent: AgentName;
  detail: string;
  status: "pending" | "running" | "done" | "failed" | "skipped";
}

export type AgentRunEvent =
  | { type: "run_start"; runId: string; goal: string }
  | { type: "plan"; runId: string; steps: PlanStep[] }
  | { type: "step_start"; runId: string; stepId: string; agent: AgentName; title: string }
  | { type: "step_text"; runId: string; stepId: string; delta: string }
  | {
      type: "step_tool_call";
      runId: string;
      stepId: string;
      toolName: string;
      args: unknown;
    }
  | {
      type: "step_tool_result";
      runId: string;
      stepId: string;
      toolName: string;
      result: unknown;
      isError: boolean;
    }
  | { type: "step_end"; runId: string; stepId: string; status: "done" | "failed" }
  | {
      type: "file_edit";
      runId: string;
      editId: string;
      path: string;
      kind: "CREATE" | "UPDATE" | "DELETE" | "RENAME";
      diff: string;
    }
  | { type: "run_end"; runId: string; status: "COMPLETED" | "FAILED" | "CANCELLED"; error?: string };

// ------------------------------------------------------------
// Realtime WebSocket messages
// ------------------------------------------------------------

export interface WsClientHello {
  type: "hello";
  token: string; // Clerk session token
  projectId: string;
  clientId: string;
}

export type WsClientMessage =
  | WsClientHello
  | { type: "cursor"; filePath: string; line: number; column: number }
  | { type: "selection"; filePath: string; startLine: number; startCol: number; endLine: number; endCol: number }
  | { type: "file_open"; filePath: string }
  | { type: "terminal_input"; terminalId: string; data: string }
  | { type: "terminal_resize"; terminalId: string; cols: number; rows: number }
  | { type: "terminal_open"; terminalId: string; cols: number; rows: number }
  | { type: "terminal_close"; terminalId: string }
  | { type: "chat"; body: string }
  | { type: "ping" };

export interface PresencePeer {
  clientId: string;
  userId: string;
  name: string;
  imageUrl: string | null;
  color: string;
  activeFile: string | null;
  cursor: { filePath: string; line: number; column: number } | null;
}

export type WsServerMessage =
  | { type: "hello_ok"; clientId: string; peers: PresencePeer[] }
  | { type: "peer_join"; peer: PresencePeer }
  | { type: "peer_leave"; clientId: string }
  | { type: "peer_cursor"; clientId: string; filePath: string; line: number; column: number }
  | {
      type: "peer_selection";
      clientId: string;
      filePath: string;
      startLine: number;
      startCol: number;
      endLine: number;
      endCol: number;
    }
  | { type: "peer_file_open"; clientId: string; filePath: string }
  | { type: "terminal_output"; terminalId: string; data: string }
  | { type: "terminal_exit"; terminalId: string; exitCode: number }
  | { type: "chat"; userId: string; name: string; body: string; ts: number }
  | { type: "files_changed"; paths: string[] }
  | { type: "sandbox_status"; status: string; previewUrl: string | null }
  | { type: "agent_event"; event: AgentRunEvent }
  | { type: "pong" }
  | { type: "error"; message: string; code: string };

// ------------------------------------------------------------
// Redis pub/sub channel names
// ------------------------------------------------------------

export const channels = {
  project: (projectId: string) => `project:${projectId}`,
  agentRun: (runId: string) => `agent-run:${runId}`,
  terminal: (projectId: string, terminalId: string) =>
    `terminal:${projectId}:${terminalId}`,
  sandbox: (projectId: string) => `sandbox:${projectId}`,
} as const;
