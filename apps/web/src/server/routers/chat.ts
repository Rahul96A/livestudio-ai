import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@livestudio/db";
import { createConversationSchema, cuidSchema } from "@livestudio/shared/schemas";
import { protectedProcedure, requireProjectAccess, router } from "../trpc";

/**
 * Conversation CRUD and message-tree reads. Message *sending* is not
 * tRPC — it's the SSE route at /api/chat/stream which owns streaming.
 */

export const chatRouter = router({
  listConversations: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      return prisma.conversation.findMany({
        where: { projectId: input.projectId, deletedAt: null },
        orderBy: [{ pinnedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
        take: 100,
        select: {
          id: true,
          title: true,
          modelId: true,
          pinnedAt: true,
          updatedAt: true,
          _count: { select: { messages: true } },
        },
      });
    }),

  createConversation: protectedProcedure
    .input(createConversationSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const conversation = await prisma.conversation.create({
        data: {
          projectId: input.projectId,
          userId: ctx.user.id,
          title: input.title ?? "New chat",
          modelId: input.modelId ?? ctx.user.defaultModelId,
        },
      });
      return { id: conversation.id };
    }),

  renameConversation: protectedProcedure
    .input(z.object({ conversationId: cuidSchema, title: z.string().trim().min(1).max(120) }))
    .mutation(async ({ ctx, input }) => {
      const conversation = await prisma.conversation.findUnique({
        where: { id: input.conversationId },
      });
      if (!conversation) throw new TRPCError({ code: "NOT_FOUND" });
      await requireProjectAccess(ctx.user.id, conversation.projectId, "MEMBER");
      await prisma.conversation.update({
        where: { id: input.conversationId },
        data: { title: input.title },
      });
      return { ok: true };
    }),

  deleteConversation: protectedProcedure
    .input(z.object({ conversationId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      const conversation = await prisma.conversation.findUnique({
        where: { id: input.conversationId },
      });
      if (!conversation) throw new TRPCError({ code: "NOT_FOUND" });
      await requireProjectAccess(ctx.user.id, conversation.projectId, "MEMBER");
      await prisma.conversation.update({
        where: { id: input.conversationId },
        data: { deletedAt: new Date() },
      });
      return { ok: true };
    }),

  setModel: protectedProcedure
    .input(z.object({ conversationId: cuidSchema, modelId: z.string().min(1).max(60) }))
    .mutation(async ({ ctx, input }) => {
      const conversation = await prisma.conversation.findUnique({
        where: { id: input.conversationId },
      });
      if (!conversation) throw new TRPCError({ code: "NOT_FOUND" });
      await requireProjectAccess(ctx.user.id, conversation.projectId, "MEMBER");
      await prisma.conversation.update({
        where: { id: input.conversationId },
        data: { modelId: input.modelId },
      });
      return { ok: true };
    }),

  /**
   * Returns the message thread along the active branch, plus sibling
   * counts so the UI can render branch navigation (« 2/3 »).
   */
  messages: protectedProcedure
    .input(z.object({ conversationId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      const conversation = await prisma.conversation.findUnique({
        where: { id: input.conversationId },
      });
      if (!conversation || conversation.deletedAt) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      await requireProjectAccess(ctx.user.id, conversation.projectId, "VIEWER");

      const all = await prisma.message.findMany({
        where: { conversationId: input.conversationId },
        orderBy: { createdAt: "asc" },
        include: { artifacts: true },
      });

      // Build children map
      const childrenOf = new Map<string | null, typeof all>();
      for (const msg of all) {
        const key = msg.parentId;
        const list = childrenOf.get(key) ?? [];
        list.push(msg);
        childrenOf.set(key, list);
      }

      // Walk from root along the path to activeLeafId (or latest children)
      const byId = new Map(all.map((m) => [m.id, m]));
      const activePath = new Set<string>();
      if (conversation.activeLeafId && byId.has(conversation.activeLeafId)) {
        let cursor: string | null = conversation.activeLeafId;
        while (cursor) {
          activePath.add(cursor);
          cursor = byId.get(cursor)?.parentId ?? null;
        }
      }

      const thread: Array<{
        id: string;
        role: string;
        parts: unknown;
        text: string;
        modelId: string | null;
        finishReason: string | null;
        createdAt: Date;
        parentId: string | null;
        siblingIndex: number;
        siblingCount: number;
        inputTokens: number;
        outputTokens: number;
        error: string | null;
        artifacts: Array<{
          id: string;
          kind: string;
          title: string;
          language: string | null;
          content: string;
          version: number;
        }>;
      }> = [];

      let parent: string | null = null;
      for (;;) {
        const siblings: typeof all = childrenOf.get(parent) ?? [];
        if (siblings.length === 0) break;
        // Prefer the sibling on the active path; else the most recent
        const chosen: (typeof all)[number] =
          siblings.find((s) => activePath.has(s.id)) ?? siblings[siblings.length - 1]!;
        thread.push({
          id: chosen.id,
          role: chosen.role,
          parts: chosen.parts,
          text: chosen.text,
          modelId: chosen.modelId,
          finishReason: chosen.finishReason,
          createdAt: chosen.createdAt,
          parentId: chosen.parentId,
          siblingIndex: siblings.indexOf(chosen),
          siblingCount: siblings.length,
          inputTokens: chosen.inputTokens,
          outputTokens: chosen.outputTokens,
          error: chosen.error,
          artifacts: chosen.artifacts.map((a) => ({
            id: a.id,
            kind: a.kind,
            title: a.title,
            language: a.language,
            content: a.content,
            version: a.version,
          })),
        });
        parent = chosen.id;
      }

      return { modelId: conversation.modelId, thread };
    }),

  /** Switch the active branch to a different sibling subtree. */
  switchBranch: protectedProcedure
    .input(z.object({ conversationId: cuidSchema, messageId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      const conversation = await prisma.conversation.findUnique({
        where: { id: input.conversationId },
      });
      if (!conversation) throw new TRPCError({ code: "NOT_FOUND" });
      await requireProjectAccess(ctx.user.id, conversation.projectId, "MEMBER");

      // Find the deepest descendant of messageId (follow latest children)
      let leafId = input.messageId;
      for (;;) {
        const child = await prisma.message.findFirst({
          where: { parentId: leafId },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        });
        if (!child) break;
        leafId = child.id;
      }
      await prisma.conversation.update({
        where: { id: input.conversationId },
        data: { activeLeafId: leafId },
      });
      return { activeLeafId: leafId };
    }),
});
