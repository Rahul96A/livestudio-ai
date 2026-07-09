import type { PrismaClient } from "@livestudio/db";
import type { SandboxClient } from "./sandbox-client";

/**
 * Everything a tool needs to act on behalf of a user inside one project.
 * Constructed per agent-run / per chat-turn by the caller and threaded
 * through every tool execution — tools never reach for globals.
 */
export interface ToolContext {
  prisma: PrismaClient;
  sandbox: SandboxClient;
  projectId: string;
  userId: string;
  workspaceId: string;
  agentRunId?: string;
  /** Called after any filesystem mutation so the UI can refresh */
  onFilesChanged?: (paths: string[]) => void | Promise<void>;
  /** Record a proposed/applied edit for the diff-review UI */
  onEdit?: (edit: {
    path: string;
    kind: "CREATE" | "UPDATE" | "DELETE" | "RENAME";
    before: string | null;
    after: string | null;
  }) => void | Promise<void>;
}

export interface ToolResult {
  content: string;
  isError: boolean;
}

export function ok(content: string): ToolResult {
  return { content, isError: false };
}

export function fail(content: string): ToolResult {
  return { content, isError: true };
}
