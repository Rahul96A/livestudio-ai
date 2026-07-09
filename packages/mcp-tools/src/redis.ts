import { Redis } from "ioredis";

/** Thin factory so every package creates Redis clients the same way. */
export function createRedis(): Redis {
  return new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    maxRetriesPerRequest: 3,
    lazyConnect: false,
    enableOfflineQueue: true,
  });
}
