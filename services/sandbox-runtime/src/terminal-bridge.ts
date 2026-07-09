import { Redis } from "ioredis";
import type { Duplex } from "node:stream";
import { channels } from "@livestudio/shared/events";
import { docker, findContainer, touchActivity, WORKDIR } from "./manager.js";

/**
 * Interactive terminal bridge.
 *
 * The realtime WebSocket service publishes control frames to
 * `terminal:ctl:{projectId}` and input to `terminal:in:{projectId}:{terminalId}`.
 * This bridge attaches a TTY exec to the project container and publishes
 * output to `terminal:{projectId}:{terminalId}` (shared channel helper).
 */

interface Session {
  stream: Duplex;
  resize: (cols: number, rows: number) => Promise<void>;
  close: () => void;
}

const sessions = new Map<string, Session>(); // `${projectId}:${terminalId}`

const ctlPattern = "terminal:ctl:*";
const inPattern = "terminal:in:*";

interface CtlFrame {
  action: "open" | "close" | "resize";
  terminalId: string;
  cols?: number;
  rows?: number;
}

export function startTerminalBridge(redisUrl: string): () => Promise<void> {
  const sub = new Redis(redisUrl);
  const pub = new Redis(redisUrl);

  void sub.psubscribe(ctlPattern, inPattern);

  sub.on("pmessage", (pattern: string, channel: string, message: string) => {
    void (async () => {
      try {
        if (pattern === ctlPattern) {
          const projectId = channel.slice("terminal:ctl:".length);
          const frame = JSON.parse(message) as CtlFrame;
          await handleControl(pub, projectId, frame);
        } else if (pattern === inPattern) {
          const rest = channel.slice("terminal:in:".length);
          const sep = rest.indexOf(":");
          if (sep === -1) return;
          const projectId = rest.slice(0, sep);
          const terminalId = rest.slice(sep + 1);
          const session = sessions.get(`${projectId}:${terminalId}`);
          session?.stream.write(message);
        }
      } catch (e) {
        console.error("[terminal-bridge] error:", e);
      }
    })();
  });

  async function handleControl(
    publisher: Redis,
    projectId: string,
    frame: CtlFrame,
  ): Promise<void> {
    const key = `${projectId}:${frame.terminalId}`;

    if (frame.action === "close") {
      sessions.get(key)?.close();
      sessions.delete(key);
      return;
    }

    if (frame.action === "resize") {
      const session = sessions.get(key);
      if (session && frame.cols && frame.rows) {
        await session.resize(frame.cols, frame.rows).catch(() => undefined);
      }
      return;
    }

    // action === "open"
    if (sessions.has(key)) return;
    const container = await findContainer(projectId);
    if (!container) {
      await publisher.publish(
        channels.terminal(projectId, frame.terminalId),
        JSON.stringify({ kind: "exit", exitCode: 1, reason: "sandbox not running" }),
      );
      return;
    }

    const exec = await container.exec({
      Cmd: ["/bin/bash", "-l"],
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
      Tty: true,
      WorkingDir: WORKDIR,
      User: "sandbox",
      Env: ["TERM=xterm-256color"],
    });

    const stream = (await exec.start({ hijack: true, stdin: true, Tty: true })) as Duplex;

    if (frame.cols && frame.rows) {
      await exec.resize({ w: frame.cols, h: frame.rows }).catch(() => undefined);
    }

    const outChannel = channels.terminal(projectId, frame.terminalId);

    stream.on("data", (data: Buffer) => {
      void publisher.publish(
        outChannel,
        JSON.stringify({ kind: "data", data: data.toString("base64") }),
      );
      void touchActivity(projectId);
    });

    const onEnd = () => {
      void (async () => {
        let exitCode = 0;
        try {
          const info = await exec.inspect();
          exitCode = info.ExitCode ?? 0;
        } catch {
          exitCode = 1;
        }
        await publisher.publish(outChannel, JSON.stringify({ kind: "exit", exitCode }));
      })();
      sessions.delete(key);
    };
    stream.on("end", onEnd);
    stream.on("close", onEnd);

    sessions.set(key, {
      stream,
      resize: (cols, rows) => exec.resize({ w: cols, h: rows }),
      close: () => stream.destroy(),
    });
    void docker; // keep import referenced for type resolution
  }

  return async () => {
    for (const session of sessions.values()) session.close();
    sessions.clear();
    sub.disconnect();
    pub.disconnect();
  };
}
