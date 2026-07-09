"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ExternalLink, Loader2, Rocket, CheckCircle2, XCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn, formatRelativeTime } from "@/lib/utils";
import { trpc } from "@/lib/trpc";

const providers = [
  { id: "VERCEL", label: "Vercel", emoji: "▲" },
  { id: "NETLIFY", label: "Netlify", emoji: "◆" },
  { id: "CLOUDFLARE", label: "Cloudflare", emoji: "☁️" },
  { id: "RAILWAY", label: "Railway", emoji: "🚂" },
  { id: "DOCKER", label: "Docker", emoji: "🐳" },
] as const;

const statusColor: Record<string, string> = {
  READY: "text-emerald-500",
  FAILED: "text-destructive",
  BUILDING: "text-amber-500",
  DEPLOYING: "text-amber-500",
  QUEUED: "text-muted-foreground",
};

export function DeployDialog({
  projectId,
  open,
  onOpenChange,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [selected, setSelected] = useState<(typeof providers)[number]["id"]>("VERCEL");
  const utils = trpc.useUtils();

  const deployments = trpc.deploy.list.useQuery(
    { projectId },
    { enabled: open, refetchInterval: open ? 4_000 : false },
  );

  const create = trpc.deploy.create.useMutation({
    onSuccess: () => {
      toast.success("Deployment started");
      void utils.deploy.list.invalidate({ projectId });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Rocket className="h-5 w-5" /> Deploy project
          </DialogTitle>
          <DialogDescription>
            Ship your project to a hosting provider. Configure provider tokens in server env.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-5 gap-2">
          {providers.map((p) => (
            <button
              key={p.id}
              onClick={() => setSelected(p.id)}
              className={cn(
                "flex flex-col items-center gap-1 rounded-lg border p-3 text-center transition-colors",
                selected === p.id ? "border-primary bg-primary/5" : "border-border hover:border-primary/40",
              )}
            >
              <span className="text-xl">{p.emoji}</span>
              <span className="text-[11px] font-medium">{p.label}</span>
            </button>
          ))}
        </div>

        <Button
          className="w-full gap-2"
          onClick={() => create.mutate({ projectId, provider: selected })}
          disabled={create.isPending}
        >
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
          Deploy to {providers.find((p) => p.id === selected)?.label}
        </Button>

        {deployments.data && deployments.data.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Recent deployments</p>
            <div className="max-h-56 space-y-1 overflow-y-auto scrollbar-thin">
              {deployments.data.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-[13px]"
                >
                  {d.status === "READY" ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  ) : d.status === "FAILED" ? (
                    <XCircle className="h-4 w-4 text-destructive" />
                  ) : (
                    <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
                  )}
                  <span className="font-medium">{d.provider}</span>
                  <Badge variant="outline" className={cn("text-[9px]", statusColor[d.status])}>
                    {d.status}
                  </Badge>
                  <span className="ml-auto text-[10px] text-muted-foreground">
                    {formatRelativeTime(d.createdAt)}
                  </span>
                  {d.url && (
                    <a href={d.url} target="_blank" rel="noopener noreferrer" className="text-primary">
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
