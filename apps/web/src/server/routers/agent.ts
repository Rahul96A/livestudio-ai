import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@livestudio/db";
import { cuidSchema, startAgentRunSchema } from "@livestudio/shared/schemas";
import { getModel } from "@livestudio/shared/models";
import { planAllowsModel } from "@livestudio/shared/plans";
import { protectedProcedure, requireProjectAccess, router } from "../trpc";
import { checkRateLimit, RATE_LIMITS } from "../rate-limit";
import { assertHasCredits } from "../services/credits";
import { redis } from "../redis";

export const agentRouter = router({
  start: protectedProcedure
    .input(startAgentRunSchema)
    .mutation(async ({ ctx, input }) => {
      const { project } = await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      await checkRateLimit(RATE_LIMITS.agentStart, ctx.user.id);
      await assertHasCredits(project.workspaceId);

      const workspace = await prisma.workspace.findUniqueOrThrow({
        where: { id: project.workspaceId },
      });
      const model = getModel(input.modelId);
      if (!planAllowsModel(workspace.plan, model.minPlan)) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `${model.label} requires the ${model.minPlan} plan`,
        });
      }

      const active = await prisma.agentRun.count({
        where: {
          projectId: input.projectId,
          status: { in: ["QUEUED", "PLANNING", "RUNNING"] },
        },
      });
      if (active > 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "An agent run is already in progress for this project",
        });
      }

      const run = await prisma.agentRun.create({
        data: {
          projectId: input.projectId,
          conversationId: input.conversationId,
          userId: ctx.user.id,
          goal: input.goal,
          modelId: input.modelId,
          status: "QUEUED",
        },
      });

      await redis.lpush("queue:agent-runs", run.id);
      return { runId: run.id };
    }),

  get: protectedProcedure
    .input(z.object({ runId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      const run = await prisma.agentRun.findUnique({
        where: { id: input.runId },
        include: { steps: { orderBy: { index: "asc" } } },
      });
      if (!run) throw new TRPCError({ code: "NOT_FOUND" });
      await requireProjectAccess(ctx.user.id, run.projectId, "VIEWER");
      return run;
    }),

  list: protectedProcedure
    .input(z.object({ projectId: cuidSchema, limit: z.number().int().min(1).max(50).default(20) }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      return prisma.agentRun.findMany({
        where: { projectId: input.projectId },
        orderBy: { createdAt: "desc" },
        take: input.limit,
        select: {
          id: true,
          goal: true,
          status: true,
          modelId: true,
          inputTokens: true,
          outputTokens: true,
          createdAt: true,
          completedAt: true,
          error: true,
        },
      });
    }),

  cancel: protectedProcedure
    .input(z.object({ runId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      const run = await prisma.agentRun.findUnique({ where: { id: input.runId } });
      if (!run) throw new TRPCError({ code: "NOT_FOUND" });
      await requireProjectAccess(ctx.user.id, run.projectId, "MEMBER");
      if (!["QUEUED", "PLANNING", "RUNNING"].includes(run.status)) {
        throw new TRPCError({ code: "CONFLICT", message: "Run is not active" });
      }
      // Cancellation flag with TTL; the worker checks it between operations
      await redis.set(`agent-run:cancel:${input.runId}`, "1", "EX", 3600);
      return { ok: true };
    }),
});
