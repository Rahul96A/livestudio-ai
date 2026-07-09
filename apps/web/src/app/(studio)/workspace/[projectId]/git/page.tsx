"use client";

import { use, useState } from "react";
import Link from "next/link";
import { ArrowLeft, GitCommit, GitBranch, Upload, Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";

export default function GitPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  const [message, setMessage] = useState("");
  const [branchName, setBranchName] = useState("");
  const utils = trpc.useUtils();

  const status = trpc.git.status.useQuery({ projectId });
  const log = trpc.git.log.useQuery({ projectId, limit: 20 });
  const branches = trpc.git.branches.useQuery({ projectId });
  const repoInfo = trpc.git.repoInfo.useQuery({ projectId });

  const refetchAll = () => {
    void status.refetch();
    void log.refetch();
    void branches.refetch();
  };

  const init = trpc.git.init.useMutation({
    onSuccess: () => {
      toast.success("Repository initialized");
      refetchAll();
    },
    onError: (e) => toast.error(e.message),
  });
  const commit = trpc.git.commit.useMutation({
    onSuccess: (r) => {
      r.isError ? toast.error(r.output) : toast.success("Committed");
      setMessage("");
      refetchAll();
    },
  });
  const createBranch = trpc.git.createBranch.useMutation({
    onSuccess: () => {
      toast.success("Branch created");
      setBranchName("");
      refetchAll();
    },
    onError: (e) => toast.error(e.message),
  });
  const push = trpc.git.push.useMutation({
    onSuccess: (r) => (r.isError ? toast.error(r.output) : toast.success("Pushed")),
  });
  const pull = trpc.git.pull.useMutation({
    onSuccess: (r) => {
      r.isError ? toast.error(r.output) : toast.success("Pulled");
      void utils.file.tree.invalidate({ projectId });
    },
  });

  return (
    <div className="flex h-screen flex-col">
      <header className="flex h-12 items-center gap-2 border-b border-border px-3">
        <Link href={`/workspace/${projectId}`}>
          <Button variant="ghost" size="iconSm">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <GitBranch className="h-4 w-4" />
        <span className="text-sm font-medium">Git</span>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={() => pull.mutate({ projectId })} disabled={pull.isPending} className="gap-1.5">
            <Download className="h-3.5 w-3.5" /> Pull
          </Button>
          <Button size="sm" onClick={() => push.mutate({ projectId })} disabled={push.isPending} className="gap-1.5">
            <Upload className="h-3.5 w-3.5" /> Push
          </Button>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-4xl flex-1 gap-6 overflow-y-auto p-6 lg:grid-cols-2">
        <div className="space-y-6">
          <section className="rounded-xl border border-border bg-card p-5">
            <h2 className="mb-3 flex items-center gap-2 font-semibold">
              <GitCommit className="h-4 w-4" /> Commit changes
            </h2>
            <pre className="mb-3 max-h-32 overflow-auto rounded-lg bg-muted p-2 font-mono text-[11px]">
              {status.data?.output ?? "Loading…"}
            </pre>
            <div className="space-y-2">
              <Label>Commit message</Label>
              <Textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Describe your changes…"
                rows={2}
              />
              <div className="flex gap-2">
                <Button
                  className="flex-1"
                  disabled={!message.trim() || commit.isPending}
                  onClick={() => commit.mutate({ projectId, message: message.trim() })}
                >
                  {commit.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                  Commit
                </Button>
                <Button variant="outline" onClick={() => init.mutate({ projectId })} disabled={init.isPending}>
                  Init repo
                </Button>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-border bg-card p-5">
            <h2 className="mb-3 font-semibold">Branches</h2>
            <pre className="mb-3 max-h-32 overflow-auto rounded-lg bg-muted p-2 font-mono text-[11px]">
              {branches.data?.output ?? "…"}
            </pre>
            <div className="flex gap-2">
              <Input
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                placeholder="feature/new-thing"
              />
              <Button
                variant="outline"
                disabled={!branchName.trim() || createBranch.isPending}
                onClick={() => createBranch.mutate({ projectId, branch: branchName.trim() })}
              >
                Create
              </Button>
            </div>
            {repoInfo.data?.remoteUrl && (
              <p className="mt-3 truncate text-xs text-muted-foreground">
                Remote: {repoInfo.data.remoteUrl}
              </p>
            )}
          </section>
        </div>

        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="mb-3 font-semibold">History</h2>
          <pre className="max-h-[500px] overflow-auto rounded-lg bg-muted p-3 font-mono text-[11px] leading-relaxed">
            {log.data?.output ?? "…"}
          </pre>
        </section>
      </div>
    </div>
  );
}
