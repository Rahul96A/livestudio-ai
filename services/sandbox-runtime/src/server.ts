import Fastify from "fastify";
import { timingSafeEqual } from "node:crypto";
import {
  ensureSandbox,
  execInSandbox,
  getLogs,
  getStatus,
  readFileFromContainer,
  restartSandbox,
  startDevServer,
  startIdleReaper,
  stopDevServer,
  stopSandbox,
  syncFilesToContainer,
} from "./manager.js";
import { startTerminalBridge } from "./terminal-bridge.js";

/**
 * Sandbox runtime HTTP API. Internal-only: every request must carry the
 * shared bearer token. Exposed to the web app and tool layer, never to
 * browsers.
 */

const PORT = Number(process.env.PORT ?? 4001);
const TOKEN = process.env.SANDBOX_RUNTIME_TOKEN ?? "";
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";

if (!TOKEN || TOKEN === "change-me-strong-random") {
  console.warn(
    "[sandbox-runtime] WARNING: SANDBOX_RUNTIME_TOKEN is default/empty — set a strong secret in production",
  );
}

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL ?? "info" },
  bodyLimit: 50 * 1024 * 1024, // file sync payloads can be large
});

app.addHook("onRequest", async (req, reply) => {
  if (req.url === "/health") return;
  const header = req.headers.authorization ?? "";
  const expected = `Bearer ${TOKEN}`;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  if (!TOKEN || a.length !== b.length || !timingSafeEqual(a, b)) {
    await reply.code(401).send({ error: "unauthorized" });
  }
});

const PROJECT_ID_RE = /^[a-z0-9]{20,32}$/i;

function assertProjectId(id: string): void {
  if (!PROJECT_ID_RE.test(id)) throw Object.assign(new Error("invalid project id"), { statusCode: 400 });
}

app.get("/health", async () => ({ ok: true, service: "sandbox-runtime" }));

app.post<{ Params: { projectId: string } }>(
  "/sandboxes/:projectId/ensure",
  async (req) => {
    assertProjectId(req.params.projectId);
    return ensureSandbox(req.params.projectId);
  },
);

app.get<{ Params: { projectId: string } }>("/sandboxes/:projectId", async (req) => {
  assertProjectId(req.params.projectId);
  return getStatus(req.params.projectId);
});

app.post<{ Params: { projectId: string } }>("/sandboxes/:projectId/stop", async (req) => {
  assertProjectId(req.params.projectId);
  await stopSandbox(req.params.projectId);
  return { ok: true as const };
});

app.post<{ Params: { projectId: string } }>(
  "/sandboxes/:projectId/restart",
  async (req) => {
    assertProjectId(req.params.projectId);
    return restartSandbox(req.params.projectId);
  },
);

interface ExecBody {
  command: string;
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}

app.post<{ Params: { projectId: string }; Body: ExecBody }>(
  "/sandboxes/:projectId/exec",
  async (req, reply) => {
    assertProjectId(req.params.projectId);
    const { command, cwd, timeoutMs, env } = req.body ?? {};
    if (typeof command !== "string" || command.length === 0 || command.length > 8000) {
      return reply.code(400).send({ error: "invalid command" });
    }
    return execInSandbox(req.params.projectId, command, {
      cwd,
      timeoutMs: Math.min(Math.max(timeoutMs ?? 120_000, 1_000), 600_000),
      env,
    });
  },
);

interface SyncBody {
  files: Array<{ path: string; content: string | null; isDirectory: boolean }>;
  deletes?: string[];
}

app.post<{ Params: { projectId: string }; Body: SyncBody }>(
  "/sandboxes/:projectId/sync",
  async (req, reply) => {
    assertProjectId(req.params.projectId);
    const { files, deletes } = req.body ?? {};
    if (!Array.isArray(files)) return reply.code(400).send({ error: "files required" });
    const synced = await syncFilesToContainer(req.params.projectId, files, deletes ?? []);
    return { synced };
  },
);

app.post<{ Params: { projectId: string }; Body: { path: string } }>(
  "/sandboxes/:projectId/read-file",
  async (req, reply) => {
    assertProjectId(req.params.projectId);
    const { path } = req.body ?? {};
    if (typeof path !== "string") return reply.code(400).send({ error: "path required" });
    const content = await readFileFromContainer(req.params.projectId, path);
    return { content };
  },
);

app.get<{ Params: { projectId: string }; Querystring: { tail?: string } }>(
  "/sandboxes/:projectId/logs",
  async (req) => {
    assertProjectId(req.params.projectId);
    const tail = Number(req.query.tail ?? 200);
    const logs = await getLogs(req.params.projectId, Number.isFinite(tail) ? tail : 200);
    return { logs };
  },
);

app.post<{ Params: { projectId: string } }>(
  "/sandboxes/:projectId/dev-server/start",
  async (req) => {
    assertProjectId(req.params.projectId);
    const previewUrl = await startDevServer(req.params.projectId);
    return { previewUrl };
  },
);

app.post<{ Params: { projectId: string } }>(
  "/sandboxes/:projectId/dev-server/stop",
  async (req) => {
    assertProjectId(req.params.projectId);
    await stopDevServer(req.params.projectId);
    return { ok: true as const };
  },
);

app.setErrorHandler((error, _req, reply) => {
  const status = (error as { statusCode?: number }).statusCode ?? 500;
  app.log.error(error);
  void reply.code(status).send({ error: error.message });
});

async function main(): Promise<void> {
  const reaper = startIdleReaper();
  const stopBridge = startTerminalBridge(REDIS_URL);

  const shutdown = async (signal: string) => {
    app.log.info(`${signal} received — shutting down`);
    clearInterval(reaper);
    await stopBridge();
    await app.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ port: PORT, host: "0.0.0.0" });
  app.log.info(`sandbox-runtime listening on :${PORT}`);
}

void main();
