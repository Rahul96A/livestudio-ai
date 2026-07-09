import { z } from "zod";
import { MODEL_IDS } from "./models";

/**
 * Zod validation schemas shared between tRPC routers (server) and
 * React Hook Form resolvers (client). One source of truth per entity.
 */

// ------------------------------------------------------------
// Common
// ------------------------------------------------------------

export const cuidSchema = z.string().min(10).max(40);

/**
 * Project-relative POSIX path. Rejects traversal, absolute paths,
 * backslashes, and control characters — enforced everywhere a path
 * crosses a trust boundary (API, agent tools, sandbox sync).
 */
export const filePathSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((p) => !p.startsWith("/") && !p.startsWith("\\"), "Path must be relative")
  .refine((p) => !p.includes(".."), "Path traversal is not allowed")
  .refine((p) => !p.includes("\\"), "Use forward slashes")
  .refine((p) => !/[\x00-\x1f]/.test(p), "Invalid characters in path")
  .refine(
    (p) => p.split("/").every((seg) => seg.length > 0 && seg !== "." && seg.length <= 255),
    "Invalid path segment",
  );

export const modelIdSchema = z.enum(MODEL_IDS);

export const paginationSchema = z.object({
  cursor: z.string().nullish(),
  limit: z.number().int().min(1).max(100).default(20),
});

// ------------------------------------------------------------
// Workspace
// ------------------------------------------------------------

export const workspaceNameSchema = z.string().trim().min(2).max(50);

export const createWorkspaceSchema = z.object({
  name: workspaceNameSchema,
});

export const inviteMemberSchema = z.object({
  workspaceId: cuidSchema,
  email: z.string().email().max(254),
  role: z.enum(["ADMIN", "MEMBER", "VIEWER"]),
});

// ------------------------------------------------------------
// Project
// ------------------------------------------------------------

export const projectNameSchema = z.string().trim().min(1).max(80);

export const createProjectSchema = z.object({
  workspaceId: cuidSchema,
  name: projectNameSchema,
  description: z.string().trim().max(500).optional(),
  templateId: cuidSchema.optional(),
  framework: z
    .enum(["nextjs", "vite-react", "remix", "astro", "express", "node"])
    .default("nextjs"),
});

export const renameProjectSchema = z.object({
  projectId: cuidSchema,
  name: projectNameSchema,
});

export const updateProjectSchema = z.object({
  projectId: cuidSchema,
  name: projectNameSchema.optional(),
  description: z.string().trim().max(500).nullish(),
  iconEmoji: z.string().max(8).optional(),
  visibility: z.enum(["PRIVATE", "WORKSPACE", "PUBLIC"]).optional(),
  installCommand: z.string().max(200).optional(),
  devCommand: z.string().max(200).optional(),
  buildCommand: z.string().max(200).optional(),
  devPort: z.number().int().min(1).max(65535).optional(),
});

// ------------------------------------------------------------
// Files
// ------------------------------------------------------------

export const MAX_INLINE_FILE_BYTES = 5 * 1024 * 1024;

export const writeFileSchema = z.object({
  projectId: cuidSchema,
  path: filePathSchema,
  content: z.string().max(MAX_INLINE_FILE_BYTES),
});

export const createFileSchema = z.object({
  projectId: cuidSchema,
  path: filePathSchema,
  isDirectory: z.boolean().default(false),
  content: z.string().max(MAX_INLINE_FILE_BYTES).default(""),
});

export const renameFileSchema = z.object({
  projectId: cuidSchema,
  fromPath: filePathSchema,
  toPath: filePathSchema,
});

export const deleteFileSchema = z.object({
  projectId: cuidSchema,
  path: filePathSchema,
});

export const searchFilesSchema = z.object({
  projectId: cuidSchema,
  query: z.string().trim().min(1).max(200),
  includeContent: z.boolean().default(false),
});

// ------------------------------------------------------------
// Chat
// ------------------------------------------------------------

export const sendMessageSchema = z.object({
  conversationId: cuidSchema,
  content: z.string().trim().min(1).max(100_000),
  modelId: modelIdSchema,
  /** For edit-and-resend: branch from this message instead of the leaf */
  parentMessageId: cuidSchema.optional(),
  reasoningEffort: z.enum(["off", "low", "medium", "high"]).default("off"),
  attachments: z
    .array(
      z.object({
        name: z.string().max(255),
        mimeType: z.string().max(100),
        dataBase64: z.string().max(20 * 1024 * 1024),
      }),
    )
    .max(10)
    .default([]),
});

export const createConversationSchema = z.object({
  projectId: cuidSchema,
  title: z.string().trim().max(120).optional(),
  modelId: modelIdSchema.optional(),
});

// ------------------------------------------------------------
// Agent
// ------------------------------------------------------------

export const startAgentRunSchema = z.object({
  projectId: cuidSchema,
  conversationId: cuidSchema.optional(),
  goal: z.string().trim().min(4).max(20_000),
  modelId: modelIdSchema,
});

// ------------------------------------------------------------
// Prompt library
// ------------------------------------------------------------

export const createPromptSchema = z.object({
  title: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(50_000),
  category: z.string().trim().min(1).max(40).default("general"),
});

export const updatePromptSchema = z.object({
  promptId: cuidSchema,
  title: z.string().trim().min(1).max(120).optional(),
  content: z.string().trim().min(1).max(50_000).optional(),
  category: z.string().trim().min(1).max(40).optional(),
  isFavorite: z.boolean().optional(),
});

// ------------------------------------------------------------
// Git
// ------------------------------------------------------------

export const gitCommitSchema = z.object({
  projectId: cuidSchema,
  message: z.string().trim().min(1).max(2000),
  paths: z.array(filePathSchema).max(1000).optional(),
});

export const gitBranchSchema = z.object({
  projectId: cuidSchema,
  branch: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[a-zA-Z0-9._\/-]+$/, "Invalid branch name")
    .refine((b) => !b.startsWith("-") && !b.includes(".."), "Invalid branch name"),
});

export const gitRemoteSchema = z.object({
  projectId: cuidSchema,
  remoteUrl: z
    .string()
    .url()
    .max(500)
    .refine(
      (u) => u.startsWith("https://github.com/") || u.startsWith("https://gitlab.com/"),
      "Only GitHub and GitLab remotes are supported",
    ),
  token: z.string().min(1).max(500),
});

// ------------------------------------------------------------
// Deployment
// ------------------------------------------------------------

export const createDeploymentSchema = z.object({
  projectId: cuidSchema,
  provider: z.enum(["VERCEL", "RAILWAY", "NETLIFY", "CLOUDFLARE", "DOCKER"]),
});

// ------------------------------------------------------------
// Env vars
// ------------------------------------------------------------

export const setEnvVarSchema = z.object({
  projectId: cuidSchema,
  key: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[A-Z][A-Z0-9_]*$/, "Env keys must be UPPER_SNAKE_CASE"),
  value: z.string().max(10_000),
});

// ------------------------------------------------------------
// Terminal
// ------------------------------------------------------------

export const runCommandSchema = z.object({
  projectId: cuidSchema,
  command: z.string().trim().min(1).max(4000),
  cwd: filePathSchema.optional(),
  timeoutMs: z.number().int().min(1000).max(600_000).default(120_000),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type SendMessageInput = z.infer<typeof sendMessageSchema>;
export type StartAgentRunInput = z.infer<typeof startAgentRunSchema>;
export type WriteFileInput = z.infer<typeof writeFileSchema>;
