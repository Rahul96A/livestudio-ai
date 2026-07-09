import { z } from "zod";
import { decryptSecret } from "@livestudio/shared/crypto";
import { truncate } from "@livestudio/shared/utils";
import { defineTool } from "./registry";
import { fail, ok, type ToolContext } from "./context";

/**
 * Git tools run against the repository inside the sandbox container.
 * The remote token is decrypted server-side and injected per-invocation
 * via an ephemeral credential helper env var — it never lands on disk
 * inside the container and never appears in tool output.
 */

const BRANCH_RE = /^[a-zA-Z0-9._\/-]+$/;

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

async function gitExec(
  ctx: ToolContext,
  args: string,
  opts: { withAuth?: boolean; timeoutMs?: number } = {},
): Promise<{ exitCode: number; out: string }> {
  await ctx.sandbox.ensure(ctx.projectId);
  let env: Record<string, string> | undefined;
  if (opts.withAuth) {
    const repo = await ctx.prisma.gitRepo.findUnique({ where: { projectId: ctx.projectId } });
    if (repo?.tokenEncrypted) {
      env = {
        GIT_ACCESS_TOKEN: decryptSecret(repo.tokenEncrypted),
        // credential helper reads the token from the env at fetch/push time
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "credential.helper",
        GIT_CONFIG_VALUE_0: `!f() { echo username=x-access-token; echo password=$GIT_ACCESS_TOKEN; }; f`,
      };
    }
  }
  const result = await ctx.sandbox.exec(ctx.projectId, `git ${args}`, {
    timeoutMs: opts.timeoutMs ?? 60_000,
    env,
  });
  const out = [result.stdout, result.stderr].filter(Boolean).join("\n");
  return { exitCode: result.exitCode, out: truncate(out, 30_000) };
}

export const gitStatusTool = defineTool({
  name: "git_status",
  description: "Show the git working tree status and current branch.",
  schema: z.object({}),
  async execute(_args, ctx) {
    const { exitCode, out } = await gitExec(ctx, "status --short --branch");
    return exitCode === 0 ? ok(out || "clean") : fail(out);
  },
});

export const gitDiffTool = defineTool({
  name: "git_diff",
  description: "Show uncommitted changes (unified diff). Optionally limit to one path.",
  schema: z.object({
    path: z.string().max(512).optional(),
    staged: z.boolean().default(false),
  }),
  async execute(args, ctx) {
    const target = args.path ? ` -- ${shellQuote(args.path)}` : "";
    const { exitCode, out } = await gitExec(
      ctx,
      `diff${args.staged ? " --staged" : ""}${target}`,
    );
    return exitCode === 0 ? ok(out || "(no changes)") : fail(out);
  },
});

export const gitCommitTool = defineTool({
  name: "git_commit",
  description: "Stage all changes (or the given paths) and create a commit.",
  schema: z.object({
    message: z.string().min(1).max(2000),
    paths: z.array(z.string().max(512)).max(200).optional(),
  }),
  async execute(args, ctx) {
    const addTarget = args.paths?.length
      ? args.paths.map(shellQuote).join(" ")
      : "-A";
    const add = await gitExec(ctx, `add ${addTarget}`);
    if (add.exitCode !== 0) return fail(add.out);

    const { exitCode, out } = await gitExec(
      ctx,
      `-c user.name='LiveStudio AI' -c user.email='bot@livestudio.ai' commit -m ${shellQuote(args.message)}`,
    );
    return exitCode === 0 ? ok(out) : fail(out);
  },
});

export const gitLogTool = defineTool({
  name: "git_log",
  description: "Show recent commit history.",
  schema: z.object({
    limit: z.number().int().min(1).max(100).default(20),
  }),
  async execute(args, ctx) {
    const { exitCode, out } = await gitExec(
      ctx,
      `log --oneline --decorate -n ${args.limit}`,
    );
    return exitCode === 0 ? ok(out || "(no commits)") : fail(out);
  },
});

export const gitBranchTool = defineTool({
  name: "git_branch",
  description:
    "List branches, or create/switch to a branch. action=list|create|switch.",
  schema: z.object({
    action: z.enum(["list", "create", "switch"]),
    branch: z.string().max(200).optional(),
  }),
  async execute(args, ctx) {
    if (args.action === "list") {
      const { exitCode, out } = await gitExec(ctx, "branch -a");
      return exitCode === 0 ? ok(out) : fail(out);
    }
    if (!args.branch || !BRANCH_RE.test(args.branch) || args.branch.startsWith("-")) {
      return fail("A valid branch name is required");
    }
    const cmd =
      args.action === "create"
        ? `checkout -b ${shellQuote(args.branch)}`
        : `checkout ${shellQuote(args.branch)}`;
    const { exitCode, out } = await gitExec(ctx, cmd);
    return exitCode === 0 ? ok(out || `On branch ${args.branch}`) : fail(out);
  },
});

export const gitPushTool = defineTool({
  name: "git_push",
  description: "Push the current branch to the configured remote.",
  schema: z.object({
    set_upstream: z.boolean().default(true),
  }),
  async execute(args, ctx) {
    const repo = await ctx.prisma.gitRepo.findUnique({ where: { projectId: ctx.projectId } });
    if (!repo?.remoteUrl) return fail("No git remote configured for this project.");
    const { exitCode, out } = await gitExec(
      ctx,
      `push ${args.set_upstream ? "-u " : ""}origin HEAD`,
      { withAuth: true, timeoutMs: 180_000 },
    );
    return exitCode === 0 ? ok(out || "Pushed.") : fail(out);
  },
});

export const gitPullTool = defineTool({
  name: "git_pull",
  description: "Pull the latest changes from the remote for the current branch.",
  schema: z.object({}),
  async execute(_args, ctx) {
    const repo = await ctx.prisma.gitRepo.findUnique({ where: { projectId: ctx.projectId } });
    if (!repo?.remoteUrl) return fail("No git remote configured for this project.");
    const { exitCode, out } = await gitExec(ctx, "pull --no-rebase", {
      withAuth: true,
      timeoutMs: 180_000,
    });
    return exitCode === 0 ? ok(out) : fail(out);
  },
});

export const gitMergeTool = defineTool({
  name: "git_merge",
  description: "Merge the given branch into the current branch.",
  schema: z.object({
    branch: z.string().max(200),
  }),
  async execute(args, ctx) {
    if (!BRANCH_RE.test(args.branch) || args.branch.startsWith("-")) {
      return fail("Invalid branch name");
    }
    const { exitCode, out } = await gitExec(
      ctx,
      `-c user.name='LiveStudio AI' -c user.email='bot@livestudio.ai' merge ${shellQuote(args.branch)}`,
    );
    return exitCode === 0 ? ok(out) : fail(out);
  },
});
