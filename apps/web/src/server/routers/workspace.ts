import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { prisma } from "@livestudio/db";
import {
  createWorkspaceSchema,
  inviteMemberSchema,
  cuidSchema,
} from "@livestudio/shared/schemas";
import { PLANS } from "@livestudio/shared/plans";
import { slugify } from "@livestudio/shared/utils";
import { protectedProcedure, requireWorkspaceRole, router } from "../trpc";

export const workspaceRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const memberships = await prisma.workspaceMember.findMany({
      where: { userId: ctx.user.id, workspace: { deletedAt: null } },
      include: {
        workspace: {
          include: { _count: { select: { members: true, projects: true } } },
        },
      },
      orderBy: { createdAt: "asc" },
    });
    return memberships.map((m) => ({
      id: m.workspace.id,
      name: m.workspace.name,
      slug: m.workspace.slug,
      imageUrl: m.workspace.imageUrl,
      plan: m.workspace.plan,
      role: m.role,
      memberCount: m.workspace._count.members,
      projectCount: m.workspace._count.projects,
    }));
  }),

  get: protectedProcedure
    .input(z.object({ workspaceId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      const membership = await requireWorkspaceRole(ctx.user.id, input.workspaceId, "VIEWER");
      const workspace = await prisma.workspace.findUniqueOrThrow({
        where: { id: input.workspaceId },
        include: {
          members: { include: { user: true }, orderBy: { createdAt: "asc" } },
          invites: { where: { acceptedAt: null, expiresAt: { gt: new Date() } } },
          subscription: true,
          creditBalance: true,
        },
      });
      return {
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
        plan: workspace.plan,
        planLimits: PLANS[workspace.plan],
        myRole: membership.role,
        creditBalanceMicro: workspace.creditBalance?.balanceMicro ?? 0n,
        subscription: workspace.subscription
          ? {
              status: workspace.subscription.status,
              currentPeriodEnd: workspace.subscription.currentPeriodEnd,
              cancelAtPeriodEnd: workspace.subscription.cancelAtPeriodEnd,
            }
          : null,
        members: workspace.members.map((m) => ({
          userId: m.userId,
          role: m.role,
          name: m.user.name,
          email: m.user.email,
          imageUrl: m.user.imageUrl,
          joinedAt: m.createdAt,
        })),
        pendingInvites: workspace.invites.map((i) => ({
          id: i.id,
          email: i.email,
          role: i.role,
          expiresAt: i.expiresAt,
        })),
      };
    }),

  create: protectedProcedure
    .input(createWorkspaceSchema)
    .mutation(async ({ ctx, input }) => {
      const base = slugify(input.name);
      let slug = base;
      for (let i = 0; ; i++) {
        const taken = await prisma.workspace.findUnique({ where: { slug } });
        if (!taken) break;
        slug = `${base}-${i + 2}`;
      }
      return prisma.workspace.create({
        data: {
          name: input.name,
          slug,
          ownerId: ctx.user.id,
          members: { create: { userId: ctx.user.id, role: "OWNER" } },
          creditBalance: {
            create: {
              balanceMicro: PLANS.FREE.monthlyCreditsMicro,
              ledger: {
                create: {
                  deltaMicro: PLANS.FREE.monthlyCreditsMicro,
                  reason: "grant",
                  ref: "workspace-create",
                },
              },
            },
          },
        },
      });
    }),

  rename: protectedProcedure
    .input(z.object({ workspaceId: cuidSchema, name: z.string().trim().min(2).max(50) }))
    .mutation(async ({ ctx, input }) => {
      await requireWorkspaceRole(ctx.user.id, input.workspaceId, "ADMIN");
      return prisma.workspace.update({
        where: { id: input.workspaceId },
        data: { name: input.name },
      });
    }),

  invite: protectedProcedure
    .input(inviteMemberSchema)
    .mutation(async ({ ctx, input }) => {
      await requireWorkspaceRole(ctx.user.id, input.workspaceId, "ADMIN");
      const workspace = await prisma.workspace.findUniqueOrThrow({
        where: { id: input.workspaceId },
        include: { _count: { select: { members: true } } },
      });
      const limits = PLANS[workspace.plan];
      if (workspace._count.members >= limits.maxWorkspaceMembers) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `Plan limit reached: ${limits.maxWorkspaceMembers} members. Upgrade to invite more.`,
        });
      }

      const existingUser = await prisma.user.findUnique({ where: { email: input.email } });
      if (existingUser) {
        const existingMember = await prisma.workspaceMember.findUnique({
          where: {
            workspaceId_userId: { workspaceId: input.workspaceId, userId: existingUser.id },
          },
        });
        if (existingMember) {
          throw new TRPCError({ code: "CONFLICT", message: "Already a member" });
        }
      }

      const invite = await prisma.workspaceInvite.upsert({
        where: {
          workspaceId_email: { workspaceId: input.workspaceId, email: input.email },
        },
        create: {
          workspaceId: input.workspaceId,
          email: input.email,
          role: input.role,
          senderId: ctx.user.id,
          expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        },
        update: {
          role: input.role,
          expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
          acceptedAt: null,
        },
      });

      if (existingUser) {
        await prisma.notification.create({
          data: {
            userId: existingUser.id,
            kind: "invite",
            title: `You've been invited to ${workspace.name}`,
            href: `/invites/${invite.token}`,
          },
        });
      }
      return { inviteId: invite.id, token: invite.token };
    }),

  acceptInvite: protectedProcedure
    .input(z.object({ token: z.string().min(10).max(64) }))
    .mutation(async ({ ctx, input }) => {
      const invite = await prisma.workspaceInvite.findUnique({
        where: { token: input.token },
        include: { workspace: true },
      });
      if (!invite || invite.acceptedAt || invite.expiresAt < new Date()) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Invite is invalid or expired" });
      }
      if (invite.email.toLowerCase() !== ctx.user.email.toLowerCase()) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "This invite was sent to a different email address",
        });
      }
      await prisma.$transaction([
        prisma.workspaceMember.upsert({
          where: {
            workspaceId_userId: { workspaceId: invite.workspaceId, userId: ctx.user.id },
          },
          create: {
            workspaceId: invite.workspaceId,
            userId: ctx.user.id,
            role: invite.role,
          },
          update: {},
        }),
        prisma.workspaceInvite.update({
          where: { id: invite.id },
          data: { acceptedAt: new Date() },
        }),
      ]);
      return { workspaceId: invite.workspaceId, name: invite.workspace.name };
    }),

  updateMemberRole: protectedProcedure
    .input(
      z.object({
        workspaceId: cuidSchema,
        userId: cuidSchema,
        role: z.enum(["ADMIN", "MEMBER", "VIEWER"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireWorkspaceRole(ctx.user.id, input.workspaceId, "ADMIN");
      const target = await prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: input.workspaceId, userId: input.userId } },
      });
      if (!target) throw new TRPCError({ code: "NOT_FOUND" });
      if (target.role === "OWNER") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Cannot change the owner's role" });
      }
      return prisma.workspaceMember.update({
        where: { workspaceId_userId: { workspaceId: input.workspaceId, userId: input.userId } },
        data: { role: input.role },
      });
    }),

  removeMember: protectedProcedure
    .input(z.object({ workspaceId: cuidSchema, userId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      const isSelf = input.userId === ctx.user.id;
      if (!isSelf) {
        await requireWorkspaceRole(ctx.user.id, input.workspaceId, "ADMIN");
      }
      const target = await prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId: input.workspaceId, userId: input.userId } },
      });
      if (!target) throw new TRPCError({ code: "NOT_FOUND" });
      if (target.role === "OWNER") {
        throw new TRPCError({ code: "FORBIDDEN", message: "The owner cannot be removed" });
      }
      await prisma.workspaceMember.delete({
        where: { workspaceId_userId: { workspaceId: input.workspaceId, userId: input.userId } },
      });
      return { ok: true };
    }),
});
