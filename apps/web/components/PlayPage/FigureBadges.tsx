"use client";

import CitationsChip from "@/components/citations-chip";
import type { useStyleAnchor } from "@/hooks/useStyleAnchor";
import type { useWorldMode } from "@/hooks/useWorldMode";
import type { Page } from "@/lib/session-pages";

interface Props {
  page: Page;
  togglePinStyle: () => Promise<unknown> | void;
  styleAnchorPending: boolean;
  styleAnchor: ReturnType<typeof useStyleAnchor>["anchor"];
  worldEnabled: boolean;
  setWorldEnabled: ReturnType<typeof useWorldMode>["setEnabled"];
}

function Citations({ page }: Pick<Props, "page">) {
  return (
    <>
      {page.sources && page.sources.length > 0 && (
        <CitationsChip sources={page.sources} />
      )}
    </>
  );
}

function PinStyle({ page, togglePinStyle, styleAnchorPending, styleAnchor }: Pick<Props, "page" | "togglePinStyle" | "styleAnchorPending" | "styleAnchor">) {
  const pinned = styleAnchor?.nodeId === page.nodeId;
  return (
    <>
      {page.nodeId && !page.lesson && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void togglePinStyle();
          }}
          disabled={styleAnchorPending}
          aria-pressed={pinned}
          title={
            pinned
              ? "Style locked to this page — click to unlock"
              : styleAnchor
                ? "Pin this page's style for the rest of the session"
                : "Pin this page as the session's visual style"
          }
          className={
            "pointer-events-auto absolute bottom-3 start-3 z-10 flex select-none items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium backdrop-blur transition " +
            (pinned
              ? "border-amber-400/70 bg-amber-100/80 text-amber-900 hover:bg-amber-100"
              : "border-[var(--color-ink)]/30 bg-[var(--color-paper)]/80 text-[var(--color-ink)] hover:bg-[var(--color-paper)]") +
            (styleAnchorPending ? " opacity-60" : "")
          }
        >
          <span aria-hidden>📌</span>
          <span>
            {styleAnchorPending
              ? "Pinning…"
              : pinned
                ? "Style locked"
                : "Pin style"}
          </span>
        </button>
      )}
    </>
  );
}

function WorldBadge({ worldEnabled, setWorldEnabled }: Pick<Props, "worldEnabled" | "setWorldEnabled">) {
  return (
    <>
      {worldEnabled && (
        <button
          type="button"
          onClick={() => setWorldEnabled(false)}
          title="World Mode is ON — a tap ENTERS the tapped place (classic explore explains it instead). Click to switch back."
          aria-label="World Mode is on — tap enters places. Switch back to classic explore."
          // Icon-only below sm: at ≤390px the full-text pill (~187px) sat
          // UNDER the top-right toolbar and its z-10 stole clicks from
          // Around/⊞ geo (UI_AUDIT #13; #131 wrapped the toolbar but not
          // this collision). Desktop keeps the label (sm:inline) → identical.
          className="pointer-events-auto absolute start-3 top-3 z-10 flex select-none items-center gap-1 rounded-full border border-emerald-700/40 bg-emerald-50/85 px-2.5 py-1 text-xs font-medium text-emerald-900 backdrop-blur transition hover:bg-emerald-100"
        >
          <span aria-hidden>🌍</span>
          <span className="hidden sm:inline">World — tap enters places</span>
        </button>
      )}
    </>
  );
}

/** The corners of the picture: sources, the style pin and the World Mode mark. */
export function FigureBadges(props: Props) {
  return (
    <>
      <Citations {...props} />
      <PinStyle {...props} />
      <WorldBadge {...props} />
    </>
  );
}
