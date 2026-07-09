import { z } from "zod";
import { filePathSchema } from "@livestudio/shared/schemas";
import { sha256 } from "@livestudio/shared/crypto";
import { isBinaryPath } from "@livestudio/shared/utils";
import { defineTool } from "./registry";
import { fail, ok, type ToolContext } from "./context";

/**
 * Filesystem tools operate on the project's virtual filesystem in
 * Postgres (source of truth) and mirror every change into the sandbox
 * container so the dev server sees it immediately.
 */

const MAX_READ_CHARS = 200_000;
const MAX_LIST_ENTRIES = 2_000;

async function getFile(ctx: ToolContext, path: string) {
  return ctx.prisma.projectFile.findUnique({
    where: { projectId_path: { projectId: ctx.projectId, path } },
  });
}

/** Create any missing parent directory rows for a path. */
async function ensureParentDirs(ctx: ToolContext, path: string): Promise<void> {
  const segments = path.split("/");
  segments.pop();
  let current = "";
  for (const seg of segments) {
    current = current ? `${current}/${seg}` : seg;
    await ctx.prisma.projectFile.upsert({
      where: { projectId_path: { projectId: ctx.projectId, path: current } },
      create: {
        projectId: ctx.projectId,
        path: current,
        isDirectory: true,
        sizeBytes: 0,
      },
      update: {},
    });
  }
}

async function syncToSandbox(
  ctx: ToolContext,
  files: Array<{ path: string; content: string | null; isDirectory: boolean }>,
  deletes: string[] = [],
): Promise<void> {
  try {
    await ctx.sandbox.syncFiles(ctx.projectId, files, deletes);
  } catch {
    // Sandbox may be stopped; VFS remains the source of truth and a full
    // sync happens on next sandbox start.
  }
}

export const readFileTool = defineTool({
  name: "read_file",
  description:
    "Read the contents of a file in the project. Returns the full text content with line numbers.",
  schema: z.object({
    path: filePathSchema.describe("Project-relative file path, e.g. 'src/app/page.tsx'"),
  }),
  async execute(args, ctx) {
    const file = await getFile(ctx, args.path);
    if (!file) return fail(`File not found: ${args.path}`);
    if (file.isDirectory) return fail(`${args.path} is a directory`);
    if (file.binaryKey || isBinaryPath(args.path)) {
      return ok(`(binary file, ${file.sizeBytes} bytes — content not shown)`);
    }
    const content = file.content ?? "";
    const clipped = content.length > MAX_READ_CHARS;
    const shown = clipped ? content.slice(0, MAX_READ_CHARS) : content;
    const numbered = shown
      .split("\n")
      .map((line, i) => `${String(i + 1).padStart(5)}\t${line}`)
      .join("\n");
    return ok(clipped ? `${numbered}\n… (truncated at ${MAX_READ_CHARS} chars)` : numbered);
  },
});

export const writeFileTool = defineTool({
  name: "write_file",
  description:
    "Create or fully overwrite a file with the given content. Parent directories are created automatically. Always write complete file contents — never partial fragments.",
  schema: z.object({
    path: filePathSchema,
    content: z.string().max(5 * 1024 * 1024),
  }),
  async execute(args, ctx) {
    const existing = await getFile(ctx, args.path);
    if (existing?.isDirectory) return fail(`${args.path} is a directory`);

    await ensureParentDirs(ctx, args.path);
    const hash = sha256(args.content);
    await ctx.prisma.projectFile.upsert({
      where: { projectId_path: { projectId: ctx.projectId, path: args.path } },
      create: {
        projectId: ctx.projectId,
        path: args.path,
        content: args.content,
        sizeBytes: Buffer.byteLength(args.content, "utf8"),
        contentHash: hash,
      },
      update: {
        content: args.content,
        sizeBytes: Buffer.byteLength(args.content, "utf8"),
        contentHash: hash,
      },
    });

    await ctx.onEdit?.({
      path: args.path,
      kind: existing ? "UPDATE" : "CREATE",
      before: existing?.content ?? null,
      after: args.content,
    });
    await syncToSandbox(ctx, [
      { path: args.path, content: args.content, isDirectory: false },
    ]);
    await ctx.onFilesChanged?.([args.path]);
    return ok(`Wrote ${Buffer.byteLength(args.content, "utf8")} bytes to ${args.path}`);
  },
});

export const editFileTool = defineTool({
  name: "edit_file",
  description:
    "Replace an exact string in a file with a new string. The old_string must appear exactly once — include enough surrounding context to make it unique. Prefer this over write_file for small changes.",
  schema: z.object({
    path: filePathSchema,
    old_string: z.string().min(1),
    new_string: z.string(),
  }),
  async execute(args, ctx) {
    const file = await getFile(ctx, args.path);
    if (!file || file.isDirectory) return fail(`File not found: ${args.path}`);
    const content = file.content ?? "";

    const first = content.indexOf(args.old_string);
    if (first === -1) {
      return fail(
        `old_string not found in ${args.path}. Read the file again — its content may have changed.`,
      );
    }
    const second = content.indexOf(args.old_string, first + args.old_string.length);
    if (second !== -1) {
      return fail(
        `old_string appears multiple times in ${args.path}. Add more surrounding context to make it unique.`,
      );
    }

    const next =
      content.slice(0, first) + args.new_string + content.slice(first + args.old_string.length);
    await ctx.prisma.projectFile.update({
      where: { projectId_path: { projectId: ctx.projectId, path: args.path } },
      data: {
        content: next,
        sizeBytes: Buffer.byteLength(next, "utf8"),
        contentHash: sha256(next),
      },
    });
    await ctx.onEdit?.({ path: args.path, kind: "UPDATE", before: content, after: next });
    await syncToSandbox(ctx, [{ path: args.path, content: next, isDirectory: false }]);
    await ctx.onFilesChanged?.([args.path]);
    return ok(`Edited ${args.path}`);
  },
});

export const deleteFileTool = defineTool({
  name: "delete_file",
  description: "Delete a file or directory (recursively) from the project.",
  schema: z.object({
    path: filePathSchema,
  }),
  async execute(args, ctx) {
    const file = await getFile(ctx, args.path);
    if (!file) return fail(`Not found: ${args.path}`);

    const deletedPaths: string[] = [];
    if (file.isDirectory) {
      const children = await ctx.prisma.projectFile.findMany({
        where: { projectId: ctx.projectId, path: { startsWith: `${args.path}/` } },
        select: { path: true, content: true, isDirectory: true },
      });
      for (const child of children) {
        if (!child.isDirectory) {
          await ctx.onEdit?.({
            path: child.path,
            kind: "DELETE",
            before: child.content,
            after: null,
          });
        }
        deletedPaths.push(child.path);
      }
      await ctx.prisma.projectFile.deleteMany({
        where: {
          projectId: ctx.projectId,
          OR: [{ path: args.path }, { path: { startsWith: `${args.path}/` } }],
        },
      });
    } else {
      await ctx.onEdit?.({
        path: args.path,
        kind: "DELETE",
        before: file.content,
        after: null,
      });
      await ctx.prisma.projectFile.delete({
        where: { projectId_path: { projectId: ctx.projectId, path: args.path } },
      });
    }
    deletedPaths.push(args.path);

    await syncToSandbox(ctx, [], deletedPaths);
    await ctx.onFilesChanged?.(deletedPaths);
    return ok(`Deleted ${args.path}${file.isDirectory ? ` (${deletedPaths.length} entries)` : ""}`);
  },
});

export const createDirectoryTool = defineTool({
  name: "create_directory",
  description: "Create a directory (and any missing parents) in the project.",
  schema: z.object({
    path: filePathSchema,
  }),
  async execute(args, ctx) {
    await ensureParentDirs(ctx, `${args.path}/x`);
    await syncToSandbox(ctx, [{ path: args.path, content: null, isDirectory: true }]);
    await ctx.onFilesChanged?.([args.path]);
    return ok(`Created directory ${args.path}`);
  },
});

export const renameFileTool = defineTool({
  name: "rename_file",
  description: "Rename or move a file or directory within the project.",
  schema: z.object({
    from_path: filePathSchema,
    to_path: filePathSchema,
  }),
  async execute(args, ctx) {
    const source = await getFile(ctx, args.from_path);
    if (!source) return fail(`Not found: ${args.from_path}`);
    const destination = await getFile(ctx, args.to_path);
    if (destination) return fail(`Destination already exists: ${args.to_path}`);

    await ensureParentDirs(ctx, args.to_path);

    const changed: string[] = [args.from_path, args.to_path];
    if (source.isDirectory) {
      const children = await ctx.prisma.projectFile.findMany({
        where: { projectId: ctx.projectId, path: { startsWith: `${args.from_path}/` } },
      });
      for (const child of children) {
        const newPath = args.to_path + child.path.slice(args.from_path.length);
        await ctx.prisma.projectFile.update({
          where: { id: child.id },
          data: { path: newPath },
        });
        changed.push(newPath);
      }
    }
    await ctx.prisma.projectFile.update({
      where: { id: source.id },
      data: { path: args.to_path },
    });

    await ctx.onEdit?.({
      path: args.to_path,
      kind: "RENAME",
      before: source.content,
      after: source.content,
    });

    // Full re-sync of the moved subtree into the sandbox
    const rows = await ctx.prisma.projectFile.findMany({
      where: {
        projectId: ctx.projectId,
        OR: [{ path: args.to_path }, { path: { startsWith: `${args.to_path}/` } }],
      },
      select: { path: true, content: true, isDirectory: true },
    });
    await syncToSandbox(
      ctx,
      rows.map((r) => ({ path: r.path, content: r.content, isDirectory: r.isDirectory })),
      [args.from_path],
    );
    await ctx.onFilesChanged?.(changed);
    return ok(`Renamed ${args.from_path} → ${args.to_path}`);
  },
});

export const listFilesTool = defineTool({
  name: "list_files",
  description:
    "List files and directories in the project as a tree. Optionally scope to a subdirectory.",
  schema: z.object({
    path: filePathSchema.optional().describe("Subdirectory to list; omit for project root"),
  }),
  async execute(args, ctx) {
    const where = args.path
      ? {
          projectId: ctx.projectId,
          OR: [{ path: args.path }, { path: { startsWith: `${args.path}/` } }],
        }
      : { projectId: ctx.projectId };
    const rows = await ctx.prisma.projectFile.findMany({
      where,
      select: { path: true, isDirectory: true, sizeBytes: true },
      orderBy: { path: "asc" },
      take: MAX_LIST_ENTRIES,
    });
    if (rows.length === 0) return ok("(empty)");
    const lines = rows.map((r) =>
      r.isDirectory ? `${r.path}/` : `${r.path} (${r.sizeBytes} B)`,
    );
    const suffix =
      rows.length === MAX_LIST_ENTRIES ? `\n… (truncated at ${MAX_LIST_ENTRIES} entries)` : "";
    return ok(lines.join("\n") + suffix);
  },
});

export const searchFilesTool = defineTool({
  name: "search_files",
  description:
    "Search file contents and paths for a text query (case-insensitive). Returns matching paths with line numbers and matched lines.",
  schema: z.object({
    query: z.string().min(1).max(200),
    max_results: z.number().int().min(1).max(200).default(50),
  }),
  async execute(args, ctx) {
    const rows = await ctx.prisma.projectFile.findMany({
      where: {
        projectId: ctx.projectId,
        isDirectory: false,
        OR: [
          { path: { contains: args.query, mode: "insensitive" } },
          { content: { contains: args.query, mode: "insensitive" } },
        ],
      },
      select: { path: true, content: true },
      take: args.max_results,
    });
    if (rows.length === 0) return ok("No matches.");

    const needle = args.query.toLowerCase();
    const out: string[] = [];
    for (const row of rows) {
      const matches: string[] = [];
      const lines = (row.content ?? "").split("\n");
      for (let i = 0; i < lines.length && matches.length < 5; i++) {
        if (lines[i]!.toLowerCase().includes(needle)) {
          matches.push(`  ${i + 1}: ${lines[i]!.trim().slice(0, 200)}`);
        }
      }
      out.push(matches.length > 0 ? `${row.path}\n${matches.join("\n")}` : row.path);
    }
    return ok(out.join("\n\n"));
  },
});
