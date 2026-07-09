/**
 * Typed application errors. Every service maps these to its transport:
 * tRPC codes, HTTP statuses, or WebSocket error frames.
 */

export type AppErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "QUOTA_EXCEEDED"
  | "PAYMENT_REQUIRED"
  | "VALIDATION"
  | "PROVIDER_ERROR"
  | "SANDBOX_ERROR"
  | "GIT_ERROR"
  | "DEPLOY_ERROR"
  | "INTERNAL";

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly httpStatus: number;
  readonly details?: unknown;

  constructor(code: AppErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.details = details;
    this.httpStatus = httpStatusFor(code);
  }
}

function httpStatusFor(code: AppErrorCode): number {
  switch (code) {
    case "UNAUTHORIZED":
      return 401;
    case "FORBIDDEN":
      return 403;
    case "NOT_FOUND":
      return 404;
    case "CONFLICT":
      return 409;
    case "VALIDATION":
      return 400;
    case "RATE_LIMITED":
      return 429;
    case "QUOTA_EXCEEDED":
    case "PAYMENT_REQUIRED":
      return 402;
    case "PROVIDER_ERROR":
    case "SANDBOX_ERROR":
    case "GIT_ERROR":
    case "DEPLOY_ERROR":
      return 502;
    case "INTERNAL":
      return 500;
  }
}

export const errors = {
  unauthorized: (msg = "Authentication required") => new AppError("UNAUTHORIZED", msg),
  forbidden: (msg = "You do not have access to this resource") =>
    new AppError("FORBIDDEN", msg),
  notFound: (what = "Resource") => new AppError("NOT_FOUND", `${what} not found`),
  conflict: (msg: string) => new AppError("CONFLICT", msg),
  rateLimited: (retryAfterSec?: number) =>
    new AppError("RATE_LIMITED", "Too many requests", { retryAfterSec }),
  quotaExceeded: (what: string) =>
    new AppError("QUOTA_EXCEEDED", `Plan limit reached: ${what}. Upgrade to continue.`),
  paymentRequired: (msg = "Insufficient credits") => new AppError("PAYMENT_REQUIRED", msg),
  validation: (msg: string, details?: unknown) => new AppError("VALIDATION", msg, details),
  provider: (provider: string, msg: string) =>
    new AppError("PROVIDER_ERROR", `[${provider}] ${msg}`),
  sandbox: (msg: string) => new AppError("SANDBOX_ERROR", msg),
  git: (msg: string) => new AppError("GIT_ERROR", msg),
  deploy: (msg: string) => new AppError("DEPLOY_ERROR", msg),
  internal: (msg = "Internal server error") => new AppError("INTERNAL", msg),
};

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}
