import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@livestudio/db";
import {
  createFileSchema,
  cuidSchema,
  deleteFileSchema,
  renameFileSchema,
  searchFilesSchema,
  writeFileSchema,
  filePathSchema,
} from "@livestudio/shared/schemas";
import { sha256 } from "@livestudio/shared/crypto";
import { channels } from "@livestudio/shared/events";
import { SandboxClient } from "@livestudio/mcp-tools";
import { protectedProcedure, requireProjectAccess, router } from "../trpc";
import { checkRateLimit, RATE_LIMITS } from "../rate-limit";
import { redis } from "../redis";

const sandbox = new SandboxClient();

async function notifyFilesChanged(projectId: string, paths: string[]): Promise<void> {
  await redis.publish(
    channels.project(projectId),
    JSON.stringify({ type: "files_changed", paths }),
  );
}

async function syncToSandbox(
  projectId: string,
  files: Array<{ path: string; content: string | null; isDirectory: boolean }>,
  deletes: string[] = [],
): Promise<void> {
  try {
    await sandbox.syncFiles(projectId, files, deletes);
  } catch {
    // sandbox stopped — full sync happens on next start
  }
}

async function ensureParentDirs(projectId: string, path: string): Promise<void> {
  const segments = path.split("/");
  segments.pop();
  let current = "";
  for (const seg of segments) {
    current = current ? `${current}/${seg}` : seg;
    await prisma.projectFile.upsert({
      where: { projectId_path: { projectId, path: current } },
      create: { projectId, path: current, isDirectory: true, sizeBytes: 0 },
      update: {},
    });
  }
}

export const fileRouter = router({
  tree: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      const files = await prisma.projectFile.findMany({
        where: { projectId: input.projectId },
        select: { path: true, isDirectory: true, sizeBytes: true, updatedAt: true },
        orderBy: { path: "asc" },
      });
      return files;
    }),

  read: protectedProcedure
    .input(z.object({ projectId: cuidSchema, path: filePathSchema }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      const file = await prisma.projectFile.findUnique({
        where: { projectId_path: { projectId: input.projectId, path: input.path } },
      });
      if (!file) throw new TRPCError({ code: "NOT_FOUND", message: "File not found" });
      return {
        path: file.path,
        isDirectory: file.isDirectory,
        content: file.content,
        isBinary: file.binaryKey !== null,
        sizeBytes: file.sizeBytes,
        updatedAt: file.updatedAt,
      };
    }),

  write: protectedProcedure
    .input(writeFileSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      await checkRateLimit(RATE_LIMITS.fileWrite, ctx.user.id);

      const existing = await prisma.projectFile.findUnique({
        where: { projectId_path: { projectId: input.projectId, path: input.path } },
      });
      if (existing?.isDirectory) {
        throw new TRPCError({ code: "CONFLICT", message: "Path is a directory" });
      }

      await ensureParentDirs(input.projectId, input.path);
      const file = await prisma.projectFile.upsert({
        where: { projectId_path: { projectId: input.projectId, path: input.path } },
        create: {
          projectId: input.projectId,
          path: input.path,
          content: input.content,
          sizeBytes: Buffer.byteLength(input.content, "utf8"),
          contentHash: sha256(input.content),
        },
        update: {
          content: input.content,
          sizeBytes: Buffer.byteLength(input.content, "utf8"),
          contentHash: sha256(input.content),
        },
      });

      await syncToSandbox(input.projectId, [
        { path: input.path, content: input.content, isDirectory: false },
      ]);
      await notifyFilesChanged(input.projectId, [input.path]);
      return { path: file.path, updatedAt: file.updatedAt };
    }),

  create: protectedProcedure
    .input(createFileSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const existing = await prisma.projectFile.findUnique({
        where: { projectId_path: { projectId: input.projectId, path: input.path } },
      });
      if (existing) {
        throw new TRPCError({ code: "CONFLICT", message: "Path already exists" });
      }
      await ensureParentDirs(input.projectId, input.path);
      await prisma.projectFile.create({
        data: {
          projectId: input.projectId,
          path: input.path,
          isDirectory: input.isDirectory,
          content: input.isDirectory ? null : input.content,
          sizeBytes: input.isDirectory ? 0 : Buffer.byteLength(input.content, "utf8"),
          contentHash: input.isDirectory ? null : sha256(input.content),
        },
      });
      await syncToSandbox(input.projectId, [
        {
          path: input.path,
          content: input.isDirectory ? null : input.content,
          isDirectory: input.isDirectory,
        },
      ]);
      await notifyFilesChanged(input.projectId, [input.path]);
      return { ok: true };
    }),

  rename: protectedProcedure
    .input(renameFileSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const source = await prisma.projectFile.findUnique({
        where: { projectId_path: { projectId: input.projectId, path: input.fromPath } },
      });
      if (!source) throw new TRPCError({ code: "NOT_FOUND" });
      const dest = await prisma.projectFile.findUnique({
        where: { projectId_path: { projectId: input.projectId, path: input.toPath } },
      });
      if (dest) throw new TRPCError({ code: "CONFLICT", message: "Destination exists" });

      await ensureParentDirs(input.projectId, input.toPath);

      await prisma.$transaction(async (tx) => {
        if (source.isDirectory) {
          const children = await tx.projectFile.findMany({
            where: {
              projectId: input.projectId,
              path: { startsWith: `${input.fromPath}/` },
            },
          });
          for (const child of children) {
            await tx.projectFile.update({
              where: { id: child.id },
              data: { path: input.toPath + child.path.slice(input.fromPath.length) },
            });
          }
        }
        await tx.projectFile.update({
          where: { id: source.id },
          data: { path: input.toPath },
        });
      });

      const moved = await prisma.projectFile.findMany({
        where: {
          projectId: input.projectId,
          OR: [{ path: input.toPath }, { path: { startsWith: `${input.toPath}/` } }],
        },
        select: { path: true, content: true, isDirectory: true },
      });
      await syncToSandbox(input.projectId, moved, [input.fromPath]);
      await notifyFilesChanged(input.projectId, [input.fromPath, input.toPath]);
      return { ok: true };
    }),

  delete: protectedProcedure
    .input(deleteFileSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const file = await prisma.projectFile.findUnique({
        where: { projectId_path: { projectId: input.projectId, path: input.path } },
      });
      if (!file) throw new TRPCError({ code: "NOT_FOUND" });

      await prisma.projectFile.deleteMany({
        where: {
          projectId: input.projectId,
          OR: [{ path: input.path }, { path: { startsWith: `${input.path}/` } }],
        },
      });
      await syncToSandbox(input.projectId, [], [input.path]);
      await notifyFilesChanged(input.projectId, [input.path]);
      return { ok: true };
    }),

  search: protectedProcedure
    .input(searchFilesSchema)
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      const files = await prisma.projectFile.findMany({
        where: {
          projectId: input.projectId,
          isDirectory: false,
          OR: [
            { path: { contains: input.query, mode: "insensitive" } },
            ...(input.includeContent
              ? [{ content: { contains: input.query, mode: "insensitive" as const } }]
              : []),
          ],
        },
        select: { path: true, ...(input.includeContent ? { content: true } : {}) },
        take: 50,
      });

      if (!input.includeContent) {
        return files.map((f) => ({ path: f.path, matches: [] as Array<{ line: number; text: string }> }));
      }

      const needle = input.query.toLowerCase();
      return files.map((f) => {
        const matches: Array<{ line: number; text: string }> = [];
        const lines = ((f as { content?: string | null }).content ?? "").split("\n");
        for (let i = 0; i < lines.length && matches.length < 5; i++) {
          if (lines[i]!.toLowerCase().includes(needle)) {
            matches.push({ line: i + 1, text: lines[i]!.trim().slice(0, 160) });
          }
        }
        return { path: f.path, matches };
      });
    }),

  /** Edit history for the diff/undo timeline. */
  edits: protectedProcedure
    .input(z.object({ projectId: cuidSchema, limit: z.number().int().min(1).max(100).default(50) }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      return prisma.editOperation.findMany({
        where: { projectId: input.projectId },
        orderBy: { createdAt: "desc" },
        take: input.limit,
        select: {
          id: true,
          path: true,
          kind: true,
          status: true,
          diff: true,
          createdAt: true,
          agentRunId: true,
        },
      });
    }),

  /** Revert a single applied edit (restores the "before" blob). */
  revertEdit: protectedProcedure
    .input(z.object({ projectId: cuidSchema, editId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const edit = await prisma.editOperation.findFirst({
        where: { id: input.editId, projectId: input.projectId },
      });
      if (!edit) throw new TRPCError({ code: "NOT_FOUND" });
      if (edit.status === "REVERTED") {
        throw new TRPCError({ code: "CONFLICT", message: "Already reverted" });
      }

      if (edit.kind === "CREATE") {
        await prisma.projectFile.deleteMany({
          where: { projectId: input.projectId, path: edit.path },
        });
        await syncToSandbox(input.projectId, [], [edit.path]);
      } else if (edit.beforeHash) {
        const blob = await prisma.fileBlob.findUnique({ where: { hash: edit.beforeHash } });
        if (!blob) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Original content unavailable" });
        }
        await ensureParentDirs(input.projectId, edit.path);
        await prisma.projectFile.upsert({
          where: { projectId_path: { projectId: input.projectId, path: edit.path } },
          create: {
            projectId: input.projectId,
            path: edit.path,
            content: blob.content,
            sizeBytes: blob.sizeBytes,
            contentHash: blob.hash,
          },
          update: {
            content: blob.content,
            sizeBytes: blob.sizeBytes,
            contentHash: blob.hash,
          },
        });
        await syncToSandbox(input.projectId, [
          { path: edit.path, content: blob.content, isDirectory: false },
        ]);
      }

      await prisma.editOperation.update({
        where: { id: edit.id },
        data: { status: "REVERTED", revertedAt: new Date() },
      });
      await notifyFilesChanged(input.projectId, [edit.path]);
      return { ok: true };
    }),
});
