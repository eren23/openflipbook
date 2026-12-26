"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  arcPath,
  connectorFrame,
  depthTint,
  fitAllCamera,
  fitCamera,
  layoutPages,
  lodOpacity,
  scaleStep,
  type Connector,
  type LaidOutPage,
  type LayoutInput,
} from "@/lib/world-layout";
import HeatmapOverlay from "@/components/heatmap-overlay";
import { anchorForTile } from "@/lib/atlas-anchors";
import { clamp } from "@/lib/clamp";
import { nodeKind, NODE_KIND_LEGEND } from "@/lib/node-kind";
import type {
  NodeRelation,
  ScaleKind,
  SceneView,
  WorldEntityGeo,
} from "@openflipbook/config";

export interface AtlasNode {
  id: string;
  parentId: string | null;
  title: string;
  query: string;
  imageUrl: string;
  clickInParent: { xPct: number; yPct: number } | null;
  createdAt: string;
  imageModel: string;
  promptAuthorModel: string;
  // M3 scale-space: "descend" = tapped-in child (depth), "expand" = bloomed
  // neighbour (breadth); scale sizes the tile. Optional so pre-M3 sessions and
  // the existing fixtures render unchanged (default descend/peer).
  relation?: NodeRelation;
  scale?: ScaleKind;
}

interface AtlasViewProps {
  sessionId: string;
  nodes: AtlasNode[];
  latestNodeId: string | null;
  rootTitle: string;
  // World-memory pins overlay. Each tile gets dots for the entities that
  // appear on it. Server-component hydrates these from Mongo (`getWorldState`);
  // the prop is optional so sessions without entity data render unchanged.
  entities?: AtlasEntity[];
  // Geometric-world anchors: the per-node saved view + the world geo map → each
  // tile shows the entered place's coords, the camera's gaze, and its neighbours.
  // Optional; tiles render unchanged without geometry.
  sceneViews?: Record<string, SceneView | null>;
  geoMap?: { entities: WorldEntityGeo[] };
}

export interface AtlasEntity {
  id: string;
  kind: "person" | "place" | "item" | "creature";
  name: string;
  appears_on_node_ids: string[];
}

interface Camera {
  cx: number;
  cy: number;
  zoom: number;
}

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 4;
const STAGGER_MS = 70;
// Cap the counter-scale on overlays. Without this, at zoom=MIN_ZOOM (0.02)
// the factor reaches 50, blowing a 640px popup up to ~32000 CSS px and
// erupting outside the viewport.
const MAX_COUNTER_SCALE = 8;

function counterScale(zoom: number): number {
  return Math.min(1 / Math.max(zoom, 0.0001), MAX_COUNTER_SCALE);
}

// Same tint family as the codex panel's kind badge so the two surfaces
// read as the same data. Slightly more saturated here since atlas pins
// are 2x2 and need to pop against busy thumbnails.
function atlasPinTint(kind: AtlasEntity["kind"]): string {
  switch (kind) {
    case "person":
      return "bg-sky-400";
    case "place":
      return "bg-emerald-400";
    case "item":
      return "bg-amber-400";
    case "creature":
      return "bg-violet-400";
    default:
      return "bg-white";
  }
}

function groupEntitiesByNode(entities?: AtlasEntity[]): Map<string, AtlasEntity[]> {
  const m = new Map<string, AtlasEntity[]>();
  if (!entities?.length) return m;
  for (const e of entities) {
    for (const nid of e.appears_on_node_ids) {
      const list = m.get(nid) ?? [];
      if (list.length < 5) list.push(e);
      m.set(nid, list);
    }
  }
  return m;
}

function assignOrphanDepths(
  nodes: AtlasNode[],
  depth: Map<string, number>,
  level: Map<string, number>,
): void {
  let maxD = 0;
  for (const v of depth.values()) if (v > maxD) maxD = v;
  let orphanD = maxD + 1;
  for (const n of nodes) {
    if (!depth.has(n.id)) {
      depth.set(n.id, orphanD++);
      level.set(n.id, 0);
    }
  }
}

function buildAtlasChildMap(nodes: AtlasNode[]): Map<string, string[]> {
  const childrenOf = new Map<string, string[]>();
  for (const n of nodes) {
    if (!n.parentId) continue;
    const arr = childrenOf.get(n.parentId) ?? [];
    arr.push(n.id);
    childrenOf.set(n.parentId, arr);
  }
  return childrenOf;
}

function computeAtlasLayout(layoutInputs: LayoutInput[], nodes: AtlasNode[]) {
  const result = layoutPages(layoutInputs);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const depth = new Map<string, number>();
  const level = new Map<string, number>();
  const queue = nodes
    .filter((n) => n.parentId == null)
    .map((n) => ({ id: n.id, d: 0, lvl: 0 }));
  const childrenOf = buildAtlasChildMap(nodes);
  while (queue.length) {
    const { id, d, lvl } = queue.shift()!;
    if (depth.has(id)) continue;
    depth.set(id, d);
    level.set(id, lvl);
    for (const child of childrenOf.get(id) ?? []) {
      queue.push({ id: child, d: d + 1, lvl: lvl + scaleStep(byId.get(child)?.scale) });
    }
  }
  assignOrphanDepths(nodes, depth, level);
  return {
    laid: result.pages,
    connectors: result.connectors,
    depthById: depth,
    scaleLevelById: level,
    lodActive: new Set(level.values()).size > 1,
    byId,
  };
}

const EDGE_STYLE: Record<string, { stroke: string; dash: string; marker: string }> = {
  edit: { stroke: "rgba(124,58,237,0.65)", dash: "2 10", marker: "url(#ofb-atlas-arrow)" },
  expand: { stroke: "rgba(13,148,136,0.65)", dash: "3 16", marker: "url(#ofb-atlas-arrow-expand)" },
  descend: { stroke: "rgba(15,15,15,0.7)", dash: "16 9", marker: "url(#ofb-atlas-arrow)" },
};

function AtlasConnectorEdge({
  c,
  rel,
  depth,
  reduced,
  lod,
}: {
  c: Connector;
  rel: string;
  depth: number;
  reduced: boolean;
  lod: number;
}) {
  const delay = reduced ? 0 : depth * STAGGER_MS;
  const style = EDGE_STYLE[rel] ?? EDGE_STYLE.descend!;
  const isExpand = rel === "expand";
  const isEdit = rel === "edit";
  return (
    <g data-relation={rel} opacity={lod}>
      <path
        d={arcPath(c.from, c.to)}
        fill="none"
        stroke={style.stroke}
        strokeWidth={8}
        strokeLinecap="round"
        strokeDasharray={style.dash}
        markerEnd={style.marker}
        className={reduced ? undefined : "ofb-edge-draw ofb-edge-flow"}
        style={reduced ? undefined : { animationDelay: `${delay}ms, ${delay}ms` }}
      />
      {!isEdit && (
        <circle
          cx={c.from.x}
          cy={c.from.y}
          r={14}
          fill={isExpand ? "none" : "rgba(239,68,68,0.85)"}
          stroke={isExpand ? "rgba(13,148,136,0.85)" : "white"}
          strokeWidth={4}
          className={reduced ? undefined : "ofb-edge-draw"}
          style={reduced ? undefined : { animationDelay: `${delay}ms` }}
        />
      )}
    </g>
  );
}

function relationLabel(relation: string | undefined): string {
  if (relation === "edit") return "edited from";
  if (relation === "expand") return "expanded from";
  return "child of";
}

function AtlasTileAnchorBadge({
  anchor,
  geoById,
}: {
  anchor: NonNullable<ReturnType<typeof anchorForTile>>;
  geoById: Map<string, string>;
}) {
  const title = anchor.neighbors.length
    ? `near: ${anchor.neighbors.map((n) => geoById.get(n.id) ?? n.id).join(", ")}`
    : undefined;
  return (
    <div
      className="pointer-events-none absolute left-1 top-1 z-10 flex items-center gap-1 rounded bg-black/55 px-1 py-0.5 text-[9px] font-medium text-white"
      title={title}
    >
      {anchor.gazeAngle !== null && (
        <svg width={10} height={10} viewBox="-5 -5 10 10" aria-hidden="true">
          <line
            x1={0}
            y1={0}
            x2={Math.cos(anchor.gazeAngle) * 4}
            y2={Math.sin(anchor.gazeAngle) * 4}
            stroke="#7dd3fc"
            strokeWidth={1.5}
          />
          <circle cx={0} cy={0} r={1} fill="#fff" />
        </svg>
      )}
      {Math.round(anchor.focusWorldPos.x)},{Math.round(anchor.focusWorldPos.y)}
    </div>
  );
}

function AtlasTileHoverCard({
  p,
  node,
  depth,
  parentTitle,
  zoom,
}: {
  p: LaidOutPage;
  node: AtlasNode;
  depth: number;
  parentTitle: string;
  zoom: number;
}) {
  const parentLine = p.parentId ? ` · ${relationLabel(p.relation)} ${truncate(parentTitle, 40)}` : " · root";
  const scaleLine = p.scale && p.scale !== "peer" ? ` · ${p.scale}` : "";
  return (
    <div
      className="pointer-events-none absolute -top-4 left-0 z-20 w-[640px] -translate-y-full rounded-xl border border-black/30 bg-white p-3 text-black shadow-2xl"
      style={{ transform: `scale(${counterScale(zoom)})`, transformOrigin: "0 100%" }}
    >
      <div className="text-xs uppercase tracking-wide opacity-50">
        depth {depth}
        {parentLine}
        {scaleLine}
      </div>
      <div className="mt-1 font-display text-base font-bold leading-tight">{node.title}</div>
      <div className="mt-1 text-xs opacity-70">query: {truncate(node.query, 80)}</div>
      <div className="mt-1 text-[10px] opacity-50">
        {fmt(node.createdAt)} · {node.imageModel}
      </div>
    </div>
  );
}

function AtlasTileBadges({
  tileEntities,
  anchor,
  geoById,
  kind,
  depth,
  cScale,
}: {
  tileEntities: AtlasEntity[];
  anchor: ReturnType<typeof anchorForTile>;
  geoById: Map<string, string>;
  kind: ReturnType<typeof nodeKind>;
  depth: number;
  cScale: number;
}) {
  const depthSuffix = depth > 0 ? ` · depth ${depth}` : "";
  return (
    <>
      {tileEntities.length > 0 && (
        <div
          className="pointer-events-none absolute bottom-1 left-1 z-10 flex flex-wrap gap-0.5"
          aria-label={`${tileEntities.length} entities on this page`}
        >
          {tileEntities.map((e) => (
            <span
              key={e.id}
              title={`${e.name} (${e.kind})`}
              className={`block h-2 w-2 rounded-full ring-1 ring-white/80 ${atlasPinTint(e.kind)}`}
            />
          ))}
        </div>
      )}
      {anchor && <AtlasTileAnchorBadge anchor={anchor} geoById={geoById} />}
      <div
        className="pointer-events-none absolute right-1 top-1 z-10 flex items-center gap-1 rounded bg-black/55 px-1 py-0.5 text-[9px] font-medium text-white"
        data-testid="tile-kind"
        title={`${kind.levelLabel} · ${kind.relLabel}${depthSuffix}`}
        style={{ transform: `scale(${cScale})`, transformOrigin: "top right" }}
      >
        <span>{kind.levelGlyph}</span>
        <span className="opacity-80">
          {kind.relGlyph} {kind.relLabel}
        </span>
        {depth > 0 && <span className="opacity-60">d{depth}</span>}
      </div>
    </>
  );
}

function AtlasTileThumb({
  p,
  isFocused,
  reduced,
  kindColor,
  tint,
  lodFactor,
  onClick,
}: {
  p: LaidOutPage;
  isFocused: boolean;
  reduced: boolean;
  kindColor: string;
  tint: ReturnType<typeof depthTint>;
  lodFactor: number;
  onClick: (shiftKey: boolean, byKeyboard: boolean) => void;
}) {
  const glowClass = isFocused && !reduced ? " ofb-tile-glow" : "";
  return (
    <button
      type="button"
      data-pan="1"
      onClick={(e) => onClick(e.shiftKey, e.detail === 0)}
      className={`block h-full w-full cursor-pointer overflow-hidden rounded-md border bg-white shadow-sm transition-shadow hover:shadow-2xl${glowClass}`}
      style={{
        borderColor: isFocused ? "rgba(239, 68, 68, 0.95)" : kindColor,
        borderWidth: isFocused ? 6 : 3,
        filter: `saturate(${tint.saturation})`,
        opacity: isFocused ? 1 : tint.opacity * lodFactor,
      }}
      title={`${p.title} — click to open · shift-click to focus`}
    >
      {p.imageDataUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={p.imageDataUrl}
          alt={p.title}
          draggable={false}
          className="block h-full w-full select-none object-cover"
          loading="lazy"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-xs opacity-50">
          (loading)
        </div>
      )}
    </button>
  );
}

function AtlasTileCard({
  p,
  node,
  parentTitle,
  isFocused,
  isHovered,
  showHeatmap,
  depth,
  scaleLevel,
  lodFactor,
  reduced,
  zoom,
  tileEntities,
  anchor,
  geoById,
  sceneLevel,
  onHover,
  onClick,
  onToggleHeatmap,
}: {
  p: LaidOutPage;
  node: AtlasNode | undefined;
  parentTitle: string;
  isFocused: boolean;
  isHovered: boolean;
  showHeatmap: boolean;
  depth: number;
  scaleLevel: number;
  lodFactor: number;
  reduced: boolean;
  zoom: number;
  tileEntities: AtlasEntity[];
  anchor: ReturnType<typeof anchorForTile>;
  geoById: Map<string, string>;
  sceneLevel: SceneView["level"] | null;
  onHover: (hovered: boolean) => void;
  onClick: (shiftKey: boolean, byKeyboard: boolean) => void;
  onToggleHeatmap: () => void;
}) {
  const delay = reduced ? 0 : depth * STAGGER_MS;
  const tint = depthTint(depth);
  const kind = nodeKind({ level: sceneLevel, relation: p.relation ?? null, isRoot: !p.parentId });
  const cScale = counterScale(zoom);
  const animStyle = reduced ? {} : { animationDelay: `${delay}ms` };
  return (
    <div
      data-tile="1"
      data-node-id={p.nodeId}
      data-relation={p.relation ?? "descend"}
      data-scale-level={scaleLevel}
      className={`absolute overflow-visible ${reduced ? "" : "ofb-tile-in"}`}
      style={{ left: p.rect.x, top: p.rect.y, width: p.rect.w, height: p.rect.h, ...animStyle }}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
    >
      <AtlasTileThumb
        p={p}
        isFocused={isFocused}
        reduced={reduced}
        kindColor={kind.levelColor}
        tint={tint}
        lodFactor={lodFactor}
        onClick={onClick}
      />
      <AtlasTileBadges
        tileEntities={tileEntities}
        anchor={anchor}
        geoById={geoById}
        kind={kind}
        depth={depth}
        cScale={cScale}
      />
      {showHeatmap && <HeatmapOverlay parentId={p.nodeId} />}
      {isHovered && node && (
        <AtlasTileHoverCard
          p={p}
          node={node}
          depth={depth}
          parentTitle={parentTitle}
          zoom={zoom}
        />
      )}

      <div
        className="pointer-events-auto absolute -bottom-1 right-1 flex translate-y-full gap-1 pt-2 text-[10px]"
        style={{ transform: `translateY(100%) scale(${cScale})`, transformOrigin: "100% 0" }}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleHeatmap();
          }}
          className="rounded-full border border-black/30 bg-white px-2 py-0.5 text-black shadow hover:bg-black hover:text-white"
          title="Show where children were tapped"
        >
          {showHeatmap ? "hide taps" : "show taps"}
        </button>
        <Link
          href={`/n/${encodeURIComponent(p.nodeId)}`}
          onClick={(e) => e.stopPropagation()}
          className="rounded-full border border-black/30 bg-white px-2 py-0.5 text-black shadow hover:bg-black hover:text-white"
        >
          open
        </Link>
      </div>
    </div>
  );
}

function resolveTileParentTitle(
  parentId: string | null,
  byId: Map<string, AtlasNode>,
): string {
  if (!parentId) return "";
  return byId.get(parentId)?.title ?? "?";
}

function resolveAtlasTileMeta(args: {
  p: LaidOutPage;
  byId: Map<string, AtlasNode>;
  depthById: Map<string, number>;
  scaleLevelById: Map<string, number>;
  entitiesByNode: Map<string, AtlasEntity[]>;
  sceneViews?: Record<string, SceneView | null>;
  geoMap?: { entities: WorldEntityGeo[] };
  lodOn: boolean;
  zoom: number;
  fitZoom: number;
}) {
  const { p } = args;
  const scaleLevel = args.scaleLevelById.get(p.nodeId) ?? 0;
  const view = args.sceneViews?.[p.nodeId];
  return {
    node: args.byId.get(p.nodeId),
    parentTitle: resolveTileParentTitle(p.parentId, args.byId),
    depth: args.depthById.get(p.nodeId) ?? 0,
    scaleLevel,
    lodFactor: args.lodOn ? lodOpacity(scaleLevel, args.zoom, args.fitZoom) : 1,
    tileEntities: args.entitiesByNode.get(p.nodeId) ?? [],
    anchor: args.geoMap ? anchorForTile(view, args.geoMap) : null,
    sceneLevel: view?.level ?? null,
  };
}

export default function AtlasView({
  sessionId,
  nodes,
  latestNodeId,
  rootTitle,
  entities,
  sceneViews,
  geoMap,
}: AtlasViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ w: 1280, h: 720 });
  const [camera, setCamera] = useState<Camera>({ cx: 0, cy: 0, zoom: 1 });
  const [animateCamera, setAnimateCamera] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(latestNodeId);
  const [heatmapId, setHeatmapId] = useState<string | null>(null);
  const [reduced, setReduced] = useState(false);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    cx: number;
    cy: number;
    moved: boolean;
  } | null>(null);
  // Browsers fire `click` after `pointerup`. We null `dragRef` on pointerup
  // (so the cursor flips back to grab), so the click handler can't read the
  // moved-flag off the live ref. Stash it here for the trailing click.
  const recentDragMovedRef = useRef(false);
  // Geo-entity id → label, for the per-tile neighbour list.
  const geoById = useMemo(
    () => new Map((geoMap?.entities ?? []).map((e) => [e.id, e.label])),
    [geoMap],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const layoutInputs = useMemo<LayoutInput[]>(
    () =>
      nodes.map((n) => ({
        nodeId: n.id,
        parentId: n.parentId,
        imageDataUrl: n.imageUrl,
        title: n.title,
        ...(n.clickInParent ? { clickInParent: n.clickInParent } : {}),
        ...(n.relation ? { relation: n.relation } : {}),
        ...(n.scale ? { scale: n.scale } : {}),
      })),
    [nodes]
  );

  const entitiesByNode = useMemo(() => groupEntitiesByNode(entities), [entities]);
  const { laid, connectors, depthById, scaleLevelById, lodActive, byId } = useMemo(
    () => computeAtlasLayout(layoutInputs, nodes),
    [layoutInputs, nodes],
  );

  // Fit-all zoom is the reference the LOD bands are centred on (peers peak
  // here). Recomputed when the map or viewport changes.
  const fitZoom = useMemo(
    () => fitAllCamera(laid, viewport.w, viewport.h).zoom,
    [laid, viewport.w, viewport.h]
  );
  const lodOn = lodActive && fitZoom > 0 && Number.isFinite(fitZoom);
  const edgeFrame = useMemo(() => connectorFrame(connectors), [connectors]);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () =>
      setViewport({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const focusOn = useCallback(
    (nodeId: string | null, animate: boolean = true) => {
      setAnimateCamera(animate);
      if (!nodeId) {
        setCamera(fitAllCamera(laid, viewport.w, viewport.h));
        return;
      }
      const target = laid.find((p) => p.nodeId === nodeId);
      if (!target) return;
      setCamera(fitCamera(target.rect, viewport.w, viewport.h));
    },
    [laid, viewport]
  );

  // First frame: fit everything (or focus the latest if it's deep enough).
  useEffect(() => {
    if (viewport.w === 0 || viewport.h === 0) return;
    if (laid.length === 0) return;
    focusOn(null, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laid.length, viewport.w, viewport.h]);

  const onWheel = useCallback(
    (e: WheelEvent) => {
      e.preventDefault();
      setAnimateCamera(false);
      setCamera((cam) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return cam;
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const wx = cam.cx + (px - viewport.w / 2) / cam.zoom;
        const wy = cam.cy + (py - viewport.h / 2) / cam.zoom;
        const factor = Math.exp(-e.deltaY * 0.0015);
        const nextZoom = clamp(cam.zoom * factor, MIN_ZOOM, MAX_ZOOM);
        const nextCx = wx - (px - viewport.w / 2) / nextZoom;
        const nextCy = wy - (py - viewport.h / 2) / nextZoom;
        return { cx: nextCx, cy: nextCy, zoom: nextZoom };
      });
    },
    [viewport]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [onWheel]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const tgt = e.target as HTMLElement;
      recentDragMovedRef.current = false;
      // A picture is a button too, but a drag that starts on it moves the wall.
      const control = tgt.closest("button, a, input");
      if (control && !control.hasAttribute("data-pan")) return;
      setAnimateCamera(false);
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        cx: camera.cx,
        cy: camera.cy,
        moved: false,
      };
    },
    [camera]
  );

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (
      !drag.moved &&
      Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4
    ) {
      drag.moved = true;
      (e.currentTarget as HTMLDivElement).setPointerCapture?.(e.pointerId);
    }
    if (!drag.moved) return;
    setCamera((cam) => ({
      cx: drag.cx - (e.clientX - drag.startX) / cam.zoom,
      cy: drag.cy - (e.clientY - drag.startY) / cam.zoom,
      zoom: cam.zoom,
    }));
  }, []);

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current;
      // Touch sends pointerleave after pointerup. It must not clear the flag.
      if (!drag) return;
      if (drag.moved) {
        (e.currentTarget as HTMLDivElement).releasePointerCapture?.(e.pointerId);
      }
      recentDragMovedRef.current = drag.moved;
      dragRef.current = null;
    },
    []
  );

  // Minimap dims.
  const MM_W = 200;
  const MM_H = 130;
  const minimapBox = useMemo(() => {
    if (laid.length === 0)
      return { x: 0, y: 0, w: 1, h: 1, scale: 1, cam: null as DOMRect | null };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of laid) {
      minX = Math.min(minX, p.rect.x);
      minY = Math.min(minY, p.rect.y);
      maxX = Math.max(maxX, p.rect.x + p.rect.w);
      maxY = Math.max(maxY, p.rect.y + p.rect.h);
    }
    const w = maxX - minX || 1;
    const h = maxY - minY || 1;
    const scale = Math.min(MM_W / w, MM_H / h);
    return { x: minX, y: minY, w, h, scale, cam: null };
  }, [laid]);

  const onMinimapClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const wx = minimapBox.x + px / minimapBox.scale;
      const wy = minimapBox.y + py / minimapBox.scale;
      setAnimateCamera(true);
      setCamera((cam) => ({ cx: wx, cy: wy, zoom: cam.zoom }));
    },
    [minimapBox]
  );

  const total = nodes.length;

  return (
    <main className="relative flex h-dvh w-full flex-col bg-[var(--color-canvas)]">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-ink)]/15 px-4 py-2 text-sm">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="rounded-full border border-[var(--color-ink)]/30 px-2 py-0.5 text-xs hover:bg-[var(--color-ink)]/5"
          >
            ← home
          </Link>
          <h1 className="font-display text-base font-bold">
            atlas — <span className="opacity-70">{rootTitle}</span>
          </h1>
          <span className="text-xs opacity-60">{total} pages</span>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => focusOn(null, true)}
            className="rounded-full border border-[var(--color-ink)]/30 px-3 py-1 hover:bg-[var(--color-ink)]/5"
          >
            fit all
          </button>
          {focusedId && (
            <button
              type="button"
              onClick={() => focusOn(focusedId, true)}
              className="rounded-full border border-[var(--color-ink)]/30 px-3 py-1 hover:bg-[var(--color-ink)]/5"
            >
              recenter focus
            </button>
          )}
          <Link
            href={`/play?continue=${encodeURIComponent(sessionId)}`}
            className="rounded-full bg-[var(--color-ink)] px-3 py-1 text-[var(--color-canvas)]"
          >
            continue session
          </Link>
          <div
            className="flex items-center gap-2 pl-1 opacity-60"
            data-testid="atlas-legend"
            title="Tile frame colour = view level · ↓ inside (tap-in) · ⤢ expanded (neighbour) · ✎ edited (revision)"
          >
            {NODE_KIND_LEGEND.map((lv) => (
              <span key={lv.label} className="flex items-center gap-0.5">
                <span
                  className="inline-block h-2 w-2 rounded-sm"
                  style={{ backgroundColor: lv.color }}
                />
                {lv.glyph}&nbsp;{lv.label}
              </span>
            ))}
          </div>
        </div>
      </header>

      <div
        ref={containerRef}
        className="relative flex-1 touch-none overflow-hidden"
        style={{
          backgroundImage:
            "radial-gradient(rgba(15,15,15,0.10) 1px, transparent 1px)",
          backgroundSize: "22px 22px",
          cursor: dragRef.current ? "grabbing" : "grab",
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div
          className="absolute left-1/2 top-1/2 origin-center"
          style={{
            transform: `translate(${-camera.cx * camera.zoom}px, ${
              -camera.cy * camera.zoom
            }px) scale(${camera.zoom})`,
            transformOrigin: "0 0",
            transition: animateCamera
              ? "transform 420ms cubic-bezier(0.22, 0.61, 0.36, 1)"
              : "none",
            willChange: "transform",
          }}
        >
          {connectors.length > 0 && (
            <svg
              className="pointer-events-none absolute"
              style={{
                left: edgeFrame.x,
                top: edgeFrame.y,
                width: edgeFrame.w,
                height: edgeFrame.h,
                overflow: "visible",
              }}
              viewBox={`${edgeFrame.x} ${edgeFrame.y} ${edgeFrame.w} ${edgeFrame.h}`}
            >
              <defs>
                <marker
                  id="ofb-atlas-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M0,0 L10,5 L0,10 z" fill="rgba(15,15,15,0.55)" />
                </marker>
                <marker
                  id="ofb-atlas-arrow-expand"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M0,0 L10,5 L0,10 z" fill="rgba(13,148,136,0.7)" />
                </marker>
              </defs>
              {connectors.map((c) => (
                <AtlasConnectorEdge
                  key={`${c.fromNodeId}->${c.toNodeId}`}
                  c={c}
                  rel={byId.get(c.toNodeId)?.relation ?? "descend"}
                  depth={depthById.get(c.toNodeId) ?? 0}
                  reduced={reduced}
                  lod={
                    lodOn
                      ? lodOpacity(scaleLevelById.get(c.toNodeId) ?? 0, camera.zoom, fitZoom)
                      : 1
                  }
                />
              ))}
            </svg>
          )}

          {laid.map((p) => {
            const meta = resolveAtlasTileMeta({
              p,
              byId,
              depthById,
              scaleLevelById,
              entitiesByNode,
              ...(sceneViews ? { sceneViews } : {}),
              ...(geoMap ? { geoMap } : {}),
              lodOn,
              zoom: camera.zoom,
              fitZoom,
            });
            return (
              <AtlasTileCard
                key={p.nodeId}
                p={p}
                node={meta.node}
                parentTitle={meta.parentTitle}
                isFocused={p.nodeId === focusedId}
                isHovered={hoveredId === p.nodeId}
                showHeatmap={p.nodeId === heatmapId}
                depth={meta.depth}
                scaleLevel={meta.scaleLevel}
                lodFactor={meta.lodFactor}
                reduced={reduced}
                zoom={camera.zoom}
                tileEntities={meta.tileEntities}
                anchor={meta.anchor}
                geoById={geoById}
                sceneLevel={meta.sceneLevel}
                onHover={(hovered) =>
                  setHoveredId(hovered ? p.nodeId : (cur) => (cur === p.nodeId ? null : cur))
                }
                onClick={(shiftKey, byKeyboard) => {
                  if (recentDragMovedRef.current && !byKeyboard) {
                    recentDragMovedRef.current = false;
                    return;
                  }
                  if (shiftKey) {
                    focusOn(p.nodeId, true);
                    setFocusedId(p.nodeId);
                    return;
                  }
                  setFocusedId(p.nodeId);
                  window.location.href = `/n/${encodeURIComponent(p.nodeId)}`;
                }}
                onToggleHeatmap={() =>
                  setHeatmapId((cur) => (cur === p.nodeId ? null : p.nodeId))
                }
              />
            );
          })}
        </div>

        {/* Minimap. */}
        <div className="pointer-events-auto absolute bottom-3 right-3 rounded-lg border border-black/30 bg-white/85 p-1 shadow-lg backdrop-blur">
          <div
            className="relative cursor-pointer"
            style={{ width: MM_W, height: MM_H }}
            onClick={onMinimapClick}
            title="click to pan"
          >
            {laid.map((p) => (
              <div
                key={"mm-" + p.nodeId}
                className="absolute"
                style={{
                  left: (p.rect.x - minimapBox.x) * minimapBox.scale,
                  top: (p.rect.y - minimapBox.y) * minimapBox.scale,
                  width: p.rect.w * minimapBox.scale,
                  height: p.rect.h * minimapBox.scale,
                  background:
                    p.nodeId === focusedId
                      ? "rgba(239,68,68,0.85)"
                      : "rgba(15,15,15,0.5)",
                  borderRadius: 2,
                }}
              />
            ))}
            {/* Camera viewport rectangle. */}
            {viewport.w > 0 && (
              <div
                className="pointer-events-none absolute border-2 border-red-500"
                style={{
                  left:
                    (camera.cx - viewport.w / 2 / camera.zoom - minimapBox.x) *
                    minimapBox.scale,
                  top:
                    (camera.cy - viewport.h / 2 / camera.zoom - minimapBox.y) *
                    minimapBox.scale,
                  width: (viewport.w / camera.zoom) * minimapBox.scale,
                  height: (viewport.h / camera.zoom) * minimapBox.scale,
                }}
              />
            )}
          </div>
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-1 flex justify-center text-[11px] opacity-60">
          scroll to zoom · drag to pan · click a tile to open · shift-click to focus
        </div>
      </div>
    </main>
  );
}


function truncate(s: string, n: number): string {
  if (s.length <= n) return s;
  return s.slice(0, n - 1) + "…";
}

function fmt(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}
