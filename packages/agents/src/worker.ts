import { createRedis } from "@livestudio/mcp-tools";
import { executeAgentRun } from "./runner";

/**
 * Agent-run queue worker. The API enqueues run ids onto `queue:agent-runs`;
 * this worker consumes them with BRPOP and executes runs with bounded
 * concurrency. Run as a dedicated process (`node dist/worker.js`) or, in
 * small deployments, started in-process by the web app's instrumentation
 * hook.
 */

const QUEUE = "queue:agent-runs";
const MAX_CONCURRENT = Number(process.env.AGENT_WORKER_CONCURRENCY ?? 4);

export async function startAgentWorker(): Promise<() => Promise<void>> {
  const consumer = createRedis();
  let running = 0;
  let stopped = false;

  const loop = async (): Promise<void> => {
    while (!stopped) {
      if (running >= MAX_CONCURRENT) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      try {
        const popped = await consumer.brpop(QUEUE, 5);
        if (!popped) continue;
        const runId = popped[1];
        running += 1;
        void executeAgentRun(runId)
          .catch((e) => {
            console.error(`[agent-worker] run ${runId} failed:`, e);
          })
          .finally(() => {
            running -= 1;
          });
      } catch (e) {
        if (!stopped) {
          console.error("[agent-worker] queue error:", e);
          await new Promise((r) => setTimeout(r, 2_000));
        }
      }
    }
  };

  const loopPromise = loop();
  console.log(`[agent-worker] started (concurrency ${MAX_CONCURRENT})`);

  return async () => {
    stopped = true;
    consumer.disconnect();
    await loopPromise.catch(() => undefined);
  };
}

// Allow running standalone: `tsx src/worker.ts`
const isMain =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith("worker.ts") || process.argv[1].endsWith("worker.js"));

if (isMain) {
  void startAgentWorker();
}
