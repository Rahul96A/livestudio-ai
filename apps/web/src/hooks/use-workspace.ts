"use client";

import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { trpc } from "@/lib/trpc";

interface WorkspaceState {
  activeWorkspaceId: string | null;
  setActiveWorkspaceId: (id: string) => void;
}

const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set) => ({
      activeWorkspaceId: null,
      setActiveWorkspaceId: (id) => set({ activeWorkspaceId: id }),
    }),
    { name: "ls-active-workspace" },
  ),
);

/**
 * Returns the active workspace, defaulting to the user's first workspace
 * when none is selected yet.
 */
export function useActiveWorkspace() {
  const { activeWorkspaceId, setActiveWorkspaceId } = useWorkspaceStore();
  const workspaces = trpc.workspace.list.useQuery();

  useEffect(() => {
    if (
      workspaces.data &&
      workspaces.data.length > 0 &&
      (!activeWorkspaceId || !workspaces.data.some((w) => w.id === activeWorkspaceId))
    ) {
      setActiveWorkspaceId(workspaces.data[0]!.id);
    }
  }, [workspaces.data, activeWorkspaceId, setActiveWorkspaceId]);

  const active =
    workspaces.data?.find((w) => w.id === activeWorkspaceId) ?? workspaces.data?.[0] ?? null;

  return {
    workspaces: workspaces.data ?? [],
    activeWorkspace: active,
    activeWorkspaceId: active?.id ?? null,
    setActiveWorkspaceId,
    isLoading: workspaces.isLoading,
  };
}
