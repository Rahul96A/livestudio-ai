import { clerkClient } from "@clerk/nextjs/server";
import { prisma, type User } from "@livestudio/db";
import { slugify } from "@livestudio/shared/utils";
import { PLANS } from "@livestudio/shared/plans";

/**
 * User provisioning. Clerk is the identity source; on first request (or
 * via webhook) we materialize a local User plus a personal Workspace with
 * the FREE plan's monthly credit grant.
 */

export async function ensureUserFromClerk(clerkUserId: string): Promise<User | null> {
  const existing = await prisma.user.findUnique({ where: { clerkId: clerkUserId } });
  if (existing) {
    return existing.deletedAt ? null : existing;
  }

  const client = await clerkClient();
  let clerkUser;
  try {
    clerkUser = await client.users.getUser(clerkUserId);
  } catch {
    return null;
  }

  const email =
    clerkUser.primaryEmailAddress?.emailAddress ??
    clerkUser.emailAddresses[0]?.emailAddress;
  if (!email) return null;

  const name =
    [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") || null;

  return createUserWithWorkspace({
    clerkId: clerkUserId,
    email,
    name,
    imageUrl: clerkUser.imageUrl ?? null,
  });
}

export async function createUserWithWorkspace(input: {
  clerkId: string;
  email: string;
  name: string | null;
  imageUrl: string | null;
}): Promise<User> {
  // Race-safe: a concurrent request may have created the user already
  const existing = await prisma.user.findUnique({ where: { clerkId: input.clerkId } });
  if (existing) return existing;

  const baseSlug = slugify(input.name ?? input.email.split("@")[0] ?? "workspace");

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        clerkId: input.clerkId,
        email: input.email,
        name: input.name,
        imageUrl: input.imageUrl,
      },
    });

    // Find a free slug
    let slug = baseSlug;
    for (let i = 0; ; i++) {
      const taken = await tx.workspace.findUnique({ where: { slug } });
      if (!taken) break;
      slug = `${baseSlug}-${i + 2}`;
    }

    const workspace = await tx.workspace.create({
      data: {
        name: input.name ? `${input.name}'s Workspace` : "My Workspace",
        slug,
        ownerId: user.id,
        plan: "FREE",
        members: { create: { userId: user.id, role: "OWNER" } },
      },
    });

    await tx.creditBalance.create({
      data: {
        workspaceId: workspace.id,
        balanceMicro: PLANS.FREE.monthlyCreditsMicro,
        ledger: {
          create: {
            deltaMicro: PLANS.FREE.monthlyCreditsMicro,
            reason: "grant",
            ref: "signup",
          },
        },
      },
    });

    return user;
  });
}

export async function softDeleteUserByClerkId(clerkUserId: string): Promise<void> {
  await prisma.user.updateMany({
    where: { clerkId: clerkUserId },
    data: { deletedAt: new Date() },
  });
}

export async function syncUserFromClerk(input: {
  clerkId: string;
  email: string | null;
  name: string | null;
  imageUrl: string | null;
}): Promise<void> {
  await prisma.user.updateMany({
    where: { clerkId: input.clerkId },
    data: {
      ...(input.email ? { email: input.email } : {}),
      name: input.name,
      imageUrl: input.imageUrl,
    },
  });
}
