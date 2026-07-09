import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Standalone output is for the Docker image only; plain `next start` does not
  // serve it correctly. Enable it explicitly in the Docker build.
  ...(process.env.NEXT_OUTPUT_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  // Lint runs as its own CI step; don't block production builds on it.
  eslint: { ignoreDuringBuilds: true },
  outputFileTracingRoot: undefined,
  transpilePackages: [
    "@livestudio/shared",
    "@livestudio/db",
    "@livestudio/ai",
    "@livestudio/agents",
    "@livestudio/mcp-tools",
  ],
  serverExternalPackages: ["ioredis", "@prisma/client"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "25mb",
    },
  },
  webpack: (config, { isServer }) => {
    if (isServer) {
      // Transpiled workspace packages import Node builtins via the `node:`
      // scheme and pull in native/streaming deps. Externalize both as runtime
      // requires so webpack never tries to bundle them (which otherwise throws
      // UnhandledSchemeError / "Can't resolve" in the instrumentation chunk).
      const prev = Array.isArray(config.externals)
        ? config.externals
        : [config.externals].filter(Boolean);
      config.externals = [
        ...prev,
        "ioredis",
        "dockerode",
        "ssh2",
        (
          { request }: { request?: string },
          callback: (err?: null, result?: string) => void,
        ) => {
          if (request?.startsWith("node:")) {
            return callback(null, `commonjs ${request.slice(5)}`);
          }
          return callback();
        },
      ];
    }
    return config;
  },
};

export default nextConfig;
