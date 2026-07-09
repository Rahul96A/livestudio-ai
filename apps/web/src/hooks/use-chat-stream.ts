"use client";

import { useCallback, useRef, useState } from "react";
import type { ChatStreamEvent, ArtifactPayload } from "@livestudio/shared/events";
import { parseSseStream } from "@livestudio/ai";

/**
 * Drives the /api/chat/stream SSE endpoint. Exposes the in-flight
 * assistant message (text + reasoning + artifacts), streaming state, and
 * a stop() that aborts generation (persisting the partial server-side).
 */

export interface StreamingMessage {
  id: string;
  text: string;
  reasoning: string;
  artifacts: ArtifactPayload[];
}

export interface SendOptions {
  conversationId: string;
  content: string;
  modelId: string;
  parentMessageId?: string;
  reasoningEffort?: "off" | "low" | "medium" | "high";
  attachments?: Array<{ name: string; mimeType: string; dataBase64: string }>;
}

export function useChatStream(onComplete: () => void) {
  const [streaming, setStreaming] = useState(false);
  const [message, setMessage] = useState<StreamingMessage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const send = useCallback(
    async (opts: SendOptions) => {
      setError(null);
      setStreaming(true);
      setMessage({ id: "pending", text: "", reasoning: "", artifacts: [] });

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch("/api/chat/stream", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(opts),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          const body = await res.json().catch(() => ({ error: "Request failed" }));
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }

        for await (const record of parseSseStream(res.body, controller.signal)) {
          if (record.data === "") continue;
          const event = JSON.parse(record.data) as ChatStreamEvent;
          switch (event.type) {
            case "message_start":
              setMessage({ id: event.messageId, text: "", reasoning: "", artifacts: [] });
              break;
            case "text_delta":
              setMessage((m) => (m ? { ...m, text: m.text + event.delta } : m));
              break;
            case "reasoning_delta":
              setMessage((m) => (m ? { ...m, reasoning: m.reasoning + event.delta } : m));
              break;
            case "artifact":
              setMessage((m) =>
                m ? { ...m, artifacts: [...m.artifacts, event.artifact] } : m,
              );
              break;
            case "error":
              setError(event.message);
              break;
            case "message_end":
              break;
          }
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : "Stream failed");
        }
      } finally {
        setStreaming(false);
        setMessage(null);
        abortRef.current = null;
        onComplete();
      }
    },
    [onComplete],
  );

  return { send, stop, streaming, message, error };
}
