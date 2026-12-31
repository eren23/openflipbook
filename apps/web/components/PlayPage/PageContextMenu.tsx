"use client";

import type { Dispatch, SetStateAction } from "react";

import { ContextMenu, type ContextMenuItem } from "@/components/PlayPage/ContextMenu";
import { rasterToPngBlob } from "@/lib/image-export";
import { branchIds, withoutPages, type Page } from "@/lib/session-pages";

/** The right-click menu of the picture, with what each entry does. */
export function PageContextMenu({
  contextMenu,
  contextExtraItems,
  beaconsHidden,
  page,
  history,
  copyPermalink,
  setShareNote,
  setContextMenu,
  setHistory,
  setBeaconsHidden,
}: {
  contextMenu: { xPx: number; yPx: number };
  contextExtraItems: ContextMenuItem[];
  beaconsHidden: boolean;
  page: Page | null;
  history: { items: Page[] };
  copyPermalink: (nodeId: string) => Promise<void>;
  setShareNote: Dispatch<SetStateAction<string | null>>;
  setContextMenu: (menu: null) => void;
  setHistory: Dispatch<SetStateAction<{ items: Page[]; trail: string[]; trailIdx: number }>>;
  setBeaconsHidden: Dispatch<SetStateAction<boolean>>;
}) {
  // Copy the raw render to the clipboard. Same honest-note contract as
  // copyPermalink: only claims success after the write resolves. Fetches the
  // node's bytes same-origin (via /api/image) so the canvas→PNG re-encode the
  // Clipboard API needs isn't blocked by a tainted cross-origin canvas.
  const IMAGE_COPIED_NOTE = "Image copied to clipboard";
  const IMAGE_COPY_FAILED_NOTE = "Couldn't copy the image — use Download instead";
  const copyImage = async (nodeId: string) => {
    try {
      if (!navigator.clipboard || typeof ClipboardItem === "undefined")
        throw new Error("clipboard unavailable");
      const res = await fetch(`/api/image/${nodeId}`);
      if (!res.ok) throw new Error(`image fetch ${res.status}`);
      const png = await rasterToPngBlob(await res.blob());
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      setShareNote(IMAGE_COPIED_NOTE);
    } catch {
      setShareNote(IMAGE_COPY_FAILED_NOTE);
    }
  };

  return (
    <ContextMenu
      x={contextMenu.xPx}
      y={contextMenu.yPx}
      extraItems={contextExtraItems}
      beaconsHidden={beaconsHidden}
      canCopy={!!page?.nodeId}
      canPrune={
        !!page?.nodeId &&
        history.items.some((p) => p.nodeId === page?.nodeId)
      }
      canSavePostcard={!!page?.nodeId}
      onCopyPermalink={() => {
        if (page?.nodeId) void copyPermalink(page.nodeId);
        setContextMenu(null);
      }}
      onSavePostcard={() => {
        if (page?.nodeId) {
          window.open(`/api/postcard/${page.nodeId}?download=1`, "_blank");
        }
        setContextMenu(null);
      }}
      onDownloadImage={() => {
        if (page?.nodeId) {
          window.open(`/api/image/${page.nodeId}?download=1`, "_blank");
        }
        setContextMenu(null);
      }}
      onCopyImage={() => {
        if (page?.nodeId) void copyImage(page.nodeId);
        setContextMenu(null);
      }}
      onPrune={() => {
        setContextMenu(null);
        if (!page?.nodeId) return;
        const targetId = page.nodeId;
        const children = branchIds(history.items, targetId).size - 1;
        if (
          children > 0 &&
          !window.confirm(
            `Remove this branch and ${children} child page(s) from history? Persisted pages stay on disk.`
          )
        )
          return;
        setHistory((prev) => withoutPages(prev, branchIds(prev.items, targetId)));
      }}
      onToggleBeacons={() => {
        setBeaconsHidden((h) => !h);
        setContextMenu(null);
      }}
      onClose={() => setContextMenu(null)}
    />
  );
}
