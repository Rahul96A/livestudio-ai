import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@livestudio/db";
import { createDeploymentSchema, cuidSchema } from "@livestudio/shared/schemas";
import { PLANS } from "@livestudio/shared/plans";
import { protectedProcedure, requireProjectAccess, router } from "../trpc";
import { checkRateLimit, RATE_LIMITS } from "../rate-limit";
import { redis } from "../redis";

export const deployRouter = router({
  create: protectedProcedure
    .input(createDeploymentSchema)
    .mutation(async ({ ctx, input }) => {
      const { project } = await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      await checkRateLimit(RATE_LIMITS.deploy, ctx.user.id);

      const workspace = await prisma.workspace.findUniqueOrThrow({
        where: { id: project.workspaceId },
      });
      const limits = PLANS[workspace.plan];
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      const used = await prisma.usageRecord.count({
        where: {
          workspaceId: workspace.id,
          kind: "DEPLOYMENT",
          createdAt: { gte: monthStart },
        },
      });
      if (used >= limits.maxDeploymentsPerMonth) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `Plan limit reached: ${limits.maxDeploymentsPerMonth} deployments/month`,
        });
      }

      const deployment = await prisma.deployment.create({
        data: {
          projectId: input.projectId,
          provider: input.provider,
          status: "QUEUED",
        },
      });
      await prisma.usageRecord.create({
        data: {
          workspaceId: workspace.id,
          userId: ctx.user.id,
          kind: "DEPLOYMENT",
          ref: deployment.id,
        },
      });
      await redis.lpush(
        "queue:deployments",
        JSON.stringify({ deploymentId: deployment.id, projectId: input.projectId }),
      );
      return { deploymentId: deployment.id };
    }),

  get: protectedProcedure
    .input(z.object({ deploymentId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      const deployment = await prisma.deployment.findUnique({
        where: { id: input.deploymentId },
      });
      if (!deployment) throw new TRPCError({ code: "NOT_FOUND" });
      await requireProjectAccess(ctx.user.id, deployment.projectId, "VIEWER");
      return deployment;
    }),

  list: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      return prisma.deployment.findMany({
        where: { projectId: input.projectId },
        orderBy: { createdAt: "desc" },
        take: 30,
        select: {
          id: true,
          provider: true,
          status: true,
          url: true,
          error: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    }),
});
