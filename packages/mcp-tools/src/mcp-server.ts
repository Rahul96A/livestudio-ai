import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { prisma } from "@livestudio/db";
import { SandboxClient } from "./sandbox-client";
import { allTools, executeTool } from "./registry";
import type { ToolContext } from "./context";

/**
 * Standards-compliant MCP server exposing the LiveStudio toolset over
 * stdio. Scoped to a single project via env: LIVESTUDIO_PROJECT_ID,
 * LIVESTUDIO_USER_ID, LIVESTUDIO_WORKSPACE_ID. This lets external MCP
 * clients (Claude Desktop, IDEs) operate on a LiveStudio project with
 * the exact same tools the built-in agents use.
 */

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return value;
}

async function main(): Promise<void> {
  const projectId = requiredEnv("LIVESTUDIO_PROJECT_ID");
  const userId = requiredEnv("LIVESTUDIO_USER_ID");
  const workspaceId = requiredEnv("LIVESTUDIO_WORKSPACE_ID");

  const ctx: ToolContext = {
    prisma,
    sandbox: new SandboxClient(),
    projectId,
    userId,
    workspaceId,
  };

  const server = new Server(
    { name: "livestudio-tools", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: allTools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputJsonSchema,
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const result = await executeTool(
      request.params.name,
      request.params.arguments ?? {},
      ctx,
    );
    return {
      content: [{ type: "text" as const, text: result.content }],
      isError: result.isError,
    };
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`livestudio-tools MCP server ready (project ${projectId})`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
