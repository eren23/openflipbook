"use client";

import type { Dispatch, SetStateAction } from "react";
import { ScanSearch } from "lucide-react";

import { WORLD_ROUTE_DRAW_ENABLED, type Phase } from "@/app/play/_lib/play-helpers";
import { BloomGlyph } from "@/components/PlayPage/BloomGlyph";
import type { BloomState } from "@/hooks/useExpandBloom";
import type { useWorldState } from "@/hooks/useWorldState";
import type { Page } from "@/lib/session-pages";

interface Props {
  wanderNote: string | null;
  setWanderNote: Dispatch<SetStateAction<string | null>>;
  wandering: boolean;
  setWandering: Dispatch<SetStateAction<boolean>>;
  page: Page;
  triggerExpand: () => void;
  phase: Phase;
  bloom: BloomState | null;
  worldEnabled: boolean;
  routeDrawOn: boolean;
  setRouteDrawOn: Dispatch<SetStateAction<boolean>>;
  geoOverlayOn: boolean;
  setGeoOverlayOn: Dispatch<SetStateAction<boolean>>;
  codexOpen: boolean;
  setCodexOpen: Dispatch<SetStateAction<boolean>>;
  worldState: ReturnType<typeof useWorldState>["state"];
  inspectMode: boolean;
  inspectorOpen: boolean;
  closeInspector: () => boolean;
  setInspectMode: Dispatch<SetStateAction<boolean>>;
  setInspectorOpen: Dispatch<SetStateAction<boolean>>;
}

function WanderControl({ wanderNote, setWanderNote, wandering, setWandering, page }: Pick<Props, "wanderNote" | "setWanderNote" | "wandering" | "setWandering" | "page">) {
  return (
    <>
      {wanderNote && (
        <span className="flex items-center rounded-full bg-black/70 px-2.5 py-1 text-xs text-white/95">
          {wanderNote}
        </span>
      )}
      <button
        type="button"
        onClick={() => {
          setWanderNote(null);
          setWandering((w) => !w);
        }}
        aria-pressed={wandering}
        disabled={!page?.imageDataUrl}
        className={
          "flex items-center gap-1.5 rounded-full px-3 py-1 text-xs text-white disabled:opacity-50 " +
          (wandering
            ? "animate-pulse bg-fuchsia-600"
            : "bg-fuchsia-600/85 hover:bg-fuchsia-600")
        }
        title="Wander — let the world explore itself, tapping the most interesting spot each page (stops itself after 8). Tap again to stop."
      >
        <span aria-hidden>{wandering ? "⏸" : "▶"}</span>
        {wandering ? "Wandering…" : "Wander"}
      </button>
    </>
  );
}

function AroundButton({ page, triggerExpand, phase, bloom }: Pick<Props, "page" | "triggerExpand" | "phase" | "bloom">) {
  return (
    <>
      <button
        type="button"
        onClick={triggerExpand}
        disabled={
          phase === "generating" ||
          !page?.imageDataUrl ||
          (bloom !== null && !bloom.done)
        }
        className="flex items-center gap-1.5 rounded-full bg-teal-600/85 px-3 py-1 text-xs text-white hover:bg-teal-600 disabled:opacity-50"
        title="Look around (E) — bloom the world around this page (vs tap a region to go in)"
      >
        <BloomGlyph className="h-3.5 w-3.5" />
        Around
      </button>
    </>
  );
}

function RouteButton({ page, phase, worldEnabled, routeDrawOn, setRouteDrawOn }: Pick<Props, "page" | "phase" | "worldEnabled" | "routeDrawOn" | "setRouteDrawOn">) {
  return (
    <>
      {WORLD_ROUTE_DRAW_ENABLED && worldEnabled && (!page?.sceneView || page.sceneView.level === "map") && (
        <button
          type="button"
          onClick={() => setRouteDrawOn((v) => !v)}
          aria-pressed={routeDrawOn}
          disabled={!page?.imageDataUrl || phase === "generating"}
          className="flex items-center gap-1.5 rounded-full border border-[var(--color-edge)] px-3 py-1 text-xs disabled:opacity-50"
          title="Draw a camera route on the map: checkpoints mark where a new image is needed"
        >
          ✎ Route
        </button>
      )}
    </>
  );
}

function GeoButton({ page, geoOverlayOn, setGeoOverlayOn }: Pick<Props, "page" | "geoOverlayOn" | "setGeoOverlayOn">) {
  return (
    <>
      <button
        type="button"
        onClick={() => setGeoOverlayOn((v) => !v)}
        aria-pressed={geoOverlayOn}
        disabled={!page?.nodeId}
        className={
          "rounded-full px-3 py-1 text-xs text-white disabled:opacity-50 " +
          (geoOverlayOn ? "bg-emerald-600" : "bg-slate-600/85 hover:bg-slate-600")
        }
        title="Geometry layer (G) — draw each entity's detected coordinate box on the image"
      >
        ⊞ geo
      </button>
    </>
  );
}

function CodexButton({ codexOpen, setCodexOpen, worldState }: Pick<Props, "codexOpen" | "setCodexOpen" | "worldState">) {
  return (
    <>
      <button
        type="button"
        onClick={() => setCodexOpen((c) => !c)}
        aria-pressed={codexOpen}
        className={
          "rounded-full px-3 py-1 text-xs text-white " +
          (codexOpen
            ? "bg-[var(--color-ink)]"
            : "bg-black/60 hover:bg-black/75")
        }
        title="Open the world codex (K). Lists every character, place, and item the explorer has seen."
      >
        Codex
        {worldState.entities.length > 0 && (
          <span className="ml-1.5 rounded-full bg-white/15 px-1.5 text-[10px] tabular-nums">
            {worldState.entities.length}
          </span>
        )}
      </button>
    </>
  );
}

function InspectButton({ phase, worldEnabled, setCodexOpen, inspectMode, inspectorOpen, closeInspector, setInspectMode, setInspectorOpen }: Pick<Props, "phase" | "worldEnabled" | "setCodexOpen" | "inspectMode" | "inspectorOpen" | "closeInspector" | "setInspectMode" | "setInspectorOpen">) {
  return (
    <>
      {worldEnabled && <button type="button" aria-label="Inspect places" title="Inspect places" aria-pressed={inspectMode} disabled={phase === "generating"} onClick={() => { if (inspectorOpen) { closeInspector(); return; } setInspectMode(true); setInspectorOpen(true); setCodexOpen(false); }} className="grid h-8 w-8 shrink-0 place-items-center rounded bg-emerald-700 text-white disabled:opacity-50"><ScanSearch size={17} /></button>}
    </>
  );
}

/** The tools that look at the world of this page: wander, around, route, geometry, codex, places. */
export function WorldTools(props: Props) {
  return (
    <>
      <WanderControl {...props} />
      <AroundButton {...props} />
      <RouteButton {...props} />
      <GeoButton {...props} />
      <CodexButton {...props} />
      <InspectButton {...props} />
    </>
  );
}
