import type {
  EntityBBox,
  MapCrop,
  ObserverPose,
  ProjectedEntity,
  SceneView,
  ViewProjection,
  WorldEntityGeo,
  WorldVec2,
} from "@openflipbook/config";

import { clamp } from "./clamp";

/**
 * Pure 2.5D projection: (world map + observer pose) → per-frame entity layout.
 *
 * A flat-ground bearing/size approximation, NOT a full 3D camera. Output is
 * coarse bins (h_pos/v_pos/size) plus 0..1 normalized rects — what prompts and
 * the VLM judge consume (honest: bins, not pixels). Models the vertical axis via
 * entity `height` + base `elevation` and observer `eye_height` + `pitch` (look
 * up/down). LIMITS: still a flat-ground pinhole — no terrain mesh, no camera
 * roll, no interiors/occlusion-by-walls.
 *
 * Must stay line-for-line identical to the Python port
 * apps/modal-backend/providers/geometry.py: a shared golden fixture both must
 * reproduce guards against drift. World coords: origin top-left, +x east, +y
 * south. `gaze` is a heading in radians (0 = +x); `fov` is horizontal.
 */

// Minimal shape the projector needs (WorldEntityGeo satisfies it).
export type ProjectInput = Pick<
  WorldEntityGeo,
  "id" | "label" | "pos" | "height" | "footprint" | "elevation"
>;

const TWO_PI = 2.0 * Math.PI;
const HALF_PI = Math.PI / 2.0;

function normAngle(a: number): number {
  let v = a;
  while (v > Math.PI) v -= TWO_PI;
  while (v < -Math.PI) v += TWO_PI;
  return v;
}

export function hPos(x: number): string {
  if (x < 0.2) return "far-left";
  if (x < 0.4) return "left";
  if (x < 0.6) return "center";
  if (x < 0.8) return "right";
  return "far-right";
}

export function vPos(y: number): string {
  if (y < 0.4) return "top";
  if (y < 0.66) return "mid";
  return "bottom";
}

export function sizeBin(s: number): string {
  if (s < 0.08) return "tiny";
  if (s < 0.18) return "small";
  if (s < 0.35) return "medium";
  if (s < 0.6) return "large";
  return "huge";
}

function projectVerticalSpan(
  entity: ProjectInput,
  observer: ObserverPose,
  dist: number,
  tHalf: number,
  aspect: number,
): { yTop: number; yBase: number } | null {
  // Vertical FOV from the aspect ratio (width / height).
  const halfVfov = Math.atan(tHalf / aspect);
  const tv = Math.tan(halfVfov);
  const eye = observer.eye_height;
  const pitch = observer.pitch ?? 0;
  const elev = entity.elevation ?? 0;
  // Angle (relative to the camera's optical axis) to the entity's base + top:
  // base at world-z = elev, top at elev + height; the camera is tilted by pitch.
  const thBase = Math.atan((elev - eye) / dist) - pitch;
  const thTop = Math.atan((elev + entity.height - eye) / dist) - pitch;
  // Vertical frustum: past ±π/2 the point is behind the image plane (only
  // reachable under pitch / extreme elevation) — cull, mirroring the h-FOV cull.
  if (thTop >= HALF_PI || thBase <= -HALF_PI) return null;
  const yBase = 0.5 - Math.tan(thBase) / (2.0 * tv);
  const yTop = 0.5 - Math.tan(thTop) / (2.0 * tv);
  // Vertical-FOV cull: an entity entirely above/below the frame isn't visible.
  // Without it, an unbounded y_pct lets off-image boxes leak into the
  // projection golden and the grounding diff.
  if (Math.max(yTop, yBase) < 0 || Math.min(yTop, yBase) > 1) return null;
  return { yTop, yBase };
}

export function project(
  entity: ProjectInput,
  observer: ObserverPose,
  aspect: number,
): ProjectedEntity | null {
  if (aspect <= 0) return null; // degenerate frame — no vertical frustum
  const dx = entity.pos.x - observer.pos.x;
  const dy = entity.pos.y - observer.pos.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) return null; // degenerate: entity sits on the observer
  const halfFov = observer.fov / 2.0;
  const rel = normAngle(Math.atan2(dy, dx) - observer.gaze);
  if (Math.abs(rel) >= halfFov) return null; // outside the horizontal FOV
  const tHalf = Math.tan(halfFov);
  const xPct = 0.5 + Math.tan(rel) / (2.0 * tHalf);
  const vertical = projectVerticalSpan(entity, observer, dist, tHalf, aspect);
  if (!vertical) return null;
  const yPct = (vertical.yTop + vertical.yBase) / 2.0;
  const hPct = Math.abs(vertical.yBase - vertical.yTop);
  const wPct = entity.footprint.w / dist / (2.0 * tHalf);
  return {
    id: entity.id,
    label: entity.label ?? "",
    x_pct: xPct,
    y_pct: yPct,
    w_pct: wPct,
    h_pct: hPct,
    depth: dist,
    h_pos: hPos(xPct),
    v_pos: vPos(yPct),
    size: sizeBin(Math.max(wPct, hPct)),
  };
}

export function projectScene(
  entities: ProjectInput[],
  observer: ObserverPose,
  aspect: number,
): ProjectedEntity[] {
  const out: ProjectedEntity[] = [];
  for (const e of entities) {
    const p = project(e, observer, aspect);
    if (p !== null) out.push(p);
  }
  out.sort((a, b) => a.depth - b.depth || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

// Top-down map projection: the solved/seeded geos live in a flat MAP_IMAGE_FRAME
// (the map IS the image), so screen position is linear in the frame — no observer.
// Mirrors projectScene's ProjectedEntity[] output + bins so a described place's
// plan steers the render through the same layout clause + grounding diff as a tap.
export function projectTopDown(
  entities: ProjectInput[],
  frame: { w: number; h: number },
): ProjectedEntity[] {
  const out: ProjectedEntity[] = [];
  for (const e of entities) {
    const xPct = e.pos.x / frame.w;
    const yPct = e.pos.y / frame.h;
    const wPct = e.footprint.w / frame.w;
    const hPct = e.footprint.d / frame.h;
    out.push({
      id: e.id,
      label: e.label ?? "",
      x_pct: xPct,
      y_pct: yPct,
      w_pct: wPct,
      h_pct: hPct,
      depth: e.pos.y, // +y = south; list north-first for a stable reading order
      h_pos: hPos(xPct),
      v_pos: vPos(yPct),
      size: sizeBin(Math.max(wPct, hPct)),
    });
  }
  out.sort((a, b) => a.depth - b.depth || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

/** Map a normalized image-space polygon (0..1, as the segmenter traces it)
 *  into the frame the entities are seeded in — the same linear map a bbox
 *  centre takes on a top-down map frame (estimateGeoFromBBox). Pure. */
export function mapPolygonToCrop(
  polygon: WorldVec2[],
  crop: MapCrop,
): WorldVec2[] {
  return polygon.map((v) => ({
    x: crop.x + v.x * crop.w,
    y: crop.y + v.y * crop.h,
  }));
}

export function cropEntities<T extends ProjectInput>(
  entities: T[],
  crop: MapCrop,
): T[] {
  const x1 = crop.x + crop.w;
  const y1 = crop.y + crop.h;
  return entities.filter(
    (e) =>
      e.pos.x >= crop.x && e.pos.x <= x1 && e.pos.y >= crop.y && e.pos.y <= y1,
  );
}

export interface Neighbor {
  id: string;
  bearing: number;
  dist: number;
}

// --- Seeding bridge: extraction bbox → approximate map geometry ---------------
// Back-project an entity's image bbox into world coords so the world map can
// populate from the extraction signal we already produce, without new VLM cost.
// A heuristic, tagged source:"derived" + low confidence by the caller. The MAP
// level is near-exact (a top-down map's bbox maps straight into the crop); the
// perspective levels recover the BEARING exactly but guess the distance (a
// single box is depth-ambiguous), assuming a default real footprint.
export interface GeoEstimate {
  pos: WorldVec2;
  height: number;
  height_guessed?: boolean;
  footprint: { w: number; d: number };
}

const DEFAULT_FOOTPRINT = 6;
const DEFAULT_HEIGHT = 4;
// A recovered footprint is clamped to a sane span so a near-frame box on an
// oblique map can't seed a building the size of a district (or smaller than a
// floor tile). Relative units, matching MAP_IMAGE_FRAME's 100×60.
const MAX_FOOTPRINT = 40;
const clampFootprint = (v: number): number => clamp(v, 0.5, MAX_FOOTPRINT);

export interface HeightEstimateMeta {
  label?: string;
  visual?: string;
  kind?: string;
}

// Whole words, singular and plural.
const words = (list: string): RegExp => new RegExp(`\\b(?:${list})\\b`, "i");

const HEIGHT_ARCHETYPES: ReadonlyArray<{ pattern: RegExp; ratio: number; min: number; max: number }> = [
  { pattern: words("(?:spire|lighthouse|obelisk|minaret|belfry|bell tower|watchtower|tower)s?|belfries"), ratio: 2.2, min: 10, max: 36 },
  { pattern: words("(?:cathedral|citadel|castle|palace|glasshouse|conservatory|observatory|dome|temple|abbey|basilica)s?|conservatories|observatories"), ratio: 1.35, min: 8, max: 28 },
  { pattern: words("(?:bridge|aqueduct|wall|gate|gatehouse|bastion)s?|arch(?:es)?"), ratio: 0.65, min: 5, max: 14 },
  { pattern: words("(?:hall|guild|university|library|academy|inn|tavern|mill|mansion|manor|house|workshop|theatre|theater)s?|universities|libraries|academies"), ratio: 0.9, min: 5.5, max: 16 },
  { pattern: words("(?:garden|park|terrace|square|plaza|market|courtyard|harbor|harbour|quay|dock|field|meadow|river|canal|pond|lake)s?"), ratio: 0.25, min: 1.5, max: 3.5 },
];

/** A height from the kind of building that the name of a place says, else the default.
 *  The description is not used: "a house with a red dome" is not a dome. */
export function estimateArchitecturalHeight(
  footprint: { w: number; d: number },
  meta?: HeightEstimateMeta,
): number {
  const isPlace = !meta?.kind || meta.kind === "place";
  const rule = isPlace && HEIGHT_ARCHETYPES.find((r) => r.pattern.test(meta?.label ?? ""));
  if (!rule) return DEFAULT_HEIGHT;
  const span = Math.max(footprint.w, footprint.d, 1);
  return Number(clamp(span * rule.ratio, rule.min, rule.max).toFixed(2));
}

/** `measured` is the height that the picture shows (0 = none). */
function withHeight(measured: number, footprint: { w: number; d: number }, meta?: HeightEstimateMeta) {
  const height = Math.max(measured, estimateArchitecturalHeight(footprint, meta));
  return { height, ...(height > measured ? { height_guessed: true } : {}) };
}

function estimateMapGeo(
  bbox: EntityBBox,
  crop: MapCrop,
  projection: ViewProjection,
  pitchDeg: number,
  meta?: HeightEstimateMeta,
): GeoEstimate {
  const pos = {
    x: crop.x + (bbox.x_pct + bbox.w_pct / 2) * crop.w,
    y: crop.y + (bbox.y_pct + bbox.h_pct / 2) * crop.h,
  };
  if (projection !== "top_down") {
    const foreshorten = Math.abs(Math.cos((pitchDeg * Math.PI) / 180));
    const w = clampFootprint(bbox.w_pct * crop.w);
    const d = clampFootprint(w * (0.5 + 0.5 * foreshorten));
    return {
      pos,
      footprint: { w, d },
      ...withHeight(bbox.h_pct * crop.h * foreshorten, { w, d }, meta),
    };
  }
  const footprint = {
    w: Math.max(bbox.w_pct * crop.w, 0.5),
    d: Math.max(bbox.h_pct * crop.h, 0.5),
  };
  return { pos, footprint, ...withHeight(0, footprint, meta) };
}

export function estimateGeoFromBBox(
  bbox: EntityBBox,
  view: SceneView,
  _aspect: number,
  projection: ViewProjection = "top_down",
  pitchDeg = -60,
  meta?: HeightEstimateMeta,
): GeoEstimate {
  if (view.level === "map" && view.map_crop) {
    return estimateMapGeo(bbox, view.map_crop, projection, pitchDeg, meta);
  }
  const cx = bbox.x_pct + bbox.w_pct / 2;
  const cy = bbox.y_pct + bbox.h_pct / 2;
  const footprint = { w: DEFAULT_FOOTPRINT, d: DEFAULT_FOOTPRINT };
  const obs = view.observer;
  if (!obs) {
    return { pos: { x: cx, y: cy }, footprint, ...withHeight(0, footprint, meta) };
  }
  const halfFov = obs.fov / 2;
  const bearing = obs.gaze + Math.atan((cx - 0.5) * 2 * Math.tan(halfFov));
  const dist = Math.max(
    DEFAULT_FOOTPRINT / (Math.max(bbox.w_pct, 1e-3) * 2 * Math.tan(halfFov)),
    1,
  );
  return {
    pos: {
      x: obs.pos.x + dist * Math.cos(bearing),
      y: obs.pos.y + dist * Math.sin(bearing),
    },
    footprint,
    ...withHeight(0, footprint, meta),
  };
}

export function neighborsOf(
  entities: ProjectInput[],
  entityId: string,
  k: number,
): Neighbor[] {
  const src = entities.find((e) => e.id === entityId);
  if (!src) return [];
  const others: Neighbor[] = [];
  for (const e of entities) {
    if (e.id === entityId) continue;
    const dx = e.pos.x - src.pos.x;
    const dy = e.pos.y - src.pos.y;
    others.push({ id: e.id, bearing: Math.atan2(dy, dx), dist: Math.hypot(dx, dy) });
  }
  others.sort(
    (a, b) => a.dist - b.dist || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return others.slice(0, k);
}

// ── Nested frames ────────────────────────────────────────────────────────────
// A place you ENTER (the Unseen University) is a sub-world: its children carry
// `parent_id` and a pos LOCAL to that frame, so the place's internal layout is
// fixed once and stays consistent across views, and an edit ripples to the
// siblings that share its frame. These pure helpers resolve the hierarchy.

// The frame link is just id + parent (childrenOf/siblingsOf need no geometry);
// resolveAbsolutePos additionally needs the local pos.
export interface FrameLink {
  id: string;
  parent_id?: string | null;
}
export interface FrameNode extends FrameLink {
  pos: WorldVec2;
  // The size of ONE unit of THIS node's interior frame, in its parent's units
  // (default 1). Composes the local→absolute transform with scale, not just
  // translation — so a child's local pos lands at a true absolute position.
  scale?: number;
}

/** Direct children of a place (its sub-entities), stable-sorted by id. */
export function childrenOf<T extends FrameLink>(geos: T[], parentId: string): T[] {
  return geos
    .filter((g) => (g.parent_id ?? null) === parentId)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Entities sharing a frame with `id` (same parent), excluding itself — the
 *  "relevant neighbours" an edit ripples to (move one, the others are stale). */
export function siblingsOf<T extends FrameLink>(geos: T[], id: string): T[] {
  const self = geos.find((g) => g.id === id);
  if (!self) return [];
  const parent = self.parent_id ?? null;
  return geos.filter((g) => g.id !== id && (g.parent_id ?? null) === parent);
}

/** Compose the parent chain into an absolute world position — an AFFINE
 *  transform (translation + per-frame scale), cycle-guarded. A node's local
 *  `pos` is in its PARENT's units, so it is added at the cumulative scale of the
 *  ancestors ABOVE it; the node's own `scale` then applies to ITS children. With
 *  every `scale` defaulting to 1 this is byte-identical to plain translation, so
 *  pre-scale data is unaffected. This is what gives every entity BOTH a local
 *  (relative) pos and a true absolute coordinate across the universe. */
export function resolveAbsolutePos(
  id: string,
  byId: Map<string, FrameNode>,
): WorldVec2 | null {
  return resolveAbsoluteFrame(id, byId)?.pos ?? null;
}

export interface AbsoluteFrame {
  pos: WorldVec2;
  // The multiplier converting the node's parent-frame units (the units its
  // own pos and footprint are expressed in) to absolute units — the product
  // of the ancestor scales ABOVE it. 1 for a top-level entity.
  unit: number;
}

/** resolveAbsolutePos plus the frame unit — for consumers that must
 *  re-express extents (footprints, hit boxes) alongside positions. */
export function resolveAbsoluteFrame(
  id: string,
  byId: Map<string, FrameNode>,
): AbsoluteFrame | null {
  // Collect self → root (cycle-guarded), then compose root → down.
  const chain: FrameNode[] = [];
  const seen = new Set<string>();
  let node: FrameNode | undefined = byId.get(id);
  if (!node) return null;
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    chain.push(node);
    const pid: string | null = node.parent_id ?? null;
    node = pid ? byId.get(pid) : undefined;
  }
  let x = 0;
  let y = 0;
  let scaleAccum = 1;
  let unit = 1;
  for (let i = chain.length - 1; i >= 0; i--) {
    const n = chain[i]!;
    x += n.pos.x * scaleAccum;
    y += n.pos.y * scaleAccum;
    unit = scaleAccum;
    scaleAccum *= n.scale ?? 1;
  }
  return { pos: { x, y }, unit };
}

/** Re-express entities in the ABSOLUTE (root map) frame: compose each nested
 *  entity's parent chain for pos and scale its footprint by the same unit.
 *  After an OUTWARD ascend every former root is nested under the synthesized
 *  parent, so consumers that filtered to `parent_id === null` and read raw
 *  pos saw an empty map (the -8400 demo bug). Top-level entities pass through
 *  untouched — pre-nesting data stays byte-identical. `all` supplies the
 *  parent chains: pass the full map, not the filtered subset. */
/** The frame whose places actually cover the view being looked at.
 *
 *  Geometry is nested in frames, and a frame belongs to the node that created
 *  it. Picking the frame by node id means only THAT node ever sees its own
 *  places: every other view of the same world -- a street page, an edit, a
 *  zoom -- falls back to the root and routes against region-scale boxes, or
 *  against nothing. A live world had three frames, and the richest (its
 *  streets, benches and eight buildings) was selected by no node at all.
 *
 *  So choose by coverage instead: the frame with the most places standing
 *  inside the rect on screen, preferring the finer one when they tie, since a
 *  street frame nested in a quarter covers the same ground in more detail.
 *  Null (the root frame) when nothing covers the view. */
type ViewFrameEntity = FrameNode & {
  kind?: string;
  height?: number;
  scene_id?: string | null;
  footprint: { w: number; d: number };
};

function isPlaceInCrop(
  e: ViewFrameEntity,
  crop: { x: number; y: number; w: number; h: number },
): boolean {
  // The 3D scene editor's objects describe its own scene, not the map: live,
  // its authored town out-counted the district frame and walled a route with
  // buildings standing where the map shows none (2026-09-24).
  if (e.kind !== "place" || (e.height ?? 0) <= 0.5 || e.scene_id) return false;
  return (
    e.pos.x >= crop.x &&
    e.pos.x <= crop.x + crop.w &&
    e.pos.y >= crop.y &&
    e.pos.y <= crop.y + crop.h
  );
}

function countFrameCoverage(
  entities: readonly ViewFrameEntity[],
  crop: { x: number; y: number; w: number; h: number },
): Map<string | null, number> {
  const absolute = toAbsoluteEntities([...entities], [...entities]);
  const inView = new Map<string | null, number>();
  for (const e of absolute) {
    if (!isPlaceInCrop(e, crop)) continue;
    const frame = e.parent_id ?? null;
    inView.set(frame, (inView.get(frame) ?? 0) + 1);
  }
  return inView;
}

function frameArea(frame: string | null, byId: Map<string, ViewFrameEntity>): number {
  // A frame's own footprint says how much ground it describes, so between two
  // that both cover the view the SMALLER one is the finer account of it -- a
  // street frame inside a quarter. Depth cannot tell them apart when both hang
  // off the root, which is how a live world stored them.
  const f = frame ? byId.get(frame) : undefined;
  return f ? f.footprint.w * f.footprint.d : Infinity;
}

export function frameForView(
  entities: readonly ViewFrameEntity[],
  crop: { x: number; y: number; w: number; h: number } | null | undefined,
): string | null {
  if (!crop || !entities.length) return null;
  const inView = countFrameCoverage(entities, crop);
  if (!inView.size) return null;
  const byId = new Map(entities.map((e) => [e.id, e]));
  const minCount = Math.max(...inView.values()) * 0.5;
  let best: string | null = null;
  let bestArea = Infinity;
  let bestCount = 0;
  for (const [frame, count] of inView) {
    // Coverage is a gate, not the ranking: a frame holding less than half of
    // what the best one holds is not describing this view. Proportional, so a
    // view with one building in it still resolves to that building's frame.
    if (count < minCount) continue;
    const area = frameArea(frame, byId);
    if (area < bestArea || (area === bestArea && count > bestCount)) {
      best = frame;
      bestArea = area;
      bestCount = count;
    }
  }
  return bestCount > 0 ? best : null;
}

export function toAbsoluteEntities<
  T extends FrameNode & { footprint: { w: number; d: number }; border?: WorldVec2[] },
>(subset: T[], all: FrameNode[]): T[] {
  const byId = new Map(all.map((e) => [e.id, e]));
  return subset.map((e) => {
    if ((e.parent_id ?? null) === null) return e;
    const f = resolveAbsoluteFrame(e.id, byId);
    if (!f) return e;
    return {
      ...e,
      pos: f.pos,
      footprint: { w: e.footprint.w * f.unit, d: e.footprint.d * f.unit },
      ...(e.border ? { border: e.border.map(p => ({ x: f.pos.x + (p.x - e.pos.x) * f.unit, y: f.pos.y + (p.y - e.pos.y) * f.unit })) } : {}),
    };
  });
}

export interface SimilarityFit {
  scale: number;
  tx: number;
  ty: number;
  flipX: boolean;
  residual: number; // RMS distance after transform, frame units
  matched: number;
}

// The seeded map frame is 100 wide (MAP_IMAGE_FRAME) — the x-flip candidate
// mirrors over it. Local const to avoid a geo-tap import cycle; the python
// twin (tests/recon_bench/_align.py FRAME_W) uses the same value.
const _FIT_FRAME_W = 100;

/** Least-squares uniform scale + translation over (from, to) point pairs;
 *  tries the x-flipped register too and keeps the lower residual. Scale clamped
 *  [minScale, 2] (default minScale 0.5); null when < 2 pairs (nothing to anchor).
 *  TS port of providers/register.py fit_alignment — keep the two in lockstep.
 *  The gated register lowers minScale to REGISTER_MIN_SCALE to reach coherent
 *  deep compressions (a place drawn tighter than planned) the 0.5 clamp rejects. */
export function fitSimilarity(
  pairs: [WorldVec2, WorldVec2][],
  opts?: { minScale?: number },
): SimilarityFit | null {
  if (pairs.length < 2) return null;
  const minScale = opts?.minScale ?? 0.5;
  let best: SimilarityFit | null = null;
  for (const flip of [false, true]) {
    const src = pairs.map(([f]) => ({
      x: flip ? _FIT_FRAME_W - f.x : f.x,
      y: f.y,
    }));
    const dst = pairs.map(([, t]) => t);
    const n = pairs.length;
    const sx = src.reduce((a, p) => a + p.x, 0) / n;
    const sy = src.reduce((a, p) => a + p.y, 0) / n;
    const dx = dst.reduce((a, p) => a + p.x, 0) / n;
    const dy = dst.reduce((a, p) => a + p.y, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += (src[i]!.x - sx) * (dst[i]!.x - dx) + (src[i]!.y - sy) * (dst[i]!.y - dy);
      den += (src[i]!.x - sx) ** 2 + (src[i]!.y - sy) ** 2;
    }
    let s = den > 1e-9 ? num / den : 1.0;
    s = Math.max(minScale, Math.min(2.0, s));
    const tx = dx - s * sx;
    const ty = dy - s * sy;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      sq += (s * src[i]!.x + tx - dst[i]!.x) ** 2 + (s * src[i]!.y + ty - dst[i]!.y) ** 2;
    }
    const cand: SimilarityFit = {
      scale: s,
      tx,
      ty,
      flipX: flip,
      residual: Math.sqrt(sq / n),
      matched: n,
    };
    if (best === null || cand.residual < best.residual) best = cand;
  }
  return best;
}

export function applySimilarity(f: SimilarityFit, p: WorldVec2): WorldVec2 {
  const x = f.flipX ? _FIT_FRAME_W - p.x : p.x;
  return { x: f.scale * x + f.tx, y: f.scale * p.y + f.ty };
}

// §4 fit-health gate (port of providers/register.py::_fit_is_healthy, validated
// in the recon bench). A fit is only safe to APPLY when it actually explains the
// drift: a scale saturated at the [REGISTER_MIN_SCALE, 2] clamp or a high residual
// means it does not, and applying it then DOUBLES error (phase-1 probe: -35 mean
// gain on clamped fits). A 2-point fit is exactly-determined (residual 0 — always
// "looks perfect"), so require ≥3 anchors to over-determine the 4-DOF similarity.
// residual is RMS in the fit's TARGET frame — for registerPlanToImage that IS the
// stored (image) frame, so no per-scale correction is needed here (unlike the
// bench's invert direction, which stores in the ÷scale expected frame).
//
// REGISTER_MIN_SCALE (0.40) < the legacy 0.5 clamp: recon Step 2 (#201) showed
// coherent deep compressions (a place drawn ~½ size, low residual) are
// recoverable — the 0.5 floor just clamped them out. The gated register fits
// down to 0.40; the residual gate keeps scattered compressions out.
export const REGISTER_MIN_SCALE = 0.4;
const _REGISTER_MIN_MATCHED = 3;
const _REGISTER_RESIDUAL_MAX = 0.1 * Math.hypot(_FIT_FRAME_W, 60); // ~11.66, MAP_IMAGE_FRAME diag

export function isFitHealthy(f: SimilarityFit): boolean {
  return (
    f.matched >= _REGISTER_MIN_MATCHED &&
    f.scale > REGISTER_MIN_SCALE &&
    f.scale < 2.0 && // strictly inside the recovery clamp — not saturated
    f.residual <= _REGISTER_RESIDUAL_MAX
  );
}

/** Axis-aligned bounds over entities' OWN pos+footprint (no parent resolve) —
 *  the LOCAL frame of a place's interior, where each child's pos is local. */
export function localBounds<
  T extends { pos: WorldVec2; footprint: { w: number; d: number } },
>(es: T[]): MapCrop {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const e of es) {
    const hw = e.footprint.w / 2;
    const hd = e.footprint.d / 2;
    minX = Math.min(minX, e.pos.x - hw);
    maxX = Math.max(maxX, e.pos.x + hw);
    minY = Math.min(minY, e.pos.y - hd);
    maxY = Math.max(maxY, e.pos.y + hd);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** The larger dimension of a frame's local bounds — "how big is this interior",
 *  used to learn a place's `scale` on first enter (footprint ÷ extent). */
export function localExtent<
  T extends { pos: WorldVec2; footprint: { w: number; d: number } },
>(es: T[]): number {
  if (es.length === 0) return 1;
  const b = localBounds(es);
  return Math.max(b.w, b.h, 1e-6);
}
