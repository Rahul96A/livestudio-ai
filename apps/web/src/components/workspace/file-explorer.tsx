"use client";

import { useMemo, useState } from "react";
import {
  ChevronRight,
  File,
  FilePlus,
  FolderPlus,
  Folder,
  FolderOpen,
  Search,
  Trash2,
  Pencil,
  Download,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { languageFromPath } from "@livestudio/shared/utils";
import { Input } from "@/components/ui/input";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useWorkspaceUi } from "@/hooks/use-workspace-store";
import type { PresencePeer } from "@livestudio/shared/events";
import { trpc } from "@/lib/trpc";

interface TreeNode {
  name: string;
  path: string;
  isDirectory: boolean;
  children: TreeNode[];
}

function buildTree(files: Array<{ path: string; isDirectory: boolean }>): TreeNode {
  const root: TreeNode = { name: "", path: "", isDirectory: true, children: [] };
  const dirMap = new Map<string, TreeNode>([["", root]]);

  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  for (const file of sorted) {
    const parts = file.path.split("/");
    let parentPath = "";
    for (let i = 0; i < parts.length; i++) {
      const isLast = i === parts.length - 1;
      const currentPath = parts.slice(0, i + 1).join("/");
      if (dirMap.has(currentPath)) {
        parentPath = currentPath;
        continue;
      }
      const node: TreeNode = {
        name: parts[i]!,
        path: currentPath,
        isDirectory: isLast ? file.isDirectory : true,
        children: [],
      };
      dirMap.get(parentPath)!.children.push(node);
      if (node.isDirectory) dirMap.set(currentPath, node);
      parentPath = currentPath;
    }
  }

  const sortNode = (node: TreeNode) => {
    node.children.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    node.children.forEach(sortNode);
  };
  sortNode(root);
  return root;
}

export function FileExplorer({
  projectId,
  peers,
}: {
  projectId: string;
  peers: PresencePeer[];
}) {
  const tree = trpc.file.tree.useQuery({ projectId });
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set(["src", "src/app"]));
  const { openFile, activePath } = useWorkspaceUi();
  const utils = trpc.useUtils();

  const createFile = trpc.file.create.useMutation({
    onSuccess: () => utils.file.tree.invalidate({ projectId }),
    onError: (e) => toast.error(e.message),
  });
  const renameFile = trpc.file.rename.useMutation({
    onSuccess: () => utils.file.tree.invalidate({ projectId }),
    onError: (e) => toast.error(e.message),
  });
  const deleteFile = trpc.file.delete.useMutation({
    onSuccess: () => utils.file.tree.invalidate({ projectId }),
    onError: (e) => toast.error(e.message),
  });

  const root = useMemo(() => buildTree(tree.data ?? []), [tree.data]);

  const filtered = useMemo(() => {
    if (!filter.trim()) return null;
    const q = filter.toLowerCase();
    return (tree.data ?? [])
      .filter((f) => !f.isDirectory && f.path.toLowerCase().includes(q))
      .slice(0, 100);
  }, [filter, tree.data]);

  // Which files peers are currently viewing (for the presence dot)
  const peerFiles = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of peers) if (p.activeFile) map.set(p.activeFile, p.color);
    return map;
  }, [peers]);

  const toggle = (path: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(path) ? next.delete(path) : next.add(path);
      return next;
    });

  const promptNew = (isDirectory: boolean, parentPath: string) => {
    const name = window.prompt(`New ${isDirectory ? "folder" : "file"} name:`);
    if (!name) return;
    const path = parentPath ? `${parentPath}/${name}` : name;
    createFile.mutate({ projectId, path, isDirectory });
    if (!isDirectory) openFile(path);
  };

  const promptRename = (path: string) => {
    const parts = path.split("/");
    const current = parts[parts.length - 1]!;
    const name = window.prompt("Rename to:", current);
    if (!name || name === current) return;
    parts[parts.length - 1] = name;
    renameFile.mutate({ projectId, fromPath: path, toPath: parts.join("/") });
  };

  const download = async (path: string) => {
    const file = await utils.file.read.fetch({ projectId, path });
    const blob = new Blob([file.content ?? ""], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = path.split("/").pop() ?? "file";
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    const isExpanded = expanded.has(node.path);
    const peerColor = peerFiles.get(node.path);

    if (node.isDirectory) {
      return (
        <div key={node.path}>
          <ContextMenu>
            <ContextMenuTrigger>
              <button
                onClick={() => toggle(node.path)}
                className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-left text-[13px] hover:bg-accent/60"
                style={{ paddingLeft: depth * 12 + 6 }}
              >
                <ChevronRight
                  className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform", isExpanded && "rotate-90")}
                />
                {isExpanded ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary/70" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-primary/70" />
                )}
                <span className="truncate">{node.name}</span>
              </button>
            </ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem onClick={() => promptNew(false, node.path)}>
                <FilePlus className="h-4 w-4" /> New file
              </ContextMenuItem>
              <ContextMenuItem onClick={() => promptNew(true, node.path)}>
                <FolderPlus className="h-4 w-4" /> New folder
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => promptRename(node.path)}>
                <Pencil className="h-4 w-4" /> Rename
              </ContextMenuItem>
              <ContextMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => {
                  if (confirm(`Delete folder "${node.path}"?`))
                    deleteFile.mutate({ projectId, path: node.path });
                }}
              >
                <Trash2 className="h-4 w-4" /> Delete
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
          {isExpanded && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    return (
      <ContextMenu key={node.path}>
        <ContextMenuTrigger>
          <button
            onClick={() => openFile(node.path)}
            className={cn(
              "group flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[13px] hover:bg-accent/60",
              activePath === node.path && "bg-accent text-accent-foreground",
            )}
            style={{ paddingLeft: depth * 12 + 22 }}
          >
            <File className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{node.name}</span>
            {peerColor && (
              <span
                className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: peerColor }}
              />
            )}
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onClick={() => openFile(node.path)}>
            <File className="h-4 w-4" /> Open
          </ContextMenuItem>
          <ContextMenuItem onClick={() => promptRename(node.path)}>
            <Pencil className="h-4 w-4" /> Rename
          </ContextMenuItem>
          <ContextMenuItem onClick={() => void download(node.path)}>
            <Download className="h-4 w-4" /> Download
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            className="text-destructive focus:text-destructive"
            onClick={() => {
              if (confirm(`Delete "${node.path}"?`)) deleteFile.mutate({ projectId, path: node.path });
            }}
          >
            <Trash2 className="h-4 w-4" /> Delete
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  };

  return (
    <div className="flex h-full flex-col bg-sidebar">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Files
        </span>
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => promptNew(false, "")}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label="New file"
          >
            <FilePlus className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => promptNew(true, "")}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label="New folder"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="border-b border-border p-2">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search files…"
            className="h-7 pl-7 text-xs"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-thin py-1">
        {tree.isLoading ? (
          <p className="px-3 py-2 text-xs text-muted-foreground">Loading…</p>
        ) : filtered ? (
          filtered.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">No matches</p>
          ) : (
            filtered.map((f) => (
              <button
                key={f.path}
                onClick={() => openFile(f.path)}
                className="flex w-full items-center gap-1.5 px-3 py-1 text-left text-[13px] hover:bg-accent/60"
              >
                <File className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{f.path}</span>
                <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                  {languageFromPath(f.path)}
                </span>
              </button>
            ))
          )
        ) : root.children.length === 0 ? (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">
            Empty project. Ask the AI to build something.
          </p>
        ) : (
          root.children.map((node) => renderNode(node, 0))
        )}
      </div>
    </div>
  );
}
