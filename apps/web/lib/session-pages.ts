import type {
  Citation,
  Lesson,
  NodeRelation,
  SceneView,
  StoredWalk,
  TransitionContextV1,
  ViewVerdict,
} from "@openflipbook/config";

/** The in-session page graph node (play page state + history + map views). */
export interface Page {
  imageKey?: string;
  transitionContext?: TransitionContextV1 | null;
  nodeId: string | null;
  sessionId: string;
  query: string;
  title: string;
  imageDataUrl: string | null;
  // Set when this page was generated as a child of another via a tap.
  parentId?: string | null;
  // Where the user clicked on the parent page (0..1). Used by the map
  // view to position the child tile inside the parent's rect.
  clickInParent?: { xPct: number; yPct: number };
  // Web-search citations the planner used. Hydrated from the SSE final
  // event and from /api/nodes/[id] on permalink replay. Empty when web
  // search returned nothing or is disabled.
  sources?: Citation[];
  // The view this page was entered from (geo tap). Its focus_id scopes the
  // minimap to the place you're inside; null/absent on the world map + classic
  // pages → the minimap shows the whole world frame.
  sceneView?: SceneView | null;
  sceneOutdated?: boolean;
  // Whether entity extraction has already run for this node (read back from
  // Mongo on revisit/reload). Gates the auto-localize effect so a revisit never
  // silently re-runs the non-deterministic VLM pass. Absent on freshly-created
  // pages this session → the in-memory attempt guard covers them instead.
  geoExtracted?: boolean;
  // The persisted arrival clip (DESCENT_AUTO) — replaying the descent is
  // instant when set; absent = the Descend button generates on demand.
  descentVideoUrl?: string | null;
  /** A walk painted on this page, kept because it was paid for. */
  walk?: StoredWalk | null;
  /** This page is a film of a walk. Its picture is the first one of the film. */
  film?: true;
  // How this page hangs off its parent ("expand" = bloomed neighbour,
  // "edit" = revision, "ascend" = OUTWARD container). Absent = descend (a
  // tap-in / fresh page) — same default the server applies on the wire, so
  // the in-session map/minimap read breadth vs depth like the atlas does.
  relation?: NodeRelation;
  // Consistency-check receipt from the backend render loop. When accepted is
  // false, Play marks the page and blocks chaining a new view from it.
  viewVerdict?: ViewVerdict | null;
  // The owner chose to use this picture although its check failed.
  checkWaived?: boolean;
  // The words of a page that explains. Such a page is a page of a book and not a place.
  lesson?: Lesson;
  // Nobody could paint the page. Its picture is its pencil plan.
  unpainted?: true;
}

/** Whether a page failed its consistency check and must not serve as a source
 *  for later generation steps. Pure. */
export function isFailedCheckPage(page: Page | null | undefined): boolean {
  return page?.viewVerdict?.accepted === false && !page.checkWaived;
}

export const FAILED_CHECK_MSG =
  "This view failed the consistency check. Return to the previous view to try again.";

/** The message for a use of a failed page as a source, or null when it may be used. */
export function failedCheckChip(
  page: Page | null | undefined,
): { text: string; revertTo: string | null } | null {
  return isFailedCheckPage(page) ? { text: FAILED_CHECK_MSG, revertTo: page?.parentId ?? null } : null;
}

/** One node as served by GET /api/sessions/[id] (the ?continue= hydration). */
export interface SessionNodeWire {
  image_key?: string;
  transition_context?: TransitionContextV1 | null;
  id: string;
  parent_id: string | null;
  session_id: string;
  query: string;
  page_title: string;
  image_url: string;
  image_model?: string;
  click_in_parent: { x_pct: number; y_pct: number } | null;
  sources?: { url: string; title: string | null }[] | null;
  scene_view?: SceneView | null;
  scene_outdated?: boolean;
  geo_extracted?: boolean;
  // DESCENT_AUTO's stored arrival clip; absent on legacy servers/rows.
  descent_video_url?: string | null;
  /** A walk painted on this page, kept because it was paid for. */
  walk?: StoredWalk | null;
  film?: boolean;
  // Optional for back-compat with servers that predate the field; the node
  // rows always carry it in Mongo (defaulted "descend" by toRow).
  relation?: NodeRelation;
  // Consistency-check receipt from the backend render loop.
  view_verdict?: ViewVerdict | null;
  check_waived?: boolean;
  lesson?: Lesson | null;
}

/** Fold the SSE final's scene_view stamp over the request's scene_view.
 * INTERIOR_ENTERS arrivals (#161) stamp the final event with a Partial
 * (scale_tier "room" + place_form "interior"); the client persists the
 * REQUEST's scene_view, so without this fold the stamp never reaches page
 * state or the saved node. Stamp absent → prior unchanged (byte-identical
 * to pre-stamp behavior).
 *
 * Prior null: live-caught (Oakhaven receipts) — a descent-ladder TRANSITION
 * enter sends no scene_view, so the old "prior null → null" silently dropped
 * the interior stamp and the persisted node hydrated unmarked. An interior
 * arrival is self-describing: mint the minimal eye-level frame from the
 * stamp instead. Non-interior stamps without a frame still fold to null
 * (nothing to anchor). node_id is stamped by the callers (post-save). */
export function foldSceneViewStamp(
  prior: SceneView | null | undefined,
  stamp: Partial<SceneView> | null | undefined,
): SceneView | null {
  if (!stamp) return prior ?? null;
  if (!prior) {
    if (stamp.place_form !== "interior") return null;
    return {
      node_id: stamp.node_id ?? "",
      level: "eye",
      observer: null,
      map_crop: null,
      ...stamp,
    };
  }
  return { ...prior, ...stamp };
}

/** Mark a page of an open Play tab that the server calls outdated. */
export function withOutdated(page: Page, ids: ReadonlySet<string>): Page {
  return page.nodeId && ids.has(page.nodeId) ? { ...page, sceneOutdated: true } : page;
}

/** Give a saved page the frame that the view estimator read, if it has none. */
export function withEstimatedView(page: Page, nodeId: string, view: SceneView): Page {
  return page.nodeId === nodeId && !page.sceneView ? { ...page, sceneView: view } : page;
}

/** Server node row → in-session Page, for ?continue= hydration. */
export function nodeToPage(n: SessionNodeWire): Page {
  return {
    nodeId: n.id,
    sessionId: n.session_id,
    query: n.query,
    title: n.page_title,
    imageDataUrl: n.image_url,
    ...(n.image_key ? { imageKey: n.image_key } : {}),
    transitionContext: n.transition_context ?? null,
    parentId: n.parent_id,
    sources: Array.isArray(n.sources) ? n.sources : [],
    sceneView: n.scene_view ?? null,
    ...(n.scene_outdated ? { sceneOutdated: true } : {}),
    geoExtracted: n.geo_extracted ?? false,
    ...(n.descent_video_url ? { descentVideoUrl: n.descent_video_url } : {}),
    ...(n.walk ? { walk: n.walk } : {}),
    ...(n.film ? { film: true } : {}),
    // Explicit "descend" rides through too (not collapsed to absent) — the
    // atlas gets the same concrete value off NodeRow, and world-layout keys
    // its zoom-in nesting shrink on the explicit form.
    ...(n.relation ? { relation: n.relation } : {}),
    ...(n.view_verdict ? { viewVerdict: n.view_verdict } : {}),
    ...(n.check_waived ? { checkWaived: true } : {}),
    ...(n.lesson ? { lesson: n.lesson } : {}),
    ...(n.image_model === "pencil" ? { unpainted: true } : {}),
    ...(n.click_in_parent
      ? {
          clickInParent: {
            xPct: n.click_in_parent.x_pct,
            yPct: n.click_in_parent.y_pct,
          },
        }
      : {}),
  };
}

/** A page and every page that came from it. */
export function branchIds(pages: readonly Page[], rootId: string): Set<string> {
  const ids = new Set<string>();
  const queue = [rootId];
  while (queue.length) {
    const id = queue.shift()!;
    if (ids.has(id)) continue;
    ids.add(id);
    queue.push(...pages.flatMap(page => (page.parentId === id && page.nodeId ? [page.nodeId] : [])));
  }
  return ids;
}

/** The history without those pages. The reader lands at the end of the trail that is left. */
export function withoutPages(
  history: { items: Page[]; trail: string[] },
  ids: ReadonlySet<string>,
): { items: Page[]; trail: string[]; trailIdx: number } {
  const trail = history.trail.filter(id => !ids.has(id));
  return {
    items: history.items.filter(page => !page.nodeId || !ids.has(page.nodeId)),
    trail,
    trailIdx: trail.length - 1,
  };
}
