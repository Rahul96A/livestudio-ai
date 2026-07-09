"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { trpc } from "@/lib/trpc";

export function CreateProjectDialog({
  open,
  onOpenChange,
  workspaceId,
  initialPrompt,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string | null;
  initialPrompt?: string;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [templateId, setTemplateId] = useState<string | undefined>();
  const templates = trpc.template.list.useQuery();

  const createProject = trpc.project.create.useMutation({
    onSuccess: (project) => {
      toast.success("Project created");
      const url = initialPrompt
        ? `/workspace/${project.id}?prompt=${encodeURIComponent(initialPrompt)}`
        : `/workspace/${project.id}`;
      router.push(url);
    },
    onError: (e) => toast.error(e.message),
  });

  const submit = () => {
    if (!workspaceId) {
      toast.error("Select a workspace first");
      return;
    }
    if (name.trim().length < 1) return;
    createProject.mutate({
      workspaceId,
      name: name.trim(),
      description: description.trim() || undefined,
      templateId,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create a new project</DialogTitle>
          <DialogDescription>
            Pick a starting template. The AI can reshape it into anything from here.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="proj-name">Project name</Label>
            <Input
              id="proj-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My awesome app"
              autoFocus
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="proj-desc">Description (optional)</Label>
            <Textarea
              id="proj-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What are you building?"
              rows={2}
            />
          </div>

          <div className="space-y-2">
            <Label>Template</Label>
            <div className="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto scrollbar-thin sm:grid-cols-3">
              <button
                type="button"
                onClick={() => setTemplateId(undefined)}
                className={cn(
                  "flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors",
                  !templateId ? "border-primary bg-primary/5" : "border-border hover:border-primary/40",
                )}
              >
                <span className="text-xl">✨</span>
                <span className="text-sm font-medium">Blank</span>
                <span className="text-xs text-muted-foreground">Empty project</span>
              </button>
              {templates.data?.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTemplateId(t.id)}
                  className={cn(
                    "flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors",
                    templateId === t.id
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-primary/40",
                  )}
                >
                  <span className="text-xl">{t.iconEmoji}</span>
                  <span className="text-sm font-medium">{t.name}</span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">
                    {t.description}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={name.trim().length < 1 || createProject.isPending} onClick={submit}>
            {createProject.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Create project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
