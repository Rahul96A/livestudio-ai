"use client";

import { Eye, GitCompare, TerminalSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import { useWorkspaceUi, type RightPanel as RightPanelKind } from "@/hooks/use-workspace-store";
import type { RealtimeApi } from "@/hooks/use-realtime";
import { PreviewPanel } from "@/components/workspace/preview-panel";
import { DiffPanel } from "@/components/workspace/diff-panel";
import { TerminalPanel } from "@/components/workspace/terminal-panel";

const tabs: Array<{ id: RightPanelKind; label: string; icon: typeof Eye }> = [
  { id: "preview", label: "Preview", icon: Eye },
  { id: "diff", label: "Changes", icon: GitCompare },
  { id: "terminal", label: "Terminal", icon: TerminalSquare },
];

export function RightPanel({
  projectId,
  realtime,
}: {
  projectId: string;
  realtime: RealtimeApi;
}) {
  const { rightPanel, setRightPanel } = useWorkspaceUi();

  return (
    <div className="flex h-full flex-col bg-panel">
      <div className="flex h-9 shrink-0 items-center border-b border-border">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setRightPanel(tab.id)}
            className={cn(
              "flex h-full items-center gap-1.5 border-b-2 px-3 text-[13px] font-medium transition-colors",
              rightPanel === tab.id
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <tab.icon className="h-3.5 w-3.5" />
            {tab.label}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1">
        <div className={cn("h-full", rightPanel === "preview" ? "block" : "hidden")}>
          <PreviewPanel projectId={projectId} />
        </div>
        <div className={cn("h-full", rightPanel === "diff" ? "block" : "hidden")}>
          <DiffPanel projectId={projectId} />
        </div>
        <div className={cn("h-full", rightPanel === "terminal" ? "block" : "hidden")}>
          <TerminalPanel
            projectId={projectId}
            realtime={realtime}
            active={rightPanel === "terminal"}
          />
        </div>
      </div>
    </div>
  );
}
