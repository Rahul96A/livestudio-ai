import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@livestudio/db";
import { cuidSchema } from "@livestudio/shared/schemas";
import { MODELS } from "@livestudio/shared/models";
import {
  adminProcedure,
  protectedProcedure,
  requireProjectAccess,
  router,
} from "../trpc";

/**
 * Smaller routers grouped in one module: templates, user settings/memory,
 * comments, usage analytics, notifications, and the admin panel.
 */

// ------------------------------------------------------------
// Templates
// ------------------------------------------------------------

export const templateRouter = router({
  list: protectedProcedure.query(async () => {
    return prisma.template.findMany({
      orderBy: [{ isOfficial: "desc" }, { usageCount: "desc" }],
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        iconEmoji: true,
        framework: true,
        tags: true,
        usageCount: true,
      },
    });
  }),
});

// ------------------------------------------------------------
// User settings & memory
// ------------------------------------------------------------

export const userRouter = router({
  me: protectedProcedure.query(({ ctx }) => ({
    id: ctx.user.id,
    email: ctx.user.email,
    name: ctx.user.name,
    imageUrl: ctx.user.imageUrl,
    role: ctx.user.role,
    theme: ctx.user.theme,
    editorFontSize: ctx.user.editorFontSize,
    editorTabSize: ctx.user.editorTabSize,
    editorKeymap: ctx.user.editorKeymap,
    defaultModelId: ctx.user.defaultModelId,
    onboardedAt: ctx.user.onboardedAt,
  })),

  models: protectedProcedure.query(async ({ ctx }) => {
    const memberships = await prisma.workspaceMember.findMany({
      where: { userId: ctx.user.id },
      include: { workspace: { select: { plan: true } } },
    });
    const bestPlan = memberships.some((m) =>
      ["PRO", "TEAM", "ENTERPRISE"].includes(m.workspace.plan),
    );
    return Object.values(MODELS).map((m) => ({
      id: m.id,
      label: m.label,
      provider: m.provider,
      family: m.family,
      contextWindow: m.contextWindow,
      supportsReasoning: m.supportsReasoning,
      supportsVision: m.supportsVision,
      minPlan: m.minPlan,
      recommended: m.recommended ?? false,
      available: m.minPlan === "FREE" || bestPlan,
    }));
  }),

  updateSettings: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
        theme: z.enum(["system", "dark", "light"]).optional(),
        editorFontSize: z.number().int().min(10).max(24).optional(),
        editorTabSize: z.number().int().min(1).max(8).optional(),
        editorKeymap: z.enum(["default", "vim", "emacs"]).optional(),
        defaultModelId: z.string().min(1).max(60).optional(),
        telemetryEnabled: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return prisma.user.update({
        where: { id: ctx.user.id },
        data: input,
        select: { id: true },
      });
    }),

  completeOnboarding: protectedProcedure.mutation(async ({ ctx }) => {
    await prisma.user.update({
      where: { id: ctx.user.id },
      data: { onboardedAt: new Date() },
    });
    return { ok: true };
  }),
});

export const memoryRouter = router({
  list: protectedProcedure
    .input(z.object({ projectId: cuidSchema.optional() }))
    .query(async ({ ctx, input }) => {
      if (input.projectId) {
        await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
        return prisma.memory.findMany({
          where: { scope: "PROJECT", projectId: input.projectId },
          orderBy: { importance: "desc" },
        });
      }
      return prisma.memory.findMany({
        where: { scope: "USER", userId: ctx.user.id },
        orderBy: { importance: "desc" },
      });
    }),

  upsert: protectedProcedure
    .input(
      z.object({
        scope: z.enum(["USER", "PROJECT"]),
        projectId: cuidSchema.optional(),
        key: z.string().trim().min(1).max(80),
        content: z.string().trim().min(1).max(10_000),
        importance: z.number().int().min(0).max(100).default(50),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.scope === "PROJECT") {
        if (!input.projectId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "projectId required" });
        }
        await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      }
      const userId = input.scope === "USER" ? ctx.user.id : null;
      const projectId = input.scope === "PROJECT" ? input.projectId! : null;

      const existing = await prisma.memory.findFirst({
        where: { scope: input.scope, userId, projectId, key: input.key },
      });
      if (existing) {
        return prisma.memory.update({
          where: { id: existing.id },
          data: { content: input.content, importance: input.importance },
        });
      }
      return prisma.memory.create({
        data: {
          scope: input.scope,
          userId,
          projectId,
          key: input.key,
          content: input.content,
          importance: input.importance,
        },
      });
    }),

  delete: protectedProcedure
    .input(z.object({ memoryId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      const memory = await prisma.memory.findUnique({ where: { id: input.memoryId } });
      if (!memory) throw new TRPCError({ code: "NOT_FOUND" });
      if (memory.scope === "USER" && memory.userId !== ctx.user.id) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      if (memory.scope === "PROJECT" && memory.projectId) {
        await requireProjectAccess(ctx.user.id, memory.projectId, "MEMBER");
      }
      await prisma.memory.delete({ where: { id: input.memoryId } });
      return { ok: true };
    }),
});

// ------------------------------------------------------------
// Comments
// ------------------------------------------------------------

export const commentRouter = router({
  list: protectedProcedure
    .input(z.object({ projectId: cuidSchema, filePath: z.string().max(512).optional() }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      return prisma.comment.findMany({
        where: {
          projectId: input.projectId,
          parentId: null,
          ...(input.filePath ? { filePath: input.filePath } : {}),
        },
        include: {
          user: { select: { name: true, imageUrl: true } },
          replies: {
            include: { user: { select: { name: true, imageUrl: true } } },
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
    }),

  create: protectedProcedure
    .input(
      z.object({
        projectId: cuidSchema,
        body: z.string().trim().min(1).max(10_000),
        filePath: z.string().max(512).optional(),
        line: z.number().int().min(1).optional(),
        parentId: cuidSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      return prisma.comment.create({
        data: {
          projectId: input.projectId,
          userId: ctx.user.id,
          body: input.body,
          filePath: input.filePath,
          line: input.line,
          parentId: input.parentId,
        },
      });
    }),

  resolve: protectedProcedure
    .input(z.object({ commentId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      const comment = await prisma.comment.findUnique({ where: { id: input.commentId } });
      if (!comment) throw new TRPCError({ code: "NOT_FOUND" });
      await requireProjectAccess(ctx.user.id, comment.projectId, "MEMBER");
      await prisma.comment.update({
        where: { id: input.commentId },
        data: { resolvedAt: comment.resolvedAt ? null : new Date() },
      });
      return { ok: true };
    }),
});

// ------------------------------------------------------------
// Usage analytics (workspace-level)
// ------------------------------------------------------------

export const usageRouter = router({
  daily: protectedProcedure
    .input(z.object({ workspaceId: cuidSchema, days: z.number().int().min(7).max(90).default(30) }))
    .query(async ({ ctx, input }) => {
      const membership = await prisma.workspaceMember.findUnique({
        where: {
          workspaceId_userId: { workspaceId: input.workspaceId, userId: ctx.user.id },
        },
      });
      if (!membership) throw new TRPCError({ code: "FORBIDDEN" });

      const since = new Date(Date.now() - input.days * 24 * 3600 * 1000);
      const records = await prisma.usageRecord.findMany({
        where: { workspaceId: input.workspaceId, createdAt: { gte: since } },
        select: {
          kind: true,
          modelId: true,
          inputTokens: true,
          outputTokens: true,
          costMicroUsd: true,
          createdAt: true,
        },
      });

      const byDay = new Map<
        string,
        { date: string; inputTokens: number; outputTokens: number; costMicroUsd: bigint; count: number }
      >();
      for (const r of records) {
        const day = r.createdAt.toISOString().slice(0, 10);
        const entry =
          byDay.get(day) ??
          { date: day, inputTokens: 0, outputTokens: 0, costMicroUsd: 0n, count: 0 };
        entry.inputTokens += r.inputTokens;
        entry.outputTokens += r.outputTokens;
        entry.costMicroUsd += r.costMicroUsd;
        entry.count += 1;
        byDay.set(day, entry);
      }

      const byModel = new Map<string, { modelId: string; costMicroUsd: bigint; count: number }>();
      for (const r of records) {
        if (!r.modelId) continue;
        const entry = byModel.get(r.modelId) ?? { modelId: r.modelId, costMicroUsd: 0n, count: 0 };
        entry.costMicroUsd += r.costMicroUsd;
        entry.count += 1;
        byModel.set(r.modelId, entry);
      }

      return {
        daily: [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)),
        byModel: [...byModel.values()].sort((a, b) =>
          b.costMicroUsd > a.costMicroUsd ? 1 : -1,
        ),
      };
    }),
});

// ------------------------------------------------------------
// Notifications
// ------------------------------------------------------------

export const notificationRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return prisma.notification.findMany({
      where: { userId: ctx.user.id },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
  }),
  markRead: protectedProcedure
    .input(z.object({ notificationId: cuidSchema.optional() }))
    .mutation(async ({ ctx, input }) => {
      await prisma.notification.updateMany({
        where: {
          userId: ctx.user.id,
          ...(input.notificationId ? { id: input.notificationId } : {}),
          readAt: null,
        },
        data: { readAt: new Date() },
      });
      return { ok: true };
    }),
});

// ------------------------------------------------------------
// Admin panel
// ------------------------------------------------------------

export const adminRouter = router({
  overview: adminProcedure.query(async () => {
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const [users, workspaces, projects, runsThisMonth, usageAgg, revenueAgg, activeSandboxes] =
      await Promise.all([
        prisma.user.count({ where: { deletedAt: null } }),
        prisma.workspace.count({ where: { deletedAt: null } }),
        prisma.project.count({ where: { deletedAt: null } }),
        prisma.agentRun.count({ where: { createdAt: { gte: monthStart } } }),
        prisma.usageRecord.aggregate({
          where: { createdAt: { gte: monthStart } },
          _sum: { costMicroUsd: true, inputTokens: true, outputTokens: true },
        }),
        prisma.invoice.aggregate({
          where: { status: "paid", createdAt: { gte: monthStart } },
          _sum: { amountPaidCents: true },
        }),
        prisma.sandbox.count({ where: { status: "RUNNING" } }),
      ]);
    return {
      users,
      workspaces,
      projects,
      runsThisMonth,
      aiCostMicroUsd: usageAgg._sum.costMicroUsd ?? 0n,
      tokensThisMonth:
        (usageAgg._sum.inputTokens ?? 0) + (usageAgg._sum.outputTokens ?? 0),
      revenueCents: revenueAgg._sum.amountPaidCents ?? 0,
      activeSandboxes,
    };
  }),

  users: adminProcedure
    .input(
      z.object({
        search: z.string().trim().max(100).optional(),
        cursor: z.string().nullish(),
        limit: z.number().int().min(1).max(100).default(25),
      }),
    )
    .query(async ({ input }) => {
      const users = await prisma.user.findMany({
        where: input.search
          ? {
              OR: [
                { email: { contains: input.search, mode: "insensitive" } },
                { name: { contains: input.search, mode: "insensitive" } },
              ],
            }
          : undefined,
        orderBy: { createdAt: "desc" },
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          createdAt: true,
          deletedAt: true,
          _count: { select: { projects: true } },
        },
      });
      let nextCursor: string | null = null;
      if (users.length > input.limit) nextCursor = users.pop()!.id;
      return { items: users, nextCursor };
    }),

  setUserRole: adminProcedure
    .input(z.object({ userId: cuidSchema, role: z.enum(["USER", "ADMIN"]) }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "SUPERADMIN") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Superadmin required" });
      }
      await prisma.user.update({ where: { id: input.userId }, data: { role: input.role } });
      return { ok: true };
    }),

  auditLogs: adminProcedure
    .input(
      z.object({
        cursor: z.string().nullish(),
        limit: z.number().int().min(1).max(100).default(50),
      }),
    )
    .query(async ({ input }) => {
      const logs = await prisma.auditLog.findMany({
        orderBy: { createdAt: "desc" },
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
        include: { user: { select: { email: true } } },
      });
      let nextCursor: string | null = null;
      if (logs.length > input.limit) nextCursor = logs.pop()!.id;
      return { items: logs, nextCursor };
    }),
});
