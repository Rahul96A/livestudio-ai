import { errors } from "@livestudio/shared/errors";
import { redis } from "./redis";

/**
 * Sliding-window rate limiter on Redis sorted sets. Atomic via a single
 * pipelined transaction; keys expire automatically.
 */

export interface RateLimitRule {
  /** Unique bucket name, e.g. "chat-send" */
  name: string;
  /** Max operations allowed within the window */
  limit: number;
  /** Window length in seconds */
  windowSec: number;
}

export const RATE_LIMITS = {
  api: { name: "api", limit: 300, windowSec: 60 },
  chatSend: { name: "chat-send", limit: 30, windowSec: 60 },
  agentStart: { name: "agent-start", limit: 10, windowSec: 300 },
  fileWrite: { name: "file-write", limit: 240, windowSec: 60 },
  deploy: { name: "deploy", limit: 10, windowSec: 3600 },
  terminal: { name: "terminal", limit: 60, windowSec: 60 },
  auth: { name: "auth", limit: 20, windowSec: 60 },
} satisfies Record<string, RateLimitRule>;

export async function checkRateLimit(
  rule: RateLimitRule,
  subject: string,
): Promise<void> {
  const key = `rl:${rule.name}:${subject}`;
  const now = Date.now();
  const windowStart = now - rule.windowSec * 1000;

  const pipeline = redis.multi();
  pipeline.zremrangebyscore(key, 0, windowStart);
  pipeline.zadd(key, now, `${now}:${Math.random().toString(36).slice(2, 8)}`);
  pipeline.zcard(key);
  pipeline.expire(key, rule.windowSec + 1);
  const results = await pipeline.exec();

  const count = (results?.[2]?.[1] as number | undefined) ?? 0;
  if (count > rule.limit) {
    throw errors.rateLimited(rule.windowSec);
  }
}
