"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Plus,
  Search,
  Star,
  MoreVertical,
  Copy,
  Trash2,
  Pencil,
  Sparkles,
  ArrowRight,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CreateProjectDialog } from "@/components/app/create-project-dialog";
import { RenameProjectDialog } from "@/components/app/rename-project-dialog";
import { useActiveWorkspace } from "@/hooks/use-workspace";
import { formatRelativeTime, cn } from "@/lib/utils";
import { trpc } from "@/lib/trpc";

export default function DashboardPage() {
  const router = useRouter();
  const { activeWorkspaceId, activeWorkspace } = useActiveWorkspace();
  const [search, setSearch] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [heroPrompt, setHeroPrompt] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const utils = trpc.useUtils();

  const projects = trpc.project.list.useQuery(
    { workspaceId: activeWorkspaceId!, search: search || undefined, favoritesOnly },
    { enabled: !!activeWorkspaceId },
  );

  const toggleFavorite = trpc.project.toggleFavorite.useMutation({
    onSuccess: () => utils.project.list.invalidate(),
  });
  const duplicate = trpc.project.duplicate.useMutation({
    onSuccess: () => {
      toast.success("Project duplicated");
      utils.project.list.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const deleteProject = trpc.project.delete.useMutation({
    onSuccess: () => {
      toast.success("Project deleted");
      utils.project.list.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });

  const items = projects.data?.items ?? [];
  const suggestions = useMemo(
    () => [
      "Build a Notion-style note app",
      "Create an Airbnb clone with listings and search",
      "A realtime chat app with rooms",
      "A SaaS dashboard with charts and auth",
    ],
    [],
  );

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      {/* Hero prompt */}
      <section className="mb-10 rounded-2xl border border-border bg-gradient-to-b from-primary/10 to-transparent p-8">
        <h1 className="text-2xl font-bold tracking-tight">What will you build today?</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Describe your app and we&apos;ll spin up a project with an AI engineering team ready to go.
        </p>
        <div className="mt-5 flex gap-2">
          <Input
            value={heroPrompt}
            onChange={(e) => setHeroPrompt(e.target.value)}
            placeholder="Build a task manager with drag-and-drop boards…"
            className="h-11 flex-1 text-base"
            onKeyDown={(e) => {
              if (e.key === "Enter" && heroPrompt.trim()) setCreateOpen(true);
            }}
          />
          <Button
            size="lg"
            className="gap-2"
            disabled={!activeWorkspaceId}
            onClick={() => setCreateOpen(true)}
          >
            <Sparkles className="h-4 w-4" /> Start
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button
              key={s}
              onClick={() => {
                setHeroPrompt(s);
                setCreateOpen(true);
              }}
              className="rounded-full border border-border bg-background/60 px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              {s}
            </button>
          ))}
        </div>
      </section>

      {/* Toolbar */}
      <div className="mb-5 flex items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search projects…"
            className="pl-9"
          />
        </div>
        <Button
          variant={favoritesOnly ? "default" : "outline"}
          size="sm"
          onClick={() => setFavoritesOnly((v) => !v)}
          className="gap-2"
        >
          <Star className={cn("h-4 w-4", favoritesOnly && "fill-current")} /> Favorites
        </Button>
        <Button className="ml-auto gap-2" onClick={() => setCreateOpen(true)} disabled={!activeWorkspaceId}>
          <Plus className="h-4 w-4" /> New project
        </Button>
      </div>

      {/* Grid */}
      {projects.isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border py-20 text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Sparkles className="h-6 w-6" />
          </div>
          <h3 className="text-lg font-semibold">No projects yet</h3>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Create your first project and let the AI build it with you.
          </p>
          <Button className="mt-6 gap-2" onClick={() => setCreateOpen(true)} disabled={!activeWorkspaceId}>
            <Plus className="h-4 w-4" /> New project
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((p) => (
            <div
              key={p.id}
              className="group relative flex flex-col rounded-xl border border-border bg-card p-5 transition-all hover:border-primary/40 hover:shadow-lg"
            >
              <div className="mb-3 flex items-start justify-between">
                <Link
                  href={`/workspace/${p.id}`}
                  className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-2xl"
                >
                  {p.iconEmoji}
                </Link>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => toggleFavorite.mutate({ projectId: p.id })}
                    className="rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100"
                    aria-label="Favorite"
                  >
                    <Star className={cn("h-4 w-4", p.isFavorite && "fill-amber-400 text-amber-400")} />
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        className="rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100"
                        aria-label="More"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setRenaming({ id: p.id, name: p.name })}>
                        <Pencil className="h-4 w-4" /> Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => duplicate.mutate({ projectId: p.id })}>
                        <Copy className="h-4 w-4" /> Duplicate
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onClick={() => {
                          if (confirm(`Delete "${p.name}"? This cannot be undone.`)) {
                            deleteProject.mutate({ projectId: p.id });
                          }
                        }}
                      >
                        <Trash2 className="h-4 w-4" /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>

              <Link href={`/workspace/${p.id}`} className="flex-1">
                <h3 className="font-semibold leading-tight">{p.name}</h3>
                {p.description && (
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{p.description}</p>
                )}
              </Link>

              <div className="mt-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Badge variant="secondary" className="text-[10px]">
                    {p.framework}
                  </Badge>
                  {p.sandboxStatus === "RUNNING" && (
                    <span className="flex items-center gap-1 text-[10px] text-emerald-500">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> live
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  {p.lastOpenedAt ? formatRelativeTime(p.lastOpenedAt) : formatRelativeTime(p.updatedAt)}
                </span>
              </div>

              <Link
                href={`/workspace/${p.id}`}
                className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 rounded-b-xl border-t border-border bg-accent/50 py-2 text-xs font-medium opacity-0 transition-opacity group-hover:opacity-100"
              >
                Open workspace <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          ))}
        </div>
      )}

      <CreateProjectDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        workspaceId={activeWorkspaceId}
        initialPrompt={heroPrompt.trim() || undefined}
      />
      {renaming && (
        <RenameProjectDialog
          projectId={renaming.id}
          currentName={renaming.name}
          open={!!renaming}
          onOpenChange={(o) => !o && setRenaming(null)}
        />
      )}
      {activeWorkspace && (
        <p className="mt-8 text-center text-xs text-muted-foreground">
          {activeWorkspace.name} · {activeWorkspace.plan} plan
        </p>
      )}
    </div>
  );
}
