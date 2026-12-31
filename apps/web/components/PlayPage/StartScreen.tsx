"use client";

import type { RefObject } from "react";

import type { Phase } from "@/app/play/_lib/play-helpers";
import { ExamplePages } from "@/components/ExamplePages";
import { StyleGallery } from "@/components/PlayPage/StyleGallery";
import { WaitingTime } from "@/components/PlayPage/WaitingTime";
import type { useStyleAnchor } from "@/hooks/useStyleAnchor";
import type { Page } from "@/lib/session-pages";

/** What shows before the first page: the style gallery, the wait or the examples. */
export function StartScreen({
  phase,
  history,
  styleAnchor,
  styleGalleryDismissed,
  setFromPreset,
  dismissStyleGallery,
  statusMsg,
  fileInputRef,
}: {
  phase: Phase;
  history: { items: Page[] };
  styleAnchor: ReturnType<typeof useStyleAnchor>["anchor"];
  styleGalleryDismissed: boolean;
  setFromPreset: ReturnType<typeof useStyleAnchor>["setFromPreset"];
  dismissStyleGallery: () => void;
  statusMsg: string | null;
  fileInputRef: RefObject<HTMLInputElement | null>;
}) {
  return phase !== "generating" &&
      history.items.length === 0 &&
      styleAnchor === null &&
      !styleGalleryDismissed ? (
      <StyleGallery
        onPick={(presetId) => {
          setFromPreset(presetId);
          dismissStyleGallery();
        }}
        onSkip={dismissStyleGallery}
      />
    ) : phase === "generating" ? (
      <div className="flex h-[60dvh] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--color-ink)]/30 text-center opacity-70">
        <p>{statusMsg ?? "Generating first page..."}</p>
        <WaitingTime />
      </div>
    ) : (
      <div className="py-6 text-center">
        <ExamplePages />
        <p className="mt-6 text-sm opacity-70">
          Or{" "}
          <button
            type="button"
            className="underline"
            onClick={() => fileInputRef.current?.click()}
          >
            upload an image
          </button>{" "}
          or drag one anywhere on this page.
        </p>
      </div>
    );
}
