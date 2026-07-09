# LiveStudio AI — Architecture

This document explains how the pieces fit together and why.

## Design principles

- **Postgres is the source of truth** for the project filesystem. The sandbox
  container is a *materialized mirror*, rebuilt on start and kept in sync on
  every edit. This means the workspace survives sandbox restarts and idle
  reaping, and the AI can operate even when no container is running.
- **One tool layer, two callers.** Human actions (via tRPC) and agent actions
  (via the engine) execute the exact same `@livestudio/mcp-tools`
  implementations, so behavior can never drift between them.
- **Everything that streams uses one event vocabulary** defined in
  `@livestudio/shared/events`, shared verbatim by the SSE routes, the agent
  engine, the realtime service, and the React consumers.
- **Money is integer math.** Costs are micro-USD `bigint`; credits are
  micro-credits `bigint`. No floats touch billing.

## Request/streaming topology

```
                       ┌──────────────────────────────────────────┐
   Browser  ── tRPC ──▶│  Next.js app (apps/web)                   │
      │                │   • routers (project/file/chat/agent/…)   │
      │  SSE (chat)    │   • /api/chat/stream  → @livestudio/ai    │
      ├───────────────▶│   • /api/agent/[id]/stream ← Redis pubsub │
      │                │   • webhooks (clerk, stripe)              │
      │                │   • instrumentation → agent+deploy workers│
      │                └───────┬───────────────┬──────────────────┘
      │                        │               │
      │ WebSocket              │ enqueue       │ tool exec / file sync
      ▼                        ▼               ▼
 ┌──────────┐          ┌──────────────┐  ┌──────────────────┐
 │ realtime │◀── Redis ─│ agent worker │  │ sandbox-runtime  │
 │ service  │  pub/sub  │ (LangGraph)  │─▶│ (Docker per proj)│
 └────┬─────┘          └──────────────┘  └────────┬─────────┘
      │  terminal bridge (Redis)  ◀───────────────┘
      ▼
  Postgres + Redis
```

## The multi-agent engine

`packages/agents` compiles a LangGraph `StateGraph`:

```
START → plan ──(steps)──▶ execute ⟲ (one node run per plan step) ──▶ END
```

- **plan** — the Planner LLM returns a strict JSON plan: an ordered list of
  steps, each tagged with the responsible agent and precise instructions.
- **execute** — for each step, `runAgentLoop` runs the assigned agent with an
  agent-specific system prompt and a *scoped toolset* (e.g. the Database agent
  gets filesystem + terminal + prisma tools; the Frontend agent gets fs +
  terminal + web). The loop streams the LLM turn, executes tool calls, feeds
  results back, and repeats until the agent stops calling tools or emits
  `DONE:`/`BLOCKED:`.

State (plan, cursor, per-step notes, accumulated token usage, failure flag)
lives in a typed `Annotation.Root`. Conditional edges loop `execute` until the
cursor exhausts the plan or a step hard-fails.

The `runner` wraps this with persistence and observability: it snapshots the
project first (undo point), records each `AgentStep`, converts every file
mutation into an `EditOperation` with a real unified diff (LCS-based), publishes
every event to Redis, meters tokens/credits, and writes a `UsageRecord`.

Cancellation is cooperative: the API sets `agent-run:cancel:{runId}` in Redis;
the runner polls it between steps and aborts in-flight LLM calls via an
`AbortController`.

## The AI provider layer

`packages/ai` normalizes three wire formats behind one `ChatProvider.stream`
async generator yielding `StreamChunk`s:

- **Anthropic** Messages API (native tool use, vision, extended thinking).
- **OpenAI-compatible** — shared by OpenAI, DeepSeek, and OpenRouter (streamed
  parallel tool calls, `reasoning_content`).
- **Google** Gemini `streamGenerateContent`.

`streamCompletion` adds retry-with-backoff *before the first token* (a stream
that dies mid-flight is surfaced to the caller, which owns resume semantics).
`complete` accumulates a full result for non-interactive callers like the
Planner.

## The virtual filesystem & sandbox sync

`ProjectFile` rows hold path + content + hash. Filesystem tools:

1. mutate the row(s) in a transaction,
2. record an `EditOperation` (with before/after `FileBlob`s for revert),
3. best-effort `syncFiles` into the container (tar stream via
   sandbox-runtime), and
4. publish `files_changed` so open editors refetch.

On sandbox start, the runtime does a full tree sync from Postgres, so a fresh
container always reflects the true project state.

## Realtime

`services/realtime` authenticates each WebSocket with a Clerk token, authorizes
project access against Postgres, and maintains per-project rooms. Presence,
cursors, and chat fan out locally and across instances via Redis pub/sub
(origin-stamped to avoid echo). Terminal I/O is bridged through Redis to the
sandbox-runtime's PTY sessions.

## Scaling

- The web app is stateless and horizontally scalable. Set
  `RUN_WORKERS_IN_WEB=false` on the user-facing web pods and run a separate
  deployment of the **same image** with `RUN_WORKERS_IN_WEB=true` as dedicated
  queue-worker pods (its `instrumentation.register()` starts the agent and
  deploy workers).
- Realtime scales horizontally because all cross-instance fan-out is via Redis.
- Sandbox-runtime scales on dedicated, tainted nodes with a hardened container
  runtime (gVisor/sysbox recommended in production).

See `k8s/` for reference manifests including HPA.
