import { z } from "zod";
import { defineTool } from "./registry";
import { fail, ok } from "./context";

/**
 * Deployment tool: records a Deployment row and enqueues it on the Redis
 * queue consumed by the deployment worker in the web app. The agent gets
 * back a deployment id it can poll with check_deployment.
 */

export const deployProjectTool = defineTool({
  name: "deploy_project",
  description:
    "Deploy the project to a hosting provider (vercel, railway, netlify, cloudflare, docker). Returns a deployment id; use check_deployment to poll status.",
  schema: z.object({
    provider: z.enum(["vercel", "railway", "netlify", "cloudflare", "docker"]),
  }),
  async execute(args, ctx) {
    const providerEnum = args.provider.toUpperCase() as
      | "VERCEL"
      | "RAILWAY"
      | "NETLIFY"
      | "CLOUDFLARE"
      | "DOCKER";

    const deployment = await ctx.prisma.deployment.create({
      data: {
        projectId: ctx.projectId,
        provider: providerEnum,
        status: "QUEUED",
      },
    });

    // Enqueue for the deploy worker (list-based queue, BRPOP consumer)
    const { createRedis } = await import("./redis");
    const redis = createRedis();
    try {
      await redis.lpush(
        "queue:deployments",
        JSON.stringify({ deploymentId: deployment.id, projectId: ctx.projectId }),
      );
    } finally {
      redis.disconnect();
    }

    return ok(
      `Deployment ${deployment.id} queued for ${args.provider}. Poll with check_deployment.`,
    );
  },
});

export const checkDeploymentTool = defineTool({
  name: "check_deployment",
  description: "Check the status of a deployment started with deploy_project.",
  schema: z.object({
    deployment_id: z.string().min(10).max(40),
  }),
  async execute(args, ctx) {
    const deployment = await ctx.prisma.deployment.findFirst({
      where: { id: args.deployment_id, projectId: ctx.projectId },
    });
    if (!deployment) return fail(`Deployment not found: ${args.deployment_id}`);
    const lines = [
      `status: ${deployment.status}`,
      deployment.url ? `url: ${deployment.url}` : null,
      deployment.error ? `error: ${deployment.error}` : null,
    ].filter(Boolean);
    return deployment.status === "FAILED"
      ? fail(lines.join("\n"))
      : ok(lines.join("\n"));
  },
});
