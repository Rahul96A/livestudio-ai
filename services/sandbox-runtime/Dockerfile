# Sandbox runtime orchestrator service
FROM node:20-bookworm-slim AS base
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /repo

FROM base AS deps
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
COPY services/sandbox-runtime/package.json services/sandbox-runtime/
RUN pnpm install --frozen-lockfile --filter @livestudio/sandbox-runtime... || \
    pnpm install --filter @livestudio/sandbox-runtime...

FROM base AS build
COPY --from=deps /repo /repo
COPY tsconfig.base.json ./
COPY packages/db packages/db
COPY packages/shared packages/shared
COPY services/sandbox-runtime services/sandbox-runtime
RUN pnpm --filter @livestudio/db db:generate \
    && pnpm --filter @livestudio/sandbox-runtime build

FROM node:20-bookworm-slim AS runtime
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /repo
COPY --from=build /repo /repo
ENV NODE_ENV=production
EXPOSE 4001
CMD ["node", "services/sandbox-runtime/dist/server.js"]
