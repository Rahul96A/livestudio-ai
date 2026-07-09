"use client";

import { useEffect, useRef } from "react";
import { Plus } from "lucide-react";
import type { RealtimeApi } from "@/hooks/use-realtime";
import type { WsServerMessage } from "@livestudio/shared/events";
import { Button } from "@/components/ui/button";
// xterm styles (side-effect import; bundled by webpack)
import "@xterm/xterm/css/xterm.css";

/**
 * xterm.js terminal bound to the sandbox PTY over the realtime WebSocket.
 * Input flows client → realtime → sandbox bridge → container shell;
 * output flows back the same path and is written to the terminal.
 */

export function TerminalPanel({
  projectId,
  realtime,
  active,
}: {
  projectId: string;
  realtime: RealtimeApi;
  active: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<import("@xterm/xterm").Terminal | null>(null);
  const fitRef = useRef<import("@xterm/addon-fit").FitAddon | null>(null);
  const terminalIdRef = useRef<string>(
    typeof crypto !== "undefined" ? crypto.randomUUID() : Math.random().toString(36).slice(2),
  );
  const openedRef = useRef(false);

  useEffect(() => {
    if (!containerRef.current || termRef.current) return;
    let disposed = false;

    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
      ]);
      if (disposed || !containerRef.current) return;

      const term = new Terminal({
        fontFamily: "var(--font-mono), monospace",
        fontSize: 12,
        cursorBlink: true,
        theme: {
          background: "#00000000",
          foreground: "#e4e4e7",
          cursor: "#a78bfa",
          selectionBackground: "#a78bfa40",
        },
        allowTransparency: true,
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(containerRef.current);
      fit.fit();

      termRef.current = term;
      fitRef.current = fit;

      const terminalId = terminalIdRef.current;
      realtime.send({
        type: "terminal_open",
        terminalId,
        cols: term.cols,
        rows: term.rows,
      });
      openedRef.current = true;
      term.writeln("\x1b[90mConnecting to sandbox…\x1b[0m");

      term.onData((data) => {
        realtime.send({ type: "terminal_input", terminalId, data });
      });
    })();

    return () => {
      disposed = true;
      if (openedRef.current) {
        realtime.send({ type: "terminal_close", terminalId: terminalIdRef.current });
      }
      termRef.current?.dispose();
      termRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // Consume terminal output frames
  useEffect(() => {
    const unsub = realtime.subscribe((msg: WsServerMessage) => {
      if (msg.type === "terminal_output" && msg.terminalId === terminalIdRef.current) {
        termRef.current?.write(msg.data);
      } else if (msg.type === "terminal_exit" && msg.terminalId === terminalIdRef.current) {
        termRef.current?.writeln(`\r\n\x1b[90m[process exited with code ${msg.exitCode}]\x1b[0m`);
      }
    });
    return unsub;
  }, [realtime]);

  // Refit when tab becomes visible / on resize
  useEffect(() => {
    if (!active) return;
    const refit = () => {
      fitRef.current?.fit();
      const term = termRef.current;
      if (term) {
        realtime.send({
          type: "terminal_resize",
          terminalId: terminalIdRef.current,
          cols: term.cols,
          rows: term.rows,
        });
      }
    };
    const id = setTimeout(refit, 50);
    window.addEventListener("resize", refit);
    return () => {
      clearTimeout(id);
      window.removeEventListener("resize", refit);
    };
  }, [active, realtime]);

  const newSession = () => {
    const term = termRef.current;
    if (!term) return;
    realtime.send({ type: "terminal_close", terminalId: terminalIdRef.current });
    terminalIdRef.current =
      typeof crypto !== "undefined" ? crypto.randomUUID() : Math.random().toString(36).slice(2);
    term.reset();
    realtime.send({
      type: "terminal_open",
      terminalId: terminalIdRef.current,
      cols: term.cols,
      rows: term.rows,
    });
  };

  return (
    <div className="flex h-full flex-col bg-zinc-50 dark:bg-zinc-950">
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border px-2">
        <span className="text-[11px] font-medium text-muted-foreground">bash · sandbox</span>
        <Button variant="ghost" size="iconSm" onClick={newSession} aria-label="New terminal">
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </div>
      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden" />
    </div>
  );
}
