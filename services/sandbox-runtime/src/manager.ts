import Docker from "dockerode";
import { PassThrough } from "node:stream";
import { pack as tarPack } from "tar-stream";
import { prisma } from "@livestudio/db";

/**
 * Container lifecycle manager. One container per project, named
 * `ls-sbx-<projectId>`, running the hardened sandbox image as a non-root
 * user with CPU/memory/pids limits, no added capabilities, and its own
 * network. The project's dev port is published on an ephemeral host port.
 */

const docker = new Docker(); // /var/run/docker.sock or DOCKER_HOST

const IMAGE = process.env.SANDBOX_IMAGE ?? "livestudio/sandbox-node:latest";
const CPU_LIMIT = Number(process.env.SANDBOX_CPU_LIMIT ?? 1.0);
const MEMORY_LIMIT_MB = Number(process.env.SANDBOX_MEMORY_LIMIT_MB ?? 1024);
const IDLE_TIMEOUT_MS = Number(process.env.SANDBOX_IDLE_TIMEOUT_MS ?? 600_000);
const WORKDIR = "/workspace";
const PREVIEW_HOST = process.env.SANDBOX_PREVIEW_HOST ?? "localhost";

export interface SandboxInfo {
  status: "STOPPED" | "STARTING" | "RUNNING" | "RESTARTING" | "ERROR";
  previewUrl: string | null;
  containerId: string | null;
}

const containerName = (projectId: string) => `ls-sbx-${projectId}`;

/** Serialize operations per project to avoid create/start races. */
const locks = new Map<string, Promise<unknown>>();
async function withLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(projectId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  locks.set(
    projectId,
    prev.then(() => gate),
  );
  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(projectId) === gate) locks.delete(projectId);
  }
}

async function findContainer(projectId: string): Promise<Docker.Container | null> {
  const list = await docker.listContainers({
    all: true,
    filters: { name: [containerName(projectId)] },
  });
  const match = list.find((c) => c.Names.some((n) => n === `/${containerName(projectId)}`));
  return match ? docker.getContainer(match.Id) : null;
}

async function hostPortFor(container: Docker.Container, devPort: number): Promise<string | null> {
  const info = await container.inspect();
  const bindings = info.NetworkSettings.Ports?.[`${devPort}/tcp`];
  return bindings?.[0]?.HostPort ?? null;
}

export async function getStatus(projectId: string): Promise<SandboxInfo> {
  const container = await findContainer(projectId);
  if (!container) return { status: "STOPPED", previewUrl: null, containerId: null };
  const info = await container.inspect();
  if (!info.State.Running) {
    return { status: "STOPPED", previewUrl: null, containerId: info.Id };
  }
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  const port = project ? await hostPortFor(container, project.devPort) : null;
  return {
    status: "RUNNING",
    previewUrl: port ? `http://${PREVIEW_HOST}:${port}` : null,
    containerId: info.Id,
  };
}

export async function ensureSandbox(projectId: string): Promise<SandboxInfo> {
  return withLock(projectId, async () => {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new Error(`Project not found: ${projectId}`);

    let container = await findContainer(projectId);
    let created = false;

    if (!container) {
      await prisma.sandbox.upsert({
        where: { projectId },
        create: { projectId, status: "STARTING" },
        update: { status: "STARTING" },
      });

      container = await docker.createContainer({
        name: containerName(projectId),
        Image: IMAGE,
        WorkingDir: WORKDIR,
        Cmd: ["sleep", "infinity"],
        User: "sandbox",
        Env: [`PORT=${project.devPort}`, "CI=true", "COREPACK_ENABLE_DOWNLOAD_PROMPT=0"],
        ExposedPorts: { [`${project.devPort}/tcp`]: {} },
        Labels: {
          "livestudio.project": projectId,
          "livestudio.managed": "true",
        },
        HostConfig: {
          Memory: MEMORY_LIMIT_MB * 1024 * 1024,
          MemorySwap: MEMORY_LIMIT_MB * 1024 * 1024,
          NanoCpus: Math.round(CPU_LIMIT * 1e9),
          PidsLimit: 512,
          CapDrop: ["ALL"],
          SecurityOpt: ["no-new-privileges"],
          ReadonlyRootfs: false,
          PortBindings: { [`${project.devPort}/tcp`]: [{ HostPort: "" }] },
          RestartPolicy: { Name: "no" },
        },
      });
      created = true;
    }

    const info = await container.inspect();
    if (!info.State.Running) {
      await container.start();
    }

    if (created || !info.State.Running) {
      await syncAllProjectFiles(projectId, container);
    }

    const port = await hostPortFor(container, project.devPort);
    const previewUrl = port ? `http://${PREVIEW_HOST}:${port}` : null;

    await prisma.sandbox.upsert({
      where: { projectId },
      create: {
        projectId,
        status: "RUNNING",
        containerId: container.id,
        previewUrl,
        startedAt: new Date(),
        lastActiveAt: new Date(),
      },
      update: {
        status: "RUNNING",
        containerId: container.id,
        previewUrl,
        startedAt: new Date(),
        lastActiveAt: new Date(),
      },
    });

    return { status: "RUNNING", previewUrl, containerId: container.id };
  });
}

export async function stopSandbox(projectId: string): Promise<void> {
  await withLock(projectId, async () => {
    const container = await findContainer(projectId);
    if (container) {
      const info = await container.inspect();
      if (info.State.Running) await container.stop({ t: 5 });
      await container.remove({ force: true });
    }
    await prisma.sandbox.updateMany({
      where: { projectId },
      data: { status: "STOPPED", containerId: null, previewUrl: null },
    });
  });
}

export async function restartSandbox(projectId: string): Promise<SandboxInfo> {
  await stopSandbox(projectId);
  return ensureSandbox(projectId);
}

export async function touchActivity(projectId: string): Promise<void> {
  await prisma.sandbox.updateMany({
    where: { projectId },
    data: { lastActiveAt: new Date() },
  });
}

// ------------------------------------------------------------
// File sync (tar streams — efficient for whole trees)
// ------------------------------------------------------------

export async function syncFilesToContainer(
  projectId: string,
  files: Array<{ path: string; content: string | null; isDirectory: boolean }>,
  deletes: string[] = [],
): Promise<number> {
  const container = await findContainer(projectId);
  if (!container) throw new Error("Sandbox is not running");

  if (deletes.length > 0) {
    const quoted = deletes
      .filter((p) => !p.includes("..") && !p.startsWith("/"))
      .map((p) => `'${WORKDIR}/${p.replace(/'/g, "")}'`)
      .join(" ");
    if (quoted) await execCollect(container, `rm -rf ${quoted}`, WORKDIR, 30_000);
  }

  const regular = files.filter((f) => !f.path.includes("..") && !f.path.startsWith("/"));
  if (regular.length === 0) return 0;

  const pack = tarPack();
  for (const file of regular) {
    if (file.isDirectory) {
      pack.entry({ name: file.path, type: "directory", mode: 0o755 });
    } else {
      pack.entry({ name: file.path, mode: 0o644 }, file.content ?? "");
    }
  }
  pack.finalize();

  await container.putArchive(pack as unknown as NodeJS.ReadableStream, { path: WORKDIR });
  await touchActivity(projectId);
  return regular.length;
}

async function syncAllProjectFiles(
  projectId: string,
  container: Docker.Container,
): Promise<void> {
  const rows = await prisma.projectFile.findMany({
    where: { projectId },
    select: { path: true, content: true, isDirectory: true },
    orderBy: { path: "asc" },
  });
  if (rows.length === 0) return;

  const pack = tarPack();
  for (const row of rows) {
    if (row.isDirectory) {
      pack.entry({ name: row.path, type: "directory", mode: 0o755 });
    } else {
      pack.entry({ name: row.path, mode: 0o644 }, row.content ?? "");
    }
  }
  pack.finalize();
  await container.putArchive(pack as unknown as NodeJS.ReadableStream, { path: WORKDIR });
}

export async function readFileFromContainer(
  projectId: string,
  path: string,
): Promise<string | null> {
  if (path.includes("..") || path.startsWith("/")) throw new Error("Invalid path");
  const container = await findContainer(projectId);
  if (!container) throw new Error("Sandbox is not running");
  const result = await execCollect(
    container,
    `cat '${WORKDIR}/${path.replace(/'/g, "")}' 2>/dev/null | base64 -w 0`,
    WORKDIR,
    30_000,
  );
  if (result.exitCode !== 0 || !result.stdout.trim()) return null;
  return Buffer.from(result.stdout.trim(), "base64").toString("utf8");
}

// ------------------------------------------------------------
// Command execution
// ------------------------------------------------------------

export interface ExecOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

const MAX_CAPTURE = 512 * 1024;

async function execCollect(
  container: Docker.Container,
  command: string,
  cwd: string,
  timeoutMs: number,
  env?: Record<string, string>,
): Promise<ExecOutput> {
  const started = Date.now();
  const exec = await container.exec({
    Cmd: ["/bin/bash", "-lc", command],
    AttachStdout: true,
    AttachStderr: true,
    WorkingDir: cwd,
    Env: env ? Object.entries(env).map(([k, v]) => `${k}=${v}`) : undefined,
    User: "sandbox",
  });

  const stream = await exec.start({ hijack: true, stdin: false });
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  docker.modem.demuxStream(stream, stdout, stderr);

  let outBuf = "";
  let errBuf = "";
  stdout.on("data", (d: Buffer) => {
    if (outBuf.length < MAX_CAPTURE) outBuf += d.toString("utf8");
  });
  stderr.on("data", (d: Buffer) => {
    if (errBuf.length < MAX_CAPTURE) errBuf += d.toString("utf8");
  });

  let timedOut = false;
  const done = new Promise<void>((resolve) => {
    stream.on("end", () => resolve());
    stream.on("close", () => resolve());
    stream.on("error", () => resolve());
  });
  const timer = setTimeout(() => {
    timedOut = true;
    stream.destroy();
  }, timeoutMs);

  await done;
  clearTimeout(timer);

  let exitCode = timedOut ? 124 : 0;
  try {
    const inspect = await exec.inspect();
    if (inspect.ExitCode !== null && !timedOut) exitCode = inspect.ExitCode;
  } catch {
    exitCode = timedOut ? 124 : 1;
  }

  return {
    exitCode,
    stdout: outBuf,
    stderr: errBuf,
    timedOut,
    durationMs: Date.now() - started,
  };
}

export async function execInSandbox(
  projectId: string,
  command: string,
  opts: { cwd?: string; timeoutMs?: number; env?: Record<string, string> },
): Promise<ExecOutput> {
  const container = await findContainer(projectId);
  if (!container) throw new Error("Sandbox is not running — call ensure first");
  const cwd =
    opts.cwd && !opts.cwd.includes("..") && !opts.cwd.startsWith("/")
      ? `${WORKDIR}/${opts.cwd}`
      : WORKDIR;
  await touchActivity(projectId);
  return execCollect(container, command, cwd, opts.timeoutMs ?? 120_000, opts.env);
}

// ------------------------------------------------------------
// Dev server management (runs under a named tmux-less nohup session)
// ------------------------------------------------------------

export async function startDevServer(projectId: string): Promise<string> {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new Error("Project not found");
  const container = await findContainer(projectId);
  if (!container) throw new Error("Sandbox is not running");

  // Install dependencies if node_modules is missing, then (re)start dev server
  const script = [
    `cd ${WORKDIR}`,
    `if [ -f package.json ] && [ ! -d node_modules ]; then ${project.installCommand} 2>&1 | tail -50; fi`,
    `pkill -f "livestudio-dev-server" 2>/dev/null || true`,
    `nohup bash -c 'exec -a livestudio-dev-server ${project.devCommand}' > /tmp/dev-server.log 2>&1 &`,
    `echo started`,
  ].join(" && ");

  const result = await execCollect(container, script, WORKDIR, 600_000);
  if (result.exitCode !== 0) {
    throw new Error(`Failed to start dev server: ${result.stderr || result.stdout}`);
  }

  const port = await hostPortFor(container, project.devPort);
  if (!port) throw new Error("Dev port is not published");
  const previewUrl = `http://${PREVIEW_HOST}:${port}`;
  await prisma.sandbox.updateMany({ where: { projectId }, data: { previewUrl } });
  return previewUrl;
}

export async function stopDevServer(projectId: string): Promise<void> {
  const container = await findContainer(projectId);
  if (!container) return;
  await execCollect(
    container,
    `pkill -f "livestudio-dev-server" 2>/dev/null || true`,
    WORKDIR,
    10_000,
  );
}

export async function getLogs(projectId: string, tail: number): Promise<string> {
  const container = await findContainer(projectId);
  if (!container) return "(sandbox stopped)";
  const result = await execCollect(
    container,
    `tail -n ${Math.min(Math.max(tail, 1), 5000)} /tmp/dev-server.log 2>/dev/null || echo "(no dev server logs)"`,
    WORKDIR,
    15_000,
  );
  return result.stdout || result.stderr;
}

// ------------------------------------------------------------
// Idle reaper
// ------------------------------------------------------------

export function startIdleReaper(): NodeJS.Timeout {
  return setInterval(async () => {
    try {
      const cutoff = new Date(Date.now() - IDLE_TIMEOUT_MS);
      const idle = await prisma.sandbox.findMany({
        where: { status: "RUNNING", lastActiveAt: { lt: cutoff } },
        select: { projectId: true },
      });
      for (const sandbox of idle) {
        console.log(`[reaper] stopping idle sandbox for project ${sandbox.projectId}`);
        await stopSandbox(sandbox.projectId).catch((e) =>
          console.error(`[reaper] failed to stop ${sandbox.projectId}:`, e),
        );
      }
    } catch (e) {
      console.error("[reaper] sweep failed:", e);
    }
  }, 60_000);
}

export { docker, findContainer, WORKDIR };
