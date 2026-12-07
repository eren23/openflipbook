import { isDeepStrictEqual } from "node:util";
import type { Db } from "mongodb";
import { brushStrokes } from "./illustration-brush";
import { CreatorError, requireCreator } from "./creator";
import { isSafeId } from "./ids";
import { withDbTransaction } from "./db";
import { placeScenesEnabled } from "./place-scene-enabled";
import { checkedAssetQuote, reserveAssetJob } from "./asset-reservation";
import { assetBackend, assetWorkerAvailable, wireMesh, type MeshAssetDoc, type MeshJobDoc } from "./mesh-execution";
import { meshBytes, meshLibrary, refreshMesh, cancelMesh } from "./mesh-server";
import { chainShift, illustrationDependency, illustrationEditSource, illustrationSource, keyframeArt, keyframeChainSource, prepareIllustrationInput, prepareKeyframeViewInput } from "./illustration-input";
import { assertCurrentView, fenceViewSources, type PlaceViewDoc } from "./place-view-store";
import type { IllustrationEditInput, IllustrationKeyframeInput, SavedIllustration } from "./place-view";
import { composeIllustrationRegion } from "./illustration-region-server";
import { registeredPixels, selectedObjectIds } from "./illustration-region";
import { ILLUSTRATION_EDIT_MODEL, KEYFRAME_MODEL, KEYFRAME_NANO_MODEL, KEYFRAME_FLUX_REFERENCE_MODEL, isKeyframeModel, isMapReferenceKeyframeModel, validFluxReferenceQuote } from "./asset-pipeline";
import { checkGeometryRefreshBase, composeIllustrationRefresh } from "./illustration-refresh-server";
import { usesIllustrationIdentity } from "./illustration-identity";
import { eyeAngle } from "./illustration-keyframe";
import type { SceneDoc } from "./place-scene-store";
import { reviewedKeyframe, verifiedKeyframe } from "./illustration-verification";
import { createHash } from "node:crypto";
import { getStoredBytes } from "./r2";
import { MATERIAL_MAX_BYTES } from "./asset-pipeline";

async function access(sid: string, viewId: string) {
  if (!isSafeId(viewId)) throw new CreatorError("Invalid camera view", 400);
  const db = await requireCreator(sid);
  const view = await db.collection<PlaceViewDoc>("place_views").findOne({ _id: `${sid}:${viewId}`, session_id: sid });
  if (!view) throw new CreatorError("Saved camera view not found", 404);
  // Checkpoints serve walk videos only and are not exported: their artwork would be lost.
  if (view.walk_checkpoint) throw new CreatorError("Walk checkpoint views cannot be illustrated", 409);
  return { db, view };
}
type RawKeyframeFile = NonNullable<MeshJobDoc["keyframe_raw_downloads"]>[number];

const RAW_KEYFRAME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
};

function validateRawKeyframeReceipt(sid: string, jobId: string, model: string, file: RawKeyframeFile) {
  const format = model === KEYFRAME_NANO_MODEL ? "image/png" : "image/jpeg";
  const ext = RAW_KEYFRAME_EXTENSIONS[file.content_type] ?? "bin";
  const expectedKey = `${sid}/illustrations/raw/${jobId}/${file.sha256}.${ext}`;
  const validBytes = Number.isSafeInteger(file.bytes) && file.bytes >= 1 && file.bytes <= MATERIAL_MAX_BYTES;
  const validType = file.content_type === format || file.content_type === "application/octet-stream";
  if (!/^[a-f0-9]{64}$/.test(file.sha256) || !validBytes || !validType || file.key !== expectedKey) {
    throw new CreatorError("Raw keyframe ownership receipt is invalid", 503);
  }
}

async function loadRawKeyframeJobFile(db: Db, sid: string, viewId: string, jobId: string, index: string) {
  if (!isSafeId(jobId) || index !== "0") throw new CreatorError("Invalid raw keyframe image", 400);
  const job = await db.collection<MeshJobDoc>("illustration_jobs").findOne({ _id: `${sid}:${jobId}`, session_id: sid, "view_dependency.view_id": viewId });
  const file = job?.keyframe_raw_downloads?.[0];
  if (!job || !isMapReferenceKeyframeModel(job.model) || job.keyframe_raw_downloads?.length !== 1 || !file) {
    throw new CreatorError("Raw keyframe image not found", 404);
  }
  return { job, file };
}

/** Immutable original provider bytes, including incompatible drafts; owner read only. */
export async function illustrationRawBytes(sid: string, viewId: string, jobId: string, index: string) {
  const { db } = await access(sid, viewId);
  const { job, file } = await loadRawKeyframeJobFile(db, sid, viewId, jobId, index);
  validateRawKeyframeReceipt(sid, jobId, job.model, file);
  const saved = await getStoredBytes(file.key, AbortSignal.timeout(30_000));
  if (!saved || saved.bytes.length !== file.bytes || createHash("sha256").update(saved.bytes).digest("hex") !== file.sha256) {
    throw new CreatorError("Raw keyframe bytes failed verification", 503);
  }
  return { bytes: saved.bytes, sha256: file.sha256, content_type: file.content_type };
}
export function wireIllustration(asset: MeshAssetDoc, view: PlaceViewDoc, historical: boolean): SavedIllustration {
  if (!asset.view_dependency || !asset.request_id) throw new CreatorError("Illustration provenance is missing", 503);
  return { id: asset.id, prompt: asset.prompt, model: asset.model, sha256: asset.sha256, request_id: asset.request_id,
    created_at: asset.created_at.toISOString(), parameters: asset.parameters ?? {}, view_dependency: asset.view_dependency,
    accepted: view.accepted_illustration_id === asset.id, historical, content_type: asset.content_type ?? "image/jpeg",
    ...(asset.region_edit ? { region_edit: asset.region_edit } : {}), ...(asset.edit_input ? { edit_input: asset.edit_input } : {}), ...(asset.geometry_refresh ? { geometry_refresh: asset.geometry_refresh } : {}), ...(asset.keyframe ? { keyframe: asset.keyframe } : {}) };
}

async function loadRegionCapabilities(db: Db) {
  let capabilities;
  try {
    capabilities = await assetBackend("illustration", "region-capabilities");
    const validQuote = capabilities.model === ILLUSTRATION_EDIT_MODEL && Number.isFinite(capabilities.reservation) && capabilities.reservation > 0;
    if (!validQuote) capabilities = { ...capabilities, enabled: false, reason: "Masked generation is not configured." };
    const workerReady = capabilities.enabled && await assetWorkerAvailable(db, "illustration", true, false, false, usesIllustrationIdentity(capabilities.parameters));
    if (capabilities.enabled && !workerReady) capabilities = { ...capabilities, enabled: false, reason: "A compatible masked-generation worker is unavailable." };
  } catch {
    capabilities = { enabled: false, model: ILLUSTRATION_EDIT_MODEL, reservation: 0, parameters: {}, reason: "Masked generation backend unavailable." };
  }
  capabilities.brush_enabled = !!capabilities.enabled && await assetWorkerAvailable(db, "illustration", true, false, true);
  return capabilities;
}

function disableCapability(cap: Awaited<ReturnType<typeof assetBackend>>, reason: string) {
  return { ...cap, enabled: false, reason };
}

function mapReferenceDimensionError(model: string, view: PlaceViewDoc): string | null {
  if (!isMapReferenceKeyframeModel(model) || (view.width === 688 && view.height === 384)) return null;
  const label = model === KEYFRAME_NANO_MODEL ? "Nano" : "Flux reference";
  return `Capture a compatible 688 × 384 camera before ${label} keyframe painting.`;
}

function validateKeyframeCapabilityConfig(cap: Awaited<ReturnType<typeof assetBackend>>, view: PlaceViewDoc) {
  if (!isKeyframeModel(cap.model) || !Number.isFinite(cap.reservation) || cap.reservation <= 0) {
    return disableCapability(cap, "Keyframe painting is not configured.");
  }
  if (cap.model === KEYFRAME_FLUX_REFERENCE_MODEL && (!cap.parameters || !validFluxReferenceQuote(cap))) {
    return disableCapability(cap, "The structural keyframe capability is incompatible.");
  }
  const sizeError = mapReferenceDimensionError(cap.model, view);
  return sizeError ? disableCapability(cap, sizeError) : cap;
}

async function loadKeyframeCapabilities(db: Db, view: PlaceViewDoc) {
  try {
    const cap = validateKeyframeCapabilityConfig(await assetBackend("illustration", "keyframe-capabilities"), view);
    const guides = cap.parameters?.structural_guidance === "saved-camera-guides-v1";
    if (cap.enabled && !await assetWorkerAvailable(db, "illustration", false, false, false, false, true, cap.model, guides)) {
      return { ...cap, enabled: false, reason: "A compatible keyframe worker is unavailable." };
    }
    return cap;
  } catch {
    return { enabled: false, model: KEYFRAME_MODEL, reservation: 0, parameters: {}, reason: "Keyframe backend unavailable." };
  }
}

function viewEyePosition(v: PlaceViewDoc, place: SceneDoc["definition"] | undefined): number[] {
  const root = v.sources.find(s => s.place_id === v.root_place_id)!;
  const m = v.camera.world_matrix;
  return [m[12]! - root.x - (place?.width ?? 0) / 2, m[13]!, m[14]! - root.z - (place?.depth ?? 0) / 2];
}

async function checkChainSourceCandidate(
  db: Db,
  sid: string,
  viewId: string,
  view: PlaceViewDoc,
  candidate: PlaceViewDoc,
  place: SceneDoc["definition"] | undefined,
) {
  if (candidate.id === viewId || !chainShift(candidate, view)) return null;
  const asset = await db.collection<MeshAssetDoc>("illustration_assets").findOne({ _id: `${sid}:${candidate.accepted_illustration_id}`, session_id: sid });
  if (!asset || !reviewedKeyframe(asset.keyframe, asset.sha256)) return null;
  try {
    await keyframeChainSource(db, sid, { view_id: candidate.id, illustration_id: asset.id, sha256: asset.sha256 }, true);
  } catch (error) {
    if (error instanceof CreatorError && error.status === 409) return null;
    throw error;
  }
  return { view_id: candidate.id, label: candidate.label, angle: eyeAngle(viewEyePosition(candidate, place), viewEyePosition(view, place)) };
}

async function loadChainSources(db: Db, sid: string, viewId: string, view: PlaceViewDoc) {
  // Cameras of the same place whose accepted artwork a keyframe can continue from, nearest first.
  // The angle is the warp's eye angle, taken about the place's ground centre instead of
  // A's painted geometry, so the library reads no image bytes. Each eye is measured in
  // its own view's frame, which is the same as moving A into B's frame.
  // ponytail: eye positions only, so two cameras at one spot that face apart read as near.
  const place = (await db.collection<SceneDoc>("place_scenes").findOne({ _id: `${sid}:${view.root_place_id}`, session_id: sid }))?.definition;
  const acceptedCameras = await db.collection<PlaceViewDoc>("place_views").find({ session_id: sid, root_place_id: view.root_place_id, accepted_illustration_id: { $exists: true } }).sort({ created_at: -1 }).limit(50).toArray();
  const eligible = await Promise.all(acceptedCameras.map(v => checkChainSourceCandidate(db, sid, viewId, view, v, place)));
  return eligible.filter((v): v is NonNullable<typeof v> => v !== null).sort((a, b) => a.angle - b.angle);
}

async function resolveViewGenerationBlock(db: Db, view: PlaceViewDoc) {
  let historical = false;
  let reason: string | undefined;
  try {
    const sources = await assertCurrentView(db, view);
    if (sources.some(s => s.definition.material_pack)) {
      reason = "Legacy material packs need immutable atlas bindings before illustration generation.";
    }
  } catch (error) {
    if (!(error instanceof CreatorError) || error.status !== 409) throw error;
    historical = true;
  }
  const blocked = historical
    ? "Capture the current geometry before generating."
    : reason ?? (placeScenesEnabled() ? undefined : "World scenes are not enabled.");
  return { historical, blocked };
}

export async function illustrationLibrary(sid: string, viewId: string) {
  const { db, view } = await access(sid, viewId);
  const { capabilities } = await meshLibrary(sid, "illustration");
  const regionCapabilities = await loadRegionCapabilities(db);
  const keyframeCapabilities = await loadKeyframeCapabilities(db, view);
  const chainSources = await loadChainSources(db, sid, viewId, view);
  const jobs = await db.collection<MeshJobDoc>("illustration_jobs").find({ session_id: sid, "view_dependency.view_id": viewId }).sort({ created_at: -1 }).limit(50).toArray();
  const assets = await db.collection<MeshAssetDoc>("illustration_assets").find({ session_id: sid, "view_dependency.view_id": viewId }).sort({ created_at: -1 }).limit(50).toArray();
  const { historical, blocked } = await resolveViewGenerationBlock(db, view);
  const usable = <T extends object>(config: T) => blocked ? { ...config, enabled: false, reason: blocked } : config;
  return { jobs: jobs.map(wireMesh), assets: assets.map(asset => wireIllustration(asset, view, historical)), historical,
    accepted_id: view.accepted_illustration_id ?? null,
    region_capabilities: usable(regionCapabilities), capabilities: usable(capabilities), keyframe_capabilities: usable(keyframeCapabilities), chain_sources: chainSources };
}
// Image 2 is the world's art, or words. "Continue from" names another camera
// of the same place, and its accepted artwork is pinned now: B is painted like
// a first keyframe, then that artwork's warp is composited over it.
async function keyframeRequest(db: Db, sid: string, view: PlaceViewDoc, chainFrom: string | undefined, art: boolean): Promise<Omit<IllustrationKeyframeInput, "gate_object_id">> {
  const reference = art ? await keyframeArt(db, sid, view.root_place_id) : null;
  const style = reference ? { art: "art" as const, reference } : { art: "words" as const };
  if (chainFrom === undefined) return { stage: "first", ...style };
  const from = await db.collection<PlaceViewDoc>("place_views").findOne({ _id: `${sid}:${chainFrom}`, session_id: sid });
  if (!from) throw new CreatorError("The camera to continue from was not found", 404);
  if (from.root_place_id !== view.root_place_id) throw new CreatorError("Continue from a camera of the same place", 409);
  if (!chainShift(from, view)) throw new CreatorError("The camera to continue from cannot be lined up with this one", 409);
  const asset = from.accepted_illustration_id ? await db.collection<MeshAssetDoc>("illustration_assets").findOne({ _id: `${sid}:${from.accepted_illustration_id}`, session_id: sid }) : null;
  if (!asset) throw new CreatorError("Accept an illustration at that camera before continuing from it", 409);
  const chain_from = { view_id: from.id, illustration_id: asset.id, sha256: asset.sha256 };
  await keyframeChainSource(db, sid, chain_from, true);
  return { stage: "chain", ...style, chain_from };
}

interface ParsedIllustrationSubmit {
  id: string;
  prompt: string;
  region: boolean;
  keyframe: boolean;
  objectIds: string[] | undefined;
  strokes: ReturnType<typeof brushStrokes>;
}

function hasInvalidKeyframeFields(input: Record<string, unknown>, keyframe: boolean): boolean {
  if (input.reference_profile !== undefined || input.reference_guidance !== undefined) return true;
  if (!keyframe && (input.chain_from !== undefined || input.art !== undefined)) return true;
  if (input.chain_from !== undefined && !isSafeId(input.chain_from)) return true;
  return input.art !== undefined && (input.art !== false || input.chain_from !== undefined);
}

function validateKeyframeSubmitIntent(input: Record<string, unknown>, keyframe: boolean) {
  // `art: false` paints from words only; a chained keyframe uses the art when the world has it.
  if (isKeyframeModel(input.model) !== keyframe || hasInvalidKeyframeFields(input, keyframe)) {
    throw new CreatorError("Keyframe painting requires explicit keyframe intent", 400);
  }
  if (isMapReferenceKeyframeModel(input.model) && input.art === false) {
    throw new CreatorError("The map-landmark profile requires the owned source artwork", 400);
  }
  if (input.model === KEYFRAME_FLUX_REFERENCE_MODEL && input.chain_from !== undefined) {
    throw new CreatorError("The Flux reference profile paints the exact saved camera without a warped chain", 400);
  }
}

function parseBaseSubmitIdentity(input: Record<string, unknown>): { id: string; prompt: string } {
  if (!isSafeId(input.id) || typeof input.prompt !== "string" || input.prompt.trim().length < 3 || input.prompt.length > 1024 || input.confirmed !== true) {
    throw new CreatorError("An appearance prompt and explicit generation consent are required", 400);
  }
  return { id: input.id, prompt: input.prompt.trim() };
}

function parseRegionSubmitFields(input: Record<string, unknown>, view: PlaceViewDoc, region: boolean) {
  const objectIds = region ? selectedObjectIds(input.object_ids, view.objects) : undefined;
  const strokes = brushStrokes(input.brush_strokes, view.width, view.height);
  if (!region && strokes !== undefined) throw new CreatorError("Brush strokes require explicit masked generation intent", 400);
  const validBaseId = input.base_id === null || (typeof input.base_id === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(input.base_id));
  if (region && !validBaseId) throw new CreatorError("Invalid accepted artwork identity", 400);
  return { objectIds, strokes };
}

function parseIllustrationSubmitInput(input: Record<string, unknown>, view: PlaceViewDoc): ParsedIllustrationSubmit {
  const { id, prompt } = parseBaseSubmitIdentity(input);
  const region = input.action === "generate_region";
  const keyframe = input.action === "generate_keyframe";
  if ((input.model === ILLUSTRATION_EDIT_MODEL) !== region) {
    throw new CreatorError("Masked generation requires explicit region intent", 400);
  }
  validateKeyframeSubmitIntent(input, keyframe);
  const { objectIds, strokes } = parseRegionSubmitFields(input, view, region);
  return { id, prompt, region, keyframe, objectIds, strokes };
}

function matchesKeyframeJobInput(job: MeshJobDoc, keyframe: boolean, input: Record<string, unknown>): boolean {
  if (!!job.keyframe_input !== keyframe) return false;
  if (!keyframe) return true;
  const sameChain = job.keyframe_input?.chain_from?.view_id === input.chain_from;
  const sameArt = input.art !== false || job.keyframe_input?.art === "words";
  return sameChain && sameArt;
}

function matchesRegionJobInput(job: MeshJobDoc, parsed: ParsedIllustrationSubmit, input: Record<string, unknown>): boolean {
  if (!!job.edit_input !== parsed.region) return false;
  if (!parsed.region) return true;
  return job.edit_input?.base_id === input.base_id
    && isDeepStrictEqual(job.edit_input?.object_ids, parsed.objectIds)
    && isDeepStrictEqual(job.edit_input?.brush_strokes, parsed.strokes);
}

function matchExistingIllustrationJob(job: MeshJobDoc, viewId: string, parsed: ParsedIllustrationSubmit, input: Record<string, unknown>) {
  const baseMatches = job.view_dependency?.view_id === viewId
    && job.prompt === parsed.prompt
    && job.model === input.model
    && job.reservation === input.reservation
    && isDeepStrictEqual(job.parameters, input.parameters);
  if (!baseMatches || !matchesKeyframeJobInput(job, parsed.keyframe, input) || !matchesRegionJobInput(job, parsed, input)) {
    throw new CreatorError("Illustration request id already used", 409);
  }
  return { job: wireMesh(job) };
}

async function prepareRegionEditInput(
  db: Db,
  sid: string,
  view: PlaceViewDoc,
  dependency: ReturnType<typeof illustrationDependency>,
  input: Record<string, unknown>,
  parsed: ParsedIllustrationSubmit,
): Promise<IllustrationEditInput> {
  const base = input.base_id ? await db.collection<MeshAssetDoc>("illustration_assets").findOne({ _id: `${sid}:${input.base_id}`, session_id: sid }) : null;
  const edit: IllustrationEditInput = {
    base_id: input.base_id as string | null,
    base_sha256: base?.sha256 ?? view.files.render.sha256,
    mask_sha256: view.files.objects.sha256,
    object_ids: parsed.objectIds!,
    ...(parsed.strokes ? { brush_strokes: parsed.strokes } : {}),
  };
  await illustrationEditSource(db, sid, view, edit);
  // Validate visibility and all owned input bytes before reserving any spend.
  await prepareIllustrationInput(db, sid, dependency, edit);
  return edit;
}

function mapReferenceKeyframeFields(quote: Awaited<ReturnType<typeof checkedAssetQuote>>) {
  if (!isMapReferenceKeyframeModel(quote.model)) return {};
  const reference_guidance = quote.model === KEYFRAME_FLUX_REFERENCE_MODEL
    ? ("saved-camera-controlnet-v1" as const)
    : quote.parameters.structural_guidance === "saved-camera-guides-v1"
      ? ("saved-camera-guides-v1" as const)
      : undefined;
  return {
    reference_profile: "source-art-map-landmarks-v1" as const,
    ...(reference_guidance ? { reference_guidance } : {}),
  };
}

async function prepareKeyframeSubmitInput(
  db: Db,
  sid: string,
  view: PlaceViewDoc,
  dependency: ReturnType<typeof illustrationDependency>,
  quote: Awaited<ReturnType<typeof checkedAssetQuote>>,
  input: Record<string, unknown>,
): Promise<IllustrationKeyframeInput> {
  const request = {
    ...await keyframeRequest(db, sid, view, input.chain_from as string | undefined, input.art !== false),
    ...mapReferenceKeyframeFields(quote),
  };
  // Read and check every pinned input, and choose the gate's subject, before reserving.
  const { gate_object_id, gate_subject, reference_preparation } = await prepareKeyframeViewInput(db, sid, dependency, { ...request, gate_object_id: null });
  return { ...request, gate_object_id, gate_subject, ...(reference_preparation ? { reference_preparation } : {}) };
}

export async function submitIllustration(sid: string, viewId: string, input: Record<string, unknown>) {
  const { db, view } = await access(sid, viewId);
  const parsed = parseIllustrationSubmitInput(input, view);
  const key = `${sid}:${parsed.id}`;
  const previous = await db.collection<MeshJobDoc>("illustration_jobs").findOne({ _id: key });
  if (previous) return matchExistingIllustrationJob(previous, viewId, parsed, input);
  if (!placeScenesEnabled()) throw new CreatorError("World scenes are not enabled", 404);
  const dependency = illustrationDependency(view);
  await illustrationSource(db, sid, dependency);
  // Only the current server capability selects a reference profile. No client
  // reference/profile field can change the model's registered camera contract.
  const quote = await checkedAssetQuote(db, "illustration", input);
  if (isMapReferenceKeyframeModel(quote.model) && (view.width !== 688 || view.height !== 384)) {
    throw new CreatorError("Map-reference keyframes need a compatible 688 × 384 saved camera", 409);
  }
  const edit = parsed.region ? await prepareRegionEditInput(db, sid, view, dependency, input, parsed) : undefined;
  const keyframeInput = parsed.keyframe ? await prepareKeyframeSubmitInput(db, sid, view, dependency, quote, input) : undefined;
  return withDbTransaction(async (txDb, session) => {
    const jobs = txDb.collection<MeshJobDoc>("illustration_jobs"), options = { session };
    const old = await jobs.findOne({ _id: key }, options);
    if (old) return matchExistingIllustrationJob(old, viewId, parsed, input);
    const current = await illustrationSource(txDb, sid, dependency, session);
    if (edit) await illustrationEditSource(txDb, sid, current, edit, session);
    if (keyframeInput?.chain_from) await keyframeChainSource(txDb, sid, keyframeInput.chain_from, true, session);
    const regionCount = await txDb.collection<MeshAssetDoc>("illustration_assets").countDocuments({ session_id: sid, "view_dependency.view_id": viewId, $or: [{ region_edit: { $exists: true } }, { geometry_refresh: { $exists: true } }] }, options);
    if (await jobs.countDocuments({ session_id: sid, "view_dependency.view_id": viewId }, options) + regionCount >= 50) throw new CreatorError("This camera view already has 50 illustration requests or edits", 409);
    await fenceViewSources(txDb, current, session);
    const job = await reserveAssetJob(txDb, session, sid, "illustration", parsed.id, parsed.prompt, quote, undefined, dependency);
    if (edit) await jobs.updateOne({ _id: job._id }, { $set: { edit_input: edit } }, options);
    if (keyframeInput) await jobs.updateOne({ _id: job._id }, { $set: { keyframe_input: keyframeInput } }, options);
    return { job: wireMesh(job) };
  });
}

const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,160}$/;

function parseAcceptIllustrationInput(input: Record<string, unknown>): { id: string; previousId: string | null; reviewedSha256: unknown } {
  const validId = typeof input.id === "string" && ASSET_ID_RE.test(input.id);
  const validPrevious = input.previous_id === null || (typeof input.previous_id === "string" && ASSET_ID_RE.test(input.previous_id));
  if (input.action !== "accept" || !validId || !validPrevious) {
    throw new CreatorError("Invalid illustration action", 400);
  }
  return { id: input.id as string, previousId: input.previous_id as string | null, reviewedSha256: input.reviewed_sha256 };
}

function assertAcceptableAsset(asset: MeshAssetDoc | null, viewId: string, reviewedSha256: unknown): asserts asset is MeshAssetDoc {
  if (!asset?.view_dependency || asset.view_dependency.view_id !== viewId) {
    throw new CreatorError("Illustration does not belong to this camera view", 409);
  }
  if (asset.edit_input) {
    throw new CreatorError("Preview the protected region composite before accepting a masked model result", 409);
  }
  if (!asset.keyframe) return;
  if (!verifiedKeyframe(asset.keyframe, asset.sha256)) {
    throw new CreatorError("This keyframe needs a passing camera check and verified final image before acceptance", 409);
  }
  if (!reviewedKeyframe(asset.keyframe, asset.sha256) && reviewedSha256 !== asset.sha256) {
    throw new CreatorError("Review the final illustration content before accepting it", 409);
  }
}

async function assertAcceptanceBaseMatches(
  db: Db,
  sid: string,
  view: PlaceViewDoc,
  asset: MeshAssetDoc,
  id: string,
  previousId: string | null,
  session: Parameters<typeof checkGeometryRefreshBase>[4],
) {
  const currentAccepted = view.accepted_illustration_id ?? null;
  const changingSelection = view.accepted_illustration_id !== id;
  if (changingSelection && currentAccepted !== previousId) {
    throw new CreatorError("Accepted illustration changed. Review the saved selection.", 409);
  }
  if (asset.region_edit && changingSelection && asset.region_edit.base_id !== currentAccepted) {
    throw new CreatorError("This region edit uses older accepted artwork. Preview it again on the current base.", 409);
  }
  if (!asset.geometry_refresh) return;
  if (changingSelection && asset.geometry_refresh.previous_id !== currentAccepted) {
    throw new CreatorError("This artwork refresh uses an older destination selection", 409);
  }
  await checkGeometryRefreshBase(db, sid, view, asset.geometry_refresh, session);
}

async function acceptIllustration(sid: string, viewId: string, savedView: PlaceViewDoc, input: Record<string, unknown>) {
  const { id, previousId, reviewedSha256 } = parseAcceptIllustrationInput(input);
  // Verify bytes before the transaction. Asset records/bytes are immutable;
  // acceptance below checks the same owned identity and current scene bindings.
  await registeredPixels(await meshBytes(sid, id, "illustration"), savedView.width, savedView.height);
  return withDbTransaction(async (db, session) => {
    const options = { session };
    const asset = await db.collection<MeshAssetDoc>("illustration_assets").findOne({ _id: `${sid}:${id}`, session_id: sid }, options);
    assertAcceptableAsset(asset, viewId, reviewedSha256);
    const view = await illustrationSource(db, sid, asset.view_dependency!, session);
    await assertAcceptanceBaseMatches(db, sid, view, asset, id, previousId, session);
    await fenceViewSources(db, view, session);
    if (asset.keyframe && !reviewedKeyframe(asset.keyframe, asset.sha256)) {
      const approval = { version: 1 as const, method: "owner_review" as const, sha256: asset.sha256, reviewed_at: new Date().toISOString() };
      await db.collection<MeshAssetDoc>("illustration_assets").updateOne({ _id: asset._id }, { $set: { keyframe: { ...asset.keyframe, content_approval: approval } } }, options);
    }
    await db.collection<PlaceViewDoc>("place_views").updateOne({ _id: view._id }, { $set: { accepted_illustration_id: id } }, options);
    return { accepted_id: id };
  });
}

const GENERATE_ACTIONS = new Set(["generate", "generate_region", "generate_keyframe"]);

async function manageIllustrationJob(db: Db, sid: string, viewId: string, action: "refresh" | "cancel", id: unknown) {
  const existing = isSafeId(id)
    ? await db.collection<MeshJobDoc>("illustration_jobs").findOne({ _id: `${sid}:${id}`, "view_dependency.view_id": viewId })
    : null;
  if (!existing) throw new CreatorError("Illustration job not found", 404);
  return action === "refresh" ? refreshMesh(sid, id, "illustration") : cancelMesh(sid, id, "illustration");
}

export async function illustrationAction(sid: string, viewId: string, input: Record<string, unknown>) {
  if (typeof input.action === "string" && GENERATE_ACTIONS.has(input.action)) {
    return submitIllustration(sid, viewId, input);
  }
  const { db, view: savedView } = await access(sid, viewId);
  if (input.action === "compose") return composeIllustrationRegion(db, sid, savedView, input);
  if (input.action === "compose_refresh") return composeIllustrationRefresh(db, sid, savedView, input);
  if (input.action === "refresh" || input.action === "cancel") {
    return manageIllustrationJob(db, sid, viewId, input.action, input.id);
  }
  return acceptIllustration(sid, viewId, savedView, input);
}
