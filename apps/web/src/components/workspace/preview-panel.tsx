"use client";

import { useEffect, useRef, useState } from "react";
import {
  RefreshCw,
  ExternalLink,
  Smartphone,
  Tablet,
  Monitor,
  Maximize2,
  Play,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useWorkspaceUi } from "@/hooks/use-workspace-store";
import { trpc } from "@/lib/trpc";

type Device = "desktop" | "tablet" | "mobile";

const deviceSizes: Record<Device, { width: number | string; height: number | string; icon: typeof Monitor }> = {
  desktop: { width: "100%", height: "100%", icon: Monitor },
  tablet: { width: 768, height: 1024, icon: Tablet },
  mobile: { width: 390, height: 844, icon: Smartphone },
};

export function PreviewPanel({ projectId }: { projectId: string }) {
  const { previewUrl, sandboxStatus, setPreview } = useWorkspaceUi();
  const [device, setDevice] = useState<Device>("desktop");
  const [nonce, setNonce] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const status = trpc.sandbox.status.useQuery(
    { projectId },
    { refetchInterval: sandboxStatus === "RUNNING" ? false : 5_000 },
  );

  useEffect(() => {
    if (status.data) setPreview(status.data.previewUrl, status.data.status);
  }, [status.data, setPreview]);

  const startDev = trpc.sandbox.startDevServer.useMutation({
    onSuccess: (r) => {
      setPreview(r.previewUrl, "RUNNING");
      setTimeout(() => setNonce((n) => n + 1), 1500);
    },
    onError: (e) => toast.error(e.message),
  });

  const refresh = () => setNonce((n) => n + 1);
  const size = deviceSizes[device];

  if (!previewUrl) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted">
          <Monitor className="h-6 w-6 text-muted-foreground" />
        </div>
        <div>
          <p className="text-sm font-medium">No preview running</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Start the dev server to see your app live.
          </p>
        </div>
        <Button
          size="sm"
          className="gap-2"
          onClick={() => startDev.mutate({ projectId })}
          disabled={startDev.isPending}
        >
          {startDev.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Play className="h-4 w-4" />
          )}
          Start preview
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
        <Button variant="ghost" size="iconSm" onClick={refresh} aria-label="Refresh">
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>
        <div className="flex items-center gap-0.5 rounded-md bg-muted p-0.5">
          {(Object.keys(deviceSizes) as Device[]).map((d) => {
            const Icon = deviceSizes[d].icon;
            return (
              <button
                key={d}
                onClick={() => setDevice(d)}
                className={cn(
                  "rounded p-1 transition-colors",
                  device === d ? "bg-background shadow-sm" : "text-muted-foreground",
                )}
                aria-label={d}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            );
          })}
        </div>
        <span className="ml-1 flex-1 truncate rounded bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">
          {previewUrl}
        </span>
        <Button
          variant="ghost"
          size="iconSm"
          onClick={() => window.open(previewUrl, "_blank")}
          aria-label="Open externally"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="iconSm"
          onClick={() => iframeRef.current?.requestFullscreen()}
          aria-label="Fullscreen"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto bg-zinc-100 p-3 dark:bg-zinc-950">
        <iframe
          ref={iframeRef}
          key={nonce}
          src={previewUrl}
          title="Preview"
          className="rounded-lg border border-border bg-white shadow-lg"
          style={{
            width: size.width,
            height: device === "desktop" ? "100%" : size.height,
            maxWidth: "100%",
          }}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
        />
      </div>
    </div>
  );
}
