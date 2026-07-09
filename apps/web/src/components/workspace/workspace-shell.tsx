"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import { ArrowLeft, Loader2, TriangleAlert } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useRealtime } from "@/hooks/use-realtime";
import { useWorkspaceUi } from "@/hooks/use-workspace-store";
import { WorkspaceTopbar } from "@/components/workspace/workspace-topbar";
import { FileExplorer } from "@/components/workspace/file-explorer";
import { EditorArea } from "@/components/workspace/editor-area";
import { RightPanel } from "@/components/workspace/right-panel";
import { ChatPanel } from "@/components/workspace/chat/chat-panel";
import type { WsServerMessage } from "@livestudio/shared/events";

export function WorkspaceShell({ projectId }: { projectId: string }) {
  const project = trpc.project.get.useQuery({ projectId });
  const realtime = useRealtime(projectId);
  const setPreview = useWorkspaceUi((s) => s.setPreview);
  const reset = useWorkspaceUi((s) => s.reset);
  const utils = trpc.useUtils();

  // Reset UI state when switching projects
  useEffect(() => () => reset(), [projectId, reset]);

  // React to realtime broadcasts: file changes → refetch tree; sandbox status
  useEffect(() => {
    const unsub = realtime.subscribe((msg: WsServerMessage) => {
      if (msg.type === "files_changed") {
        void utils.file.tree.invalidate({ projectId });
        for (const path of msg.paths) {
          void utils.file.read.invalidate({ projectId, path });
        }
      } else if (msg.type === "sandbox_status") {
        setPreview(msg.previewUrl, msg.status);
      }
    });
    return unsub;
  }, [realtime, projectId, utils, setPreview]);

  if (project.isLoading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (project.error || !project.data) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4">
        <TriangleAlert className="h-10 w-10 text-muted-foreground" />
        <p className="text-muted-foreground">
          {project.error?.message ?? "Project not found"}
        </p>
        <Link href="/dashboard" className="flex items-center gap-2 text-sm text-primary">
          <ArrowLeft className="h-4 w-4" /> Back to dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col">
      <WorkspaceTopbar project={project.data} realtime={realtime} />

      <PanelGroup direction="horizontal" className="flex-1" autoSaveId="ls-workspace-layout">
        {/* File explorer */}
        <Panel defaultSize={16} minSize={12} maxSize={28} className="min-w-0">
          <FileExplorer projectId={projectId} peers={realtime.peers} />
        </Panel>
        <PanelResizeHandle className="w-px bg-border transition-colors hover:bg-primary/50" />

        {/* Editor */}
        <Panel defaultSize={44} minSize={25} className="min-w-0">
          <EditorArea projectId={projectId} realtime={realtime} />
        </Panel>
        <PanelResizeHandle className="w-px bg-border transition-colors hover:bg-primary/50" />

        {/* Right panel: preview / diff / terminal */}
        <Panel defaultSize={22} minSize={0} className="min-w-0">
          <RightPanel projectId={projectId} realtime={realtime} />
        </Panel>
        <PanelResizeHandle className="w-px bg-border transition-colors hover:bg-primary/50" />

        {/* Chat / Agent */}
        <Panel defaultSize={18} minSize={15} maxSize={40} className="min-w-0">
          <ChatPanel projectId={projectId} />
        </Panel>
      </PanelGroup>
    </div>
  );
}
