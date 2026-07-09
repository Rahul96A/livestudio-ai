"use client";

import { Users, FolderGit2, DollarSign, Cpu, Server, Activity } from "lucide-react";
import { formatMicroUsd } from "@livestudio/shared/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { trpc } from "@/lib/trpc";

export default function AdminPage() {
  const overview = trpc.admin.overview.useQuery();
  const users = trpc.admin.users.useQuery({ limit: 25 });
  const logs = trpc.admin.auditLogs.useQuery({ limit: 30 });

  const stats = [
    { icon: Users, label: "Users", value: overview.data?.users },
    { icon: FolderGit2, label: "Projects", value: overview.data?.projects },
    {
      icon: DollarSign,
      label: "Revenue (mo)",
      value: overview.data ? `$${(overview.data.revenueCents / 100).toFixed(0)}` : undefined,
    },
    { icon: Activity, label: "Agent runs (mo)", value: overview.data?.runsThisMonth },
    {
      icon: Cpu,
      label: "AI cost (mo)",
      value: overview.data ? formatMicroUsd(overview.data.aiCostMicroUsd) : undefined,
    },
    { icon: Server, label: "Active sandboxes", value: overview.data?.activeSandboxes },
  ];

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <h1 className="mb-6 text-2xl font-bold tracking-tight">Admin</h1>

      <div className="mb-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl border border-border bg-card p-4">
            <s.icon className="mb-2 h-4 w-4 text-muted-foreground" />
            <p className="text-xs text-muted-foreground">{s.label}</p>
            {s.value === undefined ? (
              <Skeleton className="mt-1 h-7 w-16" />
            ) : (
              <p className="mt-1 text-xl font-bold">{s.value.toLocaleString?.() ?? s.value}</p>
            )}
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-border bg-card">
          <div className="border-b border-border px-5 py-3">
            <h2 className="font-semibold">Recent users</h2>
          </div>
          <div className="divide-y divide-border">
            {users.data?.items.map((u) => (
              <div key={u.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                <div className="flex-1 truncate">
                  <p className="truncate font-medium">{u.name ?? u.email}</p>
                  <p className="truncate text-xs text-muted-foreground">{u.email}</p>
                </div>
                <Badge variant={u.role === "USER" ? "secondary" : "default"} className="text-[10px]">
                  {u.role}
                </Badge>
                <span className="text-xs text-muted-foreground">{u._count.projects}p</span>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-border bg-card">
          <div className="border-b border-border px-5 py-3">
            <h2 className="font-semibold">Audit log</h2>
          </div>
          <div className="max-h-96 divide-y divide-border overflow-y-auto scrollbar-thin">
            {logs.data?.items.map((log) => (
              <div key={log.id} className="px-5 py-2.5 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs">{log.action}</span>
                  <span className="text-[10px] text-muted-foreground">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
                {log.user && (
                  <p className="text-xs text-muted-foreground">{log.user.email}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
