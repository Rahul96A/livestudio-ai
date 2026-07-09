import { errors } from "@livestudio/shared/errors";

/**
 * HTTP client for the sandbox-runtime service. All container work —
 * command execution, file sync, dev-server lifecycle — flows through
 * this authenticated internal API.
 */

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface SandboxStatusInfo {
  status: "STOPPED" | "STARTING" | "RUNNING" | "RESTARTING" | "ERROR";
  previewUrl: string | null;
  containerId: string | null;
}

export class SandboxClient {
  constructor(
    private readonly baseUrl: string = process.env.SANDBOX_RUNTIME_URL ??
      "http://localhost:4001",
    private readonly token: string = process.env.SANDBOX_RUNTIME_TOKEN ?? "",
  ) {}

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    timeoutMs = 620_000,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.token}`,
        },
        body: body === undefined ? null : JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw errors.sandbox(`sandbox-runtime ${method} ${path} → ${res.status}: ${text.slice(0, 400)}`);
      }
      return (await res.json()) as T;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        throw errors.sandbox(`sandbox-runtime request timed out: ${method} ${path}`);
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  ensure(projectId: string): Promise<SandboxStatusInfo> {
    return this.request("POST", `/sandboxes/${projectId}/ensure`);
  }

  status(projectId: string): Promise<SandboxStatusInfo> {
    return this.request("GET", `/sandboxes/${projectId}`);
  }

  stop(projectId: string): Promise<{ ok: true }> {
    return this.request("POST", `/sandboxes/${projectId}/stop`);
  }

  restart(projectId: string): Promise<SandboxStatusInfo> {
    return this.request("POST", `/sandboxes/${projectId}/restart`);
  }

  exec(
    projectId: string,
    command: string,
    opts: { cwd?: string; timeoutMs?: number; env?: Record<string, string> } = {},
  ): Promise<ExecResult> {
    return this.request(
      "POST",
      `/sandboxes/${projectId}/exec`,
      {
        command,
        cwd: opts.cwd,
        timeoutMs: opts.timeoutMs ?? 120_000,
        env: opts.env,
      },
      (opts.timeoutMs ?? 120_000) + 20_000,
    );
  }

  /** Push files into the container workspace (path → content). */
  syncFiles(
    projectId: string,
    files: Array<{ path: string; content: string | null; isDirectory: boolean }>,
    deletes: string[] = [],
  ): Promise<{ synced: number }> {
    return this.request("POST", `/sandboxes/${projectId}/sync`, { files, deletes });
  }

  /** Pull file contents out of the container (after builds/installs). */
  readFile(projectId: string, path: string): Promise<{ content: string | null }> {
    return this.request(
      "POST",
      `/sandboxes/${projectId}/read-file`,
      { path },
    );
  }

  logs(projectId: string, tailLines = 200): Promise<{ logs: string }> {
    return this.request("GET", `/sandboxes/${projectId}/logs?tail=${tailLines}`);
  }

  startDevServer(projectId: string): Promise<{ previewUrl: string }> {
    return this.request("POST", `/sandboxes/${projectId}/dev-server/start`);
  }

  stopDevServer(projectId: string): Promise<{ ok: true }> {
    return this.request("POST", `/sandboxes/${projectId}/dev-server/stop`);
  }
}
