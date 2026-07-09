"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  Play,
  Square,
  RotateCw,
  Rocket,
  GitBranch,
  Loader2,
  Circle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { DeployDialog } from "@/components/workspace/deploy-dialog";
import { useWorkspaceUi } from "@/hooks/use-workspace-store";
import type { RealtimeApi } from "@/hooks/use-realtime";
import { trpc } from "@/lib/trpc";

interface ProjectData {
  id: string;
  name: string;
  iconEmoji: string;
  framework: string;
}

export function WorkspaceTopbar({
  project,
  realtime,
}: {
  project: ProjectData;
  realtime: RealtimeApi;
}) {
  const { sandboxStatus, setPreview, setRightPanel } = useWorkspaceUi();
  const [deployOpen, setDeployOpen] = useState(false);
  const utils = trpc.useUtils();

  const startSandbox = trpc.sandbox.startDevServer.useMutation({
    onSuccess: (r) => {
      setPreview(r.previewUrl, "RUNNING");
      setRightPanel("preview");
      toast.success("Dev server started");
    },
    onError: (e) => toast.error(e.message),
  });
  const stopSandbox = trpc.sandbox.stop.useMutation({
    onSuccess: () => {
      setPreview(null, "STOPPED");
      toast.success("Sandbox stopped");
    },
    onError: (e) => toast.error(e.message),
  });
  const restartSandbox = trpc.sandbox.restart.useMutation({
    onSuccess: () => {
      toast.success("Sandbox restarted");
      void utils.sandbox.status.invalidate({ projectId: project.id });
    },
    onError: (e) => toast.error(e.message),
  });

  const isRunning = sandboxStatus === "RUNNING";
  const isBusy =
    startSandbox.isPending || stopSandbox.isPending || restartSandbox.isPending;

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
      <Link href="/dashboard">
        <Button variant="ghost" size="iconSm" aria-label="Back">
          <ArrowLeft className="h-4 w-4" />
        </Button>
      </Link>
      <span className="text-lg">{project.iconEmoji}</span>
      <span className="max-w-48 truncate text-sm font-medium">{project.name}</span>
      <Badge variant="secondary" className="text-[10px]">
        {project.framework}
      </Badge>

      <div className="ml-2 flex items-center gap-1">
        {isRunning ? (
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="iconSm"
                  onClick={() => restartSandbox.mutate({ projectId: project.id })}
                  disabled={isBusy}
                >
                  {restartSandbox.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RotateCw className="h-4 w-4" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>Restart sandbox</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="iconSm"
                  onClick={() => stopSandbox.mutate({ projectId: project.id })}
                  disabled={isBusy}
                >
                  <Square className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Stop</TooltipContent>
            </Tooltip>
          </>
        ) : (
          <Button
            variant="default"
            size="sm"
            className="h-7 gap-1.5"
            onClick={() => startSandbox.mutate({ projectId: project.id })}
            disabled={isBusy}
          >
            {startSandbox.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            Run
          </Button>
        )}
      </div>

      <div className="ml-auto flex items-center gap-2">
        {/* Presence avatars */}
        {realtime.peers.length > 0 && (
          <div className="flex -space-x-2">
            {realtime.peers.slice(0, 4).map((peer) => (
              <Tooltip key={peer.clientId}>
                <TooltipTrigger asChild>
                  <Avatar
                    className="h-6 w-6 border-2"
                    style={{ borderColor: peer.color }}
                  >
                    {peer.imageUrl && <AvatarImage src={peer.imageUrl} />}
                    <AvatarFallback className="text-[9px]">
                      {peer.name.slice(0, 2).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                </TooltipTrigger>
                <TooltipContent>{peer.name}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        )}

        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Circle
            className={`h-2 w-2 ${realtime.connected ? "fill-emerald-500 text-emerald-500" : "fill-zinc-400 text-zinc-400"}`}
          />
          {realtime.connected ? "Live" : "Offline"}
        </span>

        <Link href={`/workspace/${project.id}/git`}>
          <Button variant="ghost" size="iconSm" aria-label="Git">
            <GitBranch className="h-4 w-4" />
          </Button>
        </Link>

        <Button size="sm" className="h-7 gap-1.5" onClick={() => setDeployOpen(true)}>
          <Rocket className="h-3.5 w-3.5" /> Deploy
        </Button>
      </div>

      <DeployDialog projectId={project.id} open={deployOpen} onOpenChange={setDeployOpen} />
    </header>
  );
}
