"use client";

import { useState } from "react";
import {
  Copy,
  Check,
  RefreshCw,
  Pencil,
  ChevronLeft,
  ChevronRight,
  Brain,
  ChevronDown,
  FileCode2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Markdown } from "./markdown";
import { useWorkspaceUi } from "@/hooks/use-workspace-store";

interface MessagePart {
  type: string;
  text?: string;
}

export interface ChatMessageData {
  id: string;
  role: string;
  parts: MessagePart[];
  text: string;
  modelId: string | null;
  error: string | null;
  parentId: string | null;
  siblingIndex: number;
  siblingCount: number;
  artifacts: Array<{
    id: string;
    kind: string;
    title: string;
    language: string | null;
    content: string;
  }>;
}

export function MessageItem({
  message,
  onRetry,
  onEdit,
  onBranchPrev,
  onBranchNext,
}: {
  message: ChatMessageData;
  onRetry?: () => void;
  onEdit?: (newText: string) => void;
  onBranchPrev?: () => void;
  onBranchNext?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.text);
  const [showReasoning, setShowReasoning] = useState(false);

  const isUser = message.role === "USER";
  const reasoning = message.parts.find((p) => p.type === "reasoning")?.text ?? "";

  const copy = () => {
    void navigator.clipboard.writeText(message.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (isUser && editing) {
    return (
      <div className="rounded-xl border border-primary/40 bg-primary/5 p-3">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="w-full resize-none bg-transparent text-[13px] outline-none"
          rows={Math.min(10, draft.split("\n").length + 1)}
          autoFocus
        />
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => {
              onEdit?.(draft);
              setEditing(false);
            }}
          >
            Send
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={cn("group flex flex-col gap-1", isUser ? "items-end" : "items-stretch")}>
      <div
        className={cn(
          "max-w-full rounded-xl px-3 py-2 text-[13px]",
          isUser ? "bg-primary/10 text-foreground" : "bg-transparent",
        )}
      >
        {reasoning && !isUser && (
          <div className="mb-2">
            <button
              onClick={() => setShowReasoning((v) => !v)}
              className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
            >
              <Brain className="h-3 w-3" />
              Reasoning
              <ChevronDown className={cn("h-3 w-3 transition-transform", showReasoning && "rotate-180")} />
            </button>
            {showReasoning && (
              <div className="mt-1 whitespace-pre-wrap rounded-lg border border-border bg-muted/40 p-2 text-[11px] text-muted-foreground">
                {reasoning}
              </div>
            )}
          </div>
        )}

        {isUser ? (
          <p className="whitespace-pre-wrap">{message.text}</p>
        ) : (
          <Markdown content={message.text || (message.error ? "" : "…")} />
        )}

        {message.error && (
          <p className="mt-1 text-[11px] text-destructive">Error: {message.error}</p>
        )}

        {message.artifacts.length > 0 && (
          <div className="mt-2 space-y-1">
            {message.artifacts.map((a) => (
              <ArtifactCard key={a.id} artifact={a} />
            ))}
          </div>
        )}
      </div>

      {/* Actions */}
      <div
        className={cn(
          "flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100",
          isUser ? "justify-end" : "justify-start",
        )}
      >
        {message.siblingCount > 1 && (
          <div className="flex items-center gap-0.5 text-[11px] text-muted-foreground">
            <button onClick={onBranchPrev} disabled={message.siblingIndex === 0} className="disabled:opacity-30">
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            {message.siblingIndex + 1}/{message.siblingCount}
            <button
              onClick={onBranchNext}
              disabled={message.siblingIndex === message.siblingCount - 1}
              className="disabled:opacity-30"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        <Button variant="ghost" size="iconSm" onClick={copy} aria-label="Copy">
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
        </Button>
        {isUser && onEdit && (
          <Button variant="ghost" size="iconSm" onClick={() => setEditing(true)} aria-label="Edit">
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        )}
        {!isUser && onRetry && (
          <Button variant="ghost" size="iconSm" onClick={onRetry} aria-label="Retry">
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}

function ArtifactCard({
  artifact,
}: {
  artifact: { id: string; kind: string; title: string; language: string | null; content: string };
}) {
  const openFile = useWorkspaceUi((s) => s.openFile);
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-lg border border-border bg-card">
      <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
        <FileCode2 className="h-3.5 w-3.5 text-primary" />
        <span className="flex-1 truncate text-[12px] font-medium">{artifact.title}</span>
        {artifact.language && (
          <span className="text-[10px] text-muted-foreground">{artifact.language}</span>
        )}
        <button
          onClick={() => {
            void navigator.clipboard.writeText(artifact.content);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="text-muted-foreground hover:text-foreground"
          aria-label="Copy artifact"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      </div>
      <pre className="max-h-56 overflow-auto scrollbar-thin p-3 font-mono text-[11px] leading-relaxed">
        {artifact.content.slice(0, 4000)}
      </pre>
    </div>
  );
}
