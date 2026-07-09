import { defineWorkspace } from "vitest/config";

export default defineWorkspace([
  "packages/shared",
  "packages/ai",
  "packages/agents",
  "packages/mcp-tools",
]);
