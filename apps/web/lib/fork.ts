import type { ClientSession, Db, Document, Filter } from "mongodb";
import { createHash } from "node:crypto";
import type { WorldEntityGeo } from "@openflipbook/config";

import { getDb, withDbTransaction, type NodeDoc } from "./db";
import { remapTransition } from "./transition-context";
import type { SceneDoc } from "./place-scene-server";
import type { MeshAssetDoc } from "./mesh-server";
import type { MeshSourceDoc } from "./mesh-source";
import type { MapArtworkHead, MapArtworkVersion } from "./map-artwork-server";
import { CreatorError } from "./creator-error";
import type { PlaceViewDoc } from "./place-view-server";
import { getExistingOwnerToken } from "./session-owner";
import { isSafeId } from "./ids";
import type { ConnectionDoc } from "./place-connections-store";
import type { MotionStudyDoc } from "./motion-study";
import type { MotionAssetDoc, MotionReviewDoc } from "./motion-job";
import { viewHash } from "./place-view-store";
import type { MapAlignmentDraft } from "./map-alignment";
import type { PathVideoDoc } from "./path-video";
import { assertPathReceiptSource, inertPathVideoReceipt, pathVideoReceipt } from "./path-video-archive";
import { imageLedWalkReceipt, inertImageLedWalkReceipt } from "./image-led-walk-archive";
import type { ImageLedWalkDoc } from "./image-led-walk";

// Fork a session: deep-copy its world into a fresh session_id so anyone with
// a share link gets their OWN world to extend instead of write access to the
// original (the ?continue= hazard). Images are referenced by the existing R2
// image_key — a fork costs $0 in model calls and no object copies.
//
// The session-scoped collection inventory — the loud list, so a future
// collection can't silently miss the copy (the corruption class the fork
// review flagged):
//   COPIED    nodes        (node ids REMINTED — they are globally unique;
//                           parent_id + scene_view.node_id remapped)
//             world_state  (_id = session; entity node-refs remapped in all
//                           five places: first/last_seen, appears_on,
//                           appearance_bboxes keys, appearance_borders keys)
//             world_map    (_id = session — the Ankh gotcha; geo ids are
//                           session-local, no remap needed)
//             place_scenes / place_scene_versions (source node remapped)
//             map_artwork_heads / map_artwork_versions (all node refs remapped)
//   OWNER     camera views, illustrations, motion studies/assets/reviews/selections
//             map alignment drafts (unaccepted annotation evidence)
//             image-led walk media/route/reviews as inert history
//   SKIPPED   generation jobs, provider leases and spend reservations
//   CREATED   session_owners / fork_receipts (atomic ownership and retry identity)
//   SKIPPED   original owner tokens and original fork receipts
//             published_sessions (forks start unpublished)
//             session_presence   (ephemeral)
//             idempotency_keys / spend_ledger / errors (per-session ledgers)

export interface ForkResult {
  session_id: string;
  nodes: number;
  place_id?: string;
}
interface ForkReceipt { _id: string; source_session_id: string; source_node_id: string | null; result: ForkResult; created_at: Date }

export async function forkSession(sourceSessionId: string, sourceNodeId: string | null, requestId = crypto.randomUUID()): Promise<ForkResult | null> {
  if (!isSafeId(sourceSessionId) || sourceNodeId !== null && !isSafeId(sourceNodeId) || !isSafeId(requestId)) throw new CreatorError("Invalid fork identity", 400);
  const token = await getExistingOwnerToken();
  if (!token) throw new CreatorError("Initialize this browser's workspace before forking", 409);
  const key = createHash("sha256").update(JSON.stringify([token, requestId])).digest("hex"), newSessionId = `session_${key}`;
  const replay = async (db: Db, session?: ClientSession) => {
    const options = session ? { session } : {};
    const receipt = await db.collection<ForkReceipt>("fork_receipts").findOne({ _id: key }, options);
    if (!receipt) return null;
    if (receipt.source_session_id !== sourceSessionId || receipt.source_node_id !== sourceNodeId) throw new CreatorError("Fork request already used for another source", 409);
    const owner = await db.collection<{ _id: string; owner_token: string }>("session_owners").findOne({ _id: receipt.result.session_id }, options);
    if (owner?.owner_token !== token) throw new CreatorError("Fork ownership is unavailable", 403);
    return receipt.result;
  };
  try {
    return await withDbTransaction(async (db, session) => {
      const old = await replay(db, session); if (old) return old;
      const options = { session }, owners = db.collection<{ _id: string; owner_token: string; created_at: Date }>("session_owners");
      if (await owners.findOne({ _id: newSessionId }, options)) throw new CreatorError("Fork identity already exists", 409);
      const sourceOwner = await owners.findOne({ _id: sourceSessionId }, options);
      const result = await copySession(db, session, sourceSessionId, sourceNodeId, newSessionId, sourceOwner?.owner_token === token);
      if (!result) return null;
      await owners.insertOne({ _id: newSessionId, owner_token: token, created_at: new Date() }, options);
      await db.collection<ForkReceipt>("fork_receipts").insertOne({ _id: key, source_session_id: sourceSessionId, source_node_id: sourceNodeId, result, created_at: new Date() }, options);
      return result;
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
  } catch (e) {
    // A concurrent identical request can win the unique insert. Only its
    // committed receipt authorizes replay; never retry a partial copy manually.
    if ((e as { code?: number }).code === 11000) { const result = await replay(await getDb()); if (result) return result; }
    throw e;
  }
}

function remapKeys<T>(
  map: Record<string, T> | undefined,
  idMap: Map<string, string>
): Record<string, T> | undefined {
  if (!map) return map;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(map)) out[idMap.get(k) ?? k] = v;
  return out;
}

/** One copy inside the fork transaction. */
interface ForkCopy {
  db: Db;
  options: { session: ClientSession };
  from: string;
  to: string;
  // Source node id to fork node id. An unknown id is kept as it is: it was
  // already dangling in the source, the fork must not invent or drop data.
  idMap: Map<string, string>;
  remap: (id: string) => string;
}

function sourceRows<T extends Document & { session_id: string }>(c: ForkCopy, name: string) {
  return c.db.collection<T>(name).find({ session_id: c.from } as Filter<T>, c.options).toArray();
}

/** Copy rows that are keyed `session:id`. */
async function insertRows<T extends Document & { id: string }>(c: ForkCopy, name: string, rows: T[]): Promise<void> {
  if (rows.length) await c.db.collection<Document & { _id: string }>(name).insertMany(rows.map(row => ({ ...row, _id: `${c.to}:${row.id}`, session_id: c.to })), c.options);
}

/** Path receipts, camera views and illustrations: the owner's private evidence. */
async function readPrivateEvidence(c: ForkCopy, ownsSource: boolean) {
  if (!ownsSource) return { pathReceipts: [], privateViews: [], privateIllustrations: [] };
  const pathReceipts = (await sourceRows<PathVideoDoc>(c, "path_videos"))
    .flatMap(job => { const receipt = pathVideoReceipt(job); return receipt ? [receipt] : []; });
  const checkpointIds = new Set(pathReceipts.flatMap(receipt => receipt.view_ids ?? []));
  const privateViews = (await sourceRows<PlaceViewDoc>(c, "place_views")).filter(view => !view.walk_checkpoint || checkpointIds.has(view.id));
  const privateIllustrations = privateViews.length ? await c.db.collection<MeshAssetDoc>("illustration_assets").find({ session_id: c.from, "view_dependency.view_id": { $in: privateViews.map(v => v.id) } }, c.options).toArray() : [];
  return { pathReceipts, privateViews, privateIllustrations };
}

type PrivateEvidence = Awaited<ReturnType<typeof readPrivateEvidence>>;

function forkSceneView(view: NodeDoc["scene_view"], idMap: Map<string, string>) {
  if (!view) return view ?? null;
  return { ...view, ...(view.node_id ? { node_id: idMap.get(view.node_id) ?? view.node_id } : {}) };
}

function forkNode(c: ForkCopy, n: NodeDoc, sourceNodeId: string | null): NodeDoc {
  return {
    ...n,
    _id: c.idMap.get(n._id)!,
    session_id: c.to,
    parent_id: n.parent_id ? (c.idMap.get(n.parent_id) ?? null) : null,
    scene_view: forkSceneView(n.scene_view, c.idMap),
    transition_context: remapTransition(n.transition_context, c.idMap),
    // Lineage rides the fork's root(s); created_at is preserved so the
    // world's history (hydration order, atlas) stays the world's history.
    ...(n.parent_id == null
      ? {
          forked_from: {
            session_id: c.from,
            node_id: sourceNodeId,
          },
        }
      : {}),
  };
}

// world_map: keyed by _id = session id. Geo ids (geo_*/geo_plan_*) are
// session-local strings — copy verbatim.
async function copyWorldMap(c: ForkCopy): Promise<void> {
  const col = c.db.collection<Document & { _id: string }>("world_map");
  const worldMap = await col.findOne({ _id: c.from }, c.options);
  if (!worldMap) return;
  await col.insertOne({ ...worldMap, _id: c.to, entities: (worldMap.entities as WorldEntityGeo[] ?? []).map(e => ({
    ...e,
    ...(e.identity_anchor ? { identity_anchor: { ...e.identity_anchor, node_id: c.remap(e.identity_anchor.node_id) } } : {}),
  })) }, c.options);
}

interface WorldStateEntity extends Document {
  first_seen_node_id: string | null;
  last_seen_node_id: string | null;
  appears_on_node_ids: string[];
  appearance_bboxes?: Record<string, unknown>;
  appearance_borders?: Record<string, unknown>;
}

/** Entities refer to node ids in five places. */
function forkStateEntity(c: ForkCopy, e: WorldStateEntity) {
  return {
    ...e,
    first_seen_node_id: e.first_seen_node_id ? c.remap(e.first_seen_node_id) : null,
    last_seen_node_id: e.last_seen_node_id ? c.remap(e.last_seen_node_id) : null,
    appears_on_node_ids: (e.appears_on_node_ids ?? []).map(c.remap),
    ...(e.appearance_bboxes
      ? { appearance_bboxes: remapKeys(e.appearance_bboxes, c.idMap) }
      : {}),
    ...(e.appearance_borders
      ? { appearance_borders: remapKeys(e.appearance_borders, c.idMap) }
      : {}),
  };
}

// world_state: keyed by _id = session id.
async function copyWorldState(c: ForkCopy): Promise<void> {
  const col = c.db.collection<Document & { _id: string }>("world_state");
  const worldState = await col.findOne({ _id: c.from }, c.options);
  if (!worldState) return;
  const entities = (worldState.entities as WorldStateEntity[] ?? []).map(e => forkStateEntity(c, e));
  await col.insertOne({ ...worldState, _id: c.to, entities }, c.options);
}

// Scene/geo ids are session-local; source node ids are not. Proposal receipts
// are intentionally not copied: a fork cannot replay an original's write.
async function copyScenes(c: ForkCopy): Promise<void> {
  for (const name of ["place_scenes", "place_scene_versions"]) {
    const scenes = await sourceRows<SceneDoc>(c, name);
    if (scenes.length) await c.db.collection<SceneDoc>(name).insertMany(scenes.map(({ text_edit_fence: _fence, ...scene }) => ({
      ...scene, _id: `${c.to}:${scene.place_id}${name === "place_scene_versions" ? `:${scene.revision}` : ""}`,
      session_id: c.to, source_node_id: scene.source_node_id ? c.remap(scene.source_node_id) : null,
    })), c.options);
  }
}

/** Studies get new session-scoped hashes. Returns the old and the new ones. */
async function copyStudies(c: ForkCopy, privateViews: PlaceViewDoc[]) {
  const studies = await sourceRows<MotionStudyDoc>(c, "motion_studies");
  const viewIds = new Set(privateViews.map(view => view.id));
  if (studies.some(study => !viewIds.has(study.view_id))) throw new CreatorError("Motion study camera is missing; fork was not created", 409);
  const copiedStudies = studies.map(study => ({ ...study, _id: `${c.to}:${study.id}`, session_id: c.to,
    forked_from: { session_id: c.from, study_id: study.id, study_sha256: viewHash(study) } }));
  const sourceStudyHashes = new Map(studies.map(study => [study.id, viewHash(study)]));
  const copiedStudyHashes = new Map(copiedStudies.map(study => [study.id, viewHash(study)]));
  if (copiedStudies.length) await c.db.collection<MotionStudyDoc>("motion_studies").insertMany(copiedStudies, c.options);
  return { studies, sourceStudyHashes, copiedStudyHashes };
}

type CopiedStudies = Awaited<ReturnType<typeof copyStudies>>;

async function copyClips(c: ForkCopy, { sourceStudyHashes, copiedStudyHashes }: CopiedStudies) {
  const assets = await sourceRows<MotionAssetDoc>(c, "motion_assets");
  if (assets.some(asset => !copiedStudyHashes.has(asset.study_id) || asset.study_sha256 !== sourceStudyHashes.get(asset.study_id)))
    throw new CreatorError("Motion clip study binding is invalid; fork was not created", 409);
  // The session-scoped study hash changes, but file hashes, geometry and the
  // provider receipt do not. Preserve the original binding as provenance.
  if (assets.length) await c.db.collection<MotionAssetDoc>("motion_assets").insertMany(assets.map(asset => ({ ...asset, _id: `${c.to}:${asset.id}`, session_id: c.to,
    study_sha256: copiedStudyHashes.get(asset.study_id)!,
    forked_from: { session_id: c.from, asset_id: asset.id, study_sha256: asset.study_sha256 } })), c.options);
  return new Map(assets.map(asset => [asset.id, asset]));
}

const reviewMatches = (review: MotionReviewDoc, asset: MotionAssetDoc | undefined): boolean =>
  !!asset && asset.study_id === review.study_id && asset.silent.sha256 === review.video_sha256 && asset.comparison?.sha256 === review.comparison_sha256;

async function copyReviews(c: ForkCopy, clips: Map<string, MotionAssetDoc>) {
  const reviews = await sourceRows<MotionReviewDoc>(c, "motion_reviews");
  if (reviews.some(review => !reviewMatches(review, clips.get(review.asset_id))))
    throw new CreatorError("Motion review binding is invalid; fork was not created", 409);
  await insertRows(c, "motion_reviews", reviews);
  return reviews;
}

async function copySelections(c: ForkCopy, studies: MotionStudyDoc[], clips: Map<string, MotionAssetDoc>, reviews: MotionReviewDoc[]): Promise<void> {
  const selections = c.db.collection<{ _id: string; asset_id: string; review_id?: string }>("motion_selections");
  for (const study of studies) {
    const selection = await selections.findOne({ _id: `${c.from}:${study.id}` }, c.options);
    if (!selection) continue;
    if (clips.get(selection.asset_id)?.study_id !== study.id || selection.review_id
      && !reviews.some(review => review.id === selection.review_id && review.asset_id === selection.asset_id))
      throw new CreatorError("Motion selection binding is invalid; fork was not created", 409);
    await selections.insertOne({ ...selection, _id: `${c.to}:${study.id}` }, c.options);
  }
}

/** Path videos and image-led walks come along as history: nothing runs or bills. */
async function copyInertHistory(c: ForkCopy, evidence: PrivateEvidence, { studies, copiedStudyHashes }: CopiedStudies): Promise<void> {
  for (const receipt of evidence.pathReceipts) {
    assertPathReceiptSource(receipt, studies, evidence.privateViews);
    const copied = inertPathVideoReceipt(receipt, c.to);
    if (copied.study_id) copied.study_sha256 = copiedStudyHashes.get(copied.study_id)!;
    await c.db.collection<PathVideoDoc>("path_videos").insertOne(copied, c.options);
  }
  for (const walk of await sourceRows<ImageLedWalkDoc>(c, "image_led_walks")) {
    await c.db.collection<ImageLedWalkDoc>("image_led_walks").insertOne(inertImageLedWalkReceipt(imageLedWalkReceipt(walk), c.to, c.idMap), c.options);
  }
}

/** Motion evidence is private: only the owner's fork gets it. */
async function copyMotion(c: ForkCopy, evidence: PrivateEvidence): Promise<void> {
  const copied = await copyStudies(c, evidence.privateViews);
  const clips = await copyClips(c, copied);
  const reviews = await copyReviews(c, clips);
  await copySelections(c, copied.studies, clips, reviews);
  await copyInertHistory(c, evidence, copied);
}

async function copyAlignmentDrafts(c: ForkCopy): Promise<void> {
  const saved = await sourceRows<MapAlignmentDraft>(c, "map_alignment_drafts");
  if (saved.some(d => !c.idMap.has(d.map_node_id) || !c.idMap.has(d.scene_source_node_id))) throw new CreatorError("Alignment draft source is missing", 409);
  if (saved.length) await c.db.collection<MapAlignmentDraft>("map_alignment_drafts").insertMany(saved.map(d => ({ ...d, _id: `${c.to}:${d.place_id}`, session_id: c.to, map_node_id: c.remap(d.map_node_id), scene_source_node_id: c.remap(d.scene_source_node_id) })), c.options);
}

async function copyArtwork(c: ForkCopy, ownsSource: boolean): Promise<void> {
  const versions = await sourceRows<MapArtworkVersion>(c, "map_artwork_versions");
  if (ownsSource) await copyAlignmentDrafts(c);
  if (versions.length) await c.db.collection<MapArtworkVersion>("map_artwork_versions").insertMany(versions.map(v => ({ ...v,
    _id: c.remap(v.node_id), node_id: c.remap(v.node_id), session_id: c.to,
    scene_source_node_id: c.remap(v.scene_source_node_id), map_root_node_id: c.remap(v.map_root_node_id), base_map_node_id: c.remap(v.base_map_node_id),
  })), c.options);
  const heads = await sourceRows<MapArtworkHead>(c, "map_artwork_heads");
  if (heads.length) await c.db.collection<MapArtworkHead>("map_artwork_heads").insertMany(heads.map(h => ({ ...h,
    _id: `${c.to}:${c.remap(h.map_root_node_id)}`, session_id: c.to,
    node_id: c.remap(h.node_id), map_root_node_id: c.remap(h.map_root_node_id),
  })), c.options);
}

interface SavedAssets {
  sources: MeshSourceDoc[];
  meshes: MeshAssetDoc[];
}

/** Concept originals are private: only the owner's fork reads them. */
async function readMeshAssets(c: ForkCopy, ownsSource: boolean): Promise<SavedAssets> {
  const meshes = await sourceRows<MeshAssetDoc>(c, "mesh_assets");
  return { meshes, sources: ownsSource ? await sourceRows<MeshSourceDoc>(c, "mesh_sources") : [] };
}

async function copyAssets(c: ForkCopy, saved: SavedAssets, evidence: PrivateEvidence, ownsSource: boolean): Promise<void> {
  // Reference origin IDs describe the original input, not fork geometry. Keys
  // stay immutable; only the owner receives private concept bytes/provenance.
  await insertRows(c, "mesh_sources", saved.sources);
  if (saved.meshes.length) await c.db.collection<MeshAssetDoc>("mesh_assets").insertMany(saved.meshes.map(({ image_input, ...asset }) => ({ ...asset, _id: `${c.to}:${asset.id}`, session_id: c.to,
    ...(image_input && ownsSource ? { image_input: { ...image_input, _id: `${c.to}:${image_input.id}`, session_id: c.to } } : {}) })), c.options);
  await insertRows(c, "material_assets", await sourceRows<MeshAssetDoc>(c, "material_assets"));
  // Private captures are copied only for their owner; immutable source IDs,
  // geometry hashes and storage references survive without rendering again.
  await insertRows(c, "place_views", evidence.privateViews);
  await insertRows(c, "illustration_assets", evidence.privateIllustrations);
}

function checkForkNodes(sourceNodes: NodeDoc[], sourceNodeId: string | null, ownsSource: boolean): void {
  // Source-free worlds have no public image link. They remain owner-only.
  if (sourceNodes.length === 0 && !ownsSource) throw new CreatorError("This world is not owned by this browser", 403);
  if (sourceNodeId && !sourceNodes.some(n => n._id === sourceNodeId)) throw new CreatorError("Fork source node is outside this world", 400);
}

interface CreatorWorldDoc { _id: string; visibility?: string; title?: string }

/** A private or source-free world gets its own private creator record. */
async function copyCreatorWorld(c: ForkCopy, source: CreatorWorldDoc | null, scenes: SceneDoc[], sourceFree: boolean): Promise<void> {
  if (source?.visibility !== "private" && !sourceFree) return;
  await c.db.collection<Document & { _id: string }>("creator_worlds").insertOne({
    _id: c.to, visibility: "private", title: source?.title ?? scenes[0]?.definition.label,
    resume_place_id: scenes[0]?.place_id ?? null, last_opened_at: new Date(),
  }, c.options);
}

async function copySession(
  db: Db, session: ClientSession,
  sourceSessionId: string,
  // The node the fork was taken FROM (the /n/ page's node) — stamped as
  // lineage on the fork's root(s).
  sourceNodeId: string | null,
  newSessionId: string,
  ownsSource: boolean,
): Promise<ForkResult | null> {
  const options = { session };
  const sourceMetadata = await db.collection<CreatorWorldDoc>("creator_worlds").findOne({ _id: sourceSessionId }, options);
  if (sourceMetadata?.visibility === "private" && !ownsSource) throw new CreatorError("This world is not owned by this browser", 403);
  const nodesCol = db.collection<NodeDoc>("nodes");
  const sourceNodes = await nodesCol
    .find({ session_id: sourceSessionId }, options)
    .sort({ created_at: 1, _id: 1 })
    .toArray();
  const sourceScenes = await db.collection<SceneDoc>("place_scenes").find({ session_id: sourceSessionId }, options).toArray();
  if (sourceNodes.length === 0 && sourceScenes.length === 0) return null;
  checkForkNodes(sourceNodes, sourceNodeId, ownsSource);
  const idMap = new Map<string, string>(
    sourceNodes.map((n) => [n._id, crypto.randomUUID()])
  );
  const c: ForkCopy = { db, options, from: sourceSessionId, to: newSessionId, idMap, remap: id => idMap.get(id) ?? id };
  const evidence = await readPrivateEvidence(c, ownsSource);
  const saved = await readMeshAssets(c, ownsSource);
  await copyCreatorWorld(c, sourceMetadata, sourceScenes, sourceNodes.length === 0);
  const forkedNodes = sourceNodes.map(n => forkNode(c, n, sourceNodeId));
  if (forkedNodes.length) await nodesCol.insertMany(forkedNodes, options);
  await copyWorldMap(c);
  await copyWorldState(c);
  await copyScenes(c);
  await insertRows(c, "place_connections", await sourceRows<ConnectionDoc>(c, "place_connections"));
  await copyAssets(c, saved, evidence, ownsSource);
  if (ownsSource) await copyMotion(c, evidence);
  await copyArtwork(c, ownsSource);
  return { session_id: newSessionId, nodes: forkedNodes.length, ...(!forkedNodes.length && sourceScenes[0] ? { place_id: sourceScenes[0].place_id } : {}) };
}
