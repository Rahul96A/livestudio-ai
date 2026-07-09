import { initTRPC, TRPCError } from "@trpc/server";
import { auth } from "@clerk/nextjs/server";
import superjson from "superjson";
import { ZodError, z } from "zod";
import { prisma, type User } from "@livestudio/db";
import { isAppError, type AppErrorCode } from "@livestudio/shared/errors";
import { checkRateLimit, RATE_LIMITS } from "./rate-limit";
import { ensureUserFromClerk } from "./services/user";

/**
 * tRPC core: context creation, error normalization, and the procedure
 * hierarchy (public → protected → workspace/project/admin scoped).
 */

export interface TrpcContext {
  user: User | null;
  clerkUserId: string | null;
  requestIp: string;
}

export async function createTrpcContext(opts: { headers: Headers }): Promise<TrpcContext> {
  const { userId: clerkUserId } = await auth();
  const requestIp =
    opts.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    opts.headers.get("x-real-ip") ??
    "unknown";

  let user: User | null = null;
  if (clerkUserId) {
    user = await ensureUserFromClerk(clerkUserId);
  }

  return { user, clerkUserId, requestIp };
}

function appErrorToTrpcCode(code: AppErrorCode): TRPCError["code"] {
  switch (code) {
    case "UNAUTHORIZED":
      return "UNAUTHORIZED";
    case "FORBIDDEN":
      return "FORBIDDEN";
    case "NOT_FOUND":
      return "NOT_FOUND";
    case "CONFLICT":
      return "CONFLICT";
    case "VALIDATION":
      return "BAD_REQUEST";
    case "RATE_LIMITED":
      return "TOO_MANY_REQUESTS";
    case "QUOTA_EXCEEDED":
    case "PAYMENT_REQUIRED":
      return "FORBIDDEN";
    default:
      return "INTERNAL_SERVER_ERROR";
  }
}

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError:
          error.cause instanceof ZodError ? error.cause.flatten() : null,
        appCode: isAppError(error.cause) ? error.cause.code : null,
      },
    };
  },
});

/** Map AppError thrown inside procedures to proper TRPC errors. */
const errorMapper = t.middleware(async ({ next }) => {
  const result = await next();
  if (!result.ok && isAppError(result.error.cause)) {
    const appErr = result.error.cause;
    throw new TRPCError({
      code: appErrorToTrpcCode(appErr.code),
      message: appErr.message,
      cause: appErr,
    });
  }
  return result;
});

export const router = t.router;
export const publicProcedure = t.procedure.use(errorMapper);

export const protectedProcedure = publicProcedure.use(async ({ ctx, next }) => {
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
  await checkRateLimit(RATE_LIMITS.api, ctx.user.id);
  return next({ ctx: { ...ctx, user: ctx.user } });
});

export const adminProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  if (ctx.user.role !== "ADMIN" && ctx.user.role !== "SUPERADMIN") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Admin access required" });
  }
  return next({ ctx });
});

// ------------------------------------------------------------
// Authorization helpers used by routers
// ------------------------------------------------------------

export type WorkspaceAccess = "VIEWER" | "MEMBER" | "ADMIN" | "OWNER";

const ROLE_ORDER: Record<WorkspaceAccess, number> = {
  VIEWER: 0,
  MEMBER: 1,
  ADMIN: 2,
  OWNER: 3,
};

export async function requireWorkspaceRole(
  userId: string,
  workspaceId: string,
  minimum: WorkspaceAccess,
) {
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    include: { workspace: true },
  });
  if (!membership || membership.workspace.deletedAt) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Workspace not found" });
  }
  if (ROLE_ORDER[membership.role] < ROLE_ORDER[minimum]) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `Requires ${minimum.toLowerCase()} access to this workspace`,
    });
  }
  return membership;
}

export async function requireProjectAccess(
  userId: string,
  projectId: string,
  minimum: WorkspaceAccess = "VIEWER",
) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, deletedAt: null },
    include: {
      workspace: { include: { members: { where: { userId } } } },
      collaborators: { where: { userId } },
    },
  });
  if (!project) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" });
  }

  const memberRole = project.workspace.members[0]?.role;
  const collabRole = project.collaborators[0]?.role;
  const isCreator = project.creatorId === userId;

  const effective: WorkspaceAccess | null = isCreator
    ? "OWNER"
    : memberRole ?? collabRole ?? (project.visibility === "PUBLIC" ? "VIEWER" : null);

  if (effective === null || ROLE_ORDER[effective] < ROLE_ORDER[minimum]) {
    throw new TRPCError({ code: "FORBIDDEN", message: "No access to this project" });
  }

  return { project, role: effective };
}

export const projectIdInput = z.object({ projectId: z.string().min(10).max(40) });
