import { TRPCError } from "@trpc/server";
import Stripe from "stripe";
import { z } from "zod";
import { prisma } from "@livestudio/db";
import { cuidSchema } from "@livestudio/shared/schemas";
import { PLANS } from "@livestudio/shared/plans";
import { protectedProcedure, requireWorkspaceRole, router } from "../trpc";
import { serverEnv } from "@/env";

let stripeClient: Stripe | null = null;
export function getStripe(): Stripe {
  const key = serverEnv().STRIPE_SECRET_KEY;
  if (!key) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Billing is not configured on this deployment",
    });
  }
  if (!stripeClient) {
    stripeClient = new Stripe(key, { apiVersion: "2025-02-24.acacia" });
  }
  return stripeClient;
}

const PRICE_ENV: Record<string, string | undefined> = {
  "PRO:monthly": process.env.STRIPE_PRICE_PRO_MONTHLY,
  "PRO:yearly": process.env.STRIPE_PRICE_PRO_YEARLY,
  "TEAM:monthly": process.env.STRIPE_PRICE_TEAM_MONTHLY,
  "TEAM:yearly": process.env.STRIPE_PRICE_TEAM_YEARLY,
};

export const billingRouter = router({
  overview: protectedProcedure
    .input(z.object({ workspaceId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireWorkspaceRole(ctx.user.id, input.workspaceId, "VIEWER");
      const workspace = await prisma.workspace.findUniqueOrThrow({
        where: { id: input.workspaceId },
        include: { subscription: true, creditBalance: true },
      });

      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      const usageAgg = await prisma.usageRecord.aggregate({
        where: { workspaceId: input.workspaceId, createdAt: { gte: monthStart } },
        _sum: { inputTokens: true, outputTokens: true, costMicroUsd: true },
        _count: true,
      });

      return {
        plan: workspace.plan,
        planLimits: PLANS[workspace.plan],
        creditBalanceMicro: workspace.creditBalance?.balanceMicro ?? 0n,
        subscription: workspace.subscription
          ? {
              status: workspace.subscription.status,
              currentPeriodEnd: workspace.subscription.currentPeriodEnd,
              cancelAtPeriodEnd: workspace.subscription.cancelAtPeriodEnd,
              plan: workspace.subscription.plan,
            }
          : null,
        monthUsage: {
          inputTokens: usageAgg._sum.inputTokens ?? 0,
          outputTokens: usageAgg._sum.outputTokens ?? 0,
          costMicroUsd: usageAgg._sum.costMicroUsd ?? 0n,
          operations: usageAgg._count,
        },
      };
    }),

  invoices: protectedProcedure
    .input(z.object({ workspaceId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireWorkspaceRole(ctx.user.id, input.workspaceId, "ADMIN");
      return prisma.invoice.findMany({
        where: { workspaceId: input.workspaceId },
        orderBy: { createdAt: "desc" },
        take: 24,
      });
    }),

  createCheckoutSession: protectedProcedure
    .input(
      z.object({
        workspaceId: cuidSchema,
        plan: z.enum(["PRO", "TEAM"]),
        interval: z.enum(["monthly", "yearly"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireWorkspaceRole(ctx.user.id, input.workspaceId, "ADMIN");
      const stripe = getStripe();
      const workspace = await prisma.workspace.findUniqueOrThrow({
        where: { id: input.workspaceId },
      });

      const priceId = PRICE_ENV[`${input.plan}:${input.interval}`];
      if (!priceId) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `Stripe price for ${input.plan} ${input.interval} is not configured`,
        });
      }

      let customerId = workspace.stripeCustomerId;
      if (!customerId) {
        const customer = await stripe.customers.create({
          email: ctx.user.email,
          name: workspace.name,
          metadata: { workspaceId: workspace.id },
        });
        customerId = customer.id;
        await prisma.workspace.update({
          where: { id: workspace.id },
          data: { stripeCustomerId: customerId },
        });
      }

      const appUrl = serverEnv().NEXT_PUBLIC_APP_URL;
      const session = await stripe.checkout.sessions.create({
        customer: customerId,
        mode: "subscription",
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: `${appUrl}/settings/billing?status=success`,
        cancel_url: `${appUrl}/settings/billing?status=cancelled`,
        subscription_data: {
          metadata: { workspaceId: workspace.id, plan: input.plan },
        },
        allow_promotion_codes: true,
      });

      if (!session.url) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Stripe session failed" });
      }
      return { url: session.url };
    }),

  createPortalSession: protectedProcedure
    .input(z.object({ workspaceId: cuidSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireWorkspaceRole(ctx.user.id, input.workspaceId, "ADMIN");
      const stripe = getStripe();
      const workspace = await prisma.workspace.findUniqueOrThrow({
        where: { id: input.workspaceId },
      });
      if (!workspace.stripeCustomerId) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "No billing account yet" });
      }
      const session = await stripe.billingPortal.sessions.create({
        customer: workspace.stripeCustomerId,
        return_url: `${serverEnv().NEXT_PUBLIC_APP_URL}/settings/billing`,
      });
      return { url: session.url };
    }),

  creditLedger: protectedProcedure
    .input(z.object({ workspaceId: cuidSchema }))
    .query(async ({ ctx, input }) => {
      await requireWorkspaceRole(ctx.user.id, input.workspaceId, "ADMIN");
      const balance = await prisma.creditBalance.findUnique({
        where: { workspaceId: input.workspaceId },
        include: { ledger: { orderBy: { createdAt: "desc" }, take: 100 } },
      });
      return {
        balanceMicro: balance?.balanceMicro ?? 0n,
        ledger: balance?.ledger ?? [],
      };
    }),
});
