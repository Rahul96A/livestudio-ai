import { auth } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";
import { prisma } from "@livestudio/db";
import { channels } from "@livestudio/shared/events";
import { ensureUserFromClerk } from "@/server/services/user";
import { createSubscriber } from "@/server/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

/**
 * GET /api/agent/{runId}/stream — live agent-run events over SSE.
 *
 * Replays current run state (plan + step statuses) so late joiners see
 * a complete picture, then relays Redis-published AgentRunEvents until
 * the run reaches a terminal state or the client disconnects.
 */

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
): Promise<Response> {
  const { runId } = await params;
  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) return new Response("Unauthorized", { status: 401 });
  const user = await ensureUserFromClerk(clerkUserId);
  if (!user) return new Response("Unauthorized", { status: 401 });

  const run = await prisma.agentRun.findUnique({
    where: { id: runId },
    include: {
      project: true,
      steps: { orderBy: { index: "asc" } },
    },
  });
  if (!run) return new Response("Not found", { status: 404 });

  const membership = await prisma.workspaceMember.findUnique({
    where: {
      workspaceId_userId: { workspaceId: run.project.workspaceId, userId: user.id },
    },
  });
  if (!membership) return new Response("Forbidden", { status: 403 });

  const encoder = new TextEncoder();
  const subscriber = createSubscriber();
  const channel = channels.agentRun(runId);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (data: unknown) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));

      // Replay current state
      send({ type: "run_start", runId, goal: run.goal });
      if (run.plan) {
        send({ type: "plan", runId, steps: run.plan });
      }
      for (const step of run.steps) {
        if (step.status === "RUNNING" || step.status === "COMPLETED" || step.status === "FAILED") {
          send({
            type: "step_replay",
            runId,
            stepIndex: step.index,
            agent: step.agent,
            title: step.title,
            status: step.status,
            output: step.output,
          });
        }
      }
      if (["COMPLETED", "FAILED", "CANCELLED"].includes(run.status)) {
        send({ type: "run_end", runId, status: run.status, error: run.error ?? undefined });
        controller.close();
        subscriber.disconnect();
        return;
      }

      await subscriber.subscribe(channel);
      subscriber.on("message", (_ch: string, message: string) => {
        try {
          controller.enqueue(encoder.encode(`data: ${message}\n\n`));
          const parsed = JSON.parse(message) as { type?: string };
          if (parsed.type === "run_end") {
            controller.close();
            subscriber.disconnect();
          }
        } catch {
          // client disconnected mid-write
          subscriber.disconnect();
        }
      });

      // Keepalive comments every 20s so proxies don't cut the stream
      const keepalive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          clearInterval(keepalive);
        }
      }, 20_000);

      req.signal.addEventListener("abort", () => {
        clearInterval(keepalive);
        subscriber.disconnect();
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
