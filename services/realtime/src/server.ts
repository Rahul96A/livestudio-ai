import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { Redis } from "ioredis";
import { verifyToken } from "@clerk/backend";
import { prisma } from "@livestudio/db";
import { presenceColor } from "@livestudio/shared/utils";
import {
  channels,
  type PresencePeer,
  type WsClientMessage,
  type WsServerMessage,
} from "@livestudio/shared/events";

/**
 * Realtime WebSocket gateway.
 *
 * Responsibilities:
 *  - Authenticate connections with a Clerk session token and authorize
 *    project access against the database.
 *  - Presence: join/leave, cursors, selections, active file — fanned out
 *    to all peers in the same project room across instances via Redis.
 *  - Project chat messages.
 *  - Interactive terminals: browser ⇄ (this service) ⇄ Redis ⇄ sandbox
 *    runtime's PTY bridge.
 *  - Broadcasting agent events, file changes, and sandbox status pushed
 *    by other services onto the project channel.
 */

const PORT = Number(process.env.PORT ?? 3001);
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const CLERK_SECRET_KEY = process.env.CLERK_SECRET_KEY ?? "";
const HEARTBEAT_MS = 30_000;

interface Client {
  ws: WebSocket;
  clientId: string;
  userId: string;
  name: string;
  imageUrl: string | null;
  projectId: string;
  color: string;
  activeFile: string | null;
  cursor: { filePath: string; line: number; column: number } | null;
  terminals: Set<string>;
  alive: boolean;
}

const rooms = new Map<string, Set<Client>>(); // projectId -> clients on this instance

const pub = new Redis(REDIS_URL);
const sub = new Redis(REDIS_URL);

// ------------------------------------------------------------
// Redis fan-in: messages published by other services/instances
// ------------------------------------------------------------

const PROJECT_PATTERN = "project:*";
const TERMINAL_PATTERN = "terminal:*";
const INSTANCE_ID = randomUUID();

void sub.psubscribe(PROJECT_PATTERN, TERMINAL_PATTERN);

sub.on("pmessage", (pattern: string, channel: string, raw: string) => {
  try {
    if (pattern === PROJECT_PATTERN) {
      const projectId = channel.slice("project:".length);
      const parsed = JSON.parse(raw) as WsServerMessage & { __origin?: string };
      // Skip presence frames that originated from this instance (already
      // delivered locally); deliver everything else.
      if (parsed.__origin === INSTANCE_ID) return;
      delete parsed.__origin;
      broadcastLocal(projectId, parsed);
    } else if (pattern === TERMINAL_PATTERN) {
      // channel: terminal:{projectId}:{terminalId} — but NOT terminal:in:/ctl:
      const rest = channel.slice("terminal:".length);
      if (rest.startsWith("in:") || rest.startsWith("ctl:")) return;
      const sep = rest.indexOf(":");
      if (sep === -1) return;
      const projectId = rest.slice(0, sep);
      const terminalId = rest.slice(sep + 1);
      const frame = JSON.parse(raw) as
        | { kind: "data"; data: string }
        | { kind: "exit"; exitCode: number };
      const room = rooms.get(projectId);
      if (!room) return;
      for (const client of room) {
        if (!client.terminals.has(terminalId)) continue;
        if (frame.kind === "data") {
          send(client.ws, {
            type: "terminal_output",
            terminalId,
            data: Buffer.from(frame.data, "base64").toString("utf8"),
          });
        } else {
          send(client.ws, { type: "terminal_exit", terminalId, exitCode: frame.exitCode });
        }
      }
    }
  } catch (e) {
    console.error("[realtime] pmessage error:", e);
  }
});

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------

function send(ws: WebSocket, msg: WsServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastLocal(projectId: string, msg: WsServerMessage, except?: Client): void {
  const room = rooms.get(projectId);
  if (!room) return;
  const payload = JSON.stringify(msg);
  for (const client of room) {
    if (client === except) continue;
    if (client.ws.readyState === WebSocket.OPEN) client.ws.send(payload);
  }
}

/** Broadcast to every instance (local room + Redis for remote instances). */
async function broadcastAll(
  projectId: string,
  msg: WsServerMessage,
  except?: Client,
): Promise<void> {
  broadcastLocal(projectId, msg, except);
  await pub.publish(
    channels.project(projectId),
    JSON.stringify({ ...msg, __origin: INSTANCE_ID }),
  );
}

function peerOf(client: Client): PresencePeer {
  return {
    clientId: client.clientId,
    userId: client.userId,
    name: client.name,
    imageUrl: client.imageUrl,
    color: client.color,
    activeFile: client.activeFile,
    cursor: client.cursor,
  };
}

async function authorize(
  token: string,
  projectId: string,
): Promise<{ userId: string; name: string; imageUrl: string | null } | null> {
  if (!CLERK_SECRET_KEY) return null;
  let clerkUserId: string;
  try {
    const payload = await verifyToken(token, { secretKey: CLERK_SECRET_KEY });
    clerkUserId = payload.sub;
  } catch {
    return null;
  }

  const user = await prisma.user.findUnique({ where: { clerkId: clerkUserId } });
  if (!user || user.deletedAt) return null;

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      deletedAt: null,
      OR: [
        { creatorId: user.id },
        { workspace: { members: { some: { userId: user.id } } } },
        { collaborators: { some: { userId: user.id } } },
        { visibility: "PUBLIC" },
      ],
    },
    select: { id: true },
  });
  if (!project) return null;

  return { userId: user.id, name: user.name ?? user.email, imageUrl: user.imageUrl };
}

// ------------------------------------------------------------
// WebSocket server
// ------------------------------------------------------------

const httpServer = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "realtime" }));
    return;
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

wss.on("connection", (ws) => {
  let client: Client | null = null;
  let helloTimer: NodeJS.Timeout | null = setTimeout(() => ws.close(4401, "hello timeout"), 10_000);

  ws.on("message", (raw) => {
    void (async () => {
      let msg: WsClientMessage;
      try {
        msg = JSON.parse(String(raw)) as WsClientMessage;
      } catch {
        send(ws, { type: "error", message: "invalid JSON", code: "BAD_FRAME" });
        return;
      }

      // First frame must be hello
      if (!client) {
        if (msg.type !== "hello") {
          ws.close(4401, "expected hello");
          return;
        }
        const auth = await authorize(msg.token, msg.projectId);
        if (!auth) {
          ws.close(4403, "unauthorized");
          return;
        }
        if (helloTimer) {
          clearTimeout(helloTimer);
          helloTimer = null;
        }

        client = {
          ws,
          clientId: msg.clientId || randomUUID(),
          userId: auth.userId,
          name: auth.name,
          imageUrl: auth.imageUrl,
          projectId: msg.projectId,
          color: presenceColor(auth.userId),
          activeFile: null,
          cursor: null,
          terminals: new Set(),
          alive: true,
        };

        let room = rooms.get(client.projectId);
        if (!room) {
          room = new Set();
          rooms.set(client.projectId, room);
        }
        const peers = [...room].map(peerOf);
        room.add(client);

        await prisma.presenceSession
          .upsert({
            where: { clientId: client.clientId },
            create: {
              clientId: client.clientId,
              userId: client.userId,
              projectId: client.projectId,
            },
            update: { lastSeenAt: new Date() },
          })
          .catch(() => undefined);

        send(ws, { type: "hello_ok", clientId: client.clientId, peers });
        await broadcastAll(
          client.projectId,
          { type: "peer_join", peer: peerOf(client) },
          client,
        );
        return;
      }

      const c = client;
      switch (msg.type) {
        case "ping":
          send(ws, { type: "pong" });
          break;

        case "cursor":
          c.cursor = { filePath: msg.filePath, line: msg.line, column: msg.column };
          await broadcastAll(
            c.projectId,
            {
              type: "peer_cursor",
              clientId: c.clientId,
              filePath: msg.filePath,
              line: msg.line,
              column: msg.column,
            },
            c,
          );
          break;

        case "selection":
          await broadcastAll(
            c.projectId,
            {
              type: "peer_selection",
              clientId: c.clientId,
              filePath: msg.filePath,
              startLine: msg.startLine,
              startCol: msg.startCol,
              endLine: msg.endLine,
              endCol: msg.endCol,
            },
            c,
          );
          break;

        case "file_open":
          c.activeFile = msg.filePath;
          await broadcastAll(
            c.projectId,
            { type: "peer_file_open", clientId: c.clientId, filePath: msg.filePath },
            c,
          );
          break;

        case "chat":
          if (typeof msg.body === "string" && msg.body.trim().length > 0) {
            await broadcastAll(c.projectId, {
              type: "chat",
              userId: c.userId,
              name: c.name,
              body: msg.body.slice(0, 4000),
              ts: Date.now(),
            });
          }
          break;

        case "terminal_open":
          c.terminals.add(msg.terminalId);
          await pub.publish(
            `terminal:ctl:${c.projectId}`,
            JSON.stringify({
              action: "open",
              terminalId: msg.terminalId,
              cols: msg.cols,
              rows: msg.rows,
            }),
          );
          break;

        case "terminal_input":
          if (c.terminals.has(msg.terminalId)) {
            await pub.publish(`terminal:in:${c.projectId}:${msg.terminalId}`, msg.data);
          }
          break;

        case "terminal_resize":
          if (c.terminals.has(msg.terminalId)) {
            await pub.publish(
              `terminal:ctl:${c.projectId}`,
              JSON.stringify({
                action: "resize",
                terminalId: msg.terminalId,
                cols: msg.cols,
                rows: msg.rows,
              }),
            );
          }
          break;

        case "terminal_close":
          if (c.terminals.delete(msg.terminalId)) {
            await pub.publish(
              `terminal:ctl:${c.projectId}`,
              JSON.stringify({ action: "close", terminalId: msg.terminalId }),
            );
          }
          break;
      }
    })().catch((e) => {
      console.error("[realtime] message handler error:", e);
    });
  });

  ws.on("pong", () => {
    if (client) client.alive = true;
  });

  ws.on("close", () => {
    if (helloTimer) clearTimeout(helloTimer);
    if (!client) return;
    const c = client;
    const room = rooms.get(c.projectId);
    room?.delete(c);
    if (room && room.size === 0) rooms.delete(c.projectId);

    for (const terminalId of c.terminals) {
      void pub.publish(
        `terminal:ctl:${c.projectId}`,
        JSON.stringify({ action: "close", terminalId }),
      );
    }

    void prisma.presenceSession
      .delete({ where: { clientId: c.clientId } })
      .catch(() => undefined);
    void broadcastAll(c.projectId, { type: "peer_leave", clientId: c.clientId });
  });
});

// Heartbeat: terminate dead sockets
const heartbeat = setInterval(() => {
  for (const room of rooms.values()) {
    for (const client of room) {
      if (!client.alive) {
        client.ws.terminate();
        continue;
      }
      client.alive = false;
      client.ws.ping();
    }
  }
}, HEARTBEAT_MS);

httpServer.listen(PORT, () => {
  console.log(`[realtime] listening on :${PORT}`);
});

process.on("SIGTERM", () => {
  clearInterval(heartbeat);
  wss.close();
  httpServer.close();
  pub.disconnect();
  sub.disconnect();
  process.exit(0);
});
