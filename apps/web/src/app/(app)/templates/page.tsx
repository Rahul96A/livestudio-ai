"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CreateProjectDialog } from "@/components/app/create-project-dialog";
import { useActiveWorkspace } from "@/hooks/use-workspace";
import { trpc } from "@/lib/trpc";

export default function TemplatesPage() {
  const templates = trpc.template.list.useQuery();
  const { activeWorkspaceId } = useActiveWorkspace();
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight">Templates</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Start from a curated stack — the AI takes it from there.
        </p>
      </div>

      {templates.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {templates.data?.map((t) => (
            <div
              key={t.id}
              className="flex flex-col rounded-xl border border-border bg-card p-5 transition-all hover:border-primary/40 hover:shadow-lg"
            >
              <div className="mb-3 text-3xl">{t.iconEmoji}</div>
              <h3 className="font-semibold">{t.name}</h3>
              <p className="mt-1 flex-1 text-sm text-muted-foreground">{t.description}</p>
              <div className="mt-3 flex flex-wrap gap-1">
                {t.tags.slice(0, 3).map((tag) => (
                  <Badge key={tag} variant="secondary" className="text-[10px]">
                    {tag}
                  </Badge>
                ))}
              </div>
              <Button
                className="mt-4 gap-2"
                size="sm"
                onClick={() => setCreateOpen(true)}
                disabled={!activeWorkspaceId}
              >
                <Sparkles className="h-4 w-4" /> Use template
              </Button>
            </div>
          ))}
        </div>
      )}

      <CreateProjectDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        workspaceId={activeWorkspaceId}
      />
    </div>
  );
}
