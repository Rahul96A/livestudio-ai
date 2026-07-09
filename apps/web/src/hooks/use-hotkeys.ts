"use client";

import { useEffect } from "react";

export interface Hotkey {
  /** e.g. "mod+k", "mod+s", "shift+mod+p", "escape" */
  combo: string;
  handler: (e: KeyboardEvent) => void;
  /** Allow firing while focused in an input/textarea */
  enableInInputs?: boolean;
  preventDefault?: boolean;
}

function matches(e: KeyboardEvent, combo: string): boolean {
  const parts = combo.toLowerCase().split("+");
  const key = parts[parts.length - 1]!;
  const needMod = parts.includes("mod");
  const needShift = parts.includes("shift");
  const needAlt = parts.includes("alt");

  const mod = e.metaKey || e.ctrlKey;
  if (needMod !== mod) return false;
  if (needShift !== e.shiftKey) return false;
  if (needAlt !== e.altKey) return false;

  const pressed = e.key.toLowerCase();
  return pressed === key || (key === "escape" && pressed === "esc");
}

export function useHotkeys(hotkeys: Hotkey[]): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;

      for (const hk of hotkeys) {
        if (inInput && !hk.enableInInputs) continue;
        if (matches(e, hk.combo)) {
          if (hk.preventDefault !== false) e.preventDefault();
          hk.handler(e);
          return;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hotkeys]);
}
