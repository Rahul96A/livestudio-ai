"use client";

import { create } from "zustand";
import { languageFromPath } from "@livestudio/shared/utils";

/**
 * Client-side state for one open IDE workspace: open editor tabs, the
 * active tab, dirty buffers, and the currently selected right-panel view.
 * Pure UI state — persistence goes through tRPC/SSE, not here.
 */

export interface OpenTab {
  path: string;
  language: string;
  /** Local unsaved edits, if any */
  draft?: string;
  dirty: boolean;
}

export type RightPanel = "preview" | "diff" | "terminal";

interface WorkspaceUiState {
  openTabs: OpenTab[];
  activePath: string | null;
  rightPanel: RightPanel;
  agentMode: boolean;
  previewUrl: string | null;
  sandboxStatus: string;

  openFile: (path: string) => void;
  closeTab: (path: string) => void;
  setActive: (path: string) => void;
  setDraft: (path: string, draft: string) => void;
  markSaved: (path: string) => void;
  setRightPanel: (panel: RightPanel) => void;
  toggleAgentMode: () => void;
  setPreview: (url: string | null, status: string) => void;
  reset: () => void;
}

export const useWorkspaceUi = create<WorkspaceUiState>((set) => ({
  openTabs: [],
  activePath: null,
  rightPanel: "preview",
  agentMode: true,
  previewUrl: null,
  sandboxStatus: "STOPPED",

  openFile: (path) =>
    set((state) => {
      if (state.openTabs.some((t) => t.path === path)) {
        return { activePath: path };
      }
      return {
        openTabs: [
          ...state.openTabs,
          { path, language: languageFromPath(path), dirty: false },
        ],
        activePath: path,
      };
    }),

  closeTab: (path) =>
    set((state) => {
      const idx = state.openTabs.findIndex((t) => t.path === path);
      const openTabs = state.openTabs.filter((t) => t.path !== path);
      let activePath = state.activePath;
      if (state.activePath === path) {
        activePath = openTabs[Math.max(0, idx - 1)]?.path ?? openTabs[0]?.path ?? null;
      }
      return { openTabs, activePath };
    }),

  setActive: (path) => set({ activePath: path }),

  setDraft: (path, draft) =>
    set((state) => ({
      openTabs: state.openTabs.map((t) =>
        t.path === path ? { ...t, draft, dirty: true } : t,
      ),
    })),

  markSaved: (path) =>
    set((state) => ({
      openTabs: state.openTabs.map((t) =>
        t.path === path ? { ...t, draft: undefined, dirty: false } : t,
      ),
    })),

  setRightPanel: (rightPanel) => set({ rightPanel }),
  toggleAgentMode: () => set((state) => ({ agentMode: !state.agentMode })),
  setPreview: (previewUrl, sandboxStatus) => set({ previewUrl, sandboxStatus }),
  reset: () =>
    set({
      openTabs: [],
      activePath: null,
      rightPanel: "preview",
      previewUrl: null,
      sandboxStatus: "STOPPED",
    }),
}));
