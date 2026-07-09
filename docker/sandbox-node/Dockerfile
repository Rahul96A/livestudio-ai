# LiveStudio sandbox image — the environment user projects run inside.
# Node 20 + pnpm/bun/git + common build deps, non-root user, no extras.
FROM node:20-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      git \
      curl \
      ca-certificates \
      bash \
      procps \
      unzip \
      openssl \
      sqlite3 \
    && rm -rf /var/lib/apt/lists/*

# pnpm via corepack, bun via installer
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
RUN curl -fsSL https://bun.sh/install | bash -s "bun-v1.1.42" \
    && mv /root/.bun/bin/bun /usr/local/bin/bun \
    && ln -s /usr/local/bin/bun /usr/local/bin/bunx \
    && rm -rf /root/.bun

# Non-root user with a writable workspace
RUN useradd --create-home --shell /bin/bash sandbox \
    && mkdir -p /workspace \
    && chown -R sandbox:sandbox /workspace

# Sensible git defaults inside the sandbox
RUN git config --system init.defaultBranch main \
    && git config --system safe.directory /workspace

USER sandbox
WORKDIR /workspace

ENV PNPM_HOME=/home/sandbox/.pnpm \
    PATH=/home/sandbox/.pnpm:$PATH \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NEXT_TELEMETRY_DISABLED=1 \
    DO_NOT_TRACK=1

CMD ["sleep", "infinity"]
