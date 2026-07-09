"use client";

import { useState } from "react";
import { Undo2, FileText, Check, X, History } from "lucide-react";
import { toast } from "sonner";
import { cn, formatRelativeTime } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { trpc } from "@/lib/trpc";

const kindColor: Record<string, string> = {
  CREATE: "text-emerald-500",
  UPDATE: "text-amber-500",
  DELETE: "text-destructive",
  RENAME: "text-blue-500",
};

function DiffView({ diff }: { diff: string }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-border bg-zinc-50 p-3 font-mono text-[11px] leading-relaxed dark:bg-zinc-950">
      {diff.split("\n").map((line, i) => {
        const isAdd = line.startsWith("+") && !line.startsWith("+++");
        const isDel = line.startsWith("-") && !line.startsWith("---");
        const isHunk = line.startsWith("@@");
        const isMeta = line.startsWith("+++") || line.startsWith("---");
        return (
          <div
            key={i}
            className={cn(
              "whitespace-pre px-1",
              isAdd && "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
              isDel && "bg-destructive/10 text-destructive",
              isHunk && "text-primary",
              isMeta && "text-muted-foreground",
            )}
          >
            {line || " "}
          </div>
        );
      })}
    </pre>
  );
}

export function DiffPanel({ projectId }: { projectId: string }) {
  const edits = trpc.file.edits.useQuery({ projectId }, { refetchInterval: 4_000 });
  const [expanded, setExpanded] = useState<string | null>(null);
  const utils = trpc.useUtils();

  const revert = trpc.file.revertEdit.useMutation({
    onSuccess: () => {
      toast.success("Reverted");
      void utils.file.edits.invalidate({ projectId });
      void utils.file.tree.invalidate({ projectId });
    },
    onError: (e) => toast.error(e.message),
  });

  const items = edits.data ?? [];

  if (items.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <History className="h-10 w-10 opacity-40" />
        <p className="text-sm">No changes yet</p>
        <p className="max-w-xs text-center text-xs">
          File edits made by you or the AI show up here with accept/undo controls.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Change history
        </span>
        <Badge variant="secondary" className="text-[10px]">
          {items.length}
        </Badge>
      </div>
      <div className="flex-1 space-y-1 overflow-y-auto scrollbar-thin p-2">
        {items.map((edit) => (
          <div key={edit.id} className="rounded-lg border border-border">
            <button
              onClick={() => setExpanded(expanded === edit.id ? null : edit.id)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-accent/40"
            >
              <FileText className={cn("h-3.5 w-3.5 shrink-0", kindColor[edit.kind])} />
              <span className="truncate">{edit.path}</span>
              <Badge variant="outline" className={cn("ml-auto shrink-0 text-[9px]", kindColor[edit.kind])}>
                {edit.kind}
              </Badge>
            </button>

            {expanded === edit.id && (
              <div className="border-t border-border p-2">
                <div className="mb-2 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{formatRelativeTime(edit.createdAt)}</span>
                  <div className="flex items-center gap-1">
                    {edit.status === "REVERTED" ? (
                      <Badge variant="secondary" className="text-[9px]">
                        <X className="mr-1 h-3 w-3" /> reverted
                      </Badge>
                    ) : (
                      <>
                        <Badge variant="success" className="text-[9px]">
                          <Check className="mr-1 h-3 w-3" /> applied
                        </Badge>
                        <Button
                          variant="ghost"
                          size="iconSm"
                          onClick={() => revert.mutate({ projectId, editId: edit.id })}
                          disabled={revert.isPending}
                          aria-label="Revert"
                        >
                          <Undo2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                {edit.diff ? (
                  <DiffView diff={edit.diff} />
                ) : (
                  <p className="text-xs text-muted-foreground">No diff available</p>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
