"use client";

import { useCallback, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import { X, Circle, FileCode2 } from "lucide-react";
import type { editor } from "monaco-editor";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useWorkspaceUi } from "@/hooks/use-workspace-store";
import type { RealtimeApi } from "@/hooks/use-realtime";
import { useHotkeys } from "@/hooks/use-hotkeys";
import { trpc } from "@/lib/trpc";

const MonacoEditor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      Loading editor…
    </div>
  ),
});

export function EditorArea({
  projectId,
  realtime,
}: {
  projectId: string;
  realtime: RealtimeApi;
}) {
  const { resolvedTheme } = useTheme();
  const { openTabs, activePath, setActive, closeTab, setDraft, markSaved } = useWorkspaceUi();
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const utils = trpc.useUtils();

  const activeFile = trpc.file.read.useQuery(
    { projectId, path: activePath! },
    { enabled: !!activePath, staleTime: 2_000 },
  );

  const writeFile = trpc.file.write.useMutation({
    onSuccess: (_r, vars) => {
      markSaved(vars.path);
      void utils.file.read.invalidate({ projectId, path: vars.path });
    },
    onError: (e) => toast.error(`Save failed: ${e.message}`),
  });

  const activeTab = openTabs.find((t) => t.path === activePath);

  const save = useCallback(() => {
    if (!activePath || !activeTab?.dirty) return;
    const content = activeTab.draft ?? activeFile.data?.content ?? "";
    writeFile.mutate({ projectId, path: activePath, content });
  }, [activePath, activeTab, activeFile.data, projectId, writeFile]);

  useHotkeys([{ combo: "mod+s", handler: save, enableInInputs: true }]);

  // Broadcast active file to peers
  useEffect(() => {
    if (activePath) realtime.send({ type: "file_open", filePath: activePath });
  }, [activePath, realtime]);

  const handleMount = (editorInstance: editor.IStandaloneCodeEditor) => {
    editorRef.current = editorInstance;
    editorInstance.onDidChangeCursorPosition((e) => {
      if (activePath) {
        realtime.send({
          type: "cursor",
          filePath: activePath,
          line: e.position.lineNumber,
          column: e.position.column,
        });
      }
    });
  };

  const displayValue = activeTab?.draft ?? activeFile.data?.content ?? "";

  return (
    <div className="flex h-full flex-col bg-panel">
      {/* Tabs */}
      <div className="flex h-9 shrink-0 items-center overflow-x-auto border-b border-border scrollbar-thin">
        {openTabs.length === 0 ? (
          <div className="flex items-center gap-2 px-3 text-xs text-muted-foreground">
            <FileCode2 className="h-3.5 w-3.5" /> No file open
          </div>
        ) : (
          openTabs.map((tab) => (
            <div
              key={tab.path}
              className={cn(
                "group flex h-full shrink-0 cursor-pointer items-center gap-1.5 border-r border-border px-3 text-[13px]",
                activePath === tab.path
                  ? "bg-background text-foreground"
                  : "text-muted-foreground hover:bg-accent/40",
              )}
              onClick={() => setActive(tab.path)}
            >
              <span className="max-w-40 truncate">{tab.path.split("/").pop()}</span>
              {tab.dirty ? (
                <Circle className="h-2 w-2 fill-current" />
              ) : (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.path);
                  }}
                  className="rounded p-0.5 opacity-0 hover:bg-accent group-hover:opacity-100"
                  aria-label="Close tab"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          ))
        )}
      </div>

      {/* Editor */}
      <div className="min-h-0 flex-1">
        {!activePath ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
            <FileCode2 className="h-10 w-10 opacity-40" />
            <p className="text-sm">Select a file to start editing</p>
          </div>
        ) : activeFile.data?.isBinary ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            Binary file — not editable
          </div>
        ) : (
          <MonacoEditor
            key={activePath}
            path={activePath}
            language={activeTab?.language}
            theme={resolvedTheme === "light" ? "vs" : "vs-dark"}
            value={displayValue}
            onMount={handleMount}
            onChange={(value) => setDraft(activePath, value ?? "")}
            options={{
              fontSize: 13,
              fontFamily: "var(--font-mono), monospace",
              fontLigatures: true,
              minimap: { enabled: true, scale: 0.8 },
              scrollBeyondLastLine: false,
              smoothScrolling: true,
              cursorBlinking: "smooth",
              tabSize: 2,
              padding: { top: 12 },
              renderWhitespace: "selection",
              bracketPairColorization: { enabled: true },
              guides: { bracketPairs: true },
              automaticLayout: true,
            }}
          />
        )}
      </div>

      {/* Status bar */}
      <div className="flex h-6 shrink-0 items-center justify-between border-t border-border px-3 text-[11px] text-muted-foreground">
        <span>{activePath ?? "Ready"}</span>
        <span className="flex items-center gap-3">
          {activeTab?.dirty && <span className="text-amber-500">Unsaved · ⌘S to save</span>}
          {activeTab && <span>{activeTab.language}</span>}
        </span>
      </div>
    </div>
  );
}
