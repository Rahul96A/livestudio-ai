import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { complete, extractJson } from "@livestudio/ai";
import type { AgentName, PlanStep } from "@livestudio/shared/events";
import {
  allTools,
  dbTools,
  deployTools,
  fsTools,
  gitTools,
  terminalTools,
  webTools,
  type RegisteredTool,
  type ToolContext,
} from "@livestudio/mcp-tools";
import type { Usage } from "@livestudio/ai";
import { runAgentLoop } from "./agent-loop";
import { AGENT_PROMPTS, buildStepUserMessage } from "./prompts";

/**
 * LangGraph state machine:
 *
 *   START → plan → execute ⟲ (one node run per plan step) → END
 *
 * The planner produces PlanStep[]; the execute node dispatches each step
 * to its named agent with an agent-specific toolset and system prompt,
 * then advances the cursor. Conditional edges loop until every step is
 * terminal or a hard failure occurs.
 */

export interface StepNote {
  title: string;
  agent: AgentName;
  note: string;
}

const GraphState = Annotation.Root({
  goal: Annotation<string>(),
  modelId: Annotation<string>(),
  projectContext: Annotation<string>(),
  planSummary: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => "",
  }),
  steps: Annotation<PlanStep[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),
  cursor: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  notes: Annotation<StepNote[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
  usage: Annotation<Usage>({
    reducer: (prev, next) => ({
      inputTokens: prev.inputTokens + next.inputTokens,
      outputTokens: prev.outputTokens + next.outputTokens,
      reasoningTokens: prev.reasoningTokens + next.reasoningTokens,
    }),
    default: () => ({ inputTokens: 0, outputTokens: 0, reasoningTokens: 0 }),
  }),
  failed: Annotation<boolean>({
    reducer: (prev, next) => prev || next,
    default: () => false,
  }),
  error: Annotation<string | null>({
    reducer: (prev, next) => next ?? prev,
    default: () => null,
  }),
});

export type AgentGraphState = typeof GraphState.State;

export interface GraphCallbacks {
  onPlan: (summary: string, steps: PlanStep[]) => void | Promise<void>;
  onStepStart: (step: PlanStep, index: number) => void | Promise<void>;
  onStepText: (step: PlanStep, delta: string) => void | Promise<void>;
  onStepToolCall: (step: PlanStep, toolName: string, args: unknown) => void | Promise<void>;
  onStepToolResult: (
    step: PlanStep,
    toolName: string,
    result: string,
    isError: boolean,
  ) => void | Promise<void>;
  onStepEnd: (step: PlanStep, status: "done" | "failed", note: string) => void | Promise<void>;
  isCancelled: () => boolean | Promise<boolean>;
}

const VALID_AGENTS = new Set<AgentName>([
  "architect",
  "frontend",
  "backend",
  "database",
  "devops",
  "qa",
  "security",
  "reviewer",
  "refactor",
]);

function toolsForAgent(agent: AgentName): RegisteredTool[] {
  switch (agent) {
    case "architect":
      return [...fsTools, ...terminalTools, ...webTools];
    case "frontend":
      return [...fsTools, ...terminalTools, ...webTools];
    case "backend":
      return [...fsTools, ...terminalTools, ...dbTools, ...webTools];
    case "database":
      return [...fsTools, ...terminalTools, ...dbTools];
    case "devops":
      return [...fsTools, ...terminalTools, ...gitTools, ...deployTools];
    case "qa":
      return [...fsTools, ...terminalTools, ...dbTools];
    case "security":
      return [...fsTools, ...terminalTools, ...webTools];
    case "reviewer":
      return [...fsTools, ...terminalTools, ...gitTools];
    case "refactor":
      return [...fsTools, ...terminalTools];
    default:
      return allTools;
  }
}

interface PlannerOutput {
  summary: string;
  steps: Array<{ id?: string; title: string; agent: string; detail: string }>;
}

export function buildAgentGraph(deps: {
  toolCtx: ToolContext;
  callbacks: GraphCallbacks;
  signal?: AbortSignal;
}) {
  const { toolCtx, callbacks, signal } = deps;

  const planNode = async (state: AgentGraphState) => {
    const result = await complete(
      {
        modelId: state.modelId,
        system: AGENT_PROMPTS.planner,
        messages: [
          {
            role: "user",
            parts: [
              {
                type: "text",
                text: `## User goal\n${state.goal}\n\n## Current project state\n${state.projectContext}`,
              },
            ],
          },
        ],
        temperature: 0.1,
        maxOutputTokens: 8_000,
      },
      signal,
    );

    let parsed: PlannerOutput;
    try {
      parsed = extractJson<PlannerOutput>(result.text);
    } catch (e) {
      return {
        failed: true,
        error: `Planner produced an unparseable plan: ${e instanceof Error ? e.message : e}`,
        usage: result.usage,
      };
    }

    const steps: PlanStep[] = (parsed.steps ?? [])
      .filter((s) => s.title && s.detail)
      .slice(0, 12)
      .map((s, i) => ({
        id: s.id && /^[a-z0-9-]+$/i.test(s.id) ? s.id : `step-${i + 1}`,
        title: s.title,
        agent: VALID_AGENTS.has(s.agent as AgentName)
          ? (s.agent as AgentName)
          : "backend",
        detail: s.detail,
        status: "pending" as const,
      }));

    if (steps.length === 0) {
      return {
        failed: true,
        error: "Planner produced an empty plan",
        usage: result.usage,
      };
    }

    await callbacks.onPlan(parsed.summary ?? "", steps);
    return {
      planSummary: parsed.summary ?? "",
      steps,
      cursor: 0,
      usage: result.usage,
    };
  };

  const executeNode = async (state: AgentGraphState) => {
    const step = state.steps[state.cursor];
    if (!step) return { failed: true, error: "Step cursor out of range" };

    if (await callbacks.isCancelled()) {
      return { failed: true, error: "Cancelled by user" };
    }

    const updatedSteps = state.steps.map((s, i) =>
      i === state.cursor ? { ...s, status: "running" as const } : s,
    );
    await callbacks.onStepStart(step, state.cursor);

    const loopResult = await runAgentLoop({
      modelId: state.modelId,
      system: AGENT_PROMPTS[step.agent],
      userMessage: buildStepUserMessage({
        goal: state.goal,
        planSummary: state.planSummary,
        stepTitle: step.title,
        stepDetail: step.detail,
        priorStepNotes: state.notes.map((n) => ({ title: n.title, note: n.note })),
        projectContext: state.projectContext,
      }),
      tools: toolsForAgent(step.agent),
      toolCtx,
      signal,
      events: {
        onText: (delta) => callbacks.onStepText(step, delta),
        onToolCall: (name, args) => callbacks.onStepToolCall(step, name, args),
        onToolResult: (name, result, isError) =>
          callbacks.onStepToolResult(step, name, result, isError),
      },
    });

    const blocked = /(^|\n)BLOCKED:/.test(loopResult.finalText);
    const status: "done" | "failed" = blocked || loopResult.aborted ? "failed" : "done";
    const note =
      loopResult.finalText.match(/(?:^|\n)(?:DONE|BLOCKED):\s*(.+)/)?.[1]?.trim() ??
      loopResult.finalText.slice(-500).trim() ??
      "(no summary)";

    await callbacks.onStepEnd(step, status, note);

    const finalSteps = updatedSteps.map((s, i) =>
      i === state.cursor ? { ...s, status } : s,
    );

    return {
      steps: finalSteps,
      cursor: state.cursor + 1,
      notes: [{ title: step.title, agent: step.agent, note }],
      usage: loopResult.usage,
      failed: status === "failed",
      error: status === "failed" ? `Step "${step.title}" ${blocked ? "was blocked" : "failed"}: ${note}` : null,
    };
  };

  const routeAfterPlan = (state: AgentGraphState) =>
    state.failed || state.steps.length === 0 ? END : "execute";

  const routeAfterExecute = (state: AgentGraphState) => {
    if (state.failed) return END;
    return state.cursor < state.steps.length ? "execute" : END;
  };

  const graph = new StateGraph(GraphState)
    .addNode("plan", planNode)
    .addNode("execute", executeNode)
    .addEdge(START, "plan")
    .addConditionalEdges("plan", routeAfterPlan, { execute: "execute", [END]: END })
    .addConditionalEdges("execute", routeAfterExecute, { execute: "execute", [END]: END });

  return graph.compile();
}
