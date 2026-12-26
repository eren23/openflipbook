import type { Collection, Document } from "mongodb";
import type {
  Entity,
  EntityBBox,
  EntityGeoEdit,
  EntityKind,
  EntityState,
  MapCrop,
  ScaleTier,
  SceneView,
  ViewProjection,
  WorldEntityGeo,
  WorldMapSnapshot,
  WorldVec2,
} from "@openflipbook/config";
import { tierStep } from "@openflipbook/config";

import { getDb, recordError } from "./db";
import { envFlag } from "./env-flag";
import { MAP_IMAGE_FRAME } from "./geo-tap";
import { optimisticReplace } from "./optimistic-update";
import { preservePlaceIdentity } from "./place-identity";
import {
  applySimilarity,
  estimateGeoFromBBox,
  fitSimilarity,
  isFitHealthy,
  REGISTER_MIN_SCALE,
  localBounds,
  localExtent,
  mapPolygonToCrop,
  resolveAbsoluteFrame,
  siblingsOf,
  toAbsoluteEntities,
  type SimilarityFit,
} from "./world-geometry";

// Per-session geometric world map (entity coordinates). Mirrors the world_state
// machinery in world.ts — same optimistic read-modify-write loop — but kept in
// its own collection so the geometry schema can evolve independently and a
// session can carry entities without geometry. All dormant until GEOMETRIC_WORLD.
const COLLECTION = "world_map";
const SCHEMA_VERSION = 1;
const OPTIMISTIC_RETRY_LIMIT = 4;

// Authority order: a hand-placed coordinate ("user") never gets clobbered by a
// confirmed detection ("extracted"), which never gets clobbered by a heuristic
// bbox back-projection ("derived"). Equal rank → the newer write wins.
const SOURCE_RANK: Record<WorldEntityGeo["source"], number> = {
  user: 2,
  extracted: 1,
  derived: 0,
};

interface WorldMapDoc extends Document {
  _id: string;
  entities: WorldEntityGeo[];
  bounds: MapCrop;
  schema_version: number;
  updated_at: Date;
}

async function collection(): Promise<Collection<WorldMapDoc>> {
  const db = await getDb();
  return db.collection<WorldMapDoc>(COLLECTION);
}

// ── Pure merge core (unit-tested; no Mongo) ──────────────────────────────────

/**
 * INV-4 (one ladder): the coarse `scale_tier` rung and the fine learned `scale`
 * must agree in DIRECTION — they're two resolutions of the same axis, never a
 * parallel system. Seeding a FINER child rung (DEEPER) the child frame should
 * occupy a fraction of the parent footprint (`scale <= 1`); a learned scale pinned
 * the other way while the rungs say "much smaller" is a mis-seed. Pure; returns a
 * warning string or null (agree / unknown rung). The caller WARNS + keeps the
 * learned scale — never blocks (a wrong rung shouldn't break seeding).
 */
export function ladderDisagreement(
  parentTier: ScaleTier | null | undefined,
  childTier: ScaleTier | null | undefined,
  learnedScale: number,
): string | null {
  if (!parentTier || !childTier) return null;
  const step = tierStep(parentTier, childTier); // child finer => +, coarser => -
  if (step > 0 && learnedScale > 1.0001) {
    return `DEEPER (${parentTier}→${childTier}) but learned scale ${learnedScale} > 1`;
  }
  if (step < 0 && learnedScale < 0.9999) {
    return `OUTWARD (${parentTier}→${childTier}) but learned scale ${learnedScale} < 1`;
  }
  return null;
}

function geoTopologyDiffers(a: WorldEntityGeo, b: WorldEntityGeo): boolean {
  // Topology + rung: an equal-rank write that re-points (or re-tiers) an entity
  // must register as a change, or an OUTWARD reparent could be silently undone
  // by a later same-source edit that carries the stale parent_id.
  return (
    (a.scale ?? 1) !== (b.scale ?? 1) ||
    (a.parent_id ?? null) !== (b.parent_id ?? null) ||
    a.scale_tier !== b.scale_tier
  );
}

function geoSpatialDiffers(a: WorldEntityGeo, b: WorldEntityGeo): boolean {
  return (
    a.pos.x !== b.pos.x ||
    a.pos.y !== b.pos.y ||
    a.height !== b.height ||
    a.footprint.w !== b.footprint.w ||
    a.footprint.d !== b.footprint.d ||
    geoTopologyDiffers(a, b)
  );
}

function geoMetadataDiffers(a: WorldEntityGeo, b: WorldEntityGeo): boolean {
  return (
    a.label !== b.label ||
    a.visual !== b.visual ||
    a.kind !== b.kind ||
    a.entity_id !== b.entity_id ||
    a.source !== b.source ||
    a.confidence !== b.confidence ||
    JSON.stringify(a.state) !== JSON.stringify(b.state)
  );
}

function geoDiffers(a: WorldEntityGeo, b: WorldEntityGeo): boolean {
  return geoSpatialDiffers(a, b) || geoMetadataDiffers(a, b);
}

/** Upsert geometry entries by id, honouring source authority. Truly idempotent:
 *  re-applying the same payload is a no-op (keeps prev + its updated_at), so an
 *  unchanged re-seed doesn't dirty the doc / amplify writes. */
export function applyGeoUpsert(
  existing: WorldEntityGeo[],
  incoming: WorldEntityGeo[],
  nowIso: string,
): WorldEntityGeo[] {
  const byId = new Map(existing.map((e) => [e.id, e]));
  for (const incomingGeo of incoming) {
    const prev = byId.get(incomingGeo.id);
    // Scene bindings are user-authored. Extraction and legacy upserts cannot
    // bypass the scene revision/preview contract, including equal-rank writes.
    if (prev?.scene_id) continue;
    if (incomingGeo.scene_id) continue;
    const g = prev ? preservePlaceIdentity(prev, incomingGeo) : incomingGeo;
    if (!prev) {
      byId.set(g.id, { ...g, updated_at: nowIso });
      continue;
    }
    const rg = SOURCE_RANK[g.source];
    const rp = SOURCE_RANK[prev.source];
    // Higher authority always wins; equal authority writes only on a real change.
    if (rg > rp || (rg === rp && geoDiffers(prev, g))) {
      byId.set(g.id, { ...g, updated_at: nowIso });
    }
  }
  return [...byId.values()];
}

/** The world bounds = the axis-aligned box covering every entity's footprint.
 *  Nested entities are resolved to the ABSOLUTE frame first — pos AND
 *  footprint together (the old loop resolved pos but used the raw
 *  parent-local footprint, so one post-ascend re-expressed root inflated the
 *  stored bounds by 1/pScale — the "bounds 8000×6828" minimap blowup). */
export function recomputeBounds(entities: WorldEntityGeo[]): MapCrop {
  if (entities.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  return localBounds(toAbsoluteEntities(entities, entities));
}

// ── Structured geo edits (natural-language-editable map) ─────────────────────

const DEFAULT_GEO_HEIGHT = 4;
const DEFAULT_GEO_FOOTPRINT = 6;

function slugLabel(label: string): string {
  return label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** The geometry a removal changes: the removed places, and every direct child
 *  `removeAndReroot` lifts out into the root frame. Kept on the tombstone so
 *  an undo can put back exactly what was there -- the building AND its
 *  interior nested inside it again, not just the codex entry. */
export function geosTouchedByRemoval(
  entities: readonly WorldEntityGeo[],
  removedIds: Iterable<string>,
): WorldEntityGeo[] {
  const removed = new Set(removedIds);
  return entities.filter(
    (e) => removed.has(e.id) || (e.parent_id != null && removed.has(e.parent_id)),
  );
}

/** Remove entries and re-express orphaned survivors in the absolute frame.
 *  Resolve against the original tree before deleting ancestors; position,
 *  footprint and child-frame scale must all survive a container rollback. */
function removeAndReroot(
  entities: WorldEntityGeo[],
  removedIds: Iterable<string>,
): WorldEntityGeo[] {
  const removed = new Set(removedIds);
  if (removed.size === 0) return entities;
  const byId = new Map(entities.map((e) => [e.id, e]));
  return entities.filter((e) => !removed.has(e.id)).map((e) => {
    if (e.parent_id == null || !removed.has(e.parent_id)) return e;
    const frame = resolveAbsoluteFrame(e.id, byId)!;
    return {
      ...e,
      parent_id: null,
      pos: frame.pos,
      footprint: { w: e.footprint.w * frame.unit, d: e.footprint.d * frame.unit },
      ...(e.border ? { border: e.border.map(p => ({ x: frame.pos.x + (p.x - e.pos.x) * frame.unit, y: frame.pos.y + (p.y - e.pos.y) * frame.unit })) } : {}),
      scale: (e.scale ?? 1) * frame.unit,
    };
  });
}

/** Apply one structured geo edit to the entity list. Pure + total: an edit whose
 *  target id isn't present is a no-op (never throws). Edited/added entities are
 *  stamped `source:"user"` so a later derived re-seed can't clobber the change. */
export function applyEntityEdit(
  entities: WorldEntityGeo[],
  edit: EntityGeoEdit,
  nowIso: string,
): WorldEntityGeo[] {
  if (edit.op === "add") {
    // Unique id: applyGeoUpsert / getWorldMap key entities by id (Map-by-id), so
    // a duplicate id silently drops one entity — and these are source:"user" adds
    // we must never clobber. Two slug-colliding labels ("North Gate" vs
    // "north-gate"), or re-adding an existing one, get a numeric suffix instead.
    const baseId = `geo_user_${slugLabel(edit.label)}`;
    const takenIds = new Set(entities.map((e) => e.id));
    let uniqueId = baseId;
    for (let n = 2; takenIds.has(uniqueId); n += 1) uniqueId = `${baseId}_${n}`;
    const added: WorldEntityGeo = {
      id: uniqueId,
      entity_id: null,
      kind: "place",
      label: edit.label,
      pos: edit.pos,
      height: edit.height ?? DEFAULT_GEO_HEIGHT,
      footprint: edit.footprint ?? { w: DEFAULT_GEO_FOOTPRINT, d: DEFAULT_GEO_FOOTPRINT },
      visual: "",
      state: {},
      confidence: 1,
      source: "user",
      updated_at: nowIso,
    };
    return [...entities, added];
  }
  if (edit.op === "remove") {
    // Drop the target AND re-root its children — leaving a dangling parent_id
    // silently mis-places them (see removeAndReroot).
    return removeAndReroot(entities, [edit.target]);
  }
  return entities.map((e) => {
    if (e.id !== edit.target) return e;
    if (e.identity_locked && edit.op === "set_appearance") return e;
    const next: WorldEntityGeo = { ...e, source: "user", updated_at: nowIso };
    if (edit.op === "move") {
      next.pos = { x: e.pos.x + edit.dx, y: e.pos.y + edit.dy };
    } else if (edit.op === "set_height") {
      next.height = edit.height;
      delete next.height_guessed;
    } else if (edit.op === "set_appearance") {
      next.visual = edit.visual;
    }
    return next;
  });
}

/** Node ids whose saved render references any edited entity → the re-stage
 *  candidates. Pure union of `references[target]` over edits that carry a target
 *  (an `add` introduces a new entity, so it stales nothing).
 *
 *  Nested propagation: when `geos` is supplied, moving an entity also
 *  stales the scenes that show its FRAME-SIBLINGS — the "things around it" — since
 *  their relative layout just changed. So editing the Tower of Art re-stages
 *  every Unseen University interior, not just the ones with the tower in frame. */
export function blastRadius(
  edits: EntityGeoEdit[],
  references: Record<string, string[]>,
  geos?: Pick<WorldEntityGeo, "id" | "parent_id">[],
): string[] {
  const nodes = new Set<string>();
  const stale = (geoId: string) => {
    for (const n of references[geoId] ?? []) nodes.add(n);
  };
  for (const e of edits) {
    if (!("target" in e)) continue;
    stale(e.target);
    if (!geos) continue;
    for (const sib of siblingsOf(geos, e.target)) stale(sib.id);
  }
  return [...nodes].sort();
}

/** geo-id → node ids that show the entity (the blast-radius source), built from
 *  the codex entities' appears_on_node_ids keyed by the geo entity's id. Geo
 *  props with no linked entity_id (or no appearances) are omitted. */
export function buildGeoReferences(
  geos: Pick<WorldEntityGeo, "id" | "entity_id">[],
  codex: Pick<Entity, "id" | "appears_on_node_ids">[],
): Record<string, string[]> {
  const byId = new Map(codex.map((e) => [e.id, e.appears_on_node_ids ?? []]));
  const refs: Record<string, string[]> = {};
  for (const g of geos) {
    const nodes = g.entity_id ? byId.get(g.entity_id) : undefined;
    if (nodes && nodes.length > 0) refs[g.id] = [...nodes];
  }
  return refs;
}

function snapshotFromDoc(doc: WorldMapDoc): WorldMapSnapshot {
  return {
    session_id: doc._id,
    entities: doc.entities,
    bounds: doc.bounds,
    schema_version: doc.schema_version,
    updated_at: doc.updated_at.toISOString(),
  };
}

function emptySnapshot(sessionId: string): WorldMapSnapshot {
  return {
    session_id: sessionId,
    entities: [],
    bounds: { x: 0, y: 0, w: 0, h: 0 },
    schema_version: SCHEMA_VERSION,
    updated_at: new Date(0).toISOString(),
  };
}

// ── Mongo wrappers (optimistic concurrency, mirrors world.ts) ────────────────

export async function getWorldMap(sessionId: string): Promise<WorldMapSnapshot> {
  const col = await collection();
  const doc = await col.findOne({ _id: sessionId });
  if (!doc) return emptySnapshot(sessionId);
  const snap = snapshotFromDoc(doc);
  const entities = await withPlacesOfTheCityPage(sessionId, snap.entities);
  return entities === snap.entities ? snap : { ...snap, entities, bounds: recomputeBounds(entities) };
}

/** Until 2026-12-26 a closer page could write its own picture position into the
 *  city map. In a saved set of 68 worlds, 42 of 304 places stood wrong, and a tap
 *  there named the wrong neighbours. The city page still holds the right box, so
 *  such a place goes back to it. The proof is exact: the wrong position is the
 *  middle of the place's box on a later page. Pure. */
export function restoreMovedPlaces(
  geos: WorldEntityGeo[],
  entities: Pick<Entity, "id" | "appearance_bboxes">[],
  root: { _id: string; scene_view?: SceneView | null },
): WorldEntityGeo[] {
  const boxes = new Map(entities.map((e) => [e.id, e.appearance_bboxes ?? {}]));
  const view: SceneView = { node_id: root._id, level: "map", observer: null, map_crop: root.scene_view?.map_crop ?? MAP_IMAGE_FRAME };
  const camera = root.scene_view?.view;
  const place = (box: EntityBBox, g: WorldEntityGeo) =>
    estimateGeoFromBBox(box, view, 16 / 9, !camera || camera.projection === "top_down" ? "top_down" : "oblique", camera?.pitch_deg ?? -60, g);
  const standsAt = (box: EntityBBox, g: WorldEntityGeo) => {
    const { pos } = place(box, g);
    return Math.hypot(pos.x - g.pos.x, pos.y - g.pos.y) < 0.5;
  };
  return geos.map((g) => {
    if (g.source !== "derived" || g.scene_id || g.parent_id || !g.entity_id) return g;
    const { [root._id]: home, ...later } = boxes.get(g.entity_id) ?? {};
    if (!home || standsAt(home, g) || !Object.values(later).some((b) => standsAt(b, g))) return g;
    const { pos, footprint, height } = place(home, g);
    return { ...g, pos, footprint, height };
  });
}

async function withPlacesOfTheCityPage(sessionId: string, geos: WorldEntityGeo[]): Promise<WorldEntityGeo[]> {
  if (!geos.some((g) => g.source === "derived" && !g.parent_id)) return geos;
  const db = await getDb();
  const [state, root] = await Promise.all([
    db.collection<{ _id: string; entities?: Entity[] }>("world_state")
      .findOne({ _id: sessionId }, { projection: { "entities.id": 1, "entities.appearance_bboxes": 1 } }),
    db.collection<{ _id: string; session_id: string; parent_id: string | null; created_at: Date; scene_view?: SceneView | null }>("nodes")
      .findOne({ session_id: sessionId, parent_id: null }, { projection: { scene_view: 1 }, sort: { created_at: 1 } }),
  ]);
  if (!state?.entities || !root) return geos;
  const restored = restoreMovedPlaces(geos, state.entities, root);
  return restored.some((g, i) => g !== geos[i]) ? restored : geos;
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: number }).code === 11000
  );
}

/** Upsert geometry entries into the session map under optimistic concurrency. */
export async function upsertEntityGeos(
  sessionId: string,
  geos: WorldEntityGeo[],
): Promise<WorldMapSnapshot> {
  const col = await collection();
  const next = await optimisticReplace<WorldMapDoc>(
    col,
    sessionId,
    (existing) => {
      const now = new Date();
      const entities = applyGeoUpsert(
        existing ? existing.entities : [],
        geos,
        now.toISOString(),
      );
      return {
        _id: sessionId,
        entities,
        bounds: recomputeBounds(entities),
        schema_version: SCHEMA_VERSION,
        updated_at: now,
      };
    },
    { retryLimit: OPTIMISTIC_RETRY_LIMIT, isDuplicateKeyError, label: "upsertEntityGeos" },
  );
  return snapshotFromDoc(next);
}

/** Apply a sequence of structured geo edits to the session map under optimistic
 *  concurrency (mirrors upsertEntityGeos). Each edit runs in order through the
 *  pure applyEntityEdit; an empty edit list returns the current snapshot. */
export async function applyEntityEdits(
  sessionId: string,
  edits: EntityGeoEdit[],
): Promise<WorldMapSnapshot> {
  if (edits.length === 0) return getWorldMap(sessionId);
  const col = await collection();
  const next = await optimisticReplace<WorldMapDoc>(
    col,
    sessionId,
    (existing) => {
      const now = new Date();
      const nowIso = now.toISOString();
      let entities = existing ? existing.entities : [];
      if (edits.some(edit => edit.op !== "add" && entities.some(e => e.id === edit.target && e.scene_id))) throw new Error("Edit scene-backed objects in the World editor");
      for (const edit of edits) entities = applyEntityEdit(entities, edit, nowIso);
      return {
        _id: sessionId,
        entities,
        bounds: recomputeBounds(entities),
        schema_version: SCHEMA_VERSION,
        updated_at: now,
      };
    },
    { retryLimit: OPTIMISTIC_RETRY_LIMIT, isDuplicateKeyError, label: "applyEntityEdits" },
  );
  return snapshotFromDoc(next);
}

/** Remove geometry entries by id under optimistic concurrency — used when a
 *  codex entity is deleted (drop its `geo_<id>`) or to revert a failed ascend
 *  (drop the phantom container). Re-roots any orphaned children so they don't
 *  silently mis-resolve. Missing ids are a no-op. */
export async function removeEntityGeos(
  sessionId: string,
  ids: string[],
): Promise<WorldMapSnapshot> {
  if (ids.length === 0) return getWorldMap(sessionId);
  const col = await collection();
  const next = await optimisticReplace<WorldMapDoc>(
    col,
    sessionId,
    (existing) => {
      const now = new Date();
      if (existing?.entities.some(e => ids.includes(e.id) && e.scene_id)) throw new Error("Remove scene-backed objects in the World editor");
      const kept = removeAndReroot(existing ? existing.entities : [], ids);
      return {
        _id: sessionId,
        entities: kept,
        bounds: recomputeBounds(kept),
        schema_version: SCHEMA_VERSION,
        updated_at: now,
      };
    },
    { retryLimit: OPTIMISTIC_RETRY_LIMIT, isDuplicateKeyError, label: "removeEntityGeos" },
  );
  return snapshotFromDoc(next);
}

/** Point the geometry of merged codex records at the survivor. The geo ids
 *  stay, because saved pages and child places refer to them. */
export function repointGeos(
  entities: WorldEntityGeo[],
  merged: readonly { from: string; into: string }[],
): WorldEntityGeo[] {
  const into = new Map(merged.map((m) => [m.from, m.into]));
  return entities.map((e) => {
    const next = e.entity_id ? into.get(e.entity_id) : undefined;
    return next ? { ...e, entity_id: next } : e;
  });
}

export async function repointEntityGeos(
  sessionId: string,
  merged: readonly { from: string; into: string }[],
): Promise<void> {
  if (merged.length === 0) return;
  const col = await collection();
  await optimisticReplace<WorldMapDoc>(
    col,
    sessionId,
    (existing) => {
      const entities = repointGeos(existing ? existing.entities : [], merged);
      return {
        _id: sessionId,
        entities,
        bounds: recomputeBounds(entities),
        schema_version: SCHEMA_VERSION,
        updated_at: new Date(),
      };
    },
    { retryLimit: OPTIMISTIC_RETRY_LIMIT, isDuplicateKeyError, label: "repointEntityGeos" },
  );
}

/** The size of a place as a fact for the planner. A height that was only
 *  guessed from the name is left out. */
export function sizeHint(geo: WorldEntityGeo): { footprint: WorldEntityGeo["footprint"]; height?: number } {
  return { footprint: geo.footprint, ...(geo.height_guessed ? {} : { height: geo.height }) };
}

// ── Seeding bridge: extraction → derived map geometry ────────────────────────

export interface ExtractedGeoItem {
  entity_id: string;
  kind: EntityKind;
  label: string;
  bbox: EntityBBox;
  visual?: string;
  state?: EntityState;
  confidence?: number;
  // B2 segmenter (optional): the entity's border polygon in normalized IMAGE
  // space (0..1, as the segmenter returns it) + the inferred ABSOLUTE height
  // in meters. Persisted only when WORLD_SEGMENT_BORDERS is on; borders only
  // on top-down map frames, where the image→frame mapping is linear.
  border?: WorldVec2[];
  height_m?: number;
}

/** Where a page's detections seed world geometry: the top-level city map, an
 *  entered interior's CHILD frame, or nowhere. Only map pages and interiors
 *  read like plans. An exterior street arrival shows the building itself and
 *  its neighbours in perspective; seeding those as the building's children
 *  planted a second inn and Ropewalk Store inside The Copper Kettle (live,
 *  2026-09-17), and seeding them as a city map would be just as wrong. */
export function extractionSeedTarget(
  sceneView: SceneView | null | undefined,
  estimatedLevel: string,
): { frame: "map" } | { frame: "child"; parentId: string } | null {
  if (sceneView && sceneView.level !== "map") {
    return sceneView.place_form === "interior" && sceneView.focus_id
      ? { frame: "child", parentId: sceneView.focus_id }
      : null;
  }
  // A closer page without its cut-out does not say which part of the city it shows.
  if (sceneView?.closeup && !sceneView.map_crop) return null;
  return estimatedLevel === "map" ? { frame: "map" } : null;
}

function derivedBorderExtras(
  item: ExtractedGeoItem,
  view: SceneView,
  projection: ViewProjection,
  bordersOn: boolean,
): Partial<Pick<WorldEntityGeo, "border" | "height_m">> {
  if (!bordersOn) return {};
  const canMapBorder =
    !!item.border &&
    item.border.length >= 3 &&
    projection === "top_down" &&
    view.level === "map" &&
    !!view.map_crop;
  return {
    ...(canMapBorder ? { border: mapPolygonToCrop(item.border!, view.map_crop!) } : {}),
    ...(item.height_m && item.height_m > 0 ? { height_m: item.height_m } : {}),
  };
}

function buildDerivedGeo(
  item: ExtractedGeoItem,
  view: SceneView,
  aspect: number,
  projection: ViewProjection,
  pitchDeg: number,
  parentId: string | null,
  scaleTier: ScaleTier | undefined,
  bordersOn: boolean,
  nowIso: string,
): WorldEntityGeo {
  const est = estimateGeoFromBBox(item.bbox, view, aspect, projection, pitchDeg, {
    label: item.label,
    visual: item.visual ?? "",
    kind: item.kind,
  });
  return {
    id: `geo_${item.entity_id}`,
    entity_id: item.entity_id,
    parent_id: parentId,
    kind: item.kind,
    label: item.label,
    pos: est.pos,
    height: est.height,
    ...(est.height_guessed ? { height_guessed: true } : {}),
    footprint: est.footprint,
    ...(scaleTier ? { scale_tier: scaleTier } : {}),
    ...derivedBorderExtras(item, view, projection, bordersOn),
    visual: item.visual ?? "",
    state: item.state ?? {},
    // Derived placements are discounted so a later user/extracted write wins.
    confidence: (item.confidence ?? 0.5) * 0.6,
    source: "derived",
    updated_at: nowIso,
  };
}

async function learnParentFrameScale(
  sessionId: string,
  parentId: string,
  existing: WorldEntityGeo[],
  geos: WorldEntityGeo[],
  scaleTier: ScaleTier | undefined,
): Promise<WorldEntityGeo | null> {
  const parent = existing.find((e) => e.id === parentId);
  if (!parent) return null;
  const footprint = Math.max(parent.footprint.w, parent.footprint.d);
  const scale = Math.min(Math.max(footprint / localExtent(geos), 1e-3), 10);
  // INV-4: warn (never block) if the learned scale contradicts the rung step.
  const warn = ladderDisagreement(parent.scale_tier, scaleTier, scale);
  if (warn) {
    // Route to the errors collection (not just console) so a mis-seed is
    // queryable in prod instead of invisible. Best-effort; seeding proceeds.
    await recordError({
      trace_id: null,
      kind: "world-map.inv4",
      message: `${warn} — keeping the learned scale`,
      stack: null,
      body_excerpt: `session=${sessionId} parent=${parentId}`,
      source: "backend",
    }).catch(() => {});
  }
  return (parent.scale ?? 1) !== scale ? { ...parent, scale } : null;
}

/** Map an extraction pass (entities that have a bbox on this scene) into derived
 *  world geometry and upsert it — the world map populates for free. */
export async function deriveGeoFromExtraction(
  sessionId: string,
  view: SceneView,
  aspect: number,
  items: ExtractedGeoItem[],
  projection: ViewProjection = "top_down",
  pitchDeg = -60,
  // When set, the seeded geometry hangs off this place's child frame (its geo
  // id) — i.e. these are sub-entities INSIDE a place, positioned in its local
  // frame, not top-level city entities.
  parentId: string | null = null,
  // The coarse SCALE_LADDER rung the view estimator read for this frame (B2).
  // Stamped on each seeded geo so a fresh session carries a rung for free.
  scaleTier?: ScaleTier,
): Promise<WorldMapSnapshot> {
  const nowIso = new Date().toISOString();
  // B2 segmenter persistence — storage only, nothing renders these yet.
  const bordersOn = envFlag("WORLD_SEGMENT_BORDERS");
  const geos: WorldEntityGeo[] = items.map((item) =>
    buildDerivedGeo(item, view, aspect, projection, pitchDeg, parentId, scaleTier, bordersOn, nowIso),
  );
  if (geos.length === 0) return getWorldMap(sessionId);
  const existing = (await getWorldMap(sessionId)).entities;
  // Seeding INTO a place's frame → LEARN that place's `scale` so its children
  // resolve INSIDE its footprint (a true absolute coordinate across the
  // universe), not summed flat into the city: scale = the parent's footprint
  // extent ÷ the interior's local extent. Best-effort + clamped so a bad extent
  // can't explode the map; the parent keeps its source authority (scale-only).
  if (parentId) {
    const scaledParent = await learnParentFrameScale(sessionId, parentId, existing, geos, scaleTier);
    if (scaledParent) geos.push(scaledParent);
  }
  const fresh = unmappedSeeds(existing, parentId || showsTheWholeCity(view) ? geos : geos.filter((g) => !existing.some((e) => e.id === g.id)));
  return fresh.length ? upsertEntityGeos(sessionId, fresh) : getWorldMap(sessionId);
}

/** A closer page is a new drawing of a part. It adds places, but the city page
 *  decides where a known place stands. */
function showsTheWholeCity(view: SceneView): boolean {
  return !view.map_crop || view.map_crop.w * view.map_crop.h >= MAP_IMAGE_FRAME.w * MAP_IMAGE_FRAME.h;
}

/** Drop seeds for places the map already holds under another codex id.
 *
 *  One building can have two codex entries (a scene editor mints its own ids),
 *  and an extraction may match either. Seeding by entity id then draws the
 *  building twice: live, 2026-09-20, every building in a town got a second
 *  box at the root beside its own in the district frame. Same kind and label,
 *  and the seed's centre inside the standing place's footprint, both compared
 *  in absolute coordinates, means the same place. A seed for an id already on
 *  the map is an update and always passes. */
export function unmappedSeeds(
  existing: readonly WorldEntityGeo[],
  seeds: WorldEntityGeo[],
): WorldEntityGeo[] {
  const seedIds = new Set(seeds.map((s) => s.id));
  const all = [...existing.filter((e) => !seedIds.has(e.id)), ...seeds];
  const abs = new Map(toAbsoluteEntities(all, all).map((e) => [e.id, e]));
  const key = (s: string) => s.toLowerCase().trim();
  const onMap = new Set(existing.map((e) => e.id));
  const standing = all.filter((e) => !seedIds.has(e.id));
  return seeds.filter((s) => {
    if (onMap.has(s.id) || !key(s.label)) return true;
    const p = abs.get(s.id)!.pos;
    // ponytail: axis-aligned test, ignores heading; standing boxes are unrotated today.
    return !standing.some((e) => {
      if (e.kind !== s.kind || key(e.label) !== key(s.label)) return false;
      const b = abs.get(e.id)!;
      return Math.abs(p.x - b.pos.x) <= b.footprint.w / 2 && Math.abs(p.y - b.pos.y) <= b.footprint.d / 2;
    });
  });
}

const GENERIC_LABEL_TOKENS = new Set([
  "the", "and", "old", "new", "big", "small", "great", "little",
  "north", "south", "east", "west", "upper", "lower", "inner", "outer",
  "central", "grand", "dark", "white", "black", "red", "blue", "green",
  "golden", "silver", "point", "side", "shore", "ridge", "district",
]);

function significantLabelTokens(normalizedLabel: string): Set<string> {
  return new Set(
    normalizedLabel
      .split(/[^a-z0-9]+/)
      .map((t) => t.replace(/s$/, ""))
      .filter((t) => t.length > 2 && !GENERIC_LABEL_TOKENS.has(t)),
  );
}

function labelMatchScore(a: string, ta: Set<string>, b: string): number {
  if (a === b) return Infinity;
  if (a.includes(b) || b.includes(a)) return 100;
  const tb = significantLabelTokens(b);
  let shared = 0;
  for (const t of ta) {
    if (tb.has(t)) shared++;
  }
  return shared;
}

/** Label-match two sets of places and return the position pairs to fit.
 *
 *  The painter RENAMES features (live case, 2026-07-05 fishing village: plan
 *  "White Lighthouse" painted as "North Point Lighthouse", "Wooden Harbor" as
 *  "Old Harbor Piers") -- exact/substring matching alone found 1 anchor out of
 *  5 and the registration never fired. So the tiers are: exact > substring >
 *  shared significant tokens (stop-worded, s-stemmed: "lighthouse"/"harbor"/
 *  "pine" anchor; "north"/"old"/"white" don't), greedily assigned unique on
 *  both sides. */
function labelPairs(
  from: readonly WorldEntityGeo[],
  to: readonly WorldEntityGeo[],
): [WorldVec2, WorldVec2][] {
  const candidates: { p: WorldEntityGeo; g: WorldEntityGeo; score: number }[] = [];
  for (const p of from) {
    const a = p.label.toLowerCase().trim();
    if (!a) continue;
    const ta = significantLabelTokens(a);
    for (const g of to) {
      const b = g.label.toLowerCase().trim();
      if (!b) continue;
      const score = labelMatchScore(a, ta, b);
      if (score > 0) candidates.push({ p, g, score });
    }
  }
  candidates.sort((x, y) => y.score - x.score);
  const usedP = new Set<string>();
  const usedG = new Set<string>();
  const pairs: [WorldVec2, WorldVec2][] = [];
  for (const c of candidates) {
    if (usedP.has(c.p.id) || usedG.has(c.g.id)) continue;
    usedP.add(c.p.id);
    usedG.add(c.g.id);
    pairs.push([c.p.pos, c.g.pos]);
  }
  return pairs;
}

function isNearIdentityFit(fit: SimilarityFit): boolean {
  return (
    !fit.flipX &&
    Math.abs(fit.scale - 1) < 0.02 &&
    Math.abs(fit.tx) < 0.5 &&
    Math.abs(fit.ty) < 0.5
  );
}

function fitAndApplyRegister(
  from: readonly WorldEntityGeo[],
  to: readonly WorldEntityGeo[],
  nowIso: string,
  opts?: { gate?: boolean },
): { updated: WorldEntityGeo[]; fit: SimilarityFit } | null {
  if (from.length === 0 || to.length === 0) return null;
  // Gated runs fit down to REGISTER_MIN_SCALE (0.40) to rescue coherent deep
  // compressions the 0.5 clamp would reject; legacy keeps the 0.5 default.
  const fit = fitSimilarity(
    labelPairs(from, to),
    opts?.gate ? { minScale: REGISTER_MIN_SCALE } : undefined,
  );
  // Already registered (or trivially in register): skip the churn.
  if (fit === null || isNearIdentityFit(fit)) return null;
  // §4 fit-health gate: a fit whose scale saturated the [0.5,2] clamp, whose
  // residual is high, or that rode only 2 anchors is untrustworthy. Applying it
  // re-expresses EVERY plan geo through a bad transform and corrupts the world
  // (phase-1 probe: doubles error). Skip it and keep the plan positions.
  if (opts?.gate && !isFitHealthy(fit)) return null;
  const updated = from.map((g) => ({
    ...g,
    pos: applySimilarity(fit, g.pos),
    footprint: { w: g.footprint.w * fit.scale, d: g.footprint.d * fit.scale },
    height: g.height * fit.scale,
    updated_at: nowIso,
  }));
  return { updated, fit };
}

// ── Plan→image register (AUDIT_BOX §4, the tractable half of metric pose) ────

/** Register the B1 authored plane onto the image register. The solver's
 *  `geo_plan_*` entities and the extraction-seeded `geo_*` entities describe
 *  the same places in two frames that historically never met — the plan
 *  where the description put things, the seeds where the model painted them.
 *  This fits a similarity (same math the recon bench proves recoverable:
 *  fitSimilarity, scale-clamped + optional x-flip) from plan positions to
 *  their label-matched image seeds and re-expresses ALL plan geos into the
 *  image frame — the one frame every consumer (taps, rings, labels, bounds)
 *  already reads. Pure; returns null when there is nothing to do:
 *  no plan geos, fewer than 2 label matches, or the fit is already ≈identity
 *  (a prior registration — keeps the write path idempotent). */
export function registerPlanToImage(
  geos: WorldEntityGeo[],
  nowIso: string,
  opts?: { gate?: boolean },
): { updated: WorldEntityGeo[]; fit: SimilarityFit } | null {
  const plans = geos.filter(
    (g) => g.id.startsWith("geo_plan_") && (g.parent_id ?? null) === null,
  );
  const images = geos.filter(
    (g) =>
      !g.id.startsWith("geo_plan_") &&
      (g.parent_id ?? null) === null &&
      g.entity_id !== null,
  );
  return fitAndApplyRegister(plans, images, nowIso, opts);
}

/** Move one frame's places onto another frame's, by label.
 *
 *  Redrawing a map -- an expand, a zoom, an edit -- makes a new IMAGE, and
 *  extraction seeds what it finds into a frame of its own. Nothing reconciles
 *  the two, so a world accumulates the same place twice in two frames and the
 *  geometry a viewer sees never moves to match the picture it is drawn over.
 *  A live world held The Copper Kettle in two frames at once, 14x11 in one and
 *  10x12 in the other.
 *
 *  Fit a similarity from `from`'s places to their label-matched twins in `to`
 *  and re-express `from` through it, so the older geometry tracks the newer
 *  image instead of sitting where an earlier render put it. Same gate as the
 *  plan register, for the same reason: an unhealthy fit re-expresses EVERY
 *  place through a bad transform and doubles the error. */
export function registerFrames(
  geos: readonly WorldEntityGeo[],
  fromFrame: string | null,
  toFrame: string | null,
  nowIso: string,
  opts?: { gate?: boolean },
): { updated: WorldEntityGeo[]; fit: SimilarityFit } | null {
  if (fromFrame === toFrame) return null;
  const inFrame = (f: string | null) =>
    geos.filter((g) => (g.parent_id ?? null) === f && g.kind === "place");
  return fitAndApplyRegister(inFrame(fromFrame), inFrame(toFrame), nowIso, opts);
}

/** Bulk entity counts for the gallery shelf — one projected read over the
 *  requested sessions (world_map is keyed by _id = session id). */
export async function countMapEntities(
  sessionIds: string[]
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (sessionIds.length === 0) return out;
  const col = await collection();
  const docs = await col
    .find({ _id: { $in: sessionIds } })
    .project<{ _id: string; entities?: unknown[] }>({ entities: 1 })
    .toArray();
  for (const d of docs) out.set(d._id, d.entities?.length ?? 0);
  return out;
}

export const __test = {
  applyGeoUpsert,
  removeAndReroot,
  recomputeBounds,
  applyEntityEdit,
  blastRadius,
  buildGeoReferences,
};
