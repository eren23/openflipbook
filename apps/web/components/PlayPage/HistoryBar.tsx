"use client";

import { useMemo, type Dispatch, type SetStateAction } from "react";

import type { usePlayWorldActions } from "@/app/play/_hooks/usePlayWorldActions";
import Breadcrumb from "@/components/PlayPage/Breadcrumb";
import SpatialPath from "@/components/PlayPage/SpatialPath";
import { WalkablePlace, type BuiltPlace } from "@/components/PlayPage/WalkablePlace";
import type { SharedSessionState } from "@/hooks/useSharedSession";
import { buildBreadcrumb } from "@/lib/breadcrumb";
import { exploreUrl } from "@/lib/play-url";
import { isFailedCheckPage, type Page } from "@/lib/session-pages";
import { cityExplorerEnabled } from "@/lib/starters";

type World = ReturnType<typeof usePlayWorldActions>;

interface Props {
  page: Page;
  history: { items: Page[]; trail: string[]; trailIdx: number };
  /** Pages on the screen that are not in the history yet: one that is made now, or one that is not saved. */
  coming: number;
  selectFromMap: (nodeId: string) => void;
  worldEnabled: boolean;
  ascendPending: World["ascendPending"];
  ascendError: World["ascendError"];
  canAscend: World["canAscend"];
  handleAscend: World["handleAscend"];
  sessionId: string;
  setBuiltPlace: Dispatch<SetStateAction<BuiltPlace | null>>;
  goBack: () => void;
  goForward: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  viewMode: "page" | "map";
  setViewMode: Dispatch<SetStateAction<"page" | "map">>;
  creatorOwned: boolean;
  shared: SharedSessionState;
}

function AscendControls({ page, worldEnabled, ascendPending, ascendError, canAscend, handleAscend }: Pick<Props, "page" | "worldEnabled" | "ascendPending" | "ascendError" | "canAscend" | "handleAscend">) {
  return (
    <>
      {worldEnabled && (page?.parentId == null || ascendPending) && (
        <>
          <button
            type="button"
            onClick={handleAscend}
            disabled={!canAscend}
            className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5 disabled:opacity-40"
            title="Zoom out to the place that contains this one (OUTWARD)"
          >
            {ascendPending ? "⤡ zooming out…" : "⤡ zoom out / step back"}
          </button>
          {ascendError && (
            <span className="text-red-700/80" title={ascendError}>
              couldn’t zoom out
            </span>
          )}
        </>
      )}
    </>
  );
}

function PlaceWalk({ page, sessionId, setBuiltPlace }: Pick<Props, "page" | "sessionId" | "setBuiltPlace">) {
  return (
    <>
      {page.nodeId && !page.lesson && !isFailedCheckPage(page) && (!page.sceneView || page.sceneView.level === "map") && (
        <WalkablePlace key={page.nodeId} sessionId={page.sessionId ?? sessionId} nodeId={page.nodeId} onBuilt={setBuiltPlace} />
      )}
    </>
  );
}

function TrailButtons({ page, sessionId, goBack, goForward, canGoBack, canGoForward, viewMode, setViewMode, creatorOwned }: Pick<Props, "page" | "sessionId" | "goBack" | "goForward" | "canGoBack" | "canGoForward" | "viewMode" | "setViewMode" | "creatorOwned">) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 whitespace-nowrap">
        <button
          type="button"
          onClick={goBack}
          disabled={!canGoBack}
          className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5 disabled:opacity-30"
          title="Go back (←)"
        >
          ← back
        </button>
        <button
          type="button"
          onClick={goForward}
          disabled={!canGoForward}
          className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5 disabled:opacity-30"
          title="Go forward (→)"
        >
          forward →
        </button>
        <button
          type="button"
          onClick={() => setViewMode((m) => (m === "map" ? "page" : "map"))}
          className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5"
          title="Toggle world map (M)"
        >
          {viewMode === "map" ? "📄 page" : "🗺 map"}
        </button>
        <a
          href={`/atlas/${encodeURIComponent(sessionId)}`}
          target="_blank"
          rel="noreferrer"
          className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5"
          title="Open this session's atlas in a new tab"
        >
          ↗ atlas
        </a>
        {cityExplorerEnabled() && creatorOwned && page?.nodeId && !page.lesson && (
          <a
            href={exploreUrl(sessionId, page.nodeId)}
            className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5"
            title="Open this world in the city explorer"
          >
            Explore
          </a>
        )}
      </div>
    </>
  );
}

function StepCount({ history, coming, shared }: Pick<Props, "history" | "coming" | "shared">) {
  const step = history.trailIdx + 1 + coming;
  const steps = coming ? step : history.trail.length; // a new page is the last one of its way
  const more = history.items.length + coming - steps;
  return (
    <>
      <span className="whitespace-nowrap opacity-60">
        step {step} of {steps}
        {more > 0 ? ` · ${more} more in this book` : ""}
        {shared.viewers !== null && shared.viewers > 1 && (
          <span title="people viewing this session right now">
            {" "}
            · 👁 {shared.viewers}
          </span>
        )}
      </span>
    </>
  );
}

function IncomingPage({ selectFromMap, shared }: Pick<Props, "selectFromMap" | "shared">) {
  return (
    <>
      {shared.incoming && (
        <button
          type="button"
          onClick={() => {
            const id = shared.incoming?.id;
            shared.clearIncoming();
            if (id) selectFromMap(id);
          }}
          className="max-w-full truncate rounded-full border border-emerald-600/40 bg-emerald-50 px-3 py-1 text-xs text-emerald-900 hover:bg-emerald-100"
          title="A co-viewer added this page — click to open it"
        >
          ✦ new: {shared.incoming.title.slice(0, 32)} →
        </button>
      )}
    </>
  );
}

/** Where the reader is, and the ways from here: the trail, back and forward, the map. */
export function HistoryBar(props: Props) {
  const {
    page,
    history,
    selectFromMap,
    worldEnabled,
  } = props;
  // Where-am-I trail (root … current) — clicking an ancestor jumps straight
  // back to it (the leftmost crumb is the map you started from).
  const breadcrumb = useMemo(
    () => buildBreadcrumb(page?.nodeId ?? null, history.items),
    [page?.nodeId, history.items],
  );

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Breadcrumb crumbs={breadcrumb} onJump={selectFromMap} />
        {worldEnabled && (
          <SpatialPath crumbs={breadcrumb} onNavigate={selectFromMap} />
        )}
        <div className="flex flex-wrap items-center gap-2 text-xs empty:hidden">
        <AscendControls {...props} />
        <PlaceWalk {...props} />
        </div>
        <div className="touch-tools flex flex-wrap items-center justify-between gap-3 text-xs opacity-80">
        <TrailButtons {...props} />
        <StepCount {...props} />
        <IncomingPage {...props} />
        </div>
      </div>
    </>
  );
}
