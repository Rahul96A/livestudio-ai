"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Check, Loader2, CreditCard, Coins } from "lucide-react";
import { PLANS } from "@livestudio/shared/plans";
import { formatMicroUsd } from "@livestudio/shared/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useActiveWorkspace } from "@/hooks/use-workspace";
import { trpc } from "@/lib/trpc";

export default function BillingPage() {
  const { activeWorkspaceId } = useActiveWorkspace();
  const [interval, setInterval] = useState<"monthly" | "yearly">("monthly");

  const overview = trpc.billing.overview.useQuery(
    { workspaceId: activeWorkspaceId! },
    { enabled: !!activeWorkspaceId },
  );
  const invoices = trpc.billing.invoices.useQuery(
    { workspaceId: activeWorkspaceId! },
    { enabled: !!activeWorkspaceId },
  );

  const checkout = trpc.billing.createCheckoutSession.useMutation({
    onSuccess: (r) => {
      window.location.href = r.url;
    },
    onError: (e) => toast.error(e.message),
  });
  const portal = trpc.billing.createPortalSession.useMutation({
    onSuccess: (r) => {
      window.location.href = r.url;
    },
    onError: (e) => toast.error(e.message),
  });

  const currentPlan = overview.data?.plan ?? "FREE";
  const plans = (["FREE", "PRO", "TEAM"] as const).map((id) => PLANS[id]);

  return (
    <div className="mx-auto max-w-4xl px-6 py-8">
      <h1 className="mb-2 text-2xl font-bold tracking-tight">Billing</h1>
      <p className="mb-6 text-sm text-muted-foreground">
        Manage your subscription, credits, and invoices.
      </p>

      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="mb-2 flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm text-muted-foreground">Current plan</span>
          </div>
          <p className="text-2xl font-bold">{currentPlan}</p>
          {overview.data?.subscription && (
            <p className="mt-1 text-xs text-muted-foreground">
              Renews {new Date(overview.data.subscription.currentPeriodEnd).toLocaleDateString()}
            </p>
          )}
          {currentPlan !== "FREE" && (
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => portal.mutate({ workspaceId: activeWorkspaceId! })}
              disabled={portal.isPending}
            >
              Manage subscription
            </Button>
          )}
        </div>
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="mb-2 flex items-center gap-2">
            <Coins className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm text-muted-foreground">AI credits</span>
          </div>
          <p className="text-2xl font-bold">
            {overview.data ? formatMicroUsd(overview.data.creditBalanceMicro / 100n) : "…"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Resets monthly with your plan</p>
        </div>
      </div>

      <div className="mb-4 flex items-center justify-center gap-2">
        <button
          onClick={() => setInterval("monthly")}
          className={cn(
            "rounded-md px-3 py-1 text-sm",
            interval === "monthly" ? "bg-primary text-primary-foreground" : "text-muted-foreground",
          )}
        >
          Monthly
        </button>
        <button
          onClick={() => setInterval("yearly")}
          className={cn(
            "rounded-md px-3 py-1 text-sm",
            interval === "yearly" ? "bg-primary text-primary-foreground" : "text-muted-foreground",
          )}
        >
          Yearly <Badge variant="success" className="ml-1 text-[9px]">-20%</Badge>
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {plans.map((plan) => {
          const price = interval === "monthly" ? plan.priceMonthlyUsd : Math.round(plan.priceYearlyUsd / 12);
          const isCurrent = plan.id === currentPlan;
          return (
            <div
              key={plan.id}
              className={cn(
                "flex flex-col rounded-xl border p-5",
                plan.id === "PRO" ? "border-primary shadow-lg" : "border-border",
              )}
            >
              {plan.id === "PRO" && (
                <Badge className="mb-2 w-fit">Most popular</Badge>
              )}
              <h3 className="text-lg font-semibold">{plan.label}</h3>
              <p className="mt-1 text-3xl font-bold">
                ${price}
                <span className="text-sm font-normal text-muted-foreground">/mo</span>
              </p>
              <ul className="mt-4 flex-1 space-y-2 text-sm">
                <Feature>{plan.maxProjects === Number.MAX_SAFE_INTEGER ? "Unlimited" : plan.maxProjects} projects</Feature>
                <Feature>{Number(plan.monthlyCreditsMicro / 1_000_000n).toLocaleString()} monthly credits</Feature>
                <Feature>{plan.concurrentSandboxes} concurrent sandboxes</Feature>
                {plan.premiumModels && <Feature>Premium AI models</Feature>}
                {plan.customDomains && <Feature>Custom domains</Feature>}
                {plan.prioritySupport && <Feature>Priority support</Feature>}
              </ul>
              <Button
                className="mt-5"
                variant={plan.id === "PRO" ? "default" : "outline"}
                disabled={isCurrent || plan.id === "FREE" || checkout.isPending}
                onClick={() =>
                  checkout.mutate({
                    workspaceId: activeWorkspaceId!,
                    plan: plan.id as "PRO" | "TEAM",
                    interval,
                  })
                }
              >
                {checkout.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                {isCurrent ? "Current plan" : plan.id === "FREE" ? "Free forever" : "Upgrade"}
              </Button>
            </div>
          );
        })}
      </div>

      {invoices.data && invoices.data.length > 0 && (
        <div className="mt-8">
          <h2 className="mb-3 font-semibold">Invoices</h2>
          <div className="divide-y divide-border rounded-xl border border-border">
            {invoices.data.map((inv) => (
              <div key={inv.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <span>{new Date(inv.periodStart).toLocaleDateString()}</span>
                <div className="flex items-center gap-3">
                  <Badge variant={inv.status === "paid" ? "success" : "secondary"} className="text-[10px]">
                    {inv.status}
                  </Badge>
                  <span className="font-medium">
                    ${(inv.amountPaidCents / 100).toFixed(2)}
                  </span>
                  {inv.hostedInvoiceUrl && (
                    <a href={inv.hostedInvoiceUrl} target="_blank" rel="noopener noreferrer" className="text-primary">
                      View
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Feature({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <Check className="h-4 w-4 shrink-0 text-emerald-500" />
      {children}
    </li>
  );
}
