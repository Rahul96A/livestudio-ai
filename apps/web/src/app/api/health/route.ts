import { prisma } from "@livestudio/db";
import { redis } from "@/server/redis";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const checks: Record<string, boolean> = { web: true, db: false, redis: false };
  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.db = true;
  } catch {
    checks.db = false;
  }
  try {
    checks.redis = (await redis.ping()) === "PONG";
  } catch {
    checks.redis = false;
  }
  const healthy = Object.values(checks).every(Boolean);
  return Response.json({ ok: healthy, checks }, { status: healthy ? 200 : 503 });
}
