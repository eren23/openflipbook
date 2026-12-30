import { MongoClient, type ClientSession, type Collection, type Db, type Document, type TransactionOptions } from "mongodb";
import type {
  GroundingSummary,
  Lesson,
  LessonSpot,
  RejectedAttemptRecord,
  ScaleTier,
  SceneView,
  SentRefRecord,
  StoredWalk,
  ViewSpec,
  ViewVerdict,
  TransitionContextV1,
} from "@openflipbook/config";
import { readServerEnv, requireMongo } from "./env";
import { descentVideoPath, type StoredDescentVideo } from "./descent-clip";

declare global {
  // Singleton pool sentinel. Both `lib/db.ts` and `lib/world.ts` share this
  // — they MUST go through `getDb()` here so the index-init runs exactly
  // once per Node worker regardless of which module gets called first on a
  // cold start. Earlier we had two duplicate sentinels; whichever module
  // won the race would skip the other's index init.
  var __endlessCanvasMongo: { client: MongoClient; db: Db } | undefined;
  // In-flight bootstrap promise. Memoised so concurrent first callers
  // (e.g. two parallel SSE routes hitting the worker right after cold
  // start) share one client + one ensureIndexes call. Without this the
  // un-memoised `if (!globalThis.__endlessCanvasMongo) connect()` opens
  // two MongoClients per worker and runs ensureIndexes twice on the same
  // collection.
  var __endlessCanvasMongoBootstrap: Promise<Db> | undefined;
}

/** Shared Mongo handle. Lazily connects, registers indexes once. */
export async function getDb(): Promise<Db> {
  if (globalThis.__endlessCanvasMongo) {
    return globalThis.__endlessCanvasMongo.db;
  }
  if (globalThis.__endlessCanvasMongoBootstrap) {
    return globalThis.__endlessCanvasMongoBootstrap;
  }
  const bootstrap = (async () => {
    const cfg = requireMongo(readServerEnv());
    const client = new MongoClient(cfg.uri, {
      maxPoolSize: 5,
      serverSelectionTimeoutMS: 10_000,
    });
    try {
      await client.connect();
      const db = client.db(cfg.db);
      await ensureIndexes(db);
      globalThis.__endlessCanvasMongo = { client, db };
      return db;
    } catch (error) {
      // Failed index initialization must not leave an unpublished pool alive.
      await client.close().catch(() => undefined);
      throw error;
    }
  })();
  globalThis.__endlessCanvasMongoBootstrap = bootstrap;
  try {
    return await bootstrap;
  } finally {
    // Once settled, drop the in-flight memo so a later transient failure
    // (e.g. process recovers from a network blip) can retry. The
    // happy-path returns above via `__endlessCanvasMongo` and never
    // hits this branch again.
    globalThis.__endlessCanvasMongoBootstrap = undefined;
  }
}

async function ensureIndexes(db: Db): Promise<void> {
  const nodes = db.collection<NodeDoc>("nodes");
  const errors = db.collection<ErrorDoc>("errors");
  const world = db.collection("world_state");
  // Geometric world model — per-session map of entity coordinates. `_id` is the
  // session id (auto-indexed); the sparse secondary index supports atlas anchor
  // lookups that link a map entity back to its Codex Entity. Created up front so
  // we don't migrate a populated collection later.
  const worldMap = db.collection("world_map");
  // Shared-session presence heartbeats expire on their own (TTL); the live
  // viewer count uses a tighter window on top.
  const presenceCol = db.collection("session_presence");
  await Promise.all([
    db.collection("session_owners").createIndex({ owner_token: 1 }, { name: "creator_owner_idx" }),
    db.collection("place_scenes").createIndex({ session_id: 1, updated_at: -1 }, { name: "scene_session_updated_idx" }),
    db.collection("place_views").createIndex({ session_id: 1, root_place_id: 1, created_at: -1 }, { name: "place_view_library_idx" }),
    db.collection("motion_studies").createIndex({ session_id: 1, view_id: 1, created_at: -1 }, { name: "motion_study_library_idx" }),
    db.collection("image_led_walks").createIndex({ session_id: 1, "source.node_id": 1, created_at: -1 }, { name: "image_led_walk_history_idx" }),
    db.collection("image_led_walk_steps").createIndex({ status: 1, next_check: 1, created_at: 1 }, { name: "image_led_walk_dispatch_idx" }),
    db.collection("motion_jobs").createIndex({ status: 1, next_check: 1, created_at: 1 }, { name: "motion_dispatch_idx" }),
    db.collection("motion_jobs").createIndex({ session_id: 1, study_id: 1, created_at: -1 }, { name: "motion_history_idx" }),
    db.collection("motion_assets").createIndex({ session_id: 1, study_id: 1, created_at: -1 }, { name: "motion_asset_idx" }),
    db.collection("motion_reviews").createIndex({ session_id: 1, study_id: 1, created_at: -1 }, { name: "motion_review_idx" }),
    db.collection("place_connections").createIndex({ session_id: 1 }, { name: "place_connections_session_idx" }),
    db.collection("place_scene_versions").createIndex({ session_id: 1, place_id: 1, revision: -1 }, { name: "scene_history_idx" }),
    db.collection("place_build_jobs").createIndex({ session_id: 1, place_id: 1, created_at: -1 }, { name: "place_build_history_idx" }),
    db.collection("place_build_jobs").createIndex({ status: 1, created_at: 1, _id: 1 }, { name: "place_build_dispatch_idx" }),
    db.collection("scene_edit_jobs").createIndex({ session_id: 1, place_id: 1, created_at: -1 }, { name: "scene_edit_history_idx" }),
    db.collection("scene_edit_jobs").createIndex({ status: 1, created_at: 1, _id: 1 }, { name: "scene_edit_dispatch_idx" }),
    db.collection("mesh_jobs").createIndex({ status: 1, next_check: 1, created_at: 1 }, { name: "mesh_job_dispatch_idx" }),
    db.collection("mesh_jobs").createIndex({ session_id: 1, created_at: -1 }, { name: "mesh_job_history_idx" }),
    db.collection("material_jobs").createIndex({ status: 1, next_check: 1, created_at: 1 }, { name: "material_job_dispatch_idx" }),
    db.collection("material_jobs").createIndex({ session_id: 1, created_at: -1 }, { name: "material_job_history_idx" }),
    db.collection("material_assets").createIndex({ session_id: 1, created_at: -1 }, { name: "material_asset_history_idx" }),
    db.collection("illustration_jobs").createIndex({ status: 1, next_check: 1, created_at: 1 }, { name: "illustration_dispatch_idx" }),
    db.collection("illustration_jobs").createIndex({ session_id: 1, "view_dependency.view_id": 1, created_at: -1 }, { name: "illustration_history_idx" }),
    db.collection("illustration_assets").createIndex({ session_id: 1, "view_dependency.view_id": 1, created_at: -1 }, { name: "illustration_asset_idx" }),
    db.collection("generation_workers").createIndex({ last_seen: 1 }, { name: "generation_worker_ttl_idx", expireAfterSeconds: 120 }),
    db.collection("creator_notes").createIndex({ session_id: 1, updated_at: -1 }, { name: "creator_notes_session_idx" }),
    db.collection("studio_projects").createIndex({ owner_token: 1, updated_at: -1 }, { name: "studio_projects_owner_idx" }),
    db.collection("private_render_evidence").createIndex({ session_id: 1, created_at: -1 }, { name: "private_evidence_session_idx" }),
    db.collection("private_render_evidence").createIndex({ created_at: 1 }, { name: "private_evidence_ttl_idx", expireAfterSeconds: 14 * 24 * 60 * 60 }),
    presenceCol.createIndex(
      { last_seen: 1 },
      { name: "presence_ttl_idx", expireAfterSeconds: 120 }
    ),
    nodes.createIndex(
      { session_id: 1, created_at: -1 },
      { name: "session_created_idx" }
    ),
    nodes.createIndex({ parent_id: 1 }, { name: "parent_idx" }),
    nodes.createIndex(
      { parent_id: 1, created_at: -1 },
      { name: "parent_created_idx" }
    ),
    errors.createIndex({ ts: -1 }, { name: "errors_ts_idx" }),
    // World-memory layer. `_id` is the session id (auto-indexed). The secondary
    // index supports atlas-overlay queries; created eagerly to avoid migrating a
    // populated collection later.
    world.createIndex(
      { "entities.appears_on_node_ids": 1 },
      { name: "world_entity_appears_idx", sparse: true }
    ),
    worldMap.createIndex(
      { "entities.entity_id": 1 },
      { name: "world_map_entity_idx", sparse: true }
    ),
  ]);
}

/** Cross-collection identity edits must either update both registries or neither. */
export async function withDbTransaction<T>(run: (db: Db, session: ClientSession) => Promise<T>, options?: TransactionOptions): Promise<T> {
  const db = await getDb();
  const session = globalThis.__endlessCanvasMongo!.client.startSession();
  try {
    return await session.withTransaction(() => run(db, session), { maxCommitTimeMS: 10_000, ...options });
  } finally {
    await session.endSession();
  }
}

async function nodes(): Promise<Collection<NodeDoc>> {
  return (await getDb()).collection<NodeDoc>("nodes");
}

export interface ClickInParent {
  x_pct: number;
  y_pct: number;
}

export interface NodeSource {
  url: string;
  title: string | null;
}

export interface NodeDoc extends Document {
  /** A typed prompt on a later page: its level and frame come from the estimator. */
  unframed?: boolean;
  scene_outdated?: boolean;
  transition_context?: TransitionContextV1 | null;
  _id: string;
  parent_id: string | null;
  session_id: string;
  query: string;
  page_title: string;
  image_key: string;
  image_model: string;
  prompt_author_model: string;
  aspect_ratio: string;
  final_prompt: string | null;
  click_in_parent: ClickInParent | null;
  // Web-search citations the planner used. Backwards-compatible: missing on
  // pre-citations nodes and treated as []. Domain-deduped, max ~3.
  sources?: NodeSource[] | null;
  // M3 scale-space: how this node relates to its parent ("descend" = tap-in /
  // default, "expand" = bloomed neighbour, "ascend" = OUTWARD container) + its
  // size vs the parent's focal subject. Optional + defaulted for back-compat.
  relation?: "descend" | "expand" | "ascend" | "edit" | null;
  scale?: "component" | "peer" | "container" | null;
  // B2 scale ladder: the coarse absolute rung this node's frame sits at.
  // Optional + null for pre-B2 rows.
  scale_tier?: ScaleTier | null;
  // Geometric world (GEOMETRIC_WORLD): the observer pose + view level this
  // scene was rendered from. Optional + null for pre-geometry / classic nodes.
  scene_view?: SceneView | null;
  // The words of a page that explains. A page that has them is no place.
  lesson?: Lesson | null;
  // The render receipt: the judges' scores on the kept attempt (judged
  // enter/zoom paths only). Optional + null for unjudged / legacy nodes.
  view_verdict?: ViewVerdict | null;
  // Set by the owner: use this picture although its check failed.
  check_waived?: boolean;
  sent_refs?: SentRefRecord[] | null;
  rejected_attempts?: RejectedAttemptRecord[] | null;
  // Layout grounding (VLM_GROUNDING): the detector's score of the kept image
  // against the expected layout. Stored for offline gates; not on the wire.
  grounding?: GroundingSummary | null;
  // Fork lineage, stamped on a forked session's ROOT node(s): which session
  // (and which shared page) this world was forked from. Absent everywhere
  // else — additive, and it rides the export ZIP's graph.json provenance.
  forked_from?: { session_id: string; node_id: string | null } | null;
  // When entity extraction last RAN for this node (set even if it found zero
  // entities). Durable "already extracted" marker so a later revisit / reload
  // never silently re-runs the non-deterministic VLM pass. Absent on legacy
  // rows → treated as "not yet extracted".
  geo_extracted_at?: Date | null;
  // DESCENT_AUTO's stored arrival clip. Absent on every legacy row.
  descent_video_url?: string | null;
  descent_video?: StoredDescentVideo | null;
  // A painted walk drawn on this page, kept so it outlives the tab that made
  // it -- a walk is paid for, and losing it to a refresh means paying twice.
  walk?: StoredWalk | null;
  created_at: Date;
}

export interface NodeInsert {
  unframed?: boolean;
  transition_context?: TransitionContextV1 | null;
  // Optional caller-supplied id (default: a fresh UUID). Lets the OUTWARD reparent
  // build the new parent's self-referential scene_view.node_id before inserting.
  id?: string;
  parent_id: string | null;
  session_id: string;
  query: string;
  page_title: string;
  image_key: string;
  image_model: string;
  prompt_author_model: string;
  aspect_ratio: string;
  final_prompt: string | null;
  click_in_parent?: ClickInParent | null;
  sources?: NodeSource[] | null;
  relation?: "descend" | "expand" | "ascend" | "edit" | null;
  scale?: "component" | "peer" | "container" | null;
  scale_tier?: ScaleTier | null;
  scene_view?: SceneView | null;
  lesson?: Lesson | null;
  view_verdict?: ViewVerdict | null;
  sent_refs?: SentRefRecord[] | null;
  rejected_attempts?: RejectedAttemptRecord[] | null;
  grounding?: GroundingSummary | null;
}

export interface NodeRow {
  lesson?: Lesson | null;
  unframed?: boolean;
  scene_outdated?: boolean;
  transition_context?: TransitionContextV1 | null;
  id: string;
  parent_id: string | null;
  session_id: string;
  query: string;
  page_title: string;
  image_key: string;
  image_model: string;
  prompt_author_model: string;
  aspect_ratio: string;
  final_prompt: string | null;
  click_in_parent: ClickInParent | null;
  sources: NodeSource[];
  relation: "descend" | "expand" | "ascend" | "edit";
  scale: "component" | "peer" | "container";
  scale_tier: ScaleTier | null;
  // The observer pose + view level this node was rendered from. Null on
  // pre-geometry / classic nodes. Read back on revisit so the minimap scopes to
  // the right frame and the entered angle is reproducible.
  scene_view: SceneView | null;
  // The render receipt shown on the share surfaces. Null on unjudged paths
  // and every pre-receipts node.
  view_verdict: ViewVerdict | null;
  check_waived?: boolean;
  sent_refs?: SentRefRecord[] | null;
  rejected_attempts?: RejectedAttemptRecord[] | null;
  // Fork lineage (root nodes of forked sessions only).
  forked_from: { session_id: string; node_id: string | null } | null;
  // Whether entity extraction has already run for this node. Read back on
  // revisit so the client never auto-re-extracts a node it has already done.
  geo_extracted: boolean;
  // DESCENT_AUTO: the background-generated arrival clip (parent map diving
  // into this page). Null until (and unless) the flag-gated client stores
  // one; served back so every future visitor replays it instantly.
  descent_video_url: string | null;
  descent_video?: StoredDescentVideo | null;
  /** The last walk painted on this page, or null. */
  walk: StoredWalk | null;
  created_at: string;
}

function nodeProvenanceFields(src: {
  sent_refs?: SentRefRecord[] | null;
  rejected_attempts?: RejectedAttemptRecord[] | null;
}) {
  return {
    ...(src.sent_refs?.length ? { sent_refs: src.sent_refs } : {}),
    ...(src.rejected_attempts?.length ? { rejected_attempts: src.rejected_attempts } : {}),
  };
}

function nodeRowLayoutFields(doc: NodeDoc) {
  return {
    click_in_parent: doc.click_in_parent ?? null,
    sources: Array.isArray(doc.sources) ? doc.sources : [],
    relation: doc.relation ?? "descend",
    scale: doc.scale ?? "peer",
    scale_tier: doc.scale_tier ?? null,
    scene_view: doc.scene_view ?? null,
    view_verdict: doc.view_verdict ?? null,
    ...nodeProvenanceFields(doc),
  };
}

function nodeRowMetadataFields(doc: NodeDoc) {
  return {
    forked_from: doc.forked_from ?? null,
    geo_extracted: doc.geo_extracted_at != null,
    descent_video_url: doc.descent_video ? descentVideoPath(doc._id) : doc.descent_video_url ?? null,
    walk: doc.walk ?? null,
    transition_context: doc.transition_context ?? null,
  };
}

export function toRow(doc: NodeDoc): NodeRow {
  const {
    _id,
    created_at,
    click_in_parent: _clickInParent,
    sources: _sources,
    relation: _relation,
    scale: _scale,
    scale_tier: _scaleTier,
    scene_view: _sceneView,
    view_verdict: _viewVerdict,
    sent_refs: _sentRefs,
    rejected_attempts: _rejectedAttempts,
    grounding: _grounding,
    forked_from: _forkedFrom,
    geo_extracted_at: _geoExtractedAt,
    descent_video_url: _descentVideoUrl,
    walk: _walk,
    transition_context: _transitionContext,
    ...rest
  } = doc;
  return {
    id: _id,
    ...rest,
    ...nodeRowLayoutFields(doc),
    ...nodeRowMetadataFields(doc),
    created_at: created_at.toISOString(),
  };
}

function nodeInsertOptionalFields(n: NodeInsert) {
  return {
    transition_context: n.transition_context ?? null,
    click_in_parent: n.click_in_parent ?? null,
    sources: n.sources ?? null,
    relation: n.relation ?? "descend",
    scale: n.scale ?? "peer",
    scale_tier: n.scale_tier ?? null,
    scene_view: n.scene_view ?? null,
    view_verdict: n.view_verdict ?? null,
    ...nodeProvenanceFields(n),
    ...(n.grounding ? { grounding: n.grounding } : {}),
    unframed: n.unframed === true,
  };
}

export async function insertNode(n: NodeInsert, session?: ClientSession): Promise<NodeRow> {
  const collection = await nodes();
  const doc: NodeDoc = {
    _id: n.id ?? crypto.randomUUID(),
    parent_id: n.parent_id,
    session_id: n.session_id,
    query: n.query,
    page_title: n.page_title,
    image_key: n.image_key,
    image_model: n.image_model,
    prompt_author_model: n.prompt_author_model,
    aspect_ratio: n.aspect_ratio,
    final_prompt: n.final_prompt,
    ...nodeInsertOptionalFields(n),
    ...(n.lesson ? { lesson: n.lesson } : {}),
    created_at: new Date(),
  };
  if (session) await collection.insertOne(doc, { session });
  else await collection.insertOne(doc);
  return toRow(doc);
}

export async function getNode(id: string): Promise<NodeRow | null> {
  const collection = await nodes();
  const doc = await collection.findOne({ _id: id });
  return doc ? toRow(doc) : null;
}

/** Re-root a CURRENT ROOT under a synthesized parent — the ONLY mutate path on the
 *  nodes collection, for the OUTWARD reparent. A single-field `$set` on one doc,
 *  atomic in Mongo, **guarded on `parent_id: null`** so it only ever re-points a
 *  root: a concurrent double-ascend that already re-rooted this node loses the race
 *  (`matchedCount === 0`) instead of stacking a second parent. Returns whether it
 *  matched. Deliberately narrow (parent_id only) so it can't rewrite arbitrary
 *  topology or invert an interior edge. */
export async function updateNodeParent(id: string, parentId: string | null): Promise<boolean> {
  const collection = await nodes();
  const res = await collection.updateOne(
    { _id: id, parent_id: null },
    { $set: { parent_id: parentId } },
  );
  return res.matchedCount === 1;
}

/** Geometry changed: the saved views of this session no longer show the world.
 *  The same pages as before: every child page and every view of one place. */
export async function markSessionScenesOutdated(sessionId: string): Promise<void> {
  const collection = await nodes();
  await collection.updateMany(
    { session_id: sessionId, $or: [{ parent_id: { $ne: null } }, { "scene_view.focus_id": { $type: "string" } }] },
    { $set: { scene_outdated: true } },
  );
}

/** Delete a node by id — used only to roll back an orphaned parent P when an
 *  OUTWARD reparent aborts after inserting P but before re-pointing the child. */
export async function deleteNode(id: string): Promise<boolean> {
  const collection = await nodes();
  const res = await collection.deleteOne({ _id: id });
  return res.deletedCount === 1;
}

export interface ListNodesResult {
  rows: NodeRow[];
  next_cursor: string | null;
}

export async function listNodesByParent(
  parentId: string,
  opts: { limit?: number } = {}
): Promise<NodeRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
  const collection = await nodes();
  const docs = await collection
    .find({ parent_id: parentId })
    .sort({ created_at: 1, _id: 1 })
    .limit(limit)
    .toArray();
  return docs.map(toRow);
}

export async function listNodesBySession(
  sessionId: string,
  opts: { cursor?: string | null; limit?: number } = {}
): Promise<ListNodesResult> {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 200);
  const collection = await nodes();
  const filter: Record<string, unknown> = { session_id: sessionId };
  // Cursor format: "<iso_ts>|<_id>" — `_id` is a UUID tiebreaker so two
  // documents inserted within the same millisecond don't get skipped on
  // page boundaries. Old-format cursors (no pipe, ISO only) are accepted
  // for forward-compat; they fall back to the original $gt-on-timestamp
  // filter and may miss ms-tied rows.
  if (opts.cursor) {
    const [tsPart, idPart] = opts.cursor.split("|");
    const cursorDate = new Date(tsPart ?? opts.cursor);
    if (!Number.isNaN(cursorDate.getTime())) {
      if (idPart) {
        filter.$or = [
          { created_at: { $gt: cursorDate } },
          { created_at: cursorDate, _id: { $gt: idPart } },
        ];
      } else {
        filter.created_at = { $gt: cursorDate };
      }
    }
  }
  const docs = await collection
    .find(filter)
    .sort({ created_at: 1, _id: 1 })
    .limit(limit)
    .toArray();
  const rows = docs.map(toRow);
  const lastDoc = docs[docs.length - 1];
  const next_cursor =
    docs.length === limit && lastDoc
      ? `${lastDoc.created_at.toISOString()}|${lastDoc._id}`
      : null;
  return { rows, next_cursor };
}

export interface ErrorDoc extends Document {
  _id?: string;
  trace_id: string | null;
  ts: Date;
  kind: string;
  message: string;
  stack?: string | null;
  body_excerpt?: string | null;
  source: "client" | "backend";
}

export interface ErrorRow {
  trace_id: string | null;
  ts: string;
  kind: string;
  message: string;
  stack: string | null;
  body_excerpt: string | null;
  source: "client" | "backend";
}

export async function recordError(input: Omit<ErrorRow, "ts">): Promise<void> {
  const db = await getDb();
  const collection = db.collection<ErrorDoc>("errors");
  await collection.insertOne({
    _id: crypto.randomUUID(),
    trace_id: input.trace_id,
    ts: new Date(),
    kind: input.kind,
    message: input.message,
    stack: input.stack ?? null,
    body_excerpt: input.body_excerpt ?? null,
    source: input.source,
  });
}

export async function listRecentErrors(limit = 50): Promise<ErrorRow[]> {
  const db = await getDb();
  const collection = db.collection<ErrorDoc>("errors");
  const docs = await collection
    .find({})
    .sort({ ts: -1 })
    .limit(Math.min(Math.max(limit, 1), 200))
    .toArray();
  return docs.map((doc) => ({
    trace_id: doc.trace_id ?? null,
    ts: doc.ts.toISOString(),
    kind: doc.kind,
    message: doc.message,
    stack: doc.stack ?? null,
    body_excerpt: doc.body_excerpt ?? null,
    source: doc.source,
  }));
}

/** C12 — record the view ESTIMATOR's read as the node's camera truth. A narrow
 *  `$set` on `scene_view.view` only, guarded so it (a) requires an existing
 *  scene_view (no fabricated views on legacy nodes) and (b) NEVER overwrites a
 *  user-pinned camera (`source: "user"` is sacred; policy/estimated stamps are
 *  fair game — the node's view must describe the image as it actually is, so
 *  later zooms/ascends inherit the real projection). Returns whether it wrote. */
export async function updateNodeEstimatedView(
  id: string,
  view: ViewSpec,
): Promise<boolean> {
  const collection = await nodes();
  const res = await collection.updateOne(
    {
      _id: id,
      scene_view: { $ne: null },
      $or: [
        { "scene_view.view": null },
        { "scene_view.view": { $exists: false } },
        { "scene_view.view.source": { $ne: "user" } },
      ],
    },
    { $set: { "scene_view.view": view } },
  );
  return res.matchedCount === 1;
}

/** Build the SceneView stamped onto an uploaded root image once view estimation
 *  finishes. Overhead/oblique uploads become map frames; eye-level uploads stay
 *  non-map street frames. Pure. */
export function buildUploadedRootSceneView(
  id: string,
  view: ViewSpec,
  mapCrop: { x: number; y: number; w: number; h: number },
): SceneView {
  const isMap = view.projection === "top_down" || view.projection === "oblique";
  return isMap
    ? { node_id: id, level: "map", observer: null, map_crop: mapCrop, view }
    : { node_id: id, level: "street", observer: null, map_crop: null, view };
}

/** Classify an uploaded root image, or an unframed query page, once view
 *  estimation finishes. */
export async function stampUploadedRootSceneView(
  id: string,
  view: ViewSpec,
  mapCrop: { x: number; y: number; w: number; h: number },
): Promise<SceneView | null> {
  const collection = await nodes();
  const stamped = buildUploadedRootSceneView(id, view, mapCrop);
  const res = await collection.updateOne(
    {
      _id: id,
      scene_view: null,
      $or: [{ parent_id: null, image_model: "user-upload" }, { unframed: true }],
    },
    { $set: { scene_view: stamped } },
  );
  return res.matchedCount === 1 ? stamped : null;
}

/** Pin the first arrival clip's exact bytes. A retry may migrate the same
 *  historical URL, but cannot replace an existing URL or immutable receipt. */
export async function setNodeDescentClip(id: string, url: string, video: StoredDescentVideo): Promise<boolean> {
  const collection = await nodes();
  const res = await collection.updateOne(
    { _id: id, $and: [
      { $or: [{ descent_video: { $exists: false } }, { descent_video: null }] },
      { $or: [{ descent_video_url: { $exists: false } }, { descent_video_url: null }, { descent_video_url: url }] },
    ] },
    { $set: { descent_video_url: url, descent_video: video } },
  );
  return res.matchedCount > 0;
}

/** Keep a painted walk on the page it was drawn on. Replaces any earlier one:
 *  a route is redrawn freely, and only the walk on screen is worth keeping. */
export async function setNodeWalk(id: string, walk: StoredWalk): Promise<boolean> {
  const collection = await nodes();
  const res = await collection.updateOne({ _id: id }, { $set: { walk } });
  return res.matchedCount > 0;
}

/** Keep where the words of a page are in its picture, so that nobody looks twice. */
export async function setLessonSpots(id: string, spots: LessonSpot[]): Promise<void> {
  const collection = await nodes();
  await collection.updateOne({ _id: id, lesson: { $type: "object" } }, { $set: { "lesson.spots": spots } });
}

/** Keep the clip of a page that moves, so that nobody orders it twice. */
export async function setLessonLoop(id: string, key: string): Promise<void> {
  const collection = await nodes();
  await collection.updateOne({ _id: id, lesson: { $type: "object" } }, { $set: { "lesson.loop": key } });
}

/** Lift the mark of a failed check. Extraction skipped the page, so it may run again. */
export async function setCheckWaived(id: string): Promise<void> {
  const collection = await nodes();
  await collection.updateOne({ _id: id }, { $set: { check_waived: true }, $unset: { geo_extracted_at: "" } });
}

export async function markNodeGeoExtracted(id: string): Promise<void> {
  const collection = await nodes();
  await collection.updateOne(
    { _id: id },
    { $set: { geo_extracted_at: new Date() } },
  );
}

/** The root→node path: walk parent_id up from `nodeId` (cycle-guarded,
 * capped) and return it ROOT-FIRST — the page order a flipbook export
 * reads in. Missing intermediate nodes truncate the walk (best-effort). */
export async function getNodeChain(
  nodeId: string,
  cap = 40
): Promise<NodeRow[]> {
  const collection = await nodes();
  const chain: NodeRow[] = [];
  const seen = new Set<string>();
  let cursor: string | null = nodeId;
  while (cursor && !seen.has(cursor) && chain.length < cap) {
    seen.add(cursor);
    const doc = await collection.findOne({ _id: cursor });
    if (!doc) break;
    const row = toRow(doc);
    chain.push(row);
    cursor = row.parent_id;
  }
  return chain.reverse();
}

// ── Public gallery (Wave 7) ──────────────────────────────────────────────────

export interface PublishedSessionDoc extends Document {
  _id: string; // session id
  node_id: string; // the page that fronts the gallery card
  title: string;
  query: string;
  poster_key: string; // store key of the poster image
  published_at: Date;
}

export interface PublishedSessionRow {
  session_id: string;
  node_id: string;
  title: string;
  query: string;
  poster_key: string;
  published_at: string;
}

async function publishedSessions(): Promise<Collection<PublishedSessionDoc>> {
  return (await getDb()).collection<PublishedSessionDoc>("published_sessions");
}

/** Idempotent publish: a session appears in the gallery at most once; a
 * re-publish just refreshes its poster/title/timestamp. */
export async function publishSession(entry: {
  session_id: string;
  node_id: string;
  title: string;
  query: string;
  poster_key: string;
}): Promise<void> {
  const col = await publishedSessions();
  await col.updateOne(
    { _id: entry.session_id },
    {
      $set: {
        node_id: entry.node_id,
        title: entry.title,
        query: entry.query,
        poster_key: entry.poster_key,
        published_at: new Date(),
      },
    },
    { upsert: true }
  );
}

export async function unpublishSession(sessionId: string): Promise<boolean> {
  const col = await publishedSessions();
  const res = await col.deleteOne({ _id: sessionId });
  return res.deletedCount > 0;
}

export interface GalleryWorldStats {
  pages: number;
  forks: number;
}

/** Bulk per-session stats for the gallery shelf: page counts plus how many
 * forks each world has spawned (fork roots stamp forked_from.session_id).
 * One aggregation per axis, not per card. */
export async function galleryStats(
  sessionIds: string[]
): Promise<Map<string, GalleryWorldStats>> {
  const out = new Map<string, GalleryWorldStats>(
    sessionIds.map((id) => [id, { pages: 0, forks: 0 }])
  );
  if (sessionIds.length === 0) return out;
  const collection = await nodes();
  const pages = await collection
    .aggregate<{ _id: string; n: number }>([
      { $match: { session_id: { $in: sessionIds } } },
      { $group: { _id: "$session_id", n: { $sum: 1 } } },
    ])
    .toArray();
  for (const row of pages) {
    const entry = out.get(row._id);
    if (entry) entry.pages = row.n;
  }
  const forks = await collection
    .aggregate<{ _id: string; n: number }>([
      {
        $match: {
          parent_id: null,
          "forked_from.session_id": { $in: sessionIds },
        },
      },
      { $group: { _id: "$forked_from.session_id", n: { $sum: 1 } } },
    ])
    .toArray();
  for (const row of forks) {
    const entry = out.get(row._id);
    if (entry) entry.forks = row.n;
  }
  return out;
}


/** The gallery-publish record for one session, or null. The embed surface
 * gates on this: only sessions the owner deliberately published render in an
 * iframe — a leaked session id must not make a private world frameable. */
export async function getPublishedSession(
  sessionId: string
): Promise<PublishedSessionRow | null> {
  const doc = await (await publishedSessions()).findOne({ _id: sessionId });
  if (!doc) return null;
  return {
    session_id: doc._id,
    node_id: doc.node_id,
    title: doc.title,
    query: doc.query,
    poster_key: doc.poster_key,
    published_at: doc.published_at.toISOString(),
  };
}

/** The session's current top-of-world node: the NEWEST parentless node —
 * after an OUTWARD ascend the old root is re-pointed under the synthesized
 * container (setNodeParent), so the latest parentless node is the widest
 * view. Sessions normally carry exactly one. */
export async function getSessionRootNode(
  sessionId: string
): Promise<NodeRow | null> {
  const collection = await nodes();
  const doc = await collection
    .find({ session_id: sessionId, parent_id: null })
    .sort({ created_at: -1, _id: -1 })
    .limit(1)
    .next();
  return doc ? toRow(doc) : null;
}

export async function listPublishedSessions(
  limit = 60
): Promise<PublishedSessionRow[]> {
  const col = await publishedSessions();
  const docs = await col
    .find({})
    .sort({ published_at: -1 })
    .limit(Math.max(1, Math.min(200, limit)))
    .toArray();
  return docs.map((d) => ({
    session_id: d._id,
    node_id: d.node_id,
    title: d.title,
    query: d.query,
    poster_key: d.poster_key,
    published_at: d.published_at.toISOString(),
  }));
}

// ── Shared sessions (Wave 8): presence + change-stream watch ────────────────

export interface PresenceDoc extends Document {
  _id: string; // `${session_id}:${viewer_id}`
  session_id: string;
  last_seen: Date;
}

async function presence(): Promise<Collection<PresenceDoc>> {
  return (await getDb()).collection<PresenceDoc>("session_presence");
}

const PRESENCE_WINDOW_MS = 45_000;

/** Heartbeat: upsert this viewer's last_seen and return the live count.
 * Docs expire via the TTL index; the count uses a tighter live window. */
export async function touchPresence(
  sessionId: string,
  viewerId: string
): Promise<number> {
  const col = await presence();
  await col.updateOne(
    { _id: `${sessionId}:${viewerId}` },
    { $set: { session_id: sessionId, last_seen: new Date() } },
    { upsert: true }
  );
  return countPresence(sessionId);
}

export async function countPresence(sessionId: string): Promise<number> {
  const col = await presence();
  return col.countDocuments({
    session_id: sessionId,
    last_seen: { $gt: new Date(Date.now() - PRESENCE_WINDOW_MS) },
  });
}

/** A change-stream over this session's node inserts — the read-along feed.
 * Requires a replica set (the compose stack runs single-node rs0); callers
 * catch the unsupported error and degrade. */
export async function watchSessionNodes(sessionId: string) {
  const db = await getDb();
  return db.collection<NodeDoc>("nodes").watch(
    [
      {
        $match: {
          operationType: "insert",
          "fullDocument.session_id": sessionId,
        },
      },
    ],
    { fullDocument: "updateLookup" }
  );
}
