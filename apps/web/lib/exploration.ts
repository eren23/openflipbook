import type { EntityBBox, MapCrop, WorldEntityGeo } from "@openflipbook/config";
import { buildBreadcrumb } from "./breadcrumb";
import { region, type Point } from "./explore-camera";
import { MAP_IMAGE_FRAME } from "./geo-tap";
import { validReferenceBox } from "./place-identity";
import type { Page } from "./session-pages";
import { toAbsoluteEntities } from "./world-geometry";
import { findRevisitTarget } from "./world-mode";

export type Destination = "map" | "scene" | "interior";
export type Landmark = { geo: WorldEntityGeo; box: EntityBBox };
export type City = {
  pages: Page[]; places: WorldEntityGeo[]; selected: string; canGenerate: boolean;
  /** The pages that have a finished 3D place: page id -> place id. */
  walks: Record<string, string>;
};

export function mapFrame(page: Pick<Page, "sceneView" | "parentId">): MapCrop | null {
  if (page.sceneView?.level === "map") return page.sceneView.map_crop ?? MAP_IMAGE_FRAME;
  return !page.parentId && !page.sceneView ? MAP_IMAGE_FRAME : null;
}

export function center(b: EntityBBox): Point {
  return { x: b.x_pct + b.w_pct / 2, y: b.y_pct + b.h_pct / 2 };
}

export function markPlace(label: string, box: EntityBBox, frame: MapCrop, nodeId: string, key: string): WorldEntityGeo {
  const p = center(box);
  return {
    id: "geo_" + crypto.randomUUID(), entity_id: null, kind: "place", label,
    identity_anchor: { node_id: nodeId, image_key: key, bbox: box }, identity_locked: true,
    pos: { x: frame.x + p.x * frame.w, y: frame.y + p.y * frame.h },
    footprint: { w: box.w_pct * frame.w, d: box.h_pct * frame.h }, height: 0,
    visual: label, updated_at: new Date().toISOString(), state: {}, source: "user", confidence: 1,
  };
}

function projectedBox(geo: WorldEntityGeo, frame: MapCrop) {
  const x = (geo.pos.x - frame.x) / frame.w, y = (geo.pos.y - frame.y) / frame.h;
  // A clipped sliver must not become a new landmark at the edge.
  if (x < 0 || y < 0 || x > 1 || y > 1) return null;
  const dx = geo.footprint.w / (2 * frame.w), dy = geo.footprint.d / (2 * frame.h);
  return region({ x: x - dx, y: y - dy }, { x: x + dx, y: y + dy });
}

export function landmarks(page: Page, pages: Page[], places: WorldEntityGeo[]): Landmark[] {
  const frame = mapFrame(page);
  if (!frame || !page.nodeId) return [];
  const trail = buildBreadcrumb(page.nodeId, pages);
  const edits = new Set(pages.filter(p => p.relation === "edit").map(p => p.nodeId));
  const edit = trail.map(c => edits.has(c.nodeId)).lastIndexOf(true);
  const sources = trail.slice(Math.max(0, edit)).map(c => c.nodeId);
  const visible = toAbsoluteEntities(places, places).filter(g => {
    if (g.kind !== "place" || g.scene_id || g.id === page.sceneView?.focus_id) return false;
    return g.identity_anchor ? sources.includes(g.identity_anchor.node_id) : edit === -1;
  });
  return visible.flatMap(geo => {
    const anchor = geo.identity_anchor;
    const box = anchor?.node_id === page.nodeId ? anchor.bbox : projectedBox(geo, frame);
    return validReferenceBox(box) ? [{ geo, box }] : [];
  });
}

export function hits(list: Landmark[], p: Point) {
  return list.filter(({ box: b }) => p.x >= b.x_pct && p.x <= b.x_pct + b.w_pct &&
    p.y >= b.y_pct && p.y <= b.y_pct + b.h_pct)
    .sort((a, b) => a.box.w_pct * a.box.h_pct - b.box.w_pct * b.box.h_pct);
}

export function savedView(pages: Page[], from: Page, id: string, kind: Destination) {
  // A saved entrance belongs to its exterior. Other exterior revisions can differ.
  const candidates = kind === "interior" ? pages.filter(p => p.parentId === from.nodeId) : pages;
  return findRevisitTarget(candidates, from.nodeId, { x_pct: 0, y_pct: 0 }, 0, { geoId: id, kind });
}
