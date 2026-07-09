"use client";

import { useState } from "react";
import { Plus, Star, Trash2, Copy, Search, BookMarked } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { trpc } from "@/lib/trpc";

export default function PromptsPage() {
  const [search, setSearch] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [category, setCategory] = useState("general");

  const prompts = trpc.prompt.list.useQuery({ search: search || undefined, favoritesOnly });
  const utils = trpc.useUtils();

  const create = trpc.prompt.create.useMutation({
    onSuccess: () => {
      toast.success("Prompt saved");
      void utils.prompt.list.invalidate();
      setCreateOpen(false);
      setTitle("");
      setContent("");
    },
    onError: (e) => toast.error(e.message),
  });
  const update = trpc.prompt.update.useMutation({
    onSuccess: () => utils.prompt.list.invalidate(),
  });
  const del = trpc.prompt.delete.useMutation({
    onSuccess: () => {
      toast.success("Deleted");
      void utils.prompt.list.invalidate();
    },
  });

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Prompt library</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Save and reuse your best prompts, with versioning.
          </p>
        </div>
        <Button className="gap-2" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" /> New prompt
        </Button>
      </div>

      <div className="mb-5 flex items-center gap-3">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search prompts…"
            className="pl-9"
          />
        </div>
        <Button
          variant={favoritesOnly ? "default" : "outline"}
          size="sm"
          className="gap-2"
          onClick={() => setFavoritesOnly((v) => !v)}
        >
          <Star className={cn("h-4 w-4", favoritesOnly && "fill-current")} /> Favorites
        </Button>
      </div>

      {prompts.data?.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border py-16 text-center">
          <BookMarked className="mb-3 h-10 w-10 text-muted-foreground/50" />
          <p className="text-sm font-medium">No prompts yet</p>
          <p className="mt-1 text-xs text-muted-foreground">Save your first reusable prompt.</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {prompts.data?.map((p) => (
            <div key={p.id} className="group rounded-xl border border-border bg-card p-4">
              <div className="mb-2 flex items-start justify-between gap-2">
                <h3 className="font-medium">{p.title}</h3>
                <div className="flex items-center gap-0.5">
                  <button
                    onClick={() => update.mutate({ promptId: p.id, isFavorite: !p.isFavorite })}
                    className="rounded p-1 text-muted-foreground hover:text-foreground"
                  >
                    <Star className={cn("h-4 w-4", p.isFavorite && "fill-amber-400 text-amber-400")} />
                  </button>
                  <button
                    onClick={() => {
                      void navigator.clipboard.writeText(p.content);
                      toast.success("Copied");
                    }}
                    className="rounded p-1 text-muted-foreground hover:text-foreground"
                  >
                    <Copy className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => del.mutate({ promptId: p.id })}
                    className="rounded p-1 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <p className="line-clamp-3 text-sm text-muted-foreground">{p.content}</p>
              <div className="mt-3 flex items-center gap-2">
                <Badge variant="secondary" className="text-[10px]">
                  {p.category}
                </Badge>
                <span className="text-[10px] text-muted-foreground">v{p.version}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New prompt</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Title</Label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Refactor helper" />
            </div>
            <div className="space-y-1.5">
              <Label>Category</Label>
              <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="general" />
            </div>
            <div className="space-y-1.5">
              <Label>Content</Label>
              <Textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={6}
                placeholder="Your reusable prompt…"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!title.trim() || !content.trim() || create.isPending}
              onClick={() => create.mutate({ title: title.trim(), content: content.trim(), category: category.trim() || "general" })}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
