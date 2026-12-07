"use client";

import { useRef } from "react";

import type { MapCrop, WorldEntityGeo } from "@openflipbook/config";

import { downloadBlob, svgElementToPngBlob } from "@/lib/image-export";
import { useWorldMap } from "@/hooks/useWorldMap";
import {
  childrenOf,
  cropEntities,
  localBounds,
  toAbsoluteEntities,
} from "@/lib/world-geometry";
import { worldToView, type ViewBox } from "@/lib/world-overlay";

interface Props {
  sessionId: string;
  // When set, the inset scopes to the place you're INSIDE: its child-frame
  // entities in their LOCAL coordinates, not the whole session's world frame.
  focusId?: string | null;
  focusLabel?: string | null;
  // A submap crop (tap-empty → cropped region): scope the inset to it, in world
  // coords. Mutually exclusive with focusId in practice (scene vs submap).
  crop?: MapCrop | null;
  // The current page IS an interior arrival (scene_view.place_form ===
  // "interior", INTERIOR_ENTERS): you're standing inside — "no interior
  // mapped yet" would be a lie, so the chip drops the complaint.
  interiorHere?: boolean;
}

const KIND_COLOR: Record<string, string> = {
  person: "#0ea5e9",
  place: "#10b981",
  item: "#f59e0b",
  creature: "#a855f7",
};

const MAP_WIDTH = 208;
const MAP_HEIGHT = 148;
const MAP_VIEW: ViewBox = { w: MAP_WIDTH, h: MAP_HEIGHT, pad: 16 };
const DEFAULT_ENTITY_COLOR = "#64748b";

type MiniMapScope =
  | { kind: "empty-interior" }
  | { kind: "empty" }
  | {
      kind: "local" | "submap" | "world";
      resolved: WorldEntityGeo[];
      entities: WorldEntityGeo[];
      bounds: MapCrop;
    };

function resolveFocusedScope(
  worldEntities: WorldEntityGeo[],
  focusId: string,
): MiniMapScope | null {
  const kids = childrenOf(worldEntities, focusId);
  if (kids.length > 0) {
    return { kind: "local", resolved: kids, entities: kids, bounds: localBounds(kids) };
  }
  return worldEntities.length > 0 ? { kind: "empty-interior" } : null;
}

function resolveMiniMapScope(
  worldEntities: WorldEntityGeo[],
  worldBounds: MapCrop,
  focusId: string | null | undefined,
  crop: MapCrop | null | undefined,
): MiniMapScope {
  if (focusId) {
    const focused = resolveFocusedScope(worldEntities, focusId);
    if (focused) return focused;
  }
  const resolved = toAbsoluteEntities(worldEntities, worldEntities);
  const entities = crop ? cropEntities(resolved, crop) : resolved;
  if (entities.length === 0) return { kind: "empty" };
  return {
    kind: crop ? "submap" : "world",
    resolved,
    entities,
    bounds: crop ?? worldBounds,
  };
}

function computeViewWindow(bounds: MapCrop): MapCrop {
  // Frame the bounds (+10% margin) so dots aren't on the edge; always include 0,0.
  const minX = Math.min(bounds.x, 0);
  const minY = Math.min(bounds.y, 0);
  const maxX = Math.max(bounds.x + bounds.w, 0);
  const maxY = Math.max(bounds.y + bounds.h, 0);
  const wSpan = Math.max(maxX - minX, 1);
  const hSpan = Math.max(maxY - minY, 1);
  return {
    x: minX - wSpan * 0.1,
    y: minY - hSpan * 0.1,
    w: wSpan * 1.2,
    h: hSpan * 1.2,
  };
}

function topLabelIds(entities: WorldEntityGeo[]): Set<string> {
  // Label budget: tiny SVG text collides fast, so only the biggest footprints
  // get names — every entity keeps its dot. (A4 cheap fix.)
  const largest = [...entities]
    .sort((a, b) => b.footprint.w * b.footprint.d - a.footprint.w * a.footprint.d)
    .slice(0, 6);
  return new Set(largest.map((e) => e.id));
}

function formatMiniMapFooter(
  scope: Extract<MiniMapScope, { kind: "local" | "submap" | "world" }>,
  resolvedLabel: string,
  crop: MapCrop | null | undefined,
): string {
  if (scope.kind === "local") {
    return `inside ${resolvedLabel} · ${scope.entities.length} parts · local coords`;
  }
  if (scope.kind === "submap" && crop) {
    return `submap · ${scope.entities.length} here · ${Math.round(crop.w)}×${Math.round(crop.h)}`;
  }
  return `world coords · ${scope.entities.length} entities · bounds ${Math.round(scope.bounds.w)}×${Math.round(scope.bounds.h)}`;
}

function truncateLabel(label: string): string {
  return label.length > 14 ? label.slice(0, 13) + "…" : label;
}

function borderPolygonPoints(
  border: WorldEntityGeo["border"],
  viewWindow: MapCrop,
): string | null {
  if (!border || border.length < 3) return null;
  return border
    .map((pt) => {
      const v = worldToView(pt, viewWindow, MAP_VIEW);
      return `${v.x},${v.y}`;
    })
    .join(" ");
}

function MiniMapEntityNode({
  entity,
  isLocal,
  byId,
  labelIds,
  viewWindow,
}: {
  entity: WorldEntityGeo;
  isLocal: boolean;
  byId: Map<string, WorldEntityGeo>;
  labelIds: Set<string>;
  viewWindow: MapCrop;
}) {
  const pos = worldToView(entity.pos, viewWindow, MAP_VIEW);
  const parent = !isLocal && entity.parent_id ? byId.get(entity.parent_id) : undefined;
  const parentPos = parent ? worldToView(parent.pos, viewWindow, MAP_VIEW) : null;
  const color = KIND_COLOR[entity.kind] ?? DEFAULT_ENTITY_COLOR;
  const polygonPoints = borderPolygonPoints(entity.border, viewWindow);
  const showLabel = !parent && labelIds.has(entity.id);

  return (
    <g data-testid="minimap-dot">
      {polygonPoints && (
        <polygon
          data-testid="minimap-outline"
          points={polygonPoints}
          fill={color}
          fillOpacity={0.12}
          stroke={color}
          strokeWidth={0.7}
        />
      )}
      {parentPos && (
        <line
          x1={parentPos.x}
          y1={parentPos.y}
          x2={pos.x}
          y2={pos.y}
          stroke="#cbd5e1"
          strokeWidth={0.5}
        />
      )}
      <circle cx={pos.x} cy={pos.y} r={parent ? 2 : 3} fill={color} />
      {showLabel && (
        <text x={pos.x + 4} y={pos.y + 3} fontSize={7} fill="#334155">
          {truncateLabel(entity.label)}
        </text>
      )}
    </g>
  );
}

// The coordinate-frame inset (answers "where is the coordinate system / the
// middle / how far does it reach"). A top-down view: origin (0,0), +x east /
// +y south, each entity a dot at its (x,y), the bounds, the centre. Separate
// from the (possibly oblique) generated image, which is image-space.
// When `focusId` is set, it scopes to that place's interior in LOCAL coords
// rather than the whole world — otherwise a sub-part shows the city's frame.
export default function WorldMiniMap({
  sessionId,
  focusId,
  focusLabel,
  crop,
  interiorHere,
}: Props) {
  const { entities: worldEntities, bounds: worldBounds } = useWorldMap(sessionId);
  // Declared before any early return (rules of hooks); only the full-map branch
  // below binds it to the <svg> and exposes the export button.
  const svgRef = useRef<SVGSVGElement>(null);

  // The place's name: caller override, else the focus entity's own label.
  const resolvedLabel =
    focusLabel ?? worldEntities.find((e) => e.id === focusId)?.label ?? "here";
  const scope = resolveMiniMapScope(worldEntities, worldBounds, focusId, crop);

  // Inside a place whose interior isn't mapped yet → say so, rather than
  // silently showing the whole city (the bug: the map's coords on a sub-part).
  if (scope.kind === "empty-interior") {
    return (
      <div
        className="pointer-events-none absolute right-2 top-12 rounded-lg border border-black/20 bg-stone-50/95 px-2 py-1.5 text-[10px] text-stone-500 shadow-lg"
        data-testid="minimap-empty"
      >
        inside {resolvedLabel}
        {interiorHere ? "" : " · no interior mapped yet"}
      </div>
    );
  }
  if (scope.kind === "empty") return null;

  // Parent lookups (tether lines) read from the full resolved set so a
  // cropped-out parent still anchors its child's tether.
  const byId = new Map(scope.resolved.map((e) => [e.id, e]));
  const labelIds = topLabelIds(scope.entities);
  const viewWindow = computeViewWindow(scope.bounds);
  const origin = worldToView({ x: 0, y: 0 }, viewWindow, MAP_VIEW);
  const centre = worldToView(
    { x: scope.bounds.x + scope.bounds.w / 2, y: scope.bounds.y + scope.bounds.h / 2 },
    viewWindow,
    MAP_VIEW,
  );
  const bTL = worldToView({ x: scope.bounds.x, y: scope.bounds.y }, viewWindow, MAP_VIEW);
  const bBR = worldToView(
    { x: scope.bounds.x + scope.bounds.w, y: scope.bounds.y + scope.bounds.h },
    viewWindow,
    MAP_VIEW,
  );

  // Rasterize the coordinate-frame inset to a PNG. The SVG is pure vector (no
  // external <image>/font refs), so this can't taint the canvas. Best-effort:
  // a rasterize failure logs and no-ops — the button is a convenience.
  const exportPng = async () => {
    const svg = svgRef.current;
    if (!svg) return;
    try {
      const blob = await svgElementToPngBlob(svg);
      downloadBlob(blob, `openflipbook-map-${sessionId}.png`);
    } catch (err) {
      console.warn("[minimap] PNG export failed", err);
    }
  };

  return (
    <div
      className="pointer-events-none absolute right-2 top-12 rounded-lg border border-black/20 bg-stone-50/95 p-1 shadow-lg"
      data-testid="world-minimap"
    >
      <svg ref={svgRef} width={MAP_WIDTH} height={MAP_HEIGHT}>
        {/* bounds = the current extent */}
        <rect
          x={Math.min(bTL.x, bBR.x)}
          y={Math.min(bTL.y, bBR.y)}
          width={Math.abs(bBR.x - bTL.x)}
          height={Math.abs(bBR.y - bTL.y)}
          fill="none"
          stroke="#94a3b8"
          strokeDasharray="3 3"
        />
        {/* origin + axes: +x east (right), +y south (down) */}
        <line x1={origin.x} y1={origin.y} x2={origin.x + 22} y2={origin.y} stroke="#dc2626" strokeWidth={1.5} />
        <line x1={origin.x} y1={origin.y} x2={origin.x} y2={origin.y + 22} stroke="#2563eb" strokeWidth={1.5} />
        <text x={origin.x + 24} y={origin.y + 3} fontSize={8} fill="#dc2626">+x E</text>
        <text x={origin.x + 2} y={origin.y + 30} fontSize={8} fill="#2563eb">+y S</text>
        <circle cx={origin.x} cy={origin.y} r={2.5} fill="#111827" />
        <text x={origin.x + 3} y={origin.y - 3} fontSize={8} fill="#111827">0,0</text>
        {/* centre of the frame */}
        <line x1={centre.x - 5} y1={centre.y} x2={centre.x + 5} y2={centre.y} stroke="#0f766e" strokeWidth={1} />
        <line x1={centre.x} y1={centre.y - 5} x2={centre.x} y2={centre.y + 5} stroke="#0f766e" strokeWidth={1} />
        {/* entities at their (x,y) — already resolved to the view's frame
            above (absolute for world views, local inside a place). Nested
            entities keep a tether line to their parent. */}
        {scope.entities.map((entity) => (
          <MiniMapEntityNode
            key={entity.id}
            entity={entity}
            isLocal={scope.kind === "local"}
            byId={byId}
            labelIds={labelIds}
            viewWindow={viewWindow}
          />
        ))}
      </svg>
      <div className="flex items-center justify-between gap-1 px-1 text-[9px] text-stone-500">
        <span>{formatMiniMapFooter(scope, resolvedLabel, crop)}</span>
        <button
          type="button"
          onClick={exportPng}
          title="Download map as PNG"
          data-testid="minimap-export"
          className="pointer-events-auto shrink-0 rounded px-1 text-stone-600 hover:bg-stone-200"
        >
          ⤓ PNG
        </button>
      </div>
    </div>
  );
}
