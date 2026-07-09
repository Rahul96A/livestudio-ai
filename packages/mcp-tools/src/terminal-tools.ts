import { z } from "zod";
import { filePathSchema } from "@livestudio/shared/schemas";
import { truncate } from "@livestudio/shared/utils";
import { defineTool } from "./registry";
import { fail, ok } from "./context";

/**
 * Terminal tools run inside the project's sandboxed container — never on
 * the host. The sandbox enforces resource limits, network policy, and a
 * non-root user; these tools only shape the request/response.
 */

const MAX_OUTPUT_CHARS = 60_000;

function formatExec(result: {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}): string {
  const parts: string[] = [];
  if (result.stdout) parts.push(truncate(result.stdout, MAX_OUTPUT_CHARS));
  if (result.stderr) parts.push(`--- stderr ---\n${truncate(result.stderr, MAX_OUTPUT_CHARS)}`);
  parts.push(
    `--- exit code ${result.exitCode}${result.timedOut ? " (TIMED OUT)" : ""} in ${result.durationMs}ms ---`,
  );
  return parts.join("\n");
}

export const runCommandTool = defineTool({
  name: "run_command",
  description:
    "Run a shell command inside the project's sandboxed container (npm, pnpm, bun, git, node, prisma, etc.). Returns stdout, stderr, and exit code. Long-running dev servers should be started with the start_dev_server tool instead.",
  schema: z.object({
    command: z.string().min(1).max(4000),
    cwd: filePathSchema.optional().describe("Working directory relative to project root"),
    timeout_ms: z.number().int().min(1000).max(600_000).default(120_000),
  }),
  async execute(args, ctx) {
    await ctx.sandbox.ensure(ctx.projectId);
    const result = await ctx.sandbox.exec(ctx.projectId, args.command, {
      cwd: args.cwd,
      timeoutMs: args.timeout_ms,
    });
    const body = formatExec(result);
    return result.exitCode === 0 ? ok(body) : fail(body);
  },
});

export const installPackagesTool = defineTool({
  name: "install_packages",
  description:
    "Install npm packages into the project using pnpm. Pass exact package names, optionally with versions (e.g. 'zod@^3.24.1').",
  schema: z.object({
    packages: z.array(z.string().min(1).max(120)).min(1).max(30),
    dev: z.boolean().default(false),
  }),
  async execute(args, ctx) {
    // Validate package specs to prevent flag/command injection into the shell
    const spec = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*(@[a-zA-Z0-9-.^~*<>=| ]+)?$/;
    for (const pkg of args.packages) {
      if (!spec.test(pkg)) return fail(`Invalid package spec: ${pkg}`);
    }
    await ctx.sandbox.ensure(ctx.projectId);
    const quoted = args.packages.map((p) => `'${p.replace(/'/g, "")}'`).join(" ");
    const cmd = `pnpm add ${args.dev ? "-D " : ""}${quoted}`;
    const result = await ctx.sandbox.exec(ctx.projectId, cmd, { timeoutMs: 300_000 });

    if (result.exitCode === 0) {
      // package.json / lockfile changed inside the container — pull them back
      for (const path of ["package.json", "pnpm-lock.yaml"]) {
        try {
          const { content } = await ctx.sandbox.readFile(ctx.projectId, path);
          if (content !== null) {
            const { sha256 } = await import("@livestudio/shared/crypto");
            await ctx.prisma.projectFile.upsert({
              where: { projectId_path: { projectId: ctx.projectId, path } },
              create: {
                projectId: ctx.projectId,
                path,
                content,
                sizeBytes: Buffer.byteLength(content, "utf8"),
                contentHash: sha256(content),
              },
              update: {
                content,
                sizeBytes: Buffer.byteLength(content, "utf8"),
                contentHash: sha256(content),
              },
            });
          }
        } catch {
          // best-effort readback
        }
      }
      await ctx.onFilesChanged?.(["package.json", "pnpm-lock.yaml"]);
    }
    const body = formatExec(result);
    return result.exitCode === 0 ? ok(body) : fail(body);
  },
});

export const startDevServerTool = defineTool({
  name: "start_dev_server",
  description:
    "Start (or restart) the project's dev server inside the sandbox and return the live preview URL.",
  schema: z.object({}),
  async execute(_args, ctx) {
    await ctx.sandbox.ensure(ctx.projectId);
    const { previewUrl } = await ctx.sandbox.startDevServer(ctx.projectId);
    return ok(`Dev server running. Preview URL: ${previewUrl}`);
  },
});

export const readLogsTool = defineTool({
  name: "read_dev_logs",
  description:
    "Read the most recent dev-server / container logs. Use this to debug build errors and runtime crashes.",
  schema: z.object({
    tail_lines: z.number().int().min(10).max(2000).default(200),
  }),
  async execute(args, ctx) {
    const { logs } = await ctx.sandbox.logs(ctx.projectId, args.tail_lines);
    return ok(logs || "(no logs)");
  },
});
