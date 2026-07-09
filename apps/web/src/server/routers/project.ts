import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@livestudio/db";
import {
  createProjectSchema,
  cuidSchema,
  renameProjectSchema,
  updateProjectSchema,
  paginationSchema,
} from "@livestudio/shared/schemas";
import { PLANS } from "@livestudio/shared/plans";
import { slugify } from "@livestudio/shared/utils";
import { sha256 } from "@livestudio/shared/crypto";
import {
  protectedProcedure,
  requireProjectAccess,
  requireWorkspaceRole,
  router,
} from "../trpc";

interface TemplateFileEntry {
  path: string;
  isDirectory: boolean;
  content?: string;
}

async function uniqueProjectSlug(workspaceId: string, name: string): Promise<string> {
  const base = slugify(name);
  let slug = base;
  for (let i = 0; ; i++) {
    const taken = await prisma.project.findUnique({
      where: { workspaceId_slug: { workspaceId, slug } },
    });
    if (!taken) return slug;
    slug = `${base}-${i + 2}`;
  }
}

export const projectRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        workspaceId: cuidSchema,
        search: z.string().trim().max(100).optional(),
        favoritesOnly: z.boolean().default(false),
        ...paginationSchema.shape,
      }),
    )
    .query(async ({ ctx, input }) => {
      await requireWorkspaceRole(ctx.user.id, input.workspaceId, "VIEWER");
      const projects = await prisma.project.findMany({
        where: {
          workspaceId: input.workspaceId,
          deletedAt: null,
          status: "ACTIVE",
          ...(input.search
            ? {
                OR: [
                  { name: { contains: input.search, mode: "insensitive" } },
                  { description: { contains: input.search, mode: "insensitive" } },
                ],
              }
            : {}),
          ...(input.favoritesOnly
            ? { favorites: { some: { userId: ctx.user.id } } }
            : {}),
        },
        include: {
          creator: { select: { name: true, imageUrl: true } },
          favorites: { where: { userId: ctx.user.id }, select: { id: true } },
          sandbox: { select: { status: true } },
          _count: { select: { conversations: true } },
        },
        orderBy: { updatedAt: "desc" },
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      });

      let nextCursor: string | null = null;
      if (projects.length > input.limit) {
        nextCursor = projects.pop()!.id;
      }
      return {
        items: projects.map((p) => ({
          id: p.id,
          name: p.name,
          slug: p.slug,
          description: p.description,
          iconEmoji: p.iconEmoji,
          framework: p.framework,
          creatorName: p.creator.name,
          isFavorite: p.favorites.length > 0,
          sandboxStatus: p.sandbox?.status ?? "STOPPED",
          conversationCount: p._count.conversations,
          lastOpenedAt: p.lastOpenedAt,
          updatedAt: p.updatedAt,
        })),
        nextCursor,
      };
    }),

  recent: protectedProcedure.query(async ({ ctx }) => {
    const projects = await prisma.project.findMany({
      where: {
        deletedAt: null,
        status: "ACTIVE",
        workspace: { members: { some: { userId: ctx.user.id } } },
        lastOpenedAt: { not: null },
      },
      orderBy: { lastOpenedAt: "desc" },
      take: 8,
      select: {
        id: true,
        name: true,
        iconEmoji: true,
        framework: true,
        lastOpenedAt: true,
        workspaceId: true,
      },
    });
    return projects;
  }),

  get: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      const { project, role } = await requireProjectAccess(ctx.user.id, input.projectId);
      await prisma.project.update({
        where: { id: project.id },
        data: { lastOpenedAt: new Date() },
      });
      return {
        id: project.id,
        name: project.name,
        slug: project.slug,
        description: project.description,
        iconEmoji: project.iconEmoji,
        framework: project.framework,
        workspaceId: project.workspaceId,
        visibility: project.visibility,
        devCommand: project.devCommand,
        installCommand: project.installCommand,
        buildCommand: project.buildCommand,
        devPort: project.devPort,
        myRole: role,
      };
    }),

  create: protectedProcedure
    .input(createProjectSchema)
    .mutation(async ({ ctx, input }) => {
      await requireWorkspaceRole(ctx.user.id, input.workspaceId, "MEMBER");

      const workspace = await prisma.workspace.findUniqueOrThrow({
        where: { id: input.workspaceId },
        include: { _count: { select: { projects: { where: { deletedAt: null } } } } },
      });
      const limits = PLANS[workspace.plan];
      if (workspace._count.projects >= limits.maxProjects) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `Plan limit reached: ${limits.maxProjects} projects. Upgrade to create more.`,
        });
      }

      let templateFiles: TemplateFileEntry[] = [];
      let framework = input.framework;
      let installCommand = "pnpm install";
      let devCommand = "pnpm dev";
      let devPort = 3000;

      if (input.templateId) {
        const template = await prisma.template.findUnique({
          where: { id: input.templateId },
        });
        if (!template) throw new TRPCError({ code: "NOT_FOUND", message: "Template not found" });
        templateFiles = template.files as unknown as TemplateFileEntry[];
        framework = template.framework as typeof framework;
        installCommand = template.installCommand;
        devCommand = template.devCommand;
        devPort = template.devPort;
        await prisma.template.update({
          where: { id: template.id },
          data: { usageCount: { increment: 1 } },
        });
      }

      const slug = await uniqueProjectSlug(input.workspaceId, input.name);

      const project = await prisma.project.create({
        data: {
          workspaceId: input.workspaceId,
          creatorId: ctx.user.id,
          name: input.name,
          slug,
          description: input.description,
          framework,
          templateId: input.templateId,
          installCommand,
          devCommand,
          devPort,
          files: {
            create: templateFiles.map((f) => ({
              path: f.path,
              isDirectory: f.isDirectory,
              content: f.isDirectory ? null : (f.content ?? ""),
              sizeBytes: f.isDirectory ? 0 : Buffer.byteLength(f.content ?? "", "utf8"),
              contentHash: f.isDirectory ? null : sha256(f.content ?? ""),
            })),
          },
        },
      });

      await prisma.auditLog.create({
        data: {
          workspaceId: input.workspaceId,
          userId: ctx.user.id,
          action: "project.create",
          targetType: "project",
          targetId: project.id,
          meta: { name: project.name, framework },
        },
      });

      return { id: project.id, slug: project.slug };
    }),

  rename: protectedProcedure
    .input(renameProjectSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      return prisma.project.update({
        where: { id: input.projectId },
        data: { name: input.name },
        select: { id: true, name: true },
      });
    }),

  update: protectedProcedure
    .input(updateProjectSchema)
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const { projectId, ...data } = input;
      return prisma.project.update({
        where: { id: projectId },
        data,
        select: { id: true },
      });
    }),

  duplicate: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      const { project } = await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const files = await prisma.projectFile.findMany({
        where: { projectId: project.id },
        select: { path: true, isDirectory: true, content: true, sizeBytes: true, contentHash: true },
      });
      const slug = await uniqueProjectSlug(project.workspaceId, `${project.name} copy`);
      const copy = await prisma.project.create({
        data: {
          workspaceId: project.workspaceId,
          creatorId: ctx.user.id,
          name: `${project.name} (copy)`,
          slug,
          description: project.description,
          iconEmoji: project.iconEmoji,
          framework: project.framework,
          installCommand: project.installCommand,
          devCommand: project.devCommand,
          buildCommand: project.buildCommand,
          devPort: project.devPort,
          files: { create: files },
        },
      });
      return { id: copy.id };
    }),

  delete: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      const { project, role } = await requireProjectAccess(
        ctx.user.id,
        input.projectId,
        "MEMBER",
      );
      if (role !== "OWNER" && role !== "ADMIN" && project.creatorId !== ctx.user.id) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Only the creator or a workspace admin can delete a project",
        });
      }
      await prisma.project.update({
        where: { id: input.projectId },
        data: { deletedAt: new Date(), status: "ARCHIVED" },
      });
      await prisma.auditLog.create({
        data: {
          workspaceId: project.workspaceId,
          userId: ctx.user.id,
          action: "project.delete",
          targetType: "project",
          targetId: project.id,
          meta: { name: project.name },
        },
      });
      return { ok: true };
    }),

  toggleFavorite: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      const existing = await prisma.projectFavorite.findUnique({
        where: { projectId_userId: { projectId: input.projectId, userId: ctx.user.id } },
      });
      if (existing) {
        await prisma.projectFavorite.delete({ where: { id: existing.id } });
        return { favorite: false };
      }
      await prisma.projectFavorite.create({
        data: { projectId: input.projectId, userId: ctx.user.id },
      });
      return { favorite: true };
    }),

  snapshots: protectedProcedure
    .input(z.object({ projectId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "VIEWER");
      return prisma.projectSnapshot.findMany({
        where: { projectId: input.projectId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: { id: true, label: true, trigger: true, createdAt: true },
      });
    }),

  restoreSnapshot: protectedProcedure
    .input(z.object({ projectId: cuidSchema, snapshotId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireProjectAccess(ctx.user.id, input.projectId, "MEMBER");
      const snapshot = await prisma.projectSnapshot.findFirst({
        where: { id: input.snapshotId, projectId: input.projectId },
      });
      if (!snapshot) throw new TRPCError({ code: "NOT_FOUND" });

      const manifest = snapshot.manifest as Array<{
        path: string;
        hash: string | null;
        isDirectory: boolean;
        sizeBytes: number;
      }>;

      const hashes = manifest.map((m) => m.hash).filter((h): h is string => h !== null);
      const blobs = await prisma.fileBlob.findMany({ where: { hash: { in: hashes } } });
      const blobMap = new Map(blobs.map((b) => [b.hash, b.content]));

      await prisma.$transaction([
        prisma.projectFile.deleteMany({ where: { projectId: input.projectId } }),
        prisma.projectFile.createMany({
          data: manifest.map((m) => ({
            projectId: input.projectId,
            path: m.path,
            isDirectory: m.isDirectory,
            content: m.isDirectory ? null : (blobMap.get(m.hash ?? "") ?? ""),
            sizeBytes: m.sizeBytes,
            contentHash: m.hash,
          })),
        }),
      ]);
      return { restored: manifest.length };
    }),
});
