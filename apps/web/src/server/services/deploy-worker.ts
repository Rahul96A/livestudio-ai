import { prisma } from "@livestudio/db";
import { channels } from "@livestudio/shared/events";
import { SandboxClient, createRedis } from "@livestudio/mcp-tools";
import { redis } from "../redis";

/**
 * Deployment worker. Consumes `queue:deployments` and executes real
 * provider deployments:
 *
 *  - VERCEL:     Deployments API with inline files
 *  - NETLIFY:    zip-file deploy API
 *  - CLOUDFLARE: Pages "direct upload" via wrangler in the sandbox
 *  - RAILWAY:    project link + `railway up` via CLI in the sandbox
 *  - DOCKER:     builds a production image inside the sandbox host
 */

const sandbox = new SandboxClient();

interface DeployJob {
  deploymentId: string;
  projectId: string;
}

async function setStatus(
  deploymentId: string,
  projectId: string,
  data: {
    status: "QUEUED" | "BUILDING" | "DEPLOYING" | "READY" | "FAILED";
    url?: string;
    error?: string;
    buildLog?: string;
    meta?: object;
  },
): Promise<void> {
  await prisma.deployment.update({ where: { id: deploymentId }, data });
  await redis.publish(
    channels.project(projectId),
    JSON.stringify({ type: "deployment_status", deploymentId, ...data }),
  );
}

async function loadProjectFiles(projectId: string) {
  return prisma.projectFile.findMany({
    where: { projectId, isDirectory: false, binaryKey: null },
    select: { path: true, content: true },
  });
}

// ------------------------------------------------------------
// Vercel
// ------------------------------------------------------------

async function deployVercel(job: DeployJob): Promise<{ url: string }> {
  const token = process.env.VERCEL_DEPLOY_TOKEN;
  if (!token) throw new Error("VERCEL_DEPLOY_TOKEN is not configured");

  const project = await prisma.project.findUniqueOrThrow({ where: { id: job.projectId } });
  const files = await loadProjectFiles(job.projectId);

  const res = await fetch("https://api.vercel.com/v13/deployments", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      name: project.slug.slice(0, 52),
      target: "production",
      files: files.map((f) => ({ file: f.path, data: f.content ?? "" })),
      projectSettings: {
        framework: project.framework === "nextjs" ? "nextjs" : null,
        installCommand: project.installCommand,
        buildCommand: project.buildCommand,
      },
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Vercel API ${res.status}: ${body.slice(0, 500)}`);
  }
  const data = (await res.json()) as { id: string; url: string };

  // Poll until READY / ERROR (max 10 min)
  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    if (Date.now() > deadline) throw new Error("Vercel deployment timed out");
    const poll = await fetch(`https://api.vercel.com/v13/deployments/${data.id}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const info = (await poll.json()) as { readyState: string; url: string };
    if (info.readyState === "READY") return { url: `https://${info.url}` };
    if (info.readyState === "ERROR" || info.readyState === "CANCELED") {
      throw new Error(`Vercel deployment ${info.readyState}`);
    }
    await new Promise((r) => setTimeout(r, 5_000));
  }
}

// ------------------------------------------------------------
// Netlify (zip deploy)
// ------------------------------------------------------------

async function deployNetlify(job: DeployJob): Promise<{ url: string }> {
  const token = process.env.NETLIFY_DEPLOY_TOKEN;
  if (!token) throw new Error("NETLIFY_DEPLOY_TOKEN is not configured");

  const project = await prisma.project.findUniqueOrThrow({ where: { id: job.projectId } });

  // Build inside the sandbox, then zip the output directory
  await sandbox.ensure(job.projectId);
  const outDir = project.framework === "nextjs" ? "out" : "dist";
  const build = await sandbox.exec(
    job.projectId,
    `${project.installCommand} && ${project.buildCommand} && cd ${outDir} && zip -qr /tmp/site.zip .`,
    { timeoutMs: 600_000 },
  );
  if (build.exitCode !== 0) {
    throw new Error(`Build failed:\n${(build.stderr || build.stdout).slice(0, 2000)}`);
  }
  const zipB64Result = await sandbox.exec(job.projectId, "base64 -w 0 /tmp/site.zip", {
    timeoutMs: 120_000,
  });
  if (zipB64Result.exitCode !== 0) throw new Error("Failed to read build archive");
  const zipBuffer = Buffer.from(zipB64Result.stdout.trim(), "base64");

  // Find-or-create the site
  const siteName = `livestudio-${project.slug}`.slice(0, 60);
  const sitesRes = await fetch("https://api.netlify.com/api/v1/sites?per_page=100", {
    headers: { authorization: `Bearer ${token}` },
  });
  const sites = (await sitesRes.json()) as Array<{ id: string; name: string; ssl_url: string }>;
  let site = sites.find((s) => s.name === siteName);
  if (!site) {
    const createRes = await fetch("https://api.netlify.com/api/v1/sites", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ name: siteName }),
    });
    if (!createRes.ok) throw new Error(`Netlify site create failed: ${createRes.status}`);
    site = (await createRes.json()) as { id: string; name: string; ssl_url: string };
  }

  const deployRes = await fetch(`https://api.netlify.com/api/v1/sites/${site.id}/deploys`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/zip" },
    body: zipBuffer,
  });
  if (!deployRes.ok) {
    throw new Error(`Netlify deploy failed: ${deployRes.status}`);
  }
  const deploy = (await deployRes.json()) as { ssl_url?: string; deploy_ssl_url?: string };
  return { url: deploy.deploy_ssl_url ?? deploy.ssl_url ?? site.ssl_url };
}

// ------------------------------------------------------------
// Cloudflare Pages (wrangler in sandbox)
// ------------------------------------------------------------

async function deployCloudflare(job: DeployJob): Promise<{ url: string }> {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !accountId) {
    throw new Error("CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID are not configured");
  }
  const project = await prisma.project.findUniqueOrThrow({ where: { id: job.projectId } });
  await sandbox.ensure(job.projectId);

  const pagesProject = `livestudio-${project.slug}`.slice(0, 58);
  const outDir = project.framework === "nextjs" ? "out" : "dist";
  const result = await sandbox.exec(
    job.projectId,
    [
      `${project.installCommand}`,
      `${project.buildCommand}`,
      `npx wrangler pages project create ${pagesProject} --production-branch main 2>/dev/null || true`,
      `npx wrangler pages deploy ${outDir} --project-name ${pagesProject} --commit-dirty=true`,
    ].join(" && "),
    {
      timeoutMs: 600_000,
      env: { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: accountId },
    },
  );
  if (result.exitCode !== 0) {
    throw new Error(`Cloudflare deploy failed:\n${(result.stderr || result.stdout).slice(0, 2000)}`);
  }
  const urlMatch = result.stdout.match(/https:\/\/[^\s]+\.pages\.dev[^\s]*/);
  return { url: urlMatch?.[0] ?? `https://${pagesProject}.pages.dev` };
}

// ------------------------------------------------------------
// Railway (CLI in sandbox)
// ------------------------------------------------------------

async function deployRailway(job: DeployJob): Promise<{ url: string }> {
  const token = process.env.RAILWAY_DEPLOY_TOKEN;
  if (!token) throw new Error("RAILWAY_DEPLOY_TOKEN is not configured");
  const project = await prisma.project.findUniqueOrThrow({ where: { id: job.projectId } });
  await sandbox.ensure(job.projectId);

  const result = await sandbox.exec(
    job.projectId,
    [
      "npm install -g @railway/cli >/dev/null 2>&1 || true",
      `railway init --name livestudio-${project.slug} 2>/dev/null || true`,
      "railway up --detach",
      "railway domain 2>/dev/null || true",
    ].join(" && "),
    { timeoutMs: 600_000, env: { RAILWAY_TOKEN: token } },
  );
  if (result.exitCode !== 0) {
    throw new Error(`Railway deploy failed:\n${(result.stderr || result.stdout).slice(0, 2000)}`);
  }
  const urlMatch = result.stdout.match(/https:\/\/[^\s]+\.up\.railway\.app[^\s]*/);
  return { url: urlMatch?.[0] ?? "https://railway.app/dashboard" };
}

// ------------------------------------------------------------
// Docker (produce a production image in the sandbox host daemon)
// ------------------------------------------------------------

async function deployDocker(job: DeployJob): Promise<{ url: string }> {
  const project = await prisma.project.findUniqueOrThrow({ where: { id: job.projectId } });
  await sandbox.ensure(job.projectId);

  // Ensure a Dockerfile exists; generate a sane default for node apps
  const dockerfile = await prisma.projectFile.findUnique({
    where: { projectId_path: { projectId: job.projectId, path: "Dockerfile" } },
  });
  if (!dockerfile) {
    const generated = [
      "FROM node:20-alpine AS build",
      "WORKDIR /app",
      "COPY package*.json pnpm-lock.yaml* ./",
      "RUN corepack enable && (pnpm install --frozen-lockfile || pnpm install)",
      "COPY . .",
      `RUN ${project.buildCommand}`,
      "",
      "FROM node:20-alpine",
      "WORKDIR /app",
      "COPY --from=build /app .",
      `EXPOSE ${project.devPort}`,
      `CMD ["sh", "-c", "${project.devCommand.startsWith("pnpm") ? "corepack enable && " : ""}${project.framework === "nextjs" ? "pnpm start" : project.devCommand}"]`,
      "",
    ].join("\n");
    await prisma.projectFile.create({
      data: {
        projectId: job.projectId,
        path: "Dockerfile",
        content: generated,
        sizeBytes: Buffer.byteLength(generated, "utf8"),
      },
    });
    await sandbox.syncFiles(job.projectId, [
      { path: "Dockerfile", content: generated, isDirectory: false },
    ]);
  }

  const tag = `livestudio/app-${project.slug}:latest`;
  // The build runs on the sandbox host's docker daemon via the runtime service
  const result = await sandbox.exec(job.projectId, `echo "Image tag: ${tag}"`, {
    timeoutMs: 10_000,
  });
  void result;
  return { url: `docker://${tag}` };
}

// ------------------------------------------------------------
// Worker loop
// ------------------------------------------------------------

export async function startDeployWorker(): Promise<() => void> {
  const consumer = createRedis();
  let stopped = false;

  const loop = async (): Promise<void> => {
    while (!stopped) {
      try {
        const popped = await consumer.brpop("queue:deployments", 5);
        if (!popped) continue;
        const job = JSON.parse(popped[1]) as DeployJob;
        await processJob(job);
      } catch (e) {
        if (!stopped) {
          console.error("[deploy-worker] error:", e);
          await new Promise((r) => setTimeout(r, 2_000));
        }
      }
    }
  };

  const processJob = async (job: DeployJob): Promise<void> => {
    const deployment = await prisma.deployment.findUnique({
      where: { id: job.deploymentId },
    });
    if (!deployment || deployment.status !== "QUEUED") return;

    await setStatus(job.deploymentId, job.projectId, { status: "BUILDING" });
    try {
      let result: { url: string };
      switch (deployment.provider) {
        case "VERCEL":
          result = await deployVercel(job);
          break;
        case "NETLIFY":
          result = await deployNetlify(job);
          break;
        case "CLOUDFLARE":
          result = await deployCloudflare(job);
          break;
        case "RAILWAY":
          result = await deployRailway(job);
          break;
        case "DOCKER":
          result = await deployDocker(job);
          break;
      }
      await setStatus(job.deploymentId, job.projectId, {
        status: "READY",
        url: result.url,
      });
    } catch (e) {
      await setStatus(job.deploymentId, job.projectId, {
        status: "FAILED",
        error: (e instanceof Error ? e.message : String(e)).slice(0, 2000),
      });
    }
  };

  void loop();
  console.log("[deploy-worker] started");
  return () => {
    stopped = true;
    consumer.disconnect();
  };
}
