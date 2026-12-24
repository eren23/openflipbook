import type { EnterAs, RenderMode, SceneView } from "@openflipbook/config";
import { placeViewKind } from "./place-identity";

/**
 * World Mode client helpers (pure).
 *
 * `enterAsToRenderMode` maps the resolver's read of what was tapped onto the
 * planner's render mode. `findRevisitTarget` is the "reopen the same district"
 * check. Match a known landmark by identity and revision. Use the nearest
 * anonymous child when the tap has no landmark, or when the child was made
 * before its landmark had a name.
 */

export function enterAsToRenderMode(
  enterAs: EnterAs | string | undefined | null,
): RenderMode {
  if (enterAs === "scene") return "place_scene";
  if (enterAs === "submap") return "place_submap";
  return "explainer";
}

// The context menu's "🔍 Zoom in here": which optical-zoom render mode fits
// the CURRENT frame. An explicit map level — or a ROOT page with no
// scene_view (the classic/session-start map) — zooms as an aligned submap
// cut; everything else zooms as a closeup of what's under the pointer.
//
// Why root-ness matters (video-caught, the enter-and-interiors clip): entered
// pages often carry NO scene_view — ladder TRANSITION enters send none, and
// non-interior arrivals have no stamp to mint one from — so keying on level
// alone read the Astronomer's Study Desk page as a MAP and its "closer look"
// came back as a cartographic redraw of somewhere else. A child page without
// a frame is a place you're AT, not a map you're over.
export function zoomModeForLevel(
  level: string | null | undefined,
  isRootPage = false,
): "place_submap" | "place_closeup" {
  if (level === "map") return "place_submap";
  if (!level && isRootPage) return "place_submap";
  return "place_closeup";
}

export interface RevisitCandidate {
  sceneView?: SceneView | null;
  sceneOutdated?: boolean;
  relation?: string;
  nodeId: string | null;
  parentId?: string | null;
  clickInParent?: { xPct: number; yPct: number };
}

// How close (normalised image units, euclidean) a re-tap must land to an
// existing child's origin to REOPEN it rather than generate a new place.
export const REVISIT_RADIUS = 0.07;

function revisionOf(byId: Map<string | null, RevisitCandidate>, id: string | null) {
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const current = byId.get(id);
    if (!current) return null;
    if (current.relation === "edit" || current.parentId === null) return id;
    id = current.parentId ?? null;
  }
  return null;
}

interface RevisitTarget {
  geoId: string;
  kind: string;
  /** Whether a tap at this point of the open picture selects this landmark and no other. */
  covers?: (point: { x_pct: number; y_pct: number }) => boolean;
}

function savedPlace(items: readonly RevisitCandidate[], source: string, target: RevisitTarget) {
  const byId = new Map(items.map(item => [item.nodeId, item]));
  const shows = (it: RevisitCandidate) => !it.sceneOutdated &&
    it.sceneView?.focus_id === target.geoId && placeViewKind(it.sceneView) === target.kind;
  const open = byId.get(source);
  if (open && shows(open)) return source;
  const revision = revisionOf(byId, source);
  const matches = items.filter(it => it.nodeId && it.relation !== "edit" && shows(it));
  return (matches.find(it => it.parentId === source) ??
    matches.find(it => revisionOf(byId, it.nodeId) === revision))?.nodeId ?? null;
}

export function findRevisitTarget(
  items: readonly RevisitCandidate[],
  parentNodeId: string | null,
  click: { x_pct: number; y_pct: number },
  radius: number = REVISIT_RADIUS,
  target?: RevisitTarget,
): string | null {
  if (!parentNodeId) return null;
  const saved = target ? savedPlace(items, parentNodeId, target) : null;
  if (saved) return saved;
  let best: { id: string; d: number } | null = null;
  for (const it of items) {
    if (!it.nodeId || it.parentId !== parentNodeId || !it.clickInParent) continue;
    // Nearby clicks cannot substitute a different known landmark or view.
    if (it.sceneView?.focus_id || it.sceneOutdated || it.relation === "edit") continue;
    const origin = { x_pct: it.clickInParent.xPct, y_pct: it.clickInParent.yPct };
    if (target && !target.covers?.(origin)) continue;
    const d = Math.hypot(origin.x_pct - click.x_pct, origin.y_pct - click.y_pct);
    if (d <= radius && (best === null || d < best.d)) best = { id: it.nodeId, d };
  }
  return best ? best.id : null;
}
