import { createHash, randomUUID } from "node:crypto";
import type { ClientSession, Db, Document } from "mongodb";
import type { BuildingSide, Entity, EntityGeoEdit, PlaceSceneDefinition, PlaceSceneSnapshot, WorldEditProposal, WorldEntityGeo, SceneGenerationReceipt, SceneTextEditReceipt } from "@openflipbook/config";
import { isDeepStrictEqual } from "node:util";
import { getDb, withDbTransaction, type NodeDoc } from "./db";
import { CreatorError, requireCreator } from "./creator";
import { isSafeId } from "./ids";
import { emptyPlaceScene, parsePlaceScene, sceneChanges, sceneGeos } from "./place-scene";
import { localBounds, toAbsoluteEntities } from "./world-geometry";
import { placeScenesEnabled } from "./place-scene-enabled";
import { writeSceneVersion, type SceneDoc } from "./place-scene-store";
import { artworkHeadKey, prepareMapAlignmentCorrection, assertMapAlignmentCorrectionCurrent, type MapArtworkHead, type MapArtworkVersion } from "./map-artwork-server";
import type { MapAlignmentCorrection } from "./map-alignment-correction";
import { getExistingOwnerToken } from "./session-owner";
import { adjacentPlacement, edgeLength, OPPOSITE_SIDE } from "./place-connections";
import { checkConnectedSceneEdit, type ConnectionDoc } from "./place-connections-store";
import { floorLocalPoint, placementFloor } from "./floor-placement";
import { savedMeshDimensions } from "./mesh-geometry-server";
import { assertMeshProportions, type MeshDimensions } from "./mesh-dimensions";
import { orientedMeshDimensions } from "./mesh-orientation";
import { materialAssetIds } from "./surface-material";
import { validateMeshShells } from "./mesh-shell-server";
import { requireBuildConnections } from "./place-build-connections";
import type { BuildDoc } from "./place-build-execution";

export type { SceneDoc } from "./place-scene-store";
export interface ProposalDoc extends WorldEditProposal {
  _id: string; session_id: string; place_id: string; source_node_id: string | null; source_image_key: string | null;
  base_hash: string; created_at: Date;
  placement?: WorldEntityGeo;
  generation_source?: SceneGenerationReceipt;
  alignment_source?: MapAlignmentCorrection;
  edit_source?: SceneTextEditReceipt;
}
interface MapDoc extends Document { _id: string; entities: WorldEntityGeo[]; updated_at: Date }
type SceneEntityDoc = Omit<Entity, "updated_at"> & { updated_at: Date; deleted_at?: Date | null; scene_id?: string };
interface WorldDoc extends Document { _id: string; entities: SceneEntityDoc[]; updated_at: Date }
export const sceneKey = (sid: string, pid: string) => `${sid}:${pid}`;
export const sceneHash = (map: MapDoc | null, world: WorldDoc | null) => createHash("sha256").update(JSON.stringify([map, world])).digest("hex");
export const wireScene = ({ _id: _unused, text_edit_fence: _fence, ...scene }: SceneDoc): PlaceSceneSnapshot => scene;
export const wireProposal = (p: ProposalDoc): WorldEditProposal => ({ id: p.id, scene_id: p.scene_id, base_revision: p.base_revision, definition: p.definition, affected_node_ids: p.affected_node_ids, changes: p.changes, ...(p.connection ? { connection: p.connection } : {}), ...(p.generation_source ? { generation_job_id: p.generation_source.job_id } : {}), ...(p.applied_revision ? { applied_revision: p.applied_revision } : {}) });
function validIds(sid: string, pid: string) {
  if (!placeScenesEnabled()) throw new CreatorError("World scenes are not enabled", 404);
  if (!isSafeId(sid) || !isSafeId(pid)) throw new CreatorError("Invalid place", 400);
}
export async function readPlaceScene(sid: string, pid: string) {
  validIds(sid, pid);
  const db = await requireCreator(sid);
  const doc = await db.collection<SceneDoc>("place_scenes").findOne({ _id: sceneKey(sid, pid) });
  const history = await db.collection<SceneDoc>("place_scene_versions").find({ session_id: sid, place_id: pid }).sort({ revision: -1 }).limit(20).toArray();
  return { scene: doc ? wireScene(doc) : null, history: history.map(wireScene) };
}
export async function savedPlaceContext(sid: string, pid: string) {
  const result = await readPlaceScene(sid, pid);
  if (!result.scene) throw new CreatorError("Saved place not found", 404);
  if (result.scene.source_node_id) return sceneContext(result.scene.source_node_id, pid);
  return { ...result, session_id: sid, place_id: pid, source_node_id: null, source_url: null,
    versions: [], map_artworks: [], parent_source_url: null, initial: result.scene.definition, drawing: null };
}
async function findSceneEditChain(db: Db, source: NodeDoc, placeId?: string) {
  // Image edits retain place identity, but a descent/peer is a different place.
  // Session scoping, a visited set and a hop cap bound malformed legacy chains.
  let existing: SceneDoc | null = null;
  let ancestor: NodeDoc | null = source;
  const visited = new Set<string>();
  for (let hop = 0; ancestor && hop < 64; hop++) {
    if (visited.has(ancestor._id)) break;
    visited.add(ancestor._id);
    if (!placeId) {
      existing = await db.collection<SceneDoc>("place_scenes").findOne({ session_id: source.session_id, source_node_id: ancestor._id });
    }
    if (existing || ancestor.relation !== "edit" || !ancestor.parent_id) break;
    ancestor = await db.collection<NodeDoc>("nodes").findOne({ _id: ancestor.parent_id, session_id: source.session_id });
  }
  return { existing, visited };
}

async function loadParentMapArtworks(db: Db, sid: string, reference: NodeDoc | null) {
  const parent = reference?.parent_id ? await db.collection<NodeDoc>("nodes").findOne({ _id: reference.parent_id, session_id: sid }) : null;
  if (!parent) return { mapArtworks: [], parentSourceUrl: null };
  const mapHead = await db.collection<MapArtworkHead>("map_artwork_heads").findOne({ _id: artworkHeadKey(sid, parent._id) });
  const mapVersions = await db.collection<MapArtworkVersion>("map_artwork_versions").find({ session_id: sid, map_root_node_id: parent._id }).sort({ created_at: -1 }).limit(30).toArray();
  const mapArtworks = [
    { id: parent._id, title: "Original map", url: `/api/image/${encodeURIComponent(parent._id)}` },
    ...mapVersions.map(v => ({ id: v.node_id, title: `Map artwork / geometry r${v.scene_revision}`, url: `/api/image/${encodeURIComponent(v.node_id)}` })),
  ];
  const parentSourceUrl = `/api/image/${encodeURIComponent(mapHead?.node_id ?? parent._id)}`;
  return { mapArtworks, parentSourceUrl };
}

async function loadSceneImageVersions(db: Db, sid: string, reference: NodeDoc | null, source: NodeDoc, sourceId: string) {
  const edits = await db.collection<NodeDoc>("nodes").find({ session_id: sid, parent_id: reference?._id ?? sourceId, relation: "edit" }).sort({ created_at: -1 }).limit(30).toArray();
  const nodes = [reference, ...edits, source].filter((node): node is NodeDoc => !!node);
  return [...new Map(nodes.map(node => [node._id, { id: node._id, title: node.page_title, url: `/api/image/${encodeURIComponent(node._id)}` }])).values()];
}

type SketchDraftDoc = { _id: string; state: { scene: { elements: Record<string, unknown>[] }; frame: { width: number; height: number } } };

function buildSceneContextResponse(
  result: Awaited<ReturnType<typeof readPlaceScene>>,
  source: NodeDoc,
  sourceId: string,
  pid: string,
  mapArtworks: { id: string; title: string; url: string }[],
  parentSourceUrl: string | null,
  versions: { id: string; title: string; url: string }[],
  draft: SketchDraftDoc | null,
) {
  // A source image establishes context, not invented garden geometry or scale.
  // Authored dimensions still require confirmation before the first save.
  const initial = result.scene?.definition ?? { ...emptyPlaceScene(), label: source.page_title?.trim().slice(0, 160) || "New place" };
  const sourceUrl = result.scene
    ? `/api/world/${encodeURIComponent(source.session_id)}/places/${encodeURIComponent(pid)}/scene?source=1`
    : `/api/image/${encodeURIComponent(sourceId)}`;
  return {
    ...result,
    versions,
    map_artworks: mapArtworks,
    parent_source_url: parentSourceUrl,
    session_id: source.session_id,
    place_id: pid,
    requested_source_node_id: sourceId,
    requested_source_url: `/api/image/${encodeURIComponent(sourceId)}`,
    source_node_id: result.scene?.source_node_id ?? sourceId,
    source_url: sourceUrl,
    initial,
    drawing: draft?.state ?? null,
  };
}

async function loadSceneSourceNode(sourceId: string, placeId?: string): Promise<{ db: Db; source: NodeDoc }> {
  if (!placeScenesEnabled()) throw new CreatorError("World scenes are not enabled", 404);
  if (!isSafeId(sourceId) || (placeId && !isSafeId(placeId))) throw new CreatorError("Invalid source", 400);
  const db = await getDb();
  const source = await db.collection<NodeDoc>("nodes").findOne({ _id: sourceId });
  if (!source) throw new CreatorError("Saved source image not found", 404);
  await requireCreator(source.session_id);
  return { db, source };
}

export async function sceneContext(sourceId: string, placeId?: string, draftId?: string) {
  const { db, source } = await loadSceneSourceNode(sourceId, placeId);
  const { existing, visited } = await findSceneEditChain(db, source, placeId);
  const pid = placeId || existing?.place_id || `place_${sourceId}`;
  const result = await readPlaceScene(source.session_id, pid);
  if (result.scene && (!result.scene.source_node_id || !visited.has(result.scene.source_node_id))) {
    throw new CreatorError("This image does not belong to the requested place", 409);
  }
  const reference = result.scene?.source_node_id
    ? await db.collection<NodeDoc>("nodes").findOne({ _id: result.scene.source_node_id, session_id: source.session_id })
    : source;
  const { mapArtworks, parentSourceUrl } = await loadParentMapArtworks(db, source.session_id, reference);
  const versions = await loadSceneImageVersions(db, source.session_id, reference, source, sourceId);
  const draftFilter = draftId ? { _id: draftId } : { source_node_id: sourceId };
  const draft = await db.collection<SketchDraftDoc>("sketches").findOne({ session_id: source.session_id, ...draftFilter });
  return buildSceneContextResponse(result, source, sourceId, pid, mapArtworks, parentSourceUrl, versions, draft);
}
// Legacy NL edits use the same revisioned transaction, not a second geometry writer.
export async function applyLegacySceneEdits(sid: string, sceneId: string, edits: EntityGeoEdit[]) {
  const db = await requireCreator(sid);
  const current = await db.collection<SceneDoc>("place_scenes").findOne({ session_id: sid, id: sceneId });
  if (!current) throw new CreatorError("Scene not found", 404);
  const definition = structuredClone(current.definition);
  for (const edit of edits) {
    if (edit.op === "add") throw new CreatorError("Choose a component type in World editor before adding an object", 409);
    const o = definition.objects.find(o => o.id === edit.target);
    if (!o) throw new CreatorError("Edit one local scene at a time in World editor", 409);
    if (edit.op === "move") {
      if (o.placement) {
        const { building } = placementFloor(definition, o.placement);
        const delta = floorLocalPoint({ ...building, x: 0, z: 0 }, { x: edit.dx, z: edit.dy });
        o.x += delta.x; o.z += delta.z;
      } else { o.x += edit.dx; o.z += edit.dy; }
    }
    else if (edit.op === "set_height") o.height = edit.height;
    else if (edit.op === "remove") definition.objects = definition.objects.filter(o => o.id !== edit.target);
    else throw new CreatorError("Use a material swatch in World editor for scene-backed objects", 409);
  }
  const { proposal } = await previewPlaceScene(sid, current.place_id, { base_revision: current.revision, definition });
  return applyPlaceScene(sid, current.place_id, proposal.id);
}

type AdjacentExpandInput = { source_place_id: string; side: BuildingSide; width: number; source_revision: number };
type TextEditProposalInput = { id: string; receipt: SceneTextEditReceipt };

async function matchExistingTextEditProposal(
  db: Db,
  sid: string,
  pid: string,
  input: Record<string, unknown>,
  textEdit: TextEditProposalInput | undefined,
): Promise<{ proposal: WorldEditProposal } | null> {
  if (!textEdit) return null;
  const outputHash = createHash("sha256").update(JSON.stringify(input.definition)).digest("hex");
  if (!isSafeId(textEdit.id) || textEdit.receipt.base_revision !== input.base_revision || outputHash !== textEdit.receipt.output_sha256) {
    throw new CreatorError("Text edit proposal differs from its saved result", 409);
  }
  const previous = await db.collection<ProposalDoc>("world_edit_proposals").findOne({ _id: textEdit.id, session_id: sid, place_id: pid });
  if (!previous) return null;
  if (!isDeepStrictEqual(previous.edit_source, textEdit.receipt) || !isDeepStrictEqual(previous.definition, input.definition)) {
    throw new CreatorError("Text edit proposal identity already used", 409);
  }
  return { proposal: wireProposal(previous) };
}

async function loadPreviewAlignment(
  sid: string,
  pid: string,
  input: Record<string, unknown>,
  adjacent: AdjacentExpandInput | undefined,
  generation: SceneGenerationReceipt | undefined,
) {
  if (input.map_alignment === undefined) return null;
  const alignment = await prepareMapAlignmentCorrection(sid, pid, input.map_alignment);
  if (adjacent || generation || input.generation_job_id !== undefined) {
    throw new CreatorError("Alignment corrections cannot generate or expand a place", 400);
  }
  if (alignment.source.draft.scene_revision !== input.base_revision) {
    throw new CreatorError("Geometry changed during alignment preview", 409);
  }
  return alignment;
}

async function resolvePreviewDefinition(
  sid: string,
  pid: string,
  input: Record<string, unknown>,
  adjacent: AdjacentExpandInput | undefined,
  generation: SceneGenerationReceipt | undefined,
) {
  const alignment = await loadPreviewAlignment(sid, pid, input, adjacent, generation);
  try {
    return { alignment, definition: parsePlaceScene(alignment?.definition ?? input.definition) };
  } catch (e) {
    throw new CreatorError((e as Error).message, 400);
  }
}

async function resolvePreviewGenerationReceipt(
  db: Db,
  sid: string,
  pid: string,
  input: Record<string, unknown>,
  definition: PlaceSceneDefinition,
  generation: SceneGenerationReceipt | undefined,
): Promise<SceneGenerationReceipt | undefined> {
  if (input.generation_job_id === undefined) return generation;
  if (!isSafeId(input.generation_job_id)) throw new CreatorError("Invalid generation origin", 400);
  const job = await db.collection<BuildDoc>("place_build_jobs").findOne({ _id: `${sid}:${pid}:${input.generation_job_id}` });
  if (!job || job.status !== "ready" || !job.receipt || job.base_revision !== input.base_revision) {
    throw new CreatorError("Generation origin does not match this place revision", 409);
  }
  await requireBuildConnections(db, job);
  const retained = job.receipt.object_ids.filter(id => definition.objects.some(o => o.id === id));
  return retained.length ? { ...job.receipt, object_ids: retained } : generation;
}

async function validateUniformMeshProportions(db: Db, sid: string, definition: PlaceSceneDefinition) {
  const meshSizes = new Map<string, MeshDimensions>();
  for (const object of definition.objects) {
    if (!object.asset_id || object.mesh_scale !== "uniform") continue;
    let size = meshSizes.get(object.asset_id);
    if (!size) { size = await savedMeshDimensions(db, sid, object.asset_id); meshSizes.set(object.asset_id, size); }
    try { assertMeshProportions(orientedMeshDimensions(size, object.mesh_orientation), object); } catch (e) { throw new CreatorError((e as Error).message, 400); }
  }
}

async function validatePreviewAssets(db: Db, sid: string, definition: PlaceSceneDefinition) {
  const meshCol = db.collection<{ _id: string; session_id: string }>("mesh_assets");
  const materialCol = db.collection<{ _id: string; session_id: string }>("material_assets");
  for (const o of definition.objects) {
    if (o.asset_id && !await meshCol.findOne({ _id: `${sid}:${o.asset_id}`, session_id: sid })) {
      throw new CreatorError("Mesh asset does not belong to this world", 403);
    }
  }
  for (const id of materialAssetIds(definition)) {
    if (!await materialCol.findOne({ _id: `${sid}:${id}`, session_id: sid })) {
      throw new CreatorError("Material asset does not belong to this world", 403);
    }
  }
  await validateUniformMeshProportions(db, sid, definition);
}

async function resolvePreviewSource(db: Db, sid: string, current: SceneDoc | null, input: Record<string, unknown>) {
  const sourceId = current ? current.source_node_id : input.source_node_id;
  if (sourceId !== null && !isSafeId(sourceId)) {
    throw new CreatorError("A saved source or explicit source-free place is required", 400);
  }
  const source = sourceId ? await db.collection<NodeDoc>("nodes").findOne({ _id: sourceId, session_id: sid }) : null;
  if (sourceId && !source) throw new CreatorError("Source not found in this world", 404);
  return { sourceId: sourceId as string | null, source };
}

function assertObjectBindingMatchesScene(
  map: MapDoc | null,
  world: WorldDoc | null,
  sceneId: string,
  object: PlaceSceneDefinition["objects"][number],
) {
  const geo = map?.entities.find(g => g.id === object.id);
  const entity = world?.entities.find(e => e.id === object.entity_id);
  const invalidGeo = !!geo && (geo.scene_id !== sceneId || geo.entity_id !== object.entity_id);
  if (invalidGeo || (!!entity && entity.scene_id !== sceneId)) {
    throw new CreatorError("Object binding belongs to another place", 409);
  }
}

function assertPreviewWorldBindings(
  map: MapDoc | null,
  world: WorldDoc | null,
  pid: string,
  current: SceneDoc | null,
  sceneId: string,
  definition: PlaceSceneDefinition,
) {
  const parent = map?.entities.find(e => e.id === pid);
  if (parent && parent.kind !== "place") throw new CreatorError("Target is not a place", 400);
  if (!current && map?.entities.some(e => e.parent_id === pid)) {
    throw new CreatorError("This place already has mapped children. Start from a separate saved place image.", 409);
  }
  for (const o of definition.objects) assertObjectBindingMatchesScene(map, world, sceneId, o);
}

function addEntityAppearanceNodes(affected: Set<string>, current: SceneDoc | null, world: WorldDoc | null) {
  const currentEntityIds = new Set(current?.definition.objects.map(o => o.entity_id) ?? []);
  for (const entity of world?.entities ?? []) {
    if (!currentEntityIds.has(entity.id)) continue;
    for (const node of entity.appears_on_node_ids) affected.add(node);
  }
}

async function collectAffectedNodes(db: Db, sid: string, sourceId: string | null, current: SceneDoc | null, world: WorldDoc | null): Promise<string[]> {
  const affected = new Set<string>(sourceId ? [sourceId] : []);
  let frontier = [...affected];
  while (frontier.length) {
    const children = await db.collection<NodeDoc>("nodes").find({ session_id: sid, parent_id: { $in: frontier }, relation: "edit" }).limit(2001).toArray();
    frontier = children.map(child => child._id).filter(id => !affected.has(id));
    for (const id of frontier) affected.add(id);
    if (affected.size > 2000) throw new CreatorError("Too many image revisions to preview this place", 409);
  }
  addEntityAppearanceNodes(affected, current, world);
  return [...affected];
}

function attachAlignmentMetadata(
  proposal: ProposalDoc,
  current: SceneDoc,
  definition: PlaceSceneDefinition,
  alignment: Awaited<ReturnType<typeof prepareMapAlignmentCorrection>>,
) {
  proposal.alignment_source = alignment.source;
  proposal.changes.unshift("Manual landmark correction / approximate ground-plane projection");
  for (const objectId of alignment.source.object_ids) {
    const before = current.definition.objects.find(o => o.id === objectId)!;
    const after = definition.objects.find(o => o.id === objectId)!;
    proposal.changes.push(`${after.label}: (${before.x.toFixed(2)}, ${before.z.toFixed(2)}) -> (${after.x.toFixed(2)}, ${after.z.toFixed(2)}) m; dimensions unchanged`);
  }
}

async function attachAdjacentExpansion(
  db: Db,
  sid: string,
  pid: string,
  current: SceneDoc | null,
  map: MapDoc | null,
  proposed: PlaceSceneSnapshot,
  definition: PlaceSceneDefinition,
  proposal: ProposalDoc,
  adjacent: AdjacentExpandInput,
) {
  if (current) throw new CreatorError("Adjoining place already exists", 409);
  const sourceScene = await db.collection<SceneDoc>("place_scenes").findOne({ _id: sceneKey(sid, adjacent.source_place_id) });
  if (!sourceScene || sourceScene.revision !== adjacent.source_revision) {
    throw new CreatorError("Source place changed. Reload before expanding.", 409);
  }
  try {
    proposal.placement = adjacentPlacement(sourceScene, proposed, adjacent.side, map?.entities ?? []);
  } catch (e) {
    throw new CreatorError((e as Error).message, 409);
  }
  proposal.connection = {
    id: randomUUID(), version: 1, kind: "boundary", created_at: proposed.updated_at, width: adjacent.width,
    a: { place_id: sourceScene.place_id, side: adjacent.side, offset: edgeLength(sourceScene.definition, adjacent.side) / 2 },
    b: { place_id: pid, side: OPPOSITE_SIDE[adjacent.side], offset: edgeLength(definition, OPPOSITE_SIDE[adjacent.side]) / 2 },
  };
  proposal.changes.push(`Connect ${sourceScene.definition.label} ${adjacent.side} boundary (${adjacent.width} m opening)`);
}

async function insertProposalIdempotently(db: Db, sid: string, pid: string, proposal: ProposalDoc, textEdit?: TextEditProposalInput) {
  try {
    await db.collection<ProposalDoc>("world_edit_proposals").insertOne(proposal);
    return { proposal: wireProposal(proposal) };
  } catch (error) {
    if (!textEdit || (error as { code?: number }).code !== 11000) throw error;
    const previous = await db.collection<ProposalDoc>("world_edit_proposals").findOne({ _id: proposal._id, session_id: sid, place_id: pid });
    if (!previous || !isDeepStrictEqual(previous.edit_source, proposal.edit_source) || !isDeepStrictEqual(previous.definition, proposal.definition)) throw error;
    return { proposal: wireProposal(previous) };
  }
}

function buildPreviewProposalDoc(params: {
  sid: string;
  pid: string;
  sceneId: string;
  sourceId: string | null;
  current: SceneDoc | null;
  source: NodeDoc | null;
  map: MapDoc | null;
  world: WorldDoc | null;
  definition: PlaceSceneDefinition;
  changes: string[];
  affectedNodeIds: string[];
  generation: SceneGenerationReceipt | undefined;
  textEdit: TextEditProposalInput | undefined;
}): ProposalDoc {
  const { sid, pid, sceneId, sourceId, current, source, map, world, definition, changes, affectedNodeIds, generation, textEdit } = params;
  const id = textEdit?.id ?? randomUUID();
  return {
    _id: id, id, scene_id: sceneId, session_id: sid, place_id: pid, source_node_id: sourceId,
    source_image_key: current ? current.source_image_key : source?.image_key ?? null,
    base_revision: current?.revision ?? 0, base_hash: sceneHash(map, world), definition, changes,
    affected_node_ids: affectedNodeIds, created_at: new Date(),
    ...(generation ? { generation_source: generation } : {}),
    ...(textEdit ? { edit_source: textEdit.receipt } : {}),
  };
}

function mergeSceneGeos(existingGeos: WorldEntityGeo[], proposed: PlaceSceneSnapshot, sceneId: string, placement?: WorldEntityGeo) {
  const incoming = sceneGeos(proposed, [...existingGeos, ...(placement ? [placement] : [])]);
  const replaced = new Set(incoming.map(g => g.id));
  return { incoming, nextGeos: [...existingGeos.filter(g => g.scene_id !== sceneId && !replaced.has(g.id)), ...incoming] };
}

async function loadCurrentSceneForPreview(db: Db, sid: string, pid: string, baseRevision: unknown): Promise<SceneDoc | null> {
  const current = await db.collection<SceneDoc>("place_scenes").findOne({ _id: sceneKey(sid, pid) });
  if (!Number.isSafeInteger(baseRevision) || baseRevision !== (current?.revision ?? 0)) {
    throw new CreatorError("This place changed. Reload before previewing.", 409);
  }
  return current;
}

async function computePreviewChanges(db: Db, sid: string, current: SceneDoc | null, definition: PlaceSceneDefinition): Promise<string[]> {
  const changes = sceneChanges(current?.definition ?? null, definition);
  if (!changes.length) throw new CreatorError("No world changes to apply", 400);
  changes.push(...await validateMeshShells(db, sid, definition));
  return changes;
}

export async function previewPlaceScene(sid: string, pid: string, input: Record<string, unknown>, adjacent?: AdjacentExpandInput, generation?: SceneGenerationReceipt, textEdit?: TextEditProposalInput) {
  validIds(sid, pid);
  const db = await requireCreator(sid);
  const existingTextEdit = await matchExistingTextEditProposal(db, sid, pid, input, textEdit);
  if (existingTextEdit) return existingTextEdit;
  const current = await loadCurrentSceneForPreview(db, sid, pid, input.base_revision);
  const { alignment, definition } = await resolvePreviewDefinition(sid, pid, input, adjacent, generation);
  const resolvedGeneration = await resolvePreviewGenerationReceipt(db, sid, pid, input, definition, generation);
  await validatePreviewAssets(db, sid, definition);
  const { sourceId, source } = await resolvePreviewSource(db, sid, current, input);
  const map = await db.collection<MapDoc>("world_map").findOne({ _id: sid });
  const world = await db.collection<WorldDoc>("world_state").findOne({ _id: sid });
  const sceneId = current?.id ?? randomUUID();
  assertPreviewWorldBindings(map, world, pid, current, sceneId, definition);
  const changes = await computePreviewChanges(db, sid, current, definition);
  const affectedNodeIds = await collectAffectedNodes(db, sid, sourceId, current, world);
  const proposal = buildPreviewProposalDoc({ sid, pid, sceneId, sourceId, current, source, map, world, definition, changes, affectedNodeIds, generation: resolvedGeneration, textEdit });
  if (alignment) attachAlignmentMetadata(proposal, current!, definition, alignment);
  const proposed: PlaceSceneSnapshot = { id: sceneId, session_id: sid, place_id: pid, revision: proposal.base_revision + 1, source_node_id: proposal.source_node_id, source_image_key: proposal.source_image_key, definition, updated_at: proposal.created_at.toISOString() };
  if (adjacent) await attachAdjacentExpansion(db, sid, pid, current, map, proposed, definition, proposal, adjacent);
  const { nextGeos } = mergeSceneGeos(map?.entities ?? [], proposed, sceneId, proposal.placement);
  await checkConnectedSceneEdit(db, sid, proposed, nextGeos, undefined, proposal.connection);
  return insertProposalIdempotently(db, sid, pid, proposal, textEdit);
}
export async function previewAdjacentPlace(sid: string, sourcePid: string, input: Record<string, unknown>) {
  validIds(sid,sourcePid);
  const side=input.side as BuildingSide;
  if(!OPPOSITE_SIDE[side]||!Number.isSafeInteger(input.source_revision)||typeof input.width!=="number"||!Number.isFinite(input.width))throw new CreatorError("Invalid boundary request",400);
  const pid=`place_${randomUUID()}`;
  const result=await previewPlaceScene(sid,pid,{base_revision:0,source_node_id:null,definition:input.definition},{source_place_id:sourcePid,side,width:input.width,source_revision:Number(input.source_revision)});
  return {...result,place_id:pid};
}
export async function applyPlaceScene(sid: string, pid: string, proposalId: unknown) {
  validIds(sid, pid);
  if (!isSafeId(proposalId)) throw new CreatorError("Invalid proposal", 400);
  await requireCreator(sid);
  return withDbTransaction((db, session) => commitPlaceScene(db, session, sid, pid, proposalId));
}

async function assertProposalSourcesValid(db: Db, session: ClientSession, sid: string, pid: string, p: ProposalDoc) {
  if (p.alignment_source) await assertMapAlignmentCorrectionCurrent(db, session, sid, pid, p.alignment_source);
  if (p.generation_source) await requireBuildConnections(db, { ...p.generation_source, session_id: sid, place_id: pid }, session);
  if (!p.edit_source) return;
  const currentHash = createHash("sha256").update(JSON.stringify(p.definition)).digest("hex");
  if (currentHash !== p.edit_source.output_sha256) throw new CreatorError("Saved text edit result changed", 409);
  await requireBuildConnections(db, { ...p.edit_source, session_id: sid, place_id: pid }, session);
}

function buildCommittedSceneDoc(sid: string, pid: string, current: SceneDoc | null, p: ProposalDoc, now: Date) {
  const sources = [...(current?.generation_sources ?? []), ...(p.generation_source ? [p.generation_source] : [])];
  const edits = [...(current?.edit_sources ?? []), ...(p.edit_source ? [p.edit_source] : [])];
  if (edits.length > 100) throw new CreatorError("This place has reached its text edit history capacity", 409);
  const scene: SceneDoc = {
    _id: sceneKey(sid, pid), id: p.scene_id, session_id: sid, place_id: pid, revision: p.base_revision + 1,
    source_node_id: p.source_node_id, source_image_key: p.source_image_key, definition: p.definition, updated_at: now.toISOString(),
    ...(sources.length ? { generation_sources: sources } : {}),
    ...(edits.length ? { edit_sources: edits } : {}),
  };
  return { scene, aiObjectIds: new Set([...sources, ...edits].flatMap(s => s.object_ids)) };
}

function buildCommittedEntityDoc(
  geo: WorldEntityGeo,
  previous: SceneEntityDoc | undefined,
  scene: SceneDoc,
  p: ProposalDoc,
  aiObjectIds: Set<string>,
  now: Date,
): SceneEntityDoc {
  if (previous) {
    return { ...previous, scene_id: scene.id, name: geo.label, appearance: geo.visual, pinned_by_user: true, deleted_at: null, updated_at: now };
  }
  const fact = aiObjectIds.has(geo.id) ? "AI-proposed architecture, explicitly accepted by owner" : "User-authored local scene";
  return {
    id: geo.entity_id!, scene_id: scene.id, kind: geo.kind, name: geo.label, appearance: geo.visual, aliases: [],
    facts: [fact], state: {}, reference_image_url: null, first_seen_node_id: p.source_node_id, last_seen_node_id: p.source_node_id,
    appears_on_node_ids: p.source_node_id ? [p.source_node_id] : [], appearance_bboxes: {}, pinned_by_user: true, confidence: 1, updated_at: now,
  };
}

function buildCommittedWorldEntities(
  world: WorldDoc | null,
  current: SceneDoc | null,
  p: ProposalDoc,
  scene: SceneDoc,
  incoming: WorldEntityGeo[],
  aiObjectIds: Set<string>,
  now: Date,
): SceneEntityDoc[] {
  const nextIds = new Set(p.definition.objects.map(n => n.id));
  const removed = new Set(current?.definition.objects.filter(o => !nextIds.has(o.id)).map(o => o.entity_id) ?? []);
  const entities = (world?.entities ?? []).map(e => removed.has(e.id) ? { ...e, deleted_at: now, updated_at: now } : e);
  for (const geo of incoming) {
    if (!geo.entity_id) continue;
    const at = entities.findIndex(e => e.id === geo.entity_id);
    const entity = buildCommittedEntityDoc(geo, entities[at], scene, p, aiObjectIds, now);
    if (at >= 0) entities[at] = entity; else entities.push(entity);
  }
  return entities;
}

async function loadAlreadyAppliedProposal(db: Db, sid: string, pid: string, p: ProposalDoc, options: { session: ClientSession }) {
  const old = await db.collection<SceneDoc>("place_scene_versions").findOne({ _id: `${sceneKey(sid, pid)}:${p.applied_revision}` }, options);
  if (!old) throw new CreatorError("Applied revision unavailable", 409);
  return { scene: wireScene(old), proposal: wireProposal(p) };
}

function nextMonotonicTimestamp(map: MapDoc | null, world: WorldDoc | null): Date {
  return new Date(Math.max(Date.now(), (map?.updated_at?.getTime() ?? 0) + 1, (world?.updated_at?.getTime() ?? 0) + 1));
}

// Creation and later edits share exactly the same canonical geometry writer.
export async function commitPlaceScene(db: Db, session: ClientSession, sid: string, pid: string, proposalId: string) {
  const options = { session };
  const proposals = db.collection<ProposalDoc>("world_edit_proposals");
  const p = await proposals.findOne({ _id: proposalId, session_id: sid, place_id: pid }, options);
  if (!p) throw new CreatorError("Proposal not found", 404);
  if (p.applied_revision) return loadAlreadyAppliedProposal(db, sid, pid, p, options);
  const current = await db.collection<SceneDoc>("place_scenes").findOne({ _id: sceneKey(sid, pid) }, options);
  const maps = db.collection<MapDoc>("world_map"), worlds = db.collection<WorldDoc>("world_state");
  const map = await maps.findOne({ _id: sid }, options), world = await worlds.findOne({ _id: sid }, options);
  if ((current?.revision ?? 0) !== p.base_revision || sceneHash(map, world) !== p.base_hash) {
    throw new CreatorError("The world changed after preview. Review a fresh proposal.", 409);
  }
  await assertProposalSourcesValid(db, session, sid, pid, p);
  const now = nextMonotonicTimestamp(map, world);
  const { scene, aiObjectIds } = buildCommittedSceneDoc(sid, pid, current, p, now);
  const { incoming, nextGeos: geos } = mergeSceneGeos(map?.entities ?? [], scene, scene.id, p.placement);
  await checkConnectedSceneEdit(db, sid, scene, geos, session, p.connection);
  const entities = buildCommittedWorldEntities(world, current, p, scene, incoming, aiObjectIds, now);
  await maps.replaceOne({ _id: sid }, { ...map, _id: sid, entities: geos, bounds: localBounds(toAbsoluteEntities(geos, geos)), schema_version: 1, updated_at: now }, { ...options, upsert: true });
  await worlds.replaceOne({ _id: sid }, { ...world, _id: sid, entities, schema_version: 1, updated_at: now }, { ...options, upsert: true });
  await writeSceneVersion(db, session, scene);
  if (p.connection) await db.collection<ConnectionDoc>("place_connections").insertOne({ ...p.connection, _id: `${sid}:${p.connection.id}`, session_id: sid }, options);
  await db.collection<NodeDoc>("nodes").updateMany({ session_id: sid, _id: { $in: p.affected_node_ids } }, { $set: { scene_outdated: true } }, options);
  await proposals.updateOne({ _id: p._id }, { $set: { applied_revision: scene.revision } }, options);
  return { scene: wireScene(scene), proposal: wireProposal({ ...p, applied_revision: scene.revision }) };
}

/** A client-minted UUID survives a lost response; retries cannot create another world. */
export async function createPlaceWorld(input: Record<string, unknown>) {
  if (!placeScenesEnabled()) throw new CreatorError("World scenes are not enabled", 404);
  if (!process.env.MONGODB_URI || !process.env.MONGODB_DB) throw new CreatorError("Persistence is not configured", 503);
  if (typeof input.request_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.request_id)) throw new CreatorError("Invalid creation request", 400);
  let definition: PlaceSceneDefinition;
  try { definition = parsePlaceScene(input.definition); } catch (e) { throw new CreatorError((e as Error).message, 400); }
  if (definition.objects.some(o => o.asset_id) || materialAssetIds(definition).length) throw new CreatorError("Save the world before adding generated assets", 400);
  const sid = `session_${input.request_id.toLowerCase()}`, pid = "place_root";
  const token = await getExistingOwnerToken();
  if (!token) throw new CreatorError("Initialize this browser's workspace before creating a world", 409);
  const hash = createHash("sha256").update(JSON.stringify(definition)).digest("hex");
  return withDbTransaction(async (db, session) => {
    const options = { session };
    const owners = db.collection<{ _id: string; owner_token: string; created_at: Date }>("session_owners");
    const metadata = db.collection<{ _id: string; creation_hash: string; title: string; resume_place_id: string; last_opened_at: Date; visibility: "private" }>("creator_worlds");
    const owner = await owners.findOne({ _id: sid }, options);
    if (owner) {
      if (owner.owner_token !== token) throw new CreatorError("This world is not owned by this browser", 403);
      const receipt = await metadata.findOne({ _id: sid }, options);
      if (receipt?.creation_hash !== hash) throw new CreatorError("Creation request already used. Reload the saved world.", 409);
      const scene = await db.collection<SceneDoc>("place_scenes").findOne({ _id: sceneKey(sid, pid) }, options);
      if (!scene) throw new CreatorError("Created place is unavailable", 409);
      return { scene: wireScene(scene), session_id: sid, place_id: pid };
    }
    // Do not claim a legacy or partially populated world through the creation route.
    for (const name of ["nodes", "place_scenes"]) if (await db.collection(name).findOne({ session_id: sid }, options)) throw new CreatorError("World id already exists", 409);
    for (const name of ["world_map", "world_state", "creator_worlds"]) if (await db.collection<{ _id: string }>(name).findOne({ _id: sid }, options)) throw new CreatorError("World id already exists", 409);
    const now = new Date(), id = randomUUID();
    await owners.insertOne({ _id: sid, owner_token: token, created_at: now }, options);
    await metadata.insertOne({ _id: sid, creation_hash: hash, title: definition.label, resume_place_id: pid, last_opened_at: now, visibility: "private" }, options);
    await db.collection<ProposalDoc>("world_edit_proposals").insertOne({ _id: id, id, scene_id: randomUUID(), session_id: sid, place_id: pid,
      source_node_id: null, source_image_key: null, base_revision: 0, base_hash: sceneHash(null, null), definition,
      changes: sceneChanges(null, definition), affected_node_ids: [], created_at: now }, options);
    const result = await commitPlaceScene(db, session, sid, pid, id);
    return { scene: result.scene, session_id: sid, place_id: pid };
  });
}
