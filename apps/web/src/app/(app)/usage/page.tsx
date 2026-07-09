"use client";

import { BarChart3, Cpu, Coins, Activity } from "lucide-react";
import { formatMicroUsd } from "@livestudio/shared/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { useActiveWorkspace } from "@/hooks/use-workspace";
import { trpc } from "@/lib/trpc";

export default function UsagePage() {
  const { activeWorkspaceId } = useActiveWorkspace();
  const usage = trpc.usage.daily.useQuery(
    { workspaceId: activeWorkspaceId!, days: 30 },
    { enabled: !!activeWorkspaceId },
  );
  const billing = trpc.billing.overview.useQuery(
    { workspaceId: activeWorkspaceId! },
    { enabled: !!activeWorkspaceId },
  );

  const maxDaily = Math.max(
    1,
    ...(usage.data?.daily.map((d) => d.inputTokens + d.outputTokens) ?? [1]),
  );

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight">Usage</h1>
        <p className="mt-1 text-sm text-muted-foreground">Token consumption and AI cost this month.</p>
      </div>

      <div className="mb-8 grid gap-4 sm:grid-cols-3">
        <StatCard
          icon={Coins}
          label="Credits remaining"
          value={
            billing.data
              ? formatMicroUsd(billing.data.creditBalanceMicro / 100n)
              : "…"
          }
          hint="1 credit ≈ $0.01 of AI usage"
        />
        <StatCard
          icon={Cpu}
          label="Tokens this month"
          value={
            billing.data
              ? (
                  billing.data.monthUsage.inputTokens + billing.data.monthUsage.outputTokens
                ).toLocaleString()
              : "…"
          }
        />
        <StatCard
          icon={Activity}
          label="AI operations"
          value={billing.data ? billing.data.monthUsage.operations.toLocaleString() : "…"}
        />
      </div>

      <div className="rounded-xl border border-border bg-card p-5">
        <div className="mb-4 flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-muted-foreground" />
          <h2 className="font-semibold">Daily tokens (30 days)</h2>
        </div>
        {usage.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <div className="flex h-40 items-end gap-1">
            {usage.data?.daily.map((d) => {
              const total = d.inputTokens + d.outputTokens;
              const height = (total / maxDaily) * 100;
              return (
                <div
                  key={d.date}
                  className="group relative flex-1 rounded-t bg-primary/70 transition-colors hover:bg-primary"
                  style={{ height: `${Math.max(2, height)}%` }}
                  title={`${d.date}: ${total.toLocaleString()} tokens`}
                />
              );
            })}
            {(!usage.data || usage.data.daily.length === 0) && (
              <p className="w-full text-center text-sm text-muted-foreground">No usage yet</p>
            )}
          </div>
        )}
      </div>

      {usage.data && usage.data.byModel.length > 0 && (
        <div className="mt-6 rounded-xl border border-border bg-card p-5">
          <h2 className="mb-4 font-semibold">Cost by model</h2>
          <div className="space-y-2">
            {usage.data.byModel.map((m) => (
              <div key={m.modelId} className="flex items-center justify-between text-sm">
                <span className="font-mono text-xs">{m.modelId}</span>
                <div className="flex items-center gap-3">
                  <span className="text-muted-foreground">{m.count} calls</span>
                  <span className="font-medium">{formatMicroUsd(m.costMicroUsd)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: typeof Coins;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="h-4 w-4" />
      </div>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}
