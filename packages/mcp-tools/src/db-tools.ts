import { z } from "zod";
import { truncate } from "@livestudio/shared/utils";
import { defineTool } from "./registry";
import { fail, ok } from "./context";

/**
 * Database tools for the *user's project* database (SQLite/Postgres/MySQL
 * inside the sandbox), driven through Prisma CLI commands in the container.
 * They never touch the platform's own database.
 */

export const prismaMigrateTool = defineTool({
  name: "prisma_migrate",
  description:
    "Run Prisma migrations for the project's database inside the sandbox. action=dev creates & applies a migration; action=deploy applies pending migrations; action=push syncs schema without migrations (prototyping).",
  schema: z.object({
    action: z.enum(["dev", "deploy", "push"]),
    migration_name: z
      .string()
      .max(80)
      .regex(/^[a-zA-Z0-9_-]*$/)
      .optional(),
  }),
  async execute(args, ctx) {
    await ctx.sandbox.ensure(ctx.projectId);
    let cmd: string;
    switch (args.action) {
      case "dev":
        cmd = `npx prisma migrate dev --name ${args.migration_name || "migration"} --skip-generate && npx prisma generate`;
        break;
      case "deploy":
        cmd = "npx prisma migrate deploy && npx prisma generate";
        break;
      case "push":
        cmd = "npx prisma db push && npx prisma generate";
        break;
    }
    const result = await ctx.sandbox.exec(ctx.projectId, cmd, { timeoutMs: 300_000 });
    const out = [result.stdout, result.stderr].filter(Boolean).join("\n");
    return result.exitCode === 0 ? ok(truncate(out, 30_000)) : fail(truncate(out, 30_000));
  },
});

export const prismaStudioTool = defineTool({
  name: "prisma_studio",
  description:
    "Start Prisma Studio for the project's database inside the sandbox and return its URL.",
  schema: z.object({}),
  async execute(_args, ctx) {
    await ctx.sandbox.ensure(ctx.projectId);
    // Studio runs detached on port 5555; the sandbox proxy exposes it.
    const result = await ctx.sandbox.exec(
      ctx.projectId,
      "nohup npx prisma studio --port 5555 --browser none > /tmp/prisma-studio.log 2>&1 & sleep 2 && echo started",
      { timeoutMs: 30_000 },
    );
    if (result.exitCode !== 0) {
      return fail(result.stderr || result.stdout || "Failed to start Prisma Studio");
    }
    const status = await ctx.sandbox.status(ctx.projectId);
    const base = status.previewUrl?.replace(/\/$/, "");
    return ok(
      base
        ? `Prisma Studio started: ${base.replace(/:\d+$/, "")}:5555 (proxied port 5555)`
        : "Prisma Studio started on port 5555 inside the sandbox.",
    );
  },
});

export const runSqlTool = defineTool({
  name: "run_sql",
  description:
    "Execute a SQL statement against the project's database via `prisma db execute`. Use for inspections and small data fixes; use prisma_migrate for schema changes.",
  schema: z.object({
    sql: z.string().min(1).max(20_000),
  }),
  async execute(args, ctx) {
    await ctx.sandbox.ensure(ctx.projectId);
    // Write the statement to a temp file inside the container to avoid
    // any shell interpolation of the SQL text.
    const b64 = Buffer.from(args.sql, "utf8").toString("base64");
    const cmd = `echo '${b64}' | base64 -d > /tmp/query.sql && npx prisma db execute --file /tmp/query.sql --schema prisma/schema.prisma`;
    const result = await ctx.sandbox.exec(ctx.projectId, cmd, { timeoutMs: 60_000 });
    const out = [result.stdout, result.stderr].filter(Boolean).join("\n");
    return result.exitCode === 0
      ? ok(truncate(out || "OK", 30_000))
      : fail(truncate(out, 30_000));
  },
});
