"use client";

import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useActiveWorkspace } from "@/hooks/use-workspace";
import { trpc } from "@/lib/trpc";

export function WorkspaceSwitcher() {
  const { workspaces, activeWorkspace, setActiveWorkspaceId } = useActiveWorkspace();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const utils = trpc.useUtils();

  const createWorkspace = trpc.workspace.create.useMutation({
    onSuccess: (ws) => {
      toast.success("Workspace created");
      void utils.workspace.list.invalidate();
      setActiveWorkspaceId(ws.id);
      setCreateOpen(false);
      setName("");
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="w-full justify-between gap-2 px-2.5">
            <span className="flex items-center gap-2 truncate">
              <span className="flex h-5 w-5 items-center justify-center rounded bg-primary/15 text-[10px] font-bold text-primary">
                {activeWorkspace?.name.slice(0, 1).toUpperCase() ?? "?"}
              </span>
              <span className="truncate text-sm">{activeWorkspace?.name ?? "Loading…"}</span>
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          {workspaces.map((ws) => (
            <DropdownMenuItem key={ws.id} onClick={() => setActiveWorkspaceId(ws.id)}>
              <span className="flex h-5 w-5 items-center justify-center rounded bg-primary/15 text-[10px] font-bold text-primary">
                {ws.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="truncate">{ws.name}</span>
              <Badge variant="secondary" className="ml-auto text-[10px]">
                {ws.plan}
              </Badge>
              {ws.id === activeWorkspace?.id && <Check className="h-4 w-4" />}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> New workspace
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create workspace</DialogTitle>
            <DialogDescription>
              Workspaces group your projects, members, and billing.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="ws-name">Name</Label>
            <Input
              id="ws-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Acme Inc."
              onKeyDown={(e) => {
                if (e.key === "Enter" && name.trim().length >= 2) {
                  createWorkspace.mutate({ name: name.trim() });
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={name.trim().length < 2 || createWorkspace.isPending}
              onClick={() => createWorkspace.mutate({ name: name.trim() })}
            >
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
