import { z } from "zod";

/**
 * Validated server environment. Imported by server code only; fails fast
 * at boot with a readable message when a required variable is missing.
 */

const serverSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  CLERK_SECRET_KEY: z.string().min(1),
  CLERK_WEBHOOK_SECRET: z.string().min(1).optional(),
  STRIPE_SECRET_KEY: z.string().min(1).optional(),
  STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
  SANDBOX_RUNTIME_URL: z.string().url().default("http://localhost:4001"),
  SANDBOX_RUNTIME_TOKEN: z.string().min(1).default("change-me-strong-random"),
  ENCRYPTION_MASTER_KEY: z.string().length(64).optional(),
  INTERNAL_API_SECRET: z.string().min(1).default("change-me-strong-random"),
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
});

let cached: z.infer<typeof serverSchema> | null = null;

export function serverEnv(): z.infer<typeof serverSchema> {
  if (cached) return cached;
  const parsed = serverSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid server environment:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}
