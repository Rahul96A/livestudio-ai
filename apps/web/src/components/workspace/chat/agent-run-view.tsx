"use client";

import { useEffect, useReducer, useRef } from "react";
import {
  Loader2,
  CheckCircle2,
  XCircle,
  Circle,
  ChevronDown,
  Wrench,
  Ban,
} from "lucide-react";
import { parseSseStream } from "@livestudio/ai";
import type { AgentName, PlanStep } from "@livestudio/shared/events";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";

const agentEmoji: Record<AgentName, string> = {
  planner: "🧭",
  architect: "🏛️",
  frontend: "🎨",
  backend: "⚙️",
  database: "🗄️",
  devops: "🚀",
  qa: "🧪",
  security: "🔒",
  reviewer: "🔍",
  refactor: "✨",
};

interface StepState {
  id: string;
  agent: AgentName;
  title: string;
  status: "pending" | "running" | "done" | "failed";
  text: string;
  tools: Array<{ name: string; isError?: boolean }>;
}

interface RunState {
  goal: string;
  status: "running" | "COMPLETED" | "FAILED" | "CANCELLED";
  planSummary: string;
  steps: StepState[];
  error?: string;
}

type Action =
  | { type: "plan"; steps: PlanStep[] }
  | { type: "step_start"; stepId: string; agent: AgentName; title: string }
  | { type: "step_text"; stepId: string; delta: string }
  | { type: "step_tool"; stepId: string; name: string }
  | { type: "step_tool_result"; stepId: string; isError: boolean }
  | { type: "step_end"; stepId: string; status: "done" | "failed" }
  | { type: "run_end"; status: "COMPLETED" | "FAILED" | "CANCELLED"; error?: string };

function reducer(state: RunState, action: Action): RunState {
  switch (action.type) {
    case "plan":
      return {
        ...state,
        steps: action.steps.map((s) => ({
          id: s.id,
          agent: s.agent,
          title: s.title,
          status: "pending",
          text: "",
          tools: [],
        })),
      };
    case "step_start":
      return {
        ...state,
        steps: state.steps.map((s) =>
          s.id === action.stepId ? { ...s, status: "running" } : s,
        ),
      };
    case "step_text":
      return {
        ...state,
        steps: state.steps.map((s) =>
          s.id === action.stepId ? { ...s, text: s.text + action.delta } : s,
        ),
      };
    case "step_tool":
      return {
        ...state,
        steps: state.steps.map((s) =>
          s.id === action.stepId ? { ...s, tools: [...s.tools, { name: action.name }] } : s,
        ),
      };
    case "step_tool_result":
      return {
        ...state,
        steps: state.steps.map((s) => {
          if (s.id !== action.stepId) return s;
          const tools = [...s.tools];
          const last = tools[tools.length - 1];
          if (last) last.isError = action.isError;
          return { ...s, tools };
        }),
      };
    case "step_end":
      return {
        ...state,
        steps: state.steps.map((s) =>
          s.id === action.stepId ? { ...s, status: action.status } : s,
        ),
      };
    case "run_end":
      return { ...state, status: action.status, error: action.error };
    default:
      return state;
  }
}

export function AgentRunView({
  runId,
  goal,
  onDone,
}: {
  runId: string;
  goal: string;
  onDone: () => void;
}) {
  const [state, dispatch] = useReducer(reducer, {
    goal,
    status: "running",
    planSummary: "",
    steps: [],
  });
  const cancel = trpc.agent.cancel.useMutation();
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const res = await fetch(`/api/agent/${runId}/stream`, { signal: controller.signal });
      if (!res.body) return;
      for await (const rec of parseSseStream(res.body, controller.signal)) {
        if (rec.data === "" || rec.data.startsWith(":")) continue;
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(rec.data);
        } catch {
          continue;
        }
        switch (evt.type) {
          case "plan":
            dispatch({ type: "plan", steps: evt.steps as PlanStep[] });
            break;
          case "step_start":
            dispatch({
              type: "step_start",
              stepId: evt.stepId as string,
              agent: evt.agent as AgentName,
              title: evt.title as string,
            });
            break;
          case "step_text":
            dispatch({ type: "step_text", stepId: evt.stepId as string, delta: evt.delta as string });
            break;
          case "step_tool_call":
            dispatch({ type: "step_tool", stepId: evt.stepId as string, name: evt.toolName as string });
            break;
          case "step_tool_result":
            dispatch({
              type: "step_tool_result",
              stepId: evt.stepId as string,
              isError: Boolean(evt.isError),
            });
            break;
          case "step_end":
            dispatch({
              type: "step_end",
              stepId: evt.stepId as string,
              status: evt.status as "done" | "failed",
            });
            break;
          case "run_end":
            dispatch({
              type: "run_end",
              status: evt.status as "COMPLETED" | "FAILED" | "CANCELLED",
              error: evt.error as string | undefined,
            });
            onDone();
            break;
        }
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
      }
    })().catch(() => undefined);
    return () => controller.abort();
  }, [runId, onDone]);

  const running = state.status === "running";

  return (
    <div className="rounded-xl border border-primary/30 bg-primary/[0.03]">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        {running ? (
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
        ) : state.status === "COMPLETED" ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-500" />
        ) : state.status === "CANCELLED" ? (
          <Ban className="h-4 w-4 text-muted-foreground" />
        ) : (
          <XCircle className="h-4 w-4 text-destructive" />
        )}
        <span className="flex-1 truncate text-xs font-medium">
          Agent · {state.goal}
        </span>
        {running && (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 gap-1 text-xs text-destructive"
            onClick={() => cancel.mutate({ runId })}
          >
            <Ban className="h-3 w-3" /> Stop
          </Button>
        )}
      </div>

      <div ref={scrollRef} className="max-h-96 space-y-1 overflow-y-auto scrollbar-thin p-2">
        {state.steps.length === 0 && (
          <p className="px-2 py-3 text-xs text-muted-foreground">Planning…</p>
        )}
        {state.steps.map((step) => (
          <div key={step.id} className="rounded-lg border border-border bg-background/50">
            <div className="flex items-center gap-2 px-2.5 py-1.5">
              <span className="text-sm">{agentEmoji[step.agent]}</span>
              <span className="flex-1 truncate text-[13px] font-medium">{step.title}</span>
              {step.status === "running" && <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />}
              {step.status === "done" && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
              {step.status === "failed" && <XCircle className="h-3.5 w-3.5 text-destructive" />}
              {step.status === "pending" && <Circle className="h-3 w-3 text-muted-foreground" />}
            </div>
            {(step.text || step.tools.length > 0) && (
              <div className="space-y-1 border-t border-border px-2.5 py-1.5">
                {step.tools.map((tool, i) => (
                  <div
                    key={i}
                    className={cn(
                      "flex items-center gap-1.5 text-[11px]",
                      tool.isError ? "text-destructive" : "text-muted-foreground",
                    )}
                  >
                    <Wrench className="h-3 w-3" />
                    <span className="font-mono">{tool.name}</span>
                  </div>
                ))}
                {step.text && (
                  <p className="line-clamp-4 whitespace-pre-wrap text-[11px] text-muted-foreground">
                    {step.text.slice(-600)}
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
        {state.error && (
          <p className="px-2 py-1 text-[11px] text-destructive">{state.error}</p>
        )}
      </div>
    </div>
  );
}
