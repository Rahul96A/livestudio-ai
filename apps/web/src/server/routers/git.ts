import { z } from "zod";
import { prisma } from "@livestudio/db";
import {
  cuidSchema,
  gitBranchSchema,
  gitCommitSchema,
  gitRemoteSchema,
} from "@livestudio/shared/schemas";
import { encryptSecret } from "@livestudio/shared/crypto";
import {
  SandboxClient,
  executeTool,
  type ToolContext,
} from "@livestudio/mcp-tools";
import { protectedProcedure, requireProjectAccess, router } from "../trpc";

/**
 * Git operations reuse the exact tool implementations the agents use,
 * so behavior is identical whether a human or an agent runs them.
 */

const sandbox = new SandboxClient();

async function toolCtx(userId: string, projectId: string): Promise<ToolContext> {
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
  return {
    prisma,
    sandbox,
    projectId,
    userId,
    workspaceId: project.workspaceId,
  };
}

export const gitRouter = router({
  status: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      const result = await executeTool(
        "git_status",
        {},
        await toolCtx(ctx.user.id, input.projectId),
      );
      return { output: result.content, isError: result.isError };
    }),

  log: protectedProcedure
    .input(z.object({ projectId: cuidSchema, limit: z.number().int().min(1).max(100).default(30) }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      const result = await executeTool(
        "git_log",
        { limit: input.limit },
        await toolCtx(ctx.user.id, input.projectId),
      );
      return { output: result.content, isError: result.isError };
    }),

  diff: protectedProcedure
    .input(z.object({ projectId: cuidSchema, path: z.string().max(512).optional() }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      const result = await executeTool(
        "git_diff",
        { path: input.path, staged: false },
        await toolCtx(ctx.user.id, input.projectId),
      );
      return { output: result.content, isError: result.isError };
    }),

  init: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const context = await toolCtx(ctx.user.id, input.projectId);
      const result = await executeTool(
        "run_command",
        { command: "git init -b main && git add -A && git -c user.name='LiveStudio AI' -c user.email='bot@livestudio.ai' commit -m 'Initial commit' --allow-empty" },
        context,
      );
      if (!result.isError) {
        await prisma.gitRepo.upsert({
          where: { projectId: input.projectId },
          create: { projectId: input.projectId, provider: "none" },
          update: {},
        });
      }
      return { output: result.content, isError: result.isError };
    }),

  commit: protectedProcedure
    .input(gitCommitSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const result = await executeTool(
        "git_commit",
        { message: input.message, paths: input.paths },
        await toolCtx(ctx.user.id, input.projectId),
      );
      return { output: result.content, isError: result.isError };
    }),

  branches: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      const result = await executeTool(
        "git_branch",
        { action: "list" },
        await toolCtx(ctx.user.id, input.projectId),
      );
      return { output: result.content, isError: result.isError };
    }),

  createBranch: protectedProcedure
    .input(gitBranchSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const result = await executeTool(
        "git_branch",
        { action: "create", branch: input.branch },
        await toolCtx(ctx.user.id, input.projectId),
      );
      return { output: result.content, isError: result.isError };
    }),

  switchBranch: protectedProcedure
    .input(gitBranchSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const result = await executeTool(
        "git_branch",
        { action: "switch", branch: input.branch },
        await toolCtx(ctx.user.id, input.projectId),
      );
      return { output: result.content, isError: result.isError };
    }),

  merge: protectedProcedure
    .input(gitBranchSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const result = await executeTool(
        "git_merge",
        { branch: input.branch },
        await toolCtx(ctx.user.id, input.projectId),
      );
      return { output: result.content, isError: result.isError };
    }),

  setRemote: protectedProcedure
    .input(gitRemoteSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const provider = input.remoteUrl.startsWith("https://github.com/")
        ? "github"
        : "gitlab";
      await prisma.gitRepo.upsert({
        where: { projectId: input.projectId },
        create: {
          projectId: input.projectId,
          provider,
          remoteUrl: input.remoteUrl,
          tokenEncrypted: encryptSecret(input.token),
        },
        update: {
          provider,
          remoteUrl: input.remoteUrl,
          tokenEncrypted: encryptSecret(input.token),
        },
      });
      const context = await toolCtx(ctx.user.id, input.projectId);
      const result = await executeTool(
        "run_command",
        {
          command: `git remote remove origin 2>/dev/null; git remote add origin '${input.remoteUrl.replace(/'/g, "")}'`,
        },
        context,
      );
      return { output: result.content, isError: result.isError };
    }),

  push: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const result = await executeTool(
        "git_push",
        { set_upstream: true },
        await toolCtx(ctx.user.id, input.projectId),
      );
      return { output: result.content, isError: result.isError };
    }),

  pull: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const result = await executeTool(
        "git_pull",
        {},
        await toolCtx(ctx.user.id, input.projectId),
      );
      return { output: result.content, isError: result.isError };
    }),

  repoInfo: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      const repo = await prisma.gitRepo.findUnique({
        where: { projectId: input.projectId },
        select: { provider: true, remoteUrl: true, defaultBranch: true, lastSyncedAt: true },
      });
      return repo;
    }),
});
