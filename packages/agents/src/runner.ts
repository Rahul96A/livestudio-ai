import { prisma, type PrismaClient } from "@livestudio/db";
import { calcCostMicroUsd } from "@livestudio/shared/models";
import { sha256 } from "@livestudio/shared/crypto";
import { channels, type AgentRunEvent, type PlanStep } from "@livestudio/shared/events";
import { SandboxClient, createRedis, type ToolContext } from "@livestudio/mcp-tools";
import { buildAgentGraph } from "./graph";

/**
 * Executes one AgentRun end to end:
 *  - snapshots the project (undo point)
 *  - builds tool context wired to persistence + event fan-out
 *  - drives the LangGraph engine
 *  - persists steps, edits, token usage, and final status
 *  - publishes every event to Redis so SSE/WebSocket consumers stream it live
 *
 * Cancellation: a Redis key `agent-run:cancel:{runId}` is set by the API;
 * the runner checks it between steps and aborts in-flight LLM calls.
 */

const MAX_CONTEXT_FILES = 400;

export async function buildProjectContext(
  db: PrismaClient,
  projectId: string,
): Promise<string> {
  const [project, files] = await Promise.all([
    db.project.findUnique({ where: { id: projectId } }),
    db.projectFile.findMany({
      where: { projectId },
      select: { path: true, isDirectory: true, sizeBytes: true },
      orderBy: { path: "asc" },
      take: MAX_CONTEXT_FILES,
    }),
  ]);
  if (!project) throw new Error("Project not found");

  const tree =
    files.length === 0
      ? "(empty project)"
      : files.map((f) => (f.isDirectory ? `${f.path}/` : f.path)).join("\n");

  const pkg = await db.projectFile.findUnique({
    where: { projectId_path: { projectId, path: "package.json" } },
    select: { content: true },
  });

  const memories = await db.memory.findMany({
    where: { projectId, scope: "PROJECT" },
    orderBy: { importance: "desc" },
    take: 10,
  });

  return [
    `Framework: ${project.framework}`,
    `Dev command: ${project.devCommand} (port ${project.devPort})`,
    `\nFile tree${files.length === MAX_CONTEXT_FILES ? " (truncated)" : ""}:\n${tree}`,
    pkg?.content ? `\npackage.json:\n${pkg.content.slice(0, 4000)}` : "",
    memories.length > 0
      ? `\nProject memory:\n${memories.map((m) => `- [${m.key}] ${m.content}`).join("\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function snapshotProject(
  db: PrismaClient,
  projectId: string,
  label: string,
  agentRunId?: string,
): Promise<void> {
  const files = await db.projectFile.findMany({
    where: { projectId },
    select: { path: true, content: true, isDirectory: true, sizeBytes: true },
  });
  const manifest: Array<{
    path: string;
    hash: string | null;
    isDirectory: boolean;
    sizeBytes: number;
  }> = [];

  for (const file of files) {
    let hash: string | null = null;
    if (!file.isDirectory && file.content !== null) {
      hash = sha256(file.content);
      await db.fileBlob.upsert({
        where: { hash },
        create: { hash, content: file.content, sizeBytes: file.sizeBytes },
        update: {},
      });
    }
    manifest.push({
      path: file.path,
      hash,
      isDirectory: file.isDirectory,
      sizeBytes: file.sizeBytes,
    });
  }

  await db.projectSnapshot.create({
    data: {
      projectId,
      label,
      trigger: "PRE_AGENT_RUN",
      manifest,
      agentRunId,
    },
  });
}

export async function executeAgentRun(runId: string): Promise<void> {
  const redis = createRedis();
  const pub = createRedis();

  const run = await prisma.agentRun.findUnique({
    where: { id: runId },
    include: { project: true },
  });
  if (!run) {
    redis.disconnect();
    pub.disconnect();
    throw new Error(`AgentRun not found: ${runId}`);
  }

  const abortController = new AbortController();
  const cancelKey = `agent-run:cancel:${runId}`;

  const publish = async (event: AgentRunEvent): Promise<void> => {
    const payload = JSON.stringify(event);
    await Promise.all([
      pub.publish(channels.agentRun(runId), payload),
      pub.publish(
        channels.project(run.projectId),
        JSON.stringify({ type: "agent_event", event }),
      ),
    ]);
  };

  const isCancelled = async (): Promise<boolean> => {
    const flagged = (await redis.exists(cancelKey)) === 1;
    if (flagged) abortController.abort();
    return flagged;
  };

  // Watch for cancellation while LLM calls are in flight
  const cancelWatcher = setInterval(() => {
    void isCancelled();
  }, 2_000);

  const stepDbIds = new Map<string, string>(); // planStepId -> AgentStep.id
  let stepIndex = 0;

  try {
    await prisma.agentRun.update({
      where: { id: runId },
      data: { status: "PLANNING", startedAt: new Date() },
    });
    await publish({ type: "run_start", runId, goal: run.goal });

    await snapshotProject(prisma, run.projectId, `Before: ${run.goal.slice(0, 60)}`, runId);

    const projectContext = await buildProjectContext(prisma, run.projectId);

    const toolCtx: ToolContext = {
      prisma,
      sandbox: new SandboxClient(),
      projectId: run.projectId,
      userId: run.userId,
      workspaceId: run.project.workspaceId,
      agentRunId: runId,
      onFilesChanged: async (paths) => {
        await pub.publish(
          channels.project(run.projectId),
          JSON.stringify({ type: "files_changed", paths }),
        );
      },
      onEdit: async (edit) => {
        const beforeHash = edit.before !== null ? sha256(edit.before) : null;
        const afterHash = edit.after !== null ? sha256(edit.after) : null;
        for (const [hash, content] of [
          [beforeHash, edit.before],
          [afterHash, edit.after],
        ] as const) {
          if (hash && content !== null) {
            await prisma.fileBlob.upsert({
              where: { hash },
              create: { hash, content, sizeBytes: Buffer.byteLength(content, "utf8") },
              update: {},
            });
          }
        }
        const diff = buildUnifiedDiff(edit.path, edit.before ?? "", edit.after ?? "");
        const row = await prisma.editOperation.create({
          data: {
            projectId: run.projectId,
            agentRunId: runId,
            path: edit.path,
            kind: edit.kind,
            beforeHash,
            afterHash,
            diff,
            status: "APPLIED",
            appliedAt: new Date(),
          },
        });
        await publish({
          type: "file_edit",
          runId,
          editId: row.id,
          path: edit.path,
          kind: edit.kind,
          diff,
        });
      },
    };

    const graph = buildAgentGraph({
      toolCtx,
      signal: abortController.signal,
      callbacks: {
        onPlan: async (summary, steps) => {
          await prisma.agentRun.update({
            where: { id: runId },
            data: { status: "RUNNING", plan: steps as unknown as object[] },
          });
          for (const step of steps) {
            const row = await prisma.agentStep.create({
              data: {
                runId,
                index: stepIndex++,
                agent: step.agent,
                title: step.title,
                status: "QUEUED",
                output: [],
              },
            });
            stepDbIds.set(step.id, row.id);
          }
          await publish({ type: "plan", runId, steps });
          void summary;
        },
        onStepStart: async (step) => {
          const dbId = stepDbIds.get(step.id);
          if (dbId) {
            await prisma.agentStep.update({
              where: { id: dbId },
              data: { status: "RUNNING", startedAt: new Date() },
            });
          }
          await publish({
            type: "step_start",
            runId,
            stepId: step.id,
            agent: step.agent,
            title: step.title,
          });
        },
        onStepText: async (step, delta) => {
          await publish({ type: "step_text", runId, stepId: step.id, delta });
        },
        onStepToolCall: async (step, toolName, args) => {
          await appendStepOutput(stepDbIds.get(step.id), {
            ts: Date.now(),
            type: "tool_call",
            data: { toolName, args },
          });
          await publish({ type: "step_tool_call", runId, stepId: step.id, toolName, args });
        },
        onStepToolResult: async (step, toolName, result, isError) => {
          await appendStepOutput(stepDbIds.get(step.id), {
            ts: Date.now(),
            type: "tool_result",
            data: { toolName, result: result.slice(0, 4000), isError },
          });
          await publish({
            type: "step_tool_result",
            runId,
            stepId: step.id,
            toolName,
            result: result.slice(0, 4000),
            isError,
          });
        },
        onStepEnd: async (step, status, note) => {
          const dbId = stepDbIds.get(step.id);
          if (dbId) {
            await prisma.agentStep.update({
              where: { id: dbId },
              data: {
                status: status === "done" ? "COMPLETED" : "FAILED",
                completedAt: new Date(),
              },
            });
          }
          await appendStepOutput(dbId, { ts: Date.now(), type: "text", data: note });
          await publish({ type: "step_end", runId, stepId: step.id, status });
        },
        isCancelled,
      },
    });

    const finalState = await graph.invoke(
      {
        goal: run.goal,
        modelId: run.modelId,
        projectContext,
      },
      { recursionLimit: 50 },
    );

    const cancelled = (await redis.exists(cancelKey)) === 1;
    const status = cancelled
      ? ("CANCELLED" as const)
      : finalState.failed
        ? ("FAILED" as const)
        : ("COMPLETED" as const);

    const costMicroUsd = calcCostMicroUsd(
      run.modelId,
      finalState.usage.inputTokens,
      finalState.usage.outputTokens,
    );

    await prisma.$transaction([
      prisma.agentRun.update({
        where: { id: runId },
        data: {
          status,
          error: finalState.error,
          inputTokens: finalState.usage.inputTokens,
          outputTokens: finalState.usage.outputTokens,
          costMicroUsd,
          completedAt: new Date(),
        },
      }),
      prisma.usageRecord.create({
        data: {
          workspaceId: run.project.workspaceId,
          userId: run.userId,
          kind: "AI_AGENT",
          modelId: run.modelId,
          inputTokens: finalState.usage.inputTokens,
          outputTokens: finalState.usage.outputTokens,
          costMicroUsd,
          ref: runId,
        },
      }),
    ]);

    await publish({
      type: "run_end",
      runId,
      status,
      error: finalState.error ?? undefined,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await prisma.agentRun.update({
      where: { id: runId },
      data: { status: "FAILED", error: message, completedAt: new Date() },
    });
    await publish({ type: "run_end", runId, status: "FAILED", error: message });
    throw e;
  } finally {
    clearInterval(cancelWatcher);
    await redis.del(cancelKey).catch(() => undefined);
    redis.disconnect();
    pub.disconnect();
  }
}

async function appendStepOutput(
  stepDbId: string | undefined,
  entry: { ts: number; type: string; data: unknown },
): Promise<void> {
  if (!stepDbId) return;
  const step = await prisma.agentStep.findUnique({ where: { id: stepDbId } });
  if (!step) return;
  const output = Array.isArray(step.output) ? (step.output as unknown[]) : [];
  output.push(entry);
  // Cap persisted log length; the live stream carries full fidelity
  const capped = output.slice(-500);
  await prisma.agentStep.update({
    where: { id: stepDbId },
    data: { output: capped as object[] },
  });
}

/**
 * Minimal unified diff (LCS-based) for display in the review UI.
 * For very large files falls back to a whole-file replacement marker.
 */
export function buildUnifiedDiff(path: string, before: string, after: string): string {
  const a = before.split("\n");
  const b = after.split("\n");
  if (a.length * b.length > 4_000_000) {
    return `--- a/${path}\n+++ b/${path}\n@@ (file too large for line diff — ${a.length} → ${b.length} lines) @@`;
  }

  // LCS table
  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i]![j] =
        a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  type Op = { tag: " " | "-" | "+"; line: string; aIdx: number; bIdx: number };
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ tag: " ", line: a[i]!, aIdx: i, bIdx: j });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push({ tag: "-", line: a[i]!, aIdx: i, bIdx: j });
      i++;
    } else {
      ops.push({ tag: "+", line: b[j]!, aIdx: i, bIdx: j });
      j++;
    }
  }
  while (i < m) ops.push({ tag: "-", line: a[i]!, aIdx: i++, bIdx: j });
  while (j < n) ops.push({ tag: "+", line: b[j]!, aIdx: i, bIdx: j++ });

  // Group into hunks with 3 lines of context
  const CONTEXT = 3;
  const changed = ops.map((op) => op.tag !== " ");
  const keep = new Array<boolean>(ops.length).fill(false);
  for (let k = 0; k < ops.length; k++) {
    if (changed[k]) {
      for (let c = Math.max(0, k - CONTEXT); c <= Math.min(ops.length - 1, k + CONTEXT); c++) {
        keep[c] = true;
      }
    }
  }

  const lines: string[] = [`--- a/${path}`, `+++ b/${path}`];
  let k = 0;
  while (k < ops.length) {
    if (!keep[k]) {
      k++;
      continue;
    }
    const start = k;
    while (k < ops.length && keep[k]) k++;
    const hunk = ops.slice(start, k);
    const aStart = (hunk.find((h) => h.tag !== "+")?.aIdx ?? hunk[0]!.aIdx) + 1;
    const bStart = (hunk.find((h) => h.tag !== "-")?.bIdx ?? hunk[0]!.bIdx) + 1;
    const aCount = hunk.filter((h) => h.tag !== "+").length;
    const bCount = hunk.filter((h) => h.tag !== "-").length;
    lines.push(`@@ -${aStart},${aCount} +${bStart},${bCount} @@`);
    for (const op of hunk) lines.push(op.tag + op.line);
  }
  return lines.join("\n");
}
