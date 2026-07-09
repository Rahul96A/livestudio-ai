import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@livestudio/db";
import {
  createPromptSchema,
  cuidSchema,
  updatePromptSchema,
} from "@livestudio/shared/schemas";
import { protectedProcedure, router } from "../trpc";

export const promptRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        category: z.string().trim().max(40).optional(),
        favoritesOnly: z.boolean().default(false),
        search: z.string().trim().max(100).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      return prisma.prompt.findMany({
        where: {
          userId: ctx.user.id,
          ...(input.category ? { category: input.category } : {}),
          ...(input.favoritesOnly ? { isFavorite: true } : {}),
          ...(input.search
            ? {
                OR: [
                  { title: { contains: input.search, mode: "insensitive" } },
                  { content: { contains: input.search, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        orderBy: [{ isFavorite: "desc" }, { updatedAt: "desc" }],
        take: 200,
      });
    }),

  categories: protectedProcedure.query(async ({ ctx }) => {
    const groups = await prisma.prompt.groupBy({
      by: ["category"],
      where: { userId: ctx.user.id },
      _count: true,
    });
    return groups.map((g) => ({ category: g.category, count: g._count }));
  }),

  create: protectedProcedure
    .input(createPromptSchema)
    .mutation(async ({ ctx, input }) => {
      return prisma.prompt.create({
        data: {
          userId: ctx.user.id,
          title: input.title,
          content: input.content,
          category: input.category,
          versions: { create: { version: 1, content: input.content } },
        },
      });
    }),

  update: protectedProcedure
    .input(updatePromptSchema)
    .mutation(async ({ ctx, input }) => {
      const prompt = await prisma.prompt.findFirst({
        where: { id: input.promptId, userId: ctx.user.id },
      });
      if (!prompt) throw new TRPCError({ code: "NOT_FOUND" });

      const contentChanged =
        input.content !== undefined && input.content !== prompt.content;

      return prisma.prompt.update({
        where: { id: prompt.id },
        data: {
          title: input.title,
          category: input.category,
          isFavorite: input.isFavorite,
          ...(contentChanged
            ? {
                content: input.content,
                version: prompt.version + 1,
                versions: {
                  create: { version: prompt.version + 1, content: input.content! },
                },
              }
            : {}),
        },
      });
    }),

  versions: protectedProcedure
    .input(z.object({ promptId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      const prompt = await prisma.prompt.findFirst({
        where: { id: input.promptId, userId: ctx.user.id },
      });
      if (!prompt) throw new TRPCError({ code: "NOT_FOUND" });
      return prisma.promptVersion.findMany({
        where: { promptId: input.promptId },
        orderBy: { version: "desc" },
      });
    }),

  delete: protectedProcedure
    .input(z.object({ promptId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      const deleted = await prisma.prompt.deleteMany({
        where: { id: input.promptId, userId: ctx.user.id },
      });
      if (deleted.count === 0) throw new TRPCError({ code: "NOT_FOUND" });
      return { ok: true };
    }),
});
