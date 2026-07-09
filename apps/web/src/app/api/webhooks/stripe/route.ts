import Stripe from "stripe";
import { prisma } from "@livestudio/db";
import { grantMonthlyCredits } from "@/server/services/credits";
import type { Plan } from "@livestudio/db";

export const runtime = "nodejs";

/**
 * Stripe webhook: subscription lifecycle, invoices, and monthly credit
 * grants. Signature-verified; idempotent by construction (upserts).
 */

function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY not configured");
  return new Stripe(key, { apiVersion: "2025-02-24.acacia" });
}

function planFromMetadata(meta: Stripe.Metadata | null): Plan {
  const plan = meta?.plan;
  return plan === "TEAM" ? "TEAM" : "PRO";
}

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: "Webhook not configured" }, { status: 503 });

  const signature = req.headers.get("stripe-signature");
  if (!signature) return Response.json({ error: "Missing signature" }, { status: 400 });

  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(body, signature, secret);
  } catch {
    return Response.json({ error: "Invalid signature" }, { status: 400 });
  }

  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated": {
      const sub = event.data.object;
      const workspaceId = sub.metadata.workspaceId;
      if (!workspaceId) break;
      const plan = planFromMetadata(sub.metadata);
      const isActive = sub.status === "active" || sub.status === "trialing";

      await prisma.$transaction([
        prisma.subscription.upsert({
          where: { stripeSubscriptionId: sub.id },
          create: {
            workspaceId,
            stripeSubscriptionId: sub.id,
            stripePriceId: sub.items.data[0]?.price.id ?? "",
            plan,
            status: sub.status,
            currentPeriodStart: new Date(sub.current_period_start * 1000),
            currentPeriodEnd: new Date(sub.current_period_end * 1000),
            cancelAtPeriodEnd: sub.cancel_at_period_end,
          },
          update: {
            stripePriceId: sub.items.data[0]?.price.id ?? "",
            plan,
            status: sub.status,
            currentPeriodStart: new Date(sub.current_period_start * 1000),
            currentPeriodEnd: new Date(sub.current_period_end * 1000),
            cancelAtPeriodEnd: sub.cancel_at_period_end,
          },
        }),
        prisma.workspace.update({
          where: { id: workspaceId },
          data: { plan: isActive ? plan : "FREE" },
        }),
      ]);

      if (event.type === "customer.subscription.created" && isActive) {
        await grantMonthlyCredits(workspaceId);
      }
      break;
    }

    case "customer.subscription.deleted": {
      const sub = event.data.object;
      const workspaceId = sub.metadata.workspaceId;
      await prisma.subscription.deleteMany({ where: { stripeSubscriptionId: sub.id } });
      if (workspaceId) {
        await prisma.workspace.update({
          where: { id: workspaceId },
          data: { plan: "FREE" },
        });
      }
      break;
    }

    case "invoice.paid": {
      const invoice = event.data.object;
      const customerId =
        typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
      if (!customerId) break;
      const workspace = await prisma.workspace.findUnique({
        where: { stripeCustomerId: customerId },
      });
      if (!workspace) break;

      await prisma.invoice.upsert({
        where: { stripeInvoiceId: invoice.id },
        create: {
          workspaceId: workspace.id,
          stripeInvoiceId: invoice.id,
          amountDueCents: invoice.amount_due,
          amountPaidCents: invoice.amount_paid,
          currency: invoice.currency,
          status: invoice.status ?? "paid",
          hostedInvoiceUrl: invoice.hosted_invoice_url,
          pdfUrl: invoice.invoice_pdf,
          periodStart: new Date(invoice.period_start * 1000),
          periodEnd: new Date(invoice.period_end * 1000),
        },
        update: {
          amountPaidCents: invoice.amount_paid,
          status: invoice.status ?? "paid",
        },
      });

      // Renewal payment → fresh monthly credit grant
      if (invoice.billing_reason === "subscription_cycle") {
        await grantMonthlyCredits(workspace.id);
      }
      break;
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object;
      const customerId =
        typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
      if (!customerId) break;
      const workspace = await prisma.workspace.findUnique({
        where: { stripeCustomerId: customerId },
        include: { owner: true },
      });
      if (workspace) {
        await prisma.notification.create({
          data: {
            userId: workspace.ownerId,
            kind: "billing",
            title: "Payment failed",
            body: "Your latest invoice payment failed. Update your payment method to keep your plan.",
            href: "/settings/billing",
          },
        });
      }
      break;
    }
  }

  return Response.json({ received: true });
}
