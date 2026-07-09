/**
 * Next.js instrumentation hook. In single-node deployments the agent and
 * deploy workers run inside the web process; in horizontally scaled
 * deployments set RUN_WORKERS_IN_WEB=false and run them as dedicated
 * processes instead.
 */

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.RUN_WORKERS_IN_WEB === "false") return;

  const { startAgentWorker } = await import("@livestudio/agents");
  const { startDeployWorker } = await import("@/server/services/deploy-worker");

  await startAgentWorker();
  await startDeployWorker();
}
