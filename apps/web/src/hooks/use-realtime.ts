"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { useAuth } from "@clerk/nextjs";
import type {
  PresencePeer,
  WsClientMessage,
  WsServerMessage,
} from "@livestudio/shared/events";

/**
 * Project realtime connection: presence, cursors, terminal streams,
 * agent/file/sandbox broadcasts. Auto-reconnects with backoff and
 * re-sends the hello handshake on each (re)connection.
 */

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:3001";

export interface RealtimeApi {
  connected: boolean;
  peers: PresencePeer[];
  send: (msg: WsClientMessage) => void;
  clientId: string;
  subscribe: (handler: (msg: WsServerMessage) => void) => () => void;
}

export function useRealtime(projectId: string): RealtimeApi {
  const { getToken } = useAuth();
  const [connected, setConnected] = useState(false);
  const [peers, setPeers] = useState<PresencePeer[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const clientIdRef = useRef<string>(
    typeof crypto !== "undefined" ? crypto.randomUUID() : Math.random().toString(36),
  );
  const handlersRef = useRef(new Set<(msg: WsServerMessage) => void>());
  const reconnectRef = useRef<number>(0);
  const closedRef = useRef(false);

  const send = useCallback((msg: WsClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const subscribe = useCallback((handler: (msg: WsServerMessage) => void) => {
    handlersRef.current.add(handler);
    return () => {
      handlersRef.current.delete(handler);
    };
  }, []);

  useEffect(() => {
    closedRef.current = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = async () => {
      const token = await getToken();
      if (!token || closedRef.current) return;

      const ws = new WebSocket(`${WS_URL}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectRef.current = 0;
        ws.send(
          JSON.stringify({
            type: "hello",
            token,
            projectId,
            clientId: clientIdRef.current,
          } satisfies WsClientMessage),
        );
      };

      ws.onmessage = (event) => {
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(event.data as string) as WsServerMessage;
        } catch {
          return;
        }
        switch (msg.type) {
          case "hello_ok":
            setConnected(true);
            setPeers(msg.peers);
            break;
          case "peer_join":
            setPeers((prev) => [...prev.filter((p) => p.clientId !== msg.peer.clientId), msg.peer]);
            break;
          case "peer_leave":
            setPeers((prev) => prev.filter((p) => p.clientId !== msg.clientId));
            break;
          case "peer_cursor":
            setPeers((prev) =>
              prev.map((p) =>
                p.clientId === msg.clientId
                  ? { ...p, cursor: { filePath: msg.filePath, line: msg.line, column: msg.column } }
                  : p,
              ),
            );
            break;
          case "peer_file_open":
            setPeers((prev) =>
              prev.map((p) =>
                p.clientId === msg.clientId ? { ...p, activeFile: msg.filePath } : p,
              ),
            );
            break;
        }
        for (const handler of handlersRef.current) handler(msg);
      };

      ws.onclose = () => {
        setConnected(false);
        wsRef.current = null;
        if (!closedRef.current) {
          const delay = Math.min(30_000, 1_000 * 2 ** reconnectRef.current);
          reconnectRef.current += 1;
          reconnectTimer = setTimeout(() => void connect(), delay);
        }
      };

      ws.onerror = () => ws.close();
    };

    void connect();

    // Heartbeat ping every 25s
    const pingTimer = setInterval(() => send({ type: "ping" }), 25_000);

    return () => {
      closedRef.current = true;
      clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [projectId, getToken, send]);

  return { connected, peers, send, clientId: clientIdRef.current, subscribe };
}
