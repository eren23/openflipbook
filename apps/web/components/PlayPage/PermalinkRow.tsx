"use client";

import type { Page } from "@/lib/session-pages";

/** What a link to this page is good for. */
export const linkUse = (page: Page | null) => `anyone can open it to ${page?.lesson ? "read this book" : "explore this world"}`;

/** The address of this page, and the button that copies it. */
export function PermalinkRow({
  page,
  copyPermalink,
  shareNote,
}: {
  page: Page | null;
  copyPermalink: (nodeId: string) => Promise<void>;
  shareNote: string | null;
}) {
  return (
    <>
      {page?.nodeId && (
        <div className="flex flex-col items-center gap-1 text-xs">
          <div className="touch-tools flex max-w-full flex-wrap items-center justify-center gap-2 opacity-60">
            <span className="min-w-0 break-all">
              Permalink: <code>/n/{page.nodeId}</code>
            </span>
            <button
              type="button"
              onClick={() => {
                if (page?.nodeId) void copyPermalink(page.nodeId);
              }}
              title={`Copy the link — ${linkUse(page)}`}
              className="rounded-full border border-[var(--color-ink)]/30 px-2.5 py-0.5 font-medium opacity-100 transition hover:bg-[var(--color-ink)]/10"
            >
              🔗 Share
            </button>
          </div>
          {shareNote && (
            <span role="status" className="text-[var(--color-ink)]/80">
              {shareNote}
            </span>
          )}
        </div>
      )}
    </>
  );
}
