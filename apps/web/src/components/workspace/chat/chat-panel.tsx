"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Send,
  Square,
  Zap,
  MessageSquare,
  Plus,
  History,
  Brain,
  Sparkles,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { DEFAULT_MODEL_ID } from "@livestudio/shared/models";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ModelPicker } from "./model-picker";
import { MessageItem, type ChatMessageData } from "./message-item";
import { AgentRunView } from "./agent-run-view";
import { useChatStream } from "@/hooks/use-chat-stream";
import { useWorkspaceUi } from "@/hooks/use-workspace-store";
import { trpc } from "@/lib/trpc";

export function ChatPanel({ projectId }: { projectId: string; defaultModelId?: string }) {
  const searchParams = useSearchParams();
  const { agentMode, toggleAgentMode } = useWorkspaceUi();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [modelId, setModelId] = useState(DEFAULT_MODEL_ID);
  const [input, setInput] = useState("");
  const [reasoning, setReasoning] = useState<"off" | "low" | "medium" | "high">("off");
  const [activeRun, setActiveRun] = useState<{ runId: string; goal: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const initialPromptHandled = useRef(false);
  const utils = trpc.useUtils();

  const conversations = trpc.chat.listConversations.useQuery({ projectId });
  const createConversation = trpc.chat.createConversation.useMutation();

  // Ensure an active conversation
  useEffect(() => {
    if (conversationId) return;
    if (conversations.data && conversations.data.length > 0) {
      const first = conversations.data[0]!;
      setConversationId(first.id);
      setModelId(first.modelId);
    } else if (conversations.data && conversations.data.length === 0) {
      createConversation.mutate(
        { projectId, modelId: DEFAULT_MODEL_ID },
        {
          onSuccess: (c) => {
            setConversationId(c.id);
            void conversations.refetch();
          },
        },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations.data, conversationId, projectId]);

  const messagesQuery = trpc.chat.messages.useQuery(
    { conversationId: conversationId! },
    { enabled: !!conversationId },
  );

  const chat = useChatStream(() => {
    void messagesQuery.refetch();
    void utils.file.tree.invalidate({ projectId });
  });

  const startAgent = trpc.agent.start.useMutation({
    onSuccess: (r, vars) => {
      setActiveRun({ runId: r.runId, goal: vars.goal });
    },
    onError: (e) => toast.error(e.message),
  });

  const switchBranch = trpc.chat.switchBranch.useMutation({
    onSuccess: () => messagesQuery.refetch(),
  });

  const messages = (messagesQuery.data?.thread ?? []) as ChatMessageData[];

  // Auto-scroll on new content
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, chat.message?.text, activeRun]);

  const submit = (contentOverride?: string, parentMessageId?: string) => {
    const content = (contentOverride ?? input).trim();
    if (!content || !conversationId) return;
    setInput("");

    if (agentMode) {
      startAgent.mutate({ projectId, conversationId, goal: content, modelId });
    } else {
      void chat.send({
        conversationId,
        content,
        modelId,
        parentMessageId,
        reasoningEffort: reasoning,
      });
    }
  };

  // Handle ?prompt= from project creation
  useEffect(() => {
    if (initialPromptHandled.current || !conversationId) return;
    const prompt = searchParams.get("prompt");
    if (prompt) {
      initialPromptHandled.current = true;
      submit(prompt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, searchParams]);

  const newConversation = () => {
    createConversation.mutate(
      { projectId, modelId },
      {
        onSuccess: (c) => {
          setConversationId(c.id);
          void conversations.refetch();
        },
      },
    );
  };

  const retryLast = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === "USER");
    if (lastUser) submit(lastUser.text, lastUser.id);
  };

  const canSend = input.trim().length > 0 && !chat.streaming && !startAgent.isPending;

  return (
    <div className="flex h-full flex-col border-l border-border bg-panel">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
        <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-xs font-semibold">Chat</span>
        <div className="ml-auto flex items-center gap-0.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="iconSm" aria-label="History">
                <History className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
              {conversations.data?.map((c) => (
                <DropdownMenuItem
                  key={c.id}
                  onClick={() => {
                    setConversationId(c.id);
                    setModelId(c.modelId);
                  }}
                  className={cn(c.id === conversationId && "bg-accent")}
                >
                  <span className="truncate">{c.title}</span>
                  <span className="ml-auto text-[10px] text-muted-foreground">
                    {c._count.messages}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="ghost" size="iconSm" onClick={newConversation} aria-label="New chat">
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto scrollbar-thin p-3">
        {messages.length === 0 && !chat.streaming && !activeRun && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Sparkles className="h-6 w-6" />
            </div>
            <div>
              <p className="text-sm font-medium">
                {agentMode ? "Agent mode" : "Ask anything"}
              </p>
              <p className="mt-1 max-w-[240px] text-xs text-muted-foreground">
                {agentMode
                  ? "Describe a feature and the AI team will build it — editing files, running commands, and installing packages."
                  : "Ask questions about your code, get explanations, or plan changes."}
              </p>
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          <MessageItem
            key={m.id}
            message={m}
            onRetry={m.role === "ASSISTANT" && i === messages.length - 1 ? retryLast : undefined}
            onEdit={
              m.role === "USER"
                ? (newText) => submit(newText, m.parentId ?? undefined)
                : undefined
            }
            onBranchPrev={
              m.siblingCount > 1 && m.siblingIndex > 0
                ? () => switchBranch.mutate({ conversationId: conversationId!, messageId: m.id })
                : undefined
            }
            onBranchNext={
              m.siblingCount > 1 && m.siblingIndex < m.siblingCount - 1
                ? () => switchBranch.mutate({ conversationId: conversationId!, messageId: m.id })
                : undefined
            }
          />
        ))}

        {/* Live streaming assistant message */}
        {chat.streaming && chat.message && (
          <div className="rounded-xl px-3 py-2 text-[13px]">
            {chat.message.reasoning && (
              <div className="mb-2 flex items-center gap-1 text-[11px] text-muted-foreground">
                <Brain className="h-3 w-3 animate-pulse" /> Thinking…
              </div>
            )}
            <MessageItemLive text={chat.message.text} />
          </div>
        )}
        {chat.error && <p className="text-[11px] text-destructive">{chat.error}</p>}

        {/* Active agent run */}
        {activeRun && (
          <AgentRunView
            runId={activeRun.runId}
            goal={activeRun.goal}
            onDone={() => {
              void messagesQuery.refetch();
              void utils.file.tree.invalidate({ projectId });
              void utils.file.edits.invalidate({ projectId });
            }}
          />
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-border p-2">
        <div className="rounded-xl border border-border bg-background focus-within:border-primary/50">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={agentMode ? "Describe what to build…" : "Ask about your code…"}
            className="min-h-[52px] resize-none border-0 bg-transparent text-[13px] shadow-none focus-visible:ring-0"
            rows={2}
          />
          <div className="flex items-center gap-1 px-2 pb-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant={agentMode ? "default" : "ghost"}
                  size="sm"
                  className="h-7 gap-1.5 text-xs"
                  onClick={toggleAgentMode}
                >
                  <Zap className="h-3.5 w-3.5" />
                  {agentMode ? "Agent" : "Chat"}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {agentMode ? "Agent builds & edits files" : "Chat only (no file changes)"}
              </TooltipContent>
            </Tooltip>

            <ModelPicker value={modelId} onChange={setModelId} />

            {!agentMode && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs">
                    <Brain className="h-3.5 w-3.5" />
                    {reasoning === "off" ? "No thinking" : reasoning}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {(["off", "low", "medium", "high"] as const).map((level) => (
                    <DropdownMenuItem key={level} onClick={() => setReasoning(level)}>
                      {level === "off" ? "No thinking" : `Thinking: ${level}`}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            <div className="ml-auto">
              {chat.streaming ? (
                <Button size="iconSm" variant="destructive" onClick={chat.stop} aria-label="Stop">
                  <Square className="h-3.5 w-3.5" />
                </Button>
              ) : (
                <Button
                  size="iconSm"
                  disabled={!canSend}
                  onClick={() => submit()}
                  aria-label="Send"
                >
                  {startAgent.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Lightweight live renderer to avoid re-highlighting on every token. */
function MessageItemLive({ text }: { text: string }) {
  return <p className="whitespace-pre-wrap text-[13px]">{text}</p>;
}
