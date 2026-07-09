<div align="center">

# ⚡ LiveStudio AI

### Build apps by talking to AI — plan, code, preview, and deploy in one live workspace.

An AI-powered live coding platform where you describe an app in natural language and a
team of specialized AI agents builds it in real time — writing files, running commands,
installing packages, previewing instantly, and deploying with one click.

**In the spirit of** Lovable · Bolt.new · v0 · Replit AI · Cursor · Windsurf

![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Next.js](https://img.shields.io/badge/Next.js-15-black)
![React](https://img.shields.io/badge/React-19-149eca)
![Prisma](https://img.shields.io/badge/Prisma-6-2d3748)
![License](https://img.shields.io/badge/license-MIT-green)

</div>

---

## ✨ Highlights

- 🧠 **Real multi-agent engine** — a Planner decomposes your goal, then Architect, Frontend,
  Backend, Database, DevOps, QA, Security, Reviewer, and Refactor agents execute it through a
  **LangGraph** state machine, editing real files and running real commands.
- 💬 **Streaming AI chat** — token-by-token responses, markdown + syntax highlighting,
  reasoning/thinking mode, artifacts, stop / retry / continue, edit-and-resend, and full
  conversation **branching**.
- 🖥️ **Full in-browser IDE** — Monaco editor with tabs, a virtual-filesystem explorer, live
  preview (responsive device modes), an integrated terminal wired to the sandbox PTY, and a
  change-history diff panel with one-click revert.
- 📦 **Sandboxed runtime** — every project runs in its own resource-limited Docker container:
  install packages, run dev servers, execute git, get an instant preview URL.
- 🔀 **Any model, switchable mid-chat** — Claude, GPT, Gemini, DeepSeek, Llama, OpenRouter.
- 🚀 **One-click deploy** — Vercel, Netlify, Cloudflare, Railway, or Docker.
- 👥 **Realtime collaboration** — presence, live cursors, comments, and project chat over WebSocket.
- 💳 **Billing & admin** — Stripe subscriptions, credit metering, usage analytics, admin panel.

---

## 🧱 Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | Next.js 15, React 19, TypeScript (strict), Tailwind CSS, Radix UI, Framer Motion, React Query, React Hook Form, Zod, Monaco, xterm.js |
| **Backend** | Node.js, Next.js API routes, tRPC, Prisma, PostgreSQL, Redis |
| **Auth** | Clerk (Google / GitHub / Email) |
| **AI** | OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter — unified streaming layer |
| **Agents** | LangGraph multi-agent orchestration |
| **Tools** | Model Context Protocol (MCP) tool servers |
| **Streaming** | Server-Sent Events (chat + agent runs) |
| **Realtime** | WebSocket gateway with Redis pub/sub fan-out |
| **Runtime** | Docker (per-project sandbox containers) |
| **Deploy** | Docker, Kubernetes-ready, Vercel, Railway, AWS |
| **Observability** | PostHog, Sentry, OpenTelemetry-ready |

---

## 🗂️ Monorepo Structure

A pnpm + Turborepo workspace:

```
apps/
  web/                 Next.js 15 app — UI, tRPC API, SSE streaming, webhooks, queue workers
packages/
  db/                  Prisma schema + client + seed (30+ models)
  shared/              Types, Zod schemas, model catalog, plans, crypto, event contracts, utils
  ai/                  Provider adapters (Anthropic, OpenAI-compatible, Gemini) + streaming client
  agents/              LangGraph multi-agent engine + agent-run worker
  mcp-tools/           Tool implementations (fs / git / terminal / db / web / deploy) + MCP server
services/
  sandbox-runtime/     Fastify service orchestrating per-project Docker containers
  realtime/            WebSocket gateway (presence, cursors, terminals, broadcasts)
docker/
  sandbox-node/        The hardened image user projects run inside
k8s/                   Production Kubernetes manifests (HPA, ingress, services)
docs/                  Architecture deep-dive
```

---

## 🚀 Getting Started

### Prerequisites

- **Node.js 20+** and **pnpm 9+**
- **Docker** (for PostgreSQL, Redis, and project sandboxes)

### 1. Install & configure

```bash
pnpm install
cp .env.example .env        # then fill in the values below
```

**Minimum required** to boot:

| Variable | Where to get it |
| --- | --- |
| `DATABASE_URL` | Postgres (docker compose provides one) |
| `REDIS_URL` | Redis (docker compose provides one) |
| `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | [dashboard.clerk.com](https://dashboard.clerk.com) |
| `ANTHROPIC_API_KEY` *(or another provider)* | your AI provider |
| `ENCRYPTION_MASTER_KEY` | `openssl rand -hex 32` |

Optional: `STRIPE_*` (billing), `*_DEPLOY_TOKEN` (deployments), `TAVILY_API_KEY` (web search),
`NEXT_PUBLIC_POSTHOG_KEY` / `SENTRY_DSN` (analytics).

### 2. Start infrastructure

```bash
docker compose up -d postgres redis
```

### 3. Database

```bash
pnpm db:generate
pnpm db:push
pnpm db:seed                 # loads starter templates
```

### 4. Build the sandbox image (once)

```bash
docker build -t livestudio/sandbox-node:latest -f docker/sandbox-node/Dockerfile .
```

### 5. Run

```bash
pnpm dev
# web       → http://localhost:3000
# realtime  → ws://localhost:3001
# sandbox   → http://localhost:4001
```

For sandboxes / preview / terminal, also run the two services:

```bash
pnpm --filter @livestudio/sandbox-runtime dev
pnpm --filter @livestudio/realtime dev
```

---

## 📜 Scripts

```bash
pnpm dev            # all apps/services in watch mode
pnpm build          # turbo build across the monorepo
pnpm typecheck      # strict TypeScript everywhere
pnpm lint           # eslint
pnpm test           # vitest unit tests
pnpm test:e2e       # playwright end-to-end
pnpm db:studio      # Prisma Studio
pnpm db:migrate     # create & apply a migration
```

---

## 🧠 How the AI Engine Works

```
User goal ─▶ Planner ─▶ [Architect → Frontend → Backend → Database → DevOps → QA → Security → Reviewer → Refactor]
                          each agent runs a tool loop against the real project (LangGraph state machine)
```

1. **Chat** → `POST /api/chat/stream` streams tokens (SSE) from the unified provider layer,
   persists the message tree + artifacts + token usage, and debits credits.
2. **Agent build** → tRPC enqueues an `AgentRun`; a worker drives the LangGraph engine. Each
   agent calls the shared MCP tools, which mutate the Postgres virtual filesystem **and** sync
   into the sandbox container. Every step and file edit is published to Redis and streamed to
   the client via `/api/agent/{id}/stream`.
3. **Preview / terminal** → the sandbox-runtime service runs the dev server and PTYs; the
   realtime service bridges browser ⇄ Redis ⇄ container.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full deep-dive.

---

## 🔒 Security

- Path-traversal-safe virtual filesystem (validated on every trust boundary).
- SSRF guard on all outbound fetches (private/link-local/metadata IPs blocked).
- Secrets encrypted at rest with **AES-256-GCM**; git tokens injected ephemerally, never on disk.
- Per-user sliding-window rate limiting (Redis).
- Sandboxes run **non-root**, cap-dropped, `no-new-privileges`, with CPU / memory / pids limits
  and idle reaping.
- Signed Clerk and Stripe webhooks; strict security headers (HSTS, X-Frame-Options, etc.).

---

## ☁️ Deployment

- **Docker** — `docker compose up` for the full stack; per-service Dockerfiles included.
- **Kubernetes** — manifests in [`k8s/`](k8s/) with HPA, ingress (SSE-tuned), and isolated
  sandbox nodes.
- **Vercel / Railway / Netlify / Cloudflare** — supported both as *hosting for this platform*
  and as *deploy targets* for the apps it builds.

---

## 🧪 Testing

- **Vitest** — unit tests for the AI streaming layer, agent diffing, credit math, and schema guards.
- **Playwright** — end-to-end smoke tests for the marketing site and auth gating.
- **CI** — GitHub Actions runs typecheck, lint, unit tests, and build on every push/PR.

---

## 👤 Author

**Rahul** — creator & maintainer
📧 rahulanandpara24@gmail.com · 🐙 [@Rahul96A](https://github.com/Rahul96A)

See [`AUTHORS.md`](AUTHORS.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md).

---

## 📄 License

Released under the [MIT License](LICENSE) — © Rahul.
