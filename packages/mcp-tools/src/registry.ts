import { z, type ZodTypeAny } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { fail, type ToolContext, type ToolResult } from "./context";

/**
 * Tool registry. Every tool is defined once with a zod schema and gets:
 *  - runtime argument validation
 *  - a JSON Schema for LLM tool-calling (all providers)
 *  - an MCP tool descriptor (the MCP server reuses the same registry)
 */

export interface ToolDefinitionSpec<S extends ZodTypeAny> {
  name: string;
  description: string;
  schema: S;
  execute: (args: z.infer<S>, ctx: ToolContext) => Promise<ToolResult>;
}

export interface RegisteredTool {
  name: string;
  description: string;
  inputJsonSchema: Record<string, unknown>;
  validate: (raw: unknown) => { success: true; data: unknown } | { success: false; error: string };
  execute: (args: unknown, ctx: ToolContext) => Promise<ToolResult>;
}

export function defineTool<S extends ZodTypeAny>(spec: ToolDefinitionSpec<S>): RegisteredTool {
  const jsonSchema = zodToJsonSchema(spec.schema, {
    target: "openApi3",
    $refStrategy: "none",
  }) as Record<string, unknown>;
  delete jsonSchema.$schema;

  return {
    name: spec.name,
    description: spec.description,
    inputJsonSchema: jsonSchema,
    validate(raw: unknown) {
      const parsed = spec.schema.safeParse(raw);
      if (parsed.success) return { success: true, data: parsed.data };
      return {
        success: false,
        error: parsed.error.errors
          .map((e) => `${e.path.join(".") || "(root)"}: ${e.message}`)
          .join("; "),
      };
    },
    async execute(args: unknown, ctx: ToolContext) {
      const validated = spec.schema.safeParse(args);
      if (!validated.success) {
        return fail(
          `Invalid arguments: ${validated.error.errors
            .map((e) => `${e.path.join(".") || "(root)"}: ${e.message}`)
            .join("; ")}`,
        );
      }
      try {
        return await spec.execute(validated.data, ctx);
      } catch (e) {
        return fail(
          `Tool '${spec.name}' failed: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    },
  };
}

// ------------------------------------------------------------
// Assembled toolsets
// ------------------------------------------------------------

import {
  createDirectoryTool,
  deleteFileTool,
  editFileTool,
  listFilesTool,
  readFileTool,
  renameFileTool,
  searchFilesTool,
  writeFileTool,
} from "./fs-tools";
import {
  installPackagesTool,
  readLogsTool,
  runCommandTool,
  startDevServerTool,
} from "./terminal-tools";
import {
  gitBranchTool,
  gitCommitTool,
  gitDiffTool,
  gitLogTool,
  gitMergeTool,
  gitPullTool,
  gitPushTool,
  gitStatusTool,
} from "./git-tools";
import { fetchUrlTool, webSearchTool } from "./web-tools";
import { prismaMigrateTool, prismaStudioTool, runSqlTool } from "./db-tools";
import { checkDeploymentTool, deployProjectTool } from "./deploy-tools";

export const fsTools: RegisteredTool[] = [
  readFileTool,
  writeFileTool,
  editFileTool,
  deleteFileTool,
  createDirectoryTool,
  renameFileTool,
  listFilesTool,
  searchFilesTool,
];

export const terminalTools: RegisteredTool[] = [
  runCommandTool,
  installPackagesTool,
  startDevServerTool,
  readLogsTool,
];

export const gitTools: RegisteredTool[] = [
  gitStatusTool,
  gitDiffTool,
  gitCommitTool,
  gitLogTool,
  gitBranchTool,
  gitPushTool,
  gitPullTool,
  gitMergeTool,
];

export const webTools: RegisteredTool[] = [webSearchTool, fetchUrlTool];

export const dbTools: RegisteredTool[] = [prismaMigrateTool, prismaStudioTool, runSqlTool];

export const deployTools: RegisteredTool[] = [deployProjectTool, checkDeploymentTool];

export const allTools: RegisteredTool[] = [
  ...fsTools,
  ...terminalTools,
  ...gitTools,
  ...webTools,
  ...dbTools,
  ...deployTools,
];

const byName = new Map(allTools.map((t) => [t.name, t]));

export function getTool(name: string): RegisteredTool | undefined {
  return byName.get(name);
}

export async function executeTool(
  name: string,
  args: unknown,
  ctx: ToolContext,
): Promise<ToolResult> {
  const tool = byName.get(name);
  if (!tool) return fail(`Unknown tool: ${name}`);
  return tool.execute(args, ctx);
}

/** Convert to the provider-agnostic ToolDefinition used by @livestudio/ai. */
export function toAiToolDefinitions(tools: RegisteredTool[]): Array<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}> {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputJsonSchema,
  }));
}
