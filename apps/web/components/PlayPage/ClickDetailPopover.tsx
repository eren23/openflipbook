"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type {
  MapCrop,
  ObserverPose,
  ViewLevel,
  ViewSpec,
  WorldEntityGeo,
} from "@openflipbook/config";

import ObserverGazeEditor from "./ObserverGazeEditor";

export interface ClickDetailResult {
  observer: ObserverPose;
  level: ViewLevel;
  mode: "scene" | "submap";
  note: string;
  // The projection pill: undefined = auto (the backend view policy decides).
  // A press pins the camera (source: "user") and beats the policy.
  view?: ViewSpec;
}

// auto = emit nothing (policy decides). The pinned specs mirror the policy's
// canonical cameras; isometric is deliberately pill-only (never auto).
const PROJECTION_PILLS: { key: string; label: string; view?: ViewSpec }[] = [
  { key: "auto", label: "auto" },
  {
    key: "top_down",
    label: "2D plan",
    view: { projection: "top_down", pitch_deg: -90, camera_height: "aerial", source: "user" },
  },
  {
    key: "oblique",
    label: "Aerial",
    view: { projection: "oblique", pitch_deg: -45, camera_height: "aerial", source: "user" },
  },
  {
    key: "isometric",
    label: "2.5D iso",
    view: { projection: "isometric", pitch_deg: -35, source: "user" },
  },
  {
    key: "eye_level",
    label: "3D eye",
    view: { projection: "eye_level", pitch_deg: 0, camera_height: "eye", source: "user" },
  },
];

interface Props {
  xPx: number;
  yPx: number;
  // The scene's contents (the focus place's interior), for the live preview.
  entities: WorldEntityGeo[];
  crop: MapCrop;
  initial: {
    observer: ObserverPose;
    level: ViewLevel;
    focusLabel: string;
    // The tap also qualifies as a submap (a cluster, not a single place).
    canSubmap: boolean;
    mode: "scene" | "submap";
  };
  aspect?: number;
  onConfirm: (r: ClickDetailResult) => void;
  onCancel: () => void;
}

const LEVELS: ViewLevel[] = ["map", "street", "building", "eye"];
const PITCH_STEP = 0.2;
const PITCH_LIMIT = 1.3;

// "Set your view before you enter" — anchored at the tap point. The observer/gaze
// editor is the live preview (its in-frame list comes from the same projection
// the renderer steers by); the chips are quick presets over the same pose; plain
// phrasing ("from below") maps onto the camera math. Additive + opt-in: only
// shown on a deliberate ⌘/Ctrl tap of a geo-enterable spot.
export default function ClickDetailPopover({
  xPx,
  yPx,
  entities,
  crop,
  initial,
  aspect = 16 / 9,
  onConfirm,
  onCancel,
}: Props) {
  const [observer, setObserver] = useState<ObserverPose>(initial.observer);
  const [level, setLevel] = useState<ViewLevel>(initial.level);
  const [mode, setMode] = useState<"scene" | "submap">(initial.mode);
  const [note, setNote] = useState("");
  const [projection, setProjection] = useState<string>("auto");
  const rootRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: xPx, top: yPx });
  useLayoutEffect(() => {
    const fit = () => {
      const rect = rootRef.current?.getBoundingClientRect();
      setPosition({
        left: Math.max(12, Math.min(xPx - (rect?.width ?? 288) / 2, window.innerWidth - (rect?.width ?? 288) - 12)),
        top: Math.max(12, Math.min(yPx, window.innerHeight - (rect?.height ?? 440) - 12)),
      });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [xPx, yPx]);

  // Dismiss on Escape or a click outside. onCancel resolves the pending
  // promptForClickDetail promise with null, which is the ONLY thing that frees
  // the click handler's in-flight lock — without this, dismissing the popover
  // any other way leaves the lock stuck and the next tap is silently dead.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        onCancel();
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [onCancel]);

  // Move along the gaze axis (closer to / further from what you're looking at).
  const step = Math.max(crop.w, crop.h, 10) * 0.05;
  const clampPitch = (p: number) =>
    Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, p));
  const nudgePitch = (d: number) =>
    setObserver((o) => ({ ...o, pitch: clampPitch((o.pitch ?? 0) + d) }));
  const stepAlongGaze = (sign: number) =>
    setObserver((o) => ({
      ...o,
      pos: {
        x: o.pos.x + Math.cos(o.gaze) * step * sign,
        y: o.pos.y + Math.sin(o.gaze) * step * sign,
      },
    }));

  // The image frame clips overflow; the camera picker must live outside it.
  return createPortal(
    <div
      ref={rootRef}
      className="fixed z-[70] max-h-[calc(100dvh-24px)] w-72 max-w-[calc(100vw-24px)] overflow-y-auto rounded-lg border border-black/15 bg-stone-50/95 p-2 shadow-xl backdrop-blur"
      style={position}
      data-testid="click-detail-popover"
      role="dialog"
      aria-label="set your view before entering"
    >
      <div className="flex items-center justify-between gap-2 px-1 pb-1">
        <span className="truncate text-sm font-medium text-stone-800">
          {initial.focusLabel}
        </span>
        {initial.canSubmap && (
          <button
            type="button"
            data-testid="mode-toggle"
            className="rounded border px-1.5 py-0.5 text-[11px] text-stone-600"
            onClick={() => setMode((m) => (m === "scene" ? "submap" : "scene"))}
          >
            {mode === "scene" ? "enter ▸" : "map ▾"}
          </button>
        )}
      </div>

      <div className="flex gap-1 px-1 pb-1.5" data-testid="level-pills">
        {LEVELS.map((lv) => (
          <button
            key={lv}
            type="button"
            onClick={() => setLevel(lv)}
            aria-pressed={lv === level}
            className={`rounded px-1.5 py-0.5 text-[11px] ${
              lv === level ? "bg-sky-600 text-white" : "bg-stone-200 text-stone-600"
            }`}
          >
            {lv}
          </button>
        ))}
      </div>

      {/* The view grammar's projection pills — scene-only (a submap is a
          Kontext pixel-continue; it cannot change projection). */}
      {mode === "scene" && (
        <div className="flex gap-1 px-1 pb-1.5" data-testid="projection-pills">
          {PROJECTION_PILLS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setProjection(p.key)}
              aria-pressed={p.key === projection}
              className={`rounded px-1.5 py-0.5 text-[11px] ${
                p.key === projection
                  ? "bg-violet-600 text-white"
                  : "bg-stone-200 text-stone-600"
              }`}
              title={
                p.key === "auto"
                  ? "let the view policy pick the camera"
                  : `pin the camera: ${p.label}`
              }
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      <div className="px-1">
        <ObserverGazeEditor
          entities={entities}
          crop={crop}
          observer={observer}
          aspect={aspect}
          size={200}
          onChange={setObserver}
        />
      </div>

      <div className="flex flex-wrap gap-1 px-1 pt-1.5" data-testid="detail-chips">
        <button
          type="button"
          data-testid="chip-closer"
          className="rounded bg-stone-200 px-1.5 py-0.5 text-[11px] text-stone-700"
          onClick={() => stepAlongGaze(1)}
        >
          step closer
        </button>
        <button
          type="button"
          data-testid="chip-back"
          className="rounded bg-stone-200 px-1.5 py-0.5 text-[11px] text-stone-700"
          onClick={() => stepAlongGaze(-1)}
        >
          step back
        </button>
        <button
          type="button"
          data-testid="chip-below"
          className="rounded bg-stone-200 px-1.5 py-0.5 text-[11px] text-stone-700"
          onClick={() => nudgePitch(PITCH_STEP)}
        >
          from below
        </button>
        <button
          type="button"
          data-testid="chip-above"
          className="rounded bg-stone-200 px-1.5 py-0.5 text-[11px] text-stone-700"
          onClick={() => nudgePitch(-PITCH_STEP)}
        >
          from above
        </button>
      </div>

      <input
        type="text"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="add a detail (optional)"
        data-testid="detail-note"
        className="mt-1.5 w-full rounded border px-1.5 py-1 text-xs"
      />

      <div className="mt-1.5 flex justify-end gap-1.5 px-1">
        <button
          type="button"
          onClick={onCancel}
          data-testid="detail-cancel"
          className="rounded px-2 py-1 text-xs text-stone-500 hover:text-stone-700"
        >
          cancel
        </button>
        <button
          type="button"
          data-testid="detail-confirm"
          className="rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white"
          onClick={() => {
            // auto / submap => no view key: the backend policy decides.
            const pinned =
              mode === "scene"
                ? PROJECTION_PILLS.find((p) => p.key === projection)?.view
                : undefined;
            onConfirm({
              observer,
              level,
              mode,
              note,
              ...(pinned ? { view: pinned } : {}),
            });
          }}
        >
          {mode === "scene" ? "enter" : "map it"}
        </button>
      </div>
    </div>, document.body
  );
}
