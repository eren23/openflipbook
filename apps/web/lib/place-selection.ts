import type { Entity, SceneView, WorldEntityGeo } from "@openflipbook/config";
import { MAP_IMAGE_FRAME } from "./geo-tap";
import { toAbsoluteEntities } from "./world-geometry";

/** All in fractions of the open picture. */
interface Box { x: number; y: number; w: number; h: number }

/** Where the open picture shows a place. Image-local detections outrank projected footprints. */
function pictureBox(e: WorldEntityGeo, entity: Entity | undefined, nodeId: string, frame: Box | null): Box | null {
  const b = entity?.appearance_bboxes[nodeId];
  // ponytail: on a MAP, a box over 40% of the image (live: River Leven drawn
  // across a whole lake, 92%x50%) says nothing about where the place is, and
  // geometry can answer instead. In a perspective view the box is the only
  // signal there is, so a frame-filling river stays tappable there.
  if (b && (!frame || b.w_pct * b.h_pct <= 0.4)) return { x: b.x_pct, y: b.y_pct, w: b.w_pct, h: b.h_pct };
  if (!frame) return null; // World coordinates are not perspective image pixels, even without a focus ID.
  const { w, d } = e.footprint;
  return { x: (e.pos.x - w / 2 - frame.x) / frame.w, y: (e.pos.y - d / 2 - frame.y) / frame.h, w: w / frame.w, h: d / frame.h };
}

/** The outer box is clearly larger and contains almost all of the inner box. */
function holds(outer: Box, inner: Box): boolean {
  const w = Math.min(outer.x + outer.w, inner.x + inner.w) - Math.max(outer.x, inner.x);
  const h = Math.min(outer.y + outer.h, inner.y + inner.h) - Math.max(outer.y, inner.y);
  const area = inner.w * inner.h;
  return w > 0 && h > 0 && w * h >= 0.9 * area && outer.w * outer.h > 1.5 * area;
}

function ancestorsOf(hits: WorldEntityGeo[], byId: Map<string, WorldEntityGeo>): Set<string> {
  const ancestors = new Set<string>();
  for (const hit of hits) {
    let parent = hit.parent_id;
    const visited = new Set<string>();
    while (parent && !visited.has(parent)) {
      ancestors.add(parent); visited.add(parent); parent = byId.get(parent)?.parent_id;
    }
  }
  return ancestors;
}

/** The places that a tap at this point can mean. The innermost place wins: a keep
 * inside a bailey inside walls. Places side by side stay, and the app asks. */
export function placeCandidates(
  geos: WorldEntityGeo[], entities: Entity[], nodeId: string,
  view: SceneView | null | undefined, point: { x_pct: number; y_pct: number },
): WorldEntityGeo[] {
  const inside = view && view.level !== "map" ? view.focus_id : null;
  const frame = view && view.level !== "map" ? null : view?.map_crop ?? MAP_IMAGE_FRAME;
  // On the map, the 3D editor's scene objects (scene_id) are a second copy of
  // the painted town at other positions; only the painted geos match the art.
  const display = inside ? geos.filter(e => e.parent_id === inside) : toAbsoluteEntities(geos, geos).filter(e => !e.scene_id);
  const registry = new Map(entities.map(e => [e.id, e]));
  const boxes = new Map<WorldEntityGeo, Box>();
  for (const e of display) {
    const b = e.kind === "place" ? pictureBox(e, registry.get(e.entity_id ?? ""), nodeId, frame) : null;
    if (b && point.x_pct >= b.x && point.x_pct <= b.x + b.w && point.y_pct >= b.y && point.y_pct <= b.y + b.h) boxes.set(e, b);
  }
  const byId = new Map(geos.map(e => [e.id, e]));
  const ancestors = ancestorsOf([...boxes.keys()], byId);
  return [...boxes].filter(([e, b]) => !ancestors.has(e.id) && ![...boxes.values()].some(other => holds(b, other))).map(([e]) => byId.get(e.id)!);
}
