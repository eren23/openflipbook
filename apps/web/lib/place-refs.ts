// Which saved picture shows a place. Pure.
import type { WorldEntityGeo } from "@openflipbook/config";

import { MAP_IMAGE_FRAME, storedPlaceBox } from "./geo-tap";
import type { Page } from "./session-pages";

export interface PlaceCrop {
  imageDataUrl: string;
  nodeId: string | null;
  box: { x: number; y: number; w: number; h: number };
}

/** A first map of the world: a root, or a root that "zoom out" put under a
 *  wider map. A saved view decides. Without one, only a root that was not an
 *  upload is known to be a map (an older root of "zoom out" included). */
function isCityMap(page: Page, pages: Page[]): boolean {
  if (page.relation === "edit") return false;
  const parent = pages.find((p) => p.nodeId === page.parentId);
  if (page.parentId !== null && parent?.relation !== "ascend") return false;
  if (page.sceneView) return page.sceneView.level === "map";
  return page.query !== "Uploaded image" || page.title !== "Uploaded image";
}

/** Map coordinates fit a map picture only when every place that contains this
 *  one is a wider map (the geo that "zoom out" makes). */
function onCityMap(focusId: string, geos: WorldEntityGeo[], pages: Page[]): boolean {
  const byId = new Map(geos.map((g) => [g.id, g]));
  const containers = new Set(pages.filter((p) => p.relation === "ascend").map((p) => `geo_${p.nodeId}`));
  let parent = byId.get(focusId)?.parent_id;
  for (let depth = 0; parent && depth < geos.length; depth += 1) {
    if (!containers.has(parent)) return false;
    parent = byId.get(parent)?.parent_id;
  }
  return true;
}

/** The crop of a tapped place from the city map that its geometry belongs to:
 *  the smallest map frame that holds it. Null when no page fits. */
export function cityCropSource(
  page: Page,
  focusId: string,
  geos: WorldEntityGeo[],
  pages: Page[],
  detectedOn?: (nodeId: string) => Parameters<typeof storedPlaceBox>[5],
): PlaceCrop | null {
  if (!onCityMap(focusId, geos, pages)) return null;
  const maps = pages
    .filter((p) => p.imageDataUrl && isCityMap(p, pages))
    .map((p) => ({ page: p, frame: p.sceneView?.map_crop ?? MAP_IMAGE_FRAME }))
    .sort((a, b) => a.frame.w - b.frame.w);
  for (const { page: map, frame } of maps) {
    const box = storedPlaceBox(focusId, geos, frame, undefined, undefined, detectedOn?.(map.nodeId ?? ""));
    if (!box) continue;
    // The open picture already rides along as the region.
    return map.nodeId === page.nodeId ? null : { imageDataUrl: map.imageDataUrl!, nodeId: map.nodeId, box };
  }
  return null;
}

/** The reference that the owner pinned in the place inspector. */
export function pinnedReferenceSource(
  focusId: string,
  geos: WorldEntityGeo[],
  pages: Page[],
): PlaceCrop | null {
  const anchor = geos.find((g) => g.id === focusId)?.identity_anchor;
  const source = anchor && pages.find((p) => p.nodeId === anchor.node_id);
  if (!anchor || !source?.imageDataUrl) return null;
  const { x_pct: x, y_pct: y, w_pct: w, h_pct: h } = anchor.bbox;
  return { imageDataUrl: source.imageDataUrl, nodeId: source.nodeId, box: { x, y, w, h } };
}
