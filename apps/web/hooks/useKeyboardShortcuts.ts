"use client";

import { useEffect } from "react";

export interface KeyboardShortcutHandlers {
  onBack: () => void;
  onForward: () => void;
  onToggleMap: () => void;
  onToggleScrubber: () => void;
  onOpenQuickbar: () => void;
  onToggleHelp: () => void;
  onToggleCodex: () => void;
  /** Toggle the ⊞ geo overlay (entity boxes/borders on the image). */
  onToggleGeoOverlay: () => void;
  /** Bloom the world around the current page (mode:"expand"). */
  onExpandOutward: () => void;
  onCloseOverlays: () => void;
  /** True while at least one overlay (help / quickbar / context menu / codex) is open. */
  anyOverlayOpen: boolean;
}

/**
 * Global keyboard bindings for the play surface. Esc closes overlays
 * regardless of focus; everything else short-circuits when the user is
 * typing in an input / textarea / contenteditable, or holding a modifier.
 *
 * Modifier rule (`e.metaKey || e.ctrlKey || e.altKey`) keeps DevTools, page
 * reload, and copy/paste reachable while the play surface owns the bare-key
 * shortcuts. The hook ignores Shift on its own — Backspace+Shift means
 * "forward" by design.
 *
 * Bindings:
 *   ←        Back
 *   →        Forward
 *   Backspace          Back (Shift = forward)
 *   M / m    Toggle map view
 *   T / t    Toggle time-scrubber
 *   K / k    Toggle codex panel
 *   G / g    Toggle the ⊞ geo overlay
 *   E / e    Expand outward (bloom neighbours)
 *   /        Open quickbar
 *   ?        Toggle help overlay
 *   Esc      Close any open overlay
 */
function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(
    el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable),
  );
}

export function useKeyboardShortcuts(handlers: KeyboardShortcutHandlers): void {
  const {
    onBack,
    onForward,
    onToggleMap,
    onToggleScrubber,
    onOpenQuickbar,
    onToggleHelp,
    onToggleCodex,
    onToggleGeoOverlay,
    onExpandOutward,
    onCloseOverlays,
    anyOverlayOpen,
  } = handlers;

  useEffect(() => {
    const keyActions: Record<string, (e: KeyboardEvent) => void> = {
      arrowleft: () => onBack(),
      arrowright: () => onForward(),
      backspace: (e) => (e.shiftKey ? onForward() : onBack()),
      m: () => onToggleMap(),
      t: () => onToggleScrubber(),
      k: () => onToggleCodex(),
      g: () => onToggleGeoOverlay(),
      e: () => onExpandOutward(),
      "/": () => onOpenQuickbar(),
      "?": () => onToggleHelp(),
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (anyOverlayOpen) {
          e.preventDefault();
          onCloseOverlays();
        }
        return;
      }
      if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const action = keyActions[e.key.toLowerCase()];
      if (!action) return;
      e.preventDefault();
      action(e);
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    anyOverlayOpen,
    onBack,
    onForward,
    onToggleMap,
    onToggleScrubber,
    onOpenQuickbar,
    onToggleHelp,
    onToggleCodex,
    onToggleGeoOverlay,
    onExpandOutward,
    onCloseOverlays,
  ]);
}
