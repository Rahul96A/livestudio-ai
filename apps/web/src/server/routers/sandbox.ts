import { z } from "zod";
import { prisma } from "@livestudio/db";
import { cuidSchema, runCommandSchema, setEnvVarSchema } from "@livestudio/shared/schemas";
import { encryptSecret, decryptSecret } from "@livestudio/shared/crypto";
import { channels } from "@livestudio/shared/events";
import { SandboxClient } from "@livestudio/mcp-tools";
import { protectedProcedure, requireProjectAccess, router } from "../trpc";
import { checkRateLimit, RATE_LIMITS } from "../rate-limit";
import { redis } from "../redis";

const sandbox = new SandboxClient();

async function publishStatus(projectId: string): Promise<void> {
  const status = await sandbox.status(projectId).catch(() => null);
  await redis.publish(
    channels.project(projectId),
    JSON.stringify({
      type: "sandbox_status",
      status: status?.status ?? "STOPPED",
      previewUrl: status?.previewUrl ?? null,
    }),
  );
}

export const sandboxRouter = router({
  status: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      try {
        return await sandbox.status(input.projectId);
      } catch {
        return { status: "STOPPED" as const, previewUrl: null, containerId: null };
      }
    }),

  start: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const info = await sandbox.ensure(input.projectId);
      await publishStatus(input.projectId);
      return info;
    }),

  stop: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      await sandbox.stop(input.projectId);
      await publishStatus(input.projectId);
      return { ok: true };
    }),

  restart: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const info = await sandbox.restart(input.projectId);
      await publishStatus(input.projectId);
      return info;
    }),

  startDevServer: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      await sandbox.ensure(input.projectId);

      // Inject project env vars into the container before starting
      const envVars = await prisma.projectEnvVar.findMany({
        where: { projectId: input.projectId },
      });
      if (envVars.length > 0) {
        const envContent = envVars
          .map((v) => `${v.key}=${decryptSecret(v.valueEncrypted)}`)
          .join("\n");
        await sandbox.syncFiles(input.projectId, [
          { path: ".env", content: envContent, isDirectory: false },
        ]);
      }

      const { previewUrl } = await sandbox.startDevServer(input.projectId);
      await publishStatus(input.projectId);
      return { previewUrl };
    }),

  logs: protectedProcedure
    .input(z.object({ projectId: cuidSchema, tail: z.number().int().min(10).max(2000).default(200) }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      try {
        return await sandbox.logs(input.projectId, input.tail);
      } catch {
        return { logs: "(sandbox stopped)" };
      }
    }),

  exec: protectedProcedure
    .input(runCommandSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      await checkRateLimit(RATE_LIMITS.terminal, ctx.user.id);
      await sandbox.ensure(input.projectId);
      return sandbox.exec(input.projectId, input.command, {
        cwd: input.cwd,
        timeoutMs: input.timeoutMs,
      });
    }),

  // --- Env vars ---
  listEnvVars: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const vars = await prisma.projectEnvVar.findMany({
        where: { projectId: input.projectId },
        orderBy: { key: "asc" },
      });
      // Values are never returned in full — masked preview only
      return vars.map((v) => {
        const value = decryptSecret(v.valueEncrypted);
        return {
          id: v.id,
          key: v.key,
          preview:
            value.length <= 6 ? "•".repeat(value.length) : `${value.slice(0, 3)}…${value.slice(-2)}`,
          updatedAt: v.updatedAt,
        };
      });
    }),

  setEnvVar: protectedProcedure
    .input(setEnvVarSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      await prisma.projectEnvVar.upsert({
        where: { projectId_key: { projectId: input.projectId, key: input.key } },
        create: {
          projectId: input.projectId,
          key: input.key,
          valueEncrypted: encryptSecret(input.value),
        },
        update: { valueEncrypted: encryptSecret(input.value) },
      });
      return { ok: true };
    }),

  deleteEnvVar: protectedProcedure
    .input(z.object({ projectId: cuidSchema, key: z.string().max(100) }))
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      await prisma.projectEnvVar.deleteMany({
        where: { projectId: input.projectId, key: input.key },
      });
      return { ok: true };
    }),
});
