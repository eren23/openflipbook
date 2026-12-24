import { isDeepStrictEqual } from "node:util";
import sharp, { type Metadata } from "sharp";
import { getStoredBytes } from "./r2";
import type { ClientSession, Db } from "mongodb";
import { CreatorError, requireCreator } from "./creator";
import { withDbTransaction } from "./db";
import { reserveGenerationSpend } from "./generation-reservation";
import { modalAuthHeaders, modalUrl } from "./modal";
import { type PlaceViewDoc } from "./place-view-store";
import type { MeshAssetDoc } from "./mesh-docs";
import { reviewedKeyframe } from "./illustration-verification";
import { illustrationDependency } from "./illustration-input";
import { verified } from "./motion-execution";
import { isSafeId } from "./ids";
import { imageLedHash, imageLedSourceContext, imageLedUuid, parseImageLedCreate, prepareImageLedLandmarks, readImageLedImage, requireImageLedCurrent, fenceImageLedSource, imageLedRoute } from "./image-led-walk-source";
import { IMAGE_LED_WALK_PROFILE, type ImageLedFile, type ImageLedImage, type ImageLedRepair, type ImageLedSeed, type ImageLedWalkDoc, type ImageLedWalkQuote, type ImageLedWalkWire, type ImageLedStepStatus } from "./image-led-walk";
import { imageLedRouteIntent } from "./image-led-route-intent";
import { IMAGE_LED_STILL_PROFILES, imageLedStillProfile, validateImageLedStillInputs } from "./image-led-walk-profiles";
import { imageLedBytesHash, IMAGE_LED_IMAGE_LIMIT } from "./image-led-walk-source";
import { imageLedPlayback } from "./image-led-walk-playback";
import { copyFirstParameters, IMAGE_LED_DEPTH_MODEL } from "./image-led-copy-first";

export const IMAGE_LED_MODEL = "fal-ai/nano-banana-pro/edit";
export const IMAGE_LED_VIDEO_MODEL = "minimax/h3-max/image-to-video";
export const IMAGE_LED_PARAMETERS = IMAGE_LED_STILL_PROFILES[IMAGE_LED_MODEL].parameters;
export const IMAGE_LED_VIDEO_PARAMETERS = { duration: 3, resolution: "768P", prompt_expansion_mode: "disabled", enable_safety_checker: true, sync_mode: false, prompt_version: "image-led-walk-video-v4" };
export interface ImageLedStepDoc { _id: string; id: string; session_id: string; walk_id: string; kind: "still" | "video"; index: number; status: ImageLedStepStatus; request_sha256: string; quote: ImageLedWalkQuote; input_sha256: string; ledger_ids: string[]; created_at: Date; updated_at: Date; provider_request_id?: string; provider_input_sha256?: string; provider_result?: Record<string, unknown>; submission_started_at?: Date; submission_deadline?: Date; work_token?: string; work_until?: Date; next_check?: Date; original?: ImageLedImage | ImageLedFile; error?: string; reservation_released?: boolean }
function fail(message: string, status = 409): never { throw new CreatorError(message, status); }
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const hasOnlyKeys = (v: Record<string, unknown>, allowed: readonly string[]) => Object.keys(v).every(k => allowed.includes(k));
export class ImageLedBackendError extends Error { constructor(public status: number, public receipt: Record<string, unknown>) { super("Image-led backend acknowledgement unavailable"); } }

async function readBoundedResponseJson(response: Response): Promise<Record<string, unknown>> {
  if (!response.body) throw new ImageLedBackendError(response.status, {});
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > 100_000) { await reader.cancel(); throw new Error("Image-led acknowledgement exceeds limit"); }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new ImageLedBackendError(response.status, {}); }
  if (!object(value)) throw new ImageLedBackendError(response.status, {});
  return value;
}

/** One fetch, no submission retry; errors retain a bounded known request receipt. */
export async function imageLedBackend(path: string, body?: unknown): Promise<Record<string, unknown>> {
  if (!process.env.MODAL_API_URL) fail("Image-led backend is unavailable", 503);
  const response = await fetch(modalUrl(process.env.MODAL_API_URL, `/image-led-walk/${path}`), {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...modalAuthHeaders() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(body === undefined ? 90_000 : 120_000),
  });
  const value = await readBoundedResponseJson(response);
  if (!response.ok) throw new ImageLedBackendError(response.status, value);
  return value;
}

type ImageLedCapabilityKind = "still" | "video" | "copy_first";

const CAPABILITY_PATHS: Record<ImageLedCapabilityKind, string> = {
  still: "capabilities",
  video: "video/capabilities",
  copy_first: "copy-first/capabilities",
};

const CAPABILITY_BOUNDS: Record<ImageLedCapabilityKind, { min: number; max: number }> = {
  still: { min: 0.15, max: 2.5 },
  video: { min: 0.24, max: 2.5 },
  copy_first: { min: 0.01, max: 0.15 },
};

const CAPABILITY_WORKERS: Record<ImageLedCapabilityKind, { flag: string; lane: string }> = {
  still: { flag: "image_led_walk_v4_canvas_v1", lane: "mesh" },
  video: { flag: "image_led_walk_video_v4", lane: "motion" },
  copy_first: { flag: "image_led_walk_copy_first_v1", lane: "mesh" },
};

function selectCapabilityProfile(kind: ImageLedCapabilityKind, value: Record<string, unknown>): { model: string; parameters: Record<string, unknown> } {
  if (kind === "still") {
    try { return imageLedStillProfile(value.model, value.parameters); } catch { fail("Image-led model or current price is unavailable", 503); }
  }
  if (kind === "copy_first") {
    try { return { model: IMAGE_LED_DEPTH_MODEL, parameters: { ...copyFirstParameters(value.parameters) } }; } catch { fail("Copy-first stills are unavailable", 503); }
  }
  return { model: IMAGE_LED_VIDEO_MODEL, parameters: IMAGE_LED_VIDEO_PARAMETERS as Record<string, unknown> };
}

function assertCapabilityQuote(kind: ImageLedCapabilityKind, value: Record<string, unknown>, model: string, parameters: Record<string, unknown>): number {
  const reservation = value.reservation;
  const bounds = CAPABILITY_BOUNDS[kind];
  const validPrice = typeof reservation === "number" && Number.isFinite(reservation) && reservation >= bounds.min && reservation <= bounds.max;
  if (value.enabled !== true || value.profile !== IMAGE_LED_WALK_PROFILE || value.model !== model || !isDeepStrictEqual(value.parameters, parameters) || !validPrice) {
    fail("Image-led model or current price is unavailable", 503);
  }
  return reservation;
}

/** "copy_first" is a still made by a depth warp of the approved prior (one depth request, no painting). */
export async function imageLedCapabilities(db: Db, kind: ImageLedCapabilityKind, session?: ClientSession) {
  const value = await imageLedBackend(CAPABILITY_PATHS[kind]);
  const { model, parameters } = selectCapabilityProfile(kind, value);
  const reservation = assertCapabilityQuote(kind, value, model, parameters);
  if (kind === "video" && process.env.PATH_VIDEO_ENABLED !== "1") fail("Image-led walk videos are disabled", 503);
  const fresh = { kind: "place-layout", last_seen: { $gt: new Date(Date.now() - 30_000) } };
  const { flag, lane } = CAPABILITY_WORKERS[kind];
  const options = session ? { session } : {};
  const workers = db.collection("generation_workers");
  if (await workers.findOne({ ...fresh, [lane]: true, [flag]: { $ne: true } }, options) || !await workers.findOne({ ...fresh, [flag]: true }, options)) {
    fail("Compatible image-led worker unavailable", 503);
  }
  return { model, parameters, reservation };
}

function hasValidSeedView(view: PlaceViewDoc | null, assetId: string): view is PlaceViewDoc {
  return !!view && !view.walk_checkpoint && view.accepted_illustration_id === assetId;
}

function hasValidSeedAsset(
  view: PlaceViewDoc,
  asset: MeshAssetDoc | null,
  input: Pick<ImageLedSeed, "view_id" | "asset_id" | "sha256">,
  sourceSha: string,
): asset is MeshAssetDoc {
  if (!asset || asset.sha256 !== input.sha256) return false;
  if (!isDeepStrictEqual(asset.view_dependency, illustrationDependency(view))) return false;
  return reviewedKeyframe(asset.keyframe, asset.sha256) && asset.keyframe?.reference_preparation?.source_sha256 === sourceSha;
}

function assertValidSeedSource(
  view: PlaceViewDoc | null,
  asset: MeshAssetDoc | null,
  input: Pick<ImageLedSeed, "view_id" | "asset_id" | "sha256">,
  sourceSha: string,
): asserts asset is MeshAssetDoc {
  if (!hasValidSeedView(view, input.asset_id) || !hasValidSeedAsset(view, asset, input, sourceSha)) {
    fail("Choose a currently selected, reviewed artwork of this exact source map", 409);
  }
}

export async function imageLedSeed(db: Db, sid: string, input: Pick<ImageLedSeed, "view_id" | "asset_id" | "sha256">, sourceSha: string, session?: ClientSession) {
  const options = session ? { session } : {};
  const view = await db.collection<PlaceViewDoc>("place_views").findOne({ _id: `${sid}:${input.view_id}`, session_id: sid }, options);
  const asset = await db.collection<MeshAssetDoc>("illustration_assets").findOne({ _id: `${sid}:${input.asset_id}`, session_id: sid }, options);
  assertValidSeedSource(view, asset, input, sourceSha);
  const read = await readImageLedImage(asset.key, { sha256: asset.sha256, bytes: asset.bytes });
  if (asset.keyframe!.final_image?.width !== read.image.width || asset.keyframe!.final_image.height !== read.image.height) {
    fail("Reviewed starting image dimensions changed");
  }
  const seed: ImageLedSeed = { view_id: view!.id, asset_id: asset.id, sha256: asset.sha256, review_sha256: imageLedHash(asset.keyframe!.content_approval), image: read.image };
  if (session) {
    const viewFence = await db.collection<PlaceViewDoc>("place_views").updateOne({ _id: view!._id, accepted_illustration_id: asset.id }, { $inc: { source_use_fence: 1 } }, options);
    if (!viewFence.matchedCount) fail("Reviewed artwork selection changed");
    await db.collection<MeshAssetDoc>("illustration_assets").updateOne({ _id: asset._id, sha256: asset.sha256 }, { $inc: { image_led_fence: 1 } }, options);
  }
  return seed;
}

const isFrameApproved = (f: ImageLedWalkDoc["frames"][number] | undefined) =>
  !!f?.image && f.status === "ready" && f.review.sha256 === f.image.sha256 && f.review.identity === "approved" && f.review.route === "approved";

const isLegApproved = (l: ImageLedWalkDoc["legs"][number]) =>
  !!l.video && l.status === "ready" && l.review.temporal === "approved" && l.review.sha256 === l.video.sha256;

function assertStepSequenceEligible(walk: ImageLedWalkDoc, kind: "still" | "video", index: number) {
  if (kind === "still") {
    if (walk.frames.slice(0, index).some(f => !isFrameApproved(f)) || walk.frames.slice(index + 1).some(f => f.status !== "empty")) {
      fail("Review each preceding artwork before continuing the route");
    }
    return;
  }
  if (walk.frames.some(f => !isFrameApproved(f))) fail("Review identity and route placement for every artwork before creating clips");
  if (walk.legs.slice(0, index).some(l => !isLegApproved(l)) || walk.legs.slice(index + 1).some(l => l.status !== "empty")) {
    fail("Review each earlier clip before continuing; segments cannot be skipped");
  }
}

export function imageLedEligible(walk: ImageLedWalkDoc, kind: "still" | "video", index: number) {
  if (walk.status === "archived" || walk.archive_provenance) fail("Imported image-led walks are preserved for review and playback only");
  const slots = kind === "still" ? walk.frames : walk.legs;
  if (!Number.isInteger(index) || index < 0 || index >= slots.length) fail("Checkpoint is unavailable", 400);
  const slot = slots[index]!;
  if (slot.job_id || slot.status !== "empty") fail("This checkpoint already has a request; check its saved receipt instead");
  if ([...walk.frames, ...walk.legs].some(s => !["empty", "ready"].includes(s.status))) fail("Resolve the existing submission before generating another step");
  assertStepSequenceEligible(walk, kind, index);
}

function isValidRepairKey(key: unknown, sid: string): key is string {
  return typeof key === "string" && key.startsWith(`${sid}/image-led/`) && !key.includes("..");
}

function isValidRepairGeometry(bytes: unknown, width: unknown, height: unknown): boolean {
  if (![bytes, width, height].every(n => Number.isInteger(n) && Number(n) > 0)) return false;
  return Number(bytes) <= IMAGE_LED_IMAGE_LIMIT && Math.min(Number(width), Number(height)) >= 32 && Math.max(Number(width), Number(height)) <= 4096;
}

function repairDescriptor(value: unknown, sid: string): ImageLedImage {
  const validShape = object(value) && hasOnlyKeys(value, ["key", "sha256", "bytes", "width", "height", "content_type"]);
  const validMeta = validShape && isValidRepairKey(value.key, sid) && typeof value.sha256 === "string" && /^[a-f0-9]{64}$/.test(value.sha256);
  const validFormat = validMeta && ["image/png", "image/jpeg"].includes(String(value.content_type)) && isValidRepairGeometry(value.bytes, value.width, value.height);
  if (!validFormat) fail("Repair images must be exact owned image-led PNG/JPEG files", 400);
  return {
    key: value.key as string,
    sha256: value.sha256 as string,
    bytes: Number(value.bytes),
    width: Number(value.width),
    height: Number(value.height),
    content_type: value.content_type as "image/png" | "image/jpeg",
  };
}

function maskMatchesTarget(image: ImageLedImage, mask: ImageLedImage | undefined): boolean {
  if (!mask) return true;
  return mask.content_type === "image/png" && mask.width === image.width && mask.height === image.height;
}

export function parseImageLedRepair(value: unknown, walk: ImageLedWalkDoc, index: number): ImageLedRepair | undefined {
  if (value === undefined) return undefined;
  const validHeader = object(value) && hasOnlyKeys(value, ["checkpoint_index", "source_sha256", "target_sha256", "image", "mask"]);
  if (!validHeader || value.checkpoint_index !== index || value.source_sha256 !== walk.source.image.sha256) {
    fail("Repair provenance changed from the source or checkpoint", 409);
  }
  const image = repairDescriptor(value.image, walk.session_id);
  const mask = value.mask === undefined ? undefined : repairDescriptor(value.mask, walk.session_id);
  if (value.target_sha256 !== image.sha256 || !maskMatchesTarget(image, mask)) {
    fail("Repair target hash or mask dimensions changed", 409);
  }
  return { checkpoint_index: index, source_sha256: walk.source.image.sha256, target_sha256: image.sha256, image, ...(mask ? { mask } : {}) };
}

function isUprightMaskPng(info: Metadata, mask: ImageLedImage): boolean {
  return info.format === "png" && info.width === mask.width && info.height === mask.height && (info.pages ?? 1) === 1 && (info.orientation ?? 1) === 1;
}

async function repairMaskDescriptor(mask: ImageLedImage) {
  const stored = await getStoredBytes(mask.key, AbortSignal.timeout(30_000));
  if (!stored || stored.bytes.length !== mask.bytes || imageLedBytesHash(stored.bytes) !== mask.sha256) fail("Saved repair mask bytes changed", 409);
  const decoder = sharp(stored.bytes, { limitInputPixels: 16 * 1024 * 1024, failOn: "warning" });
  const info = await decoder.metadata();
  if (!isUprightMaskPng(info, mask)) fail("Repair mask must be one upright PNG matching its exact target", 409);
  await decoder.stats();
  const { key: _key, content_type: _mime, ...fields } = mask;
  return { ...fields, url: `data:image/png;base64,${stored.bytes.toString("base64")}` };
}

async function readVerifiedImageDescriptor(image: ImageLedImage) {
  const read = await readImageLedImage(image.key, image);
  if (read.image.width !== image.width || read.image.height !== image.height || read.image.content_type !== image.content_type) {
    fail("Saved image dimensions or format changed");
  }
  const { key: _key, content_type: _mime, ...fields } = image;
  return { ...fields, url: read.url };
}

function hasValidPriorRawPng(prev: ImageLedWalkDoc["frames"][number] | undefined): boolean {
  if (!prev?.raw || prev.raw.content_type !== "image/png") return false;
  return prev.raw.sha256 === prev.image?.sha256 || prev.derivative?.source_sha256 === prev.raw.sha256;
}

function validateCopyFirstPreconditions(walk: ImageLedWalkDoc, index: number, repair: ImageLedRepair | undefined) {
  if (!index || repair) fail("Copy-first needs an approved previous view and no repair", 400);
  if (!hasValidPriorRawPng(walk.frames[index - 1])) fail("The previous view has no original PNG to copy");
}

async function assertRepairReceipt(db: Db, walk: ImageLedWalkDoc, index: number, repair: ImageLedRepair | undefined) {
  if (!repair) return;
  const receipt = await db.collection<ImageLedStepDoc>("image_led_walk_steps").findOne({
    session_id: walk.session_id,
    kind: "still",
    index,
    "original.key": repair.image.key,
    "original.sha256": repair.target_sha256,
    "original.bytes": repair.image.bytes,
    "quote.source_sha256": walk.source.image.sha256,
    "quote.binding_sha256": walk.source.binding_sha256,
    "quote.route_sha256": walk.route.sha256,
  });
  if (!receipt) fail("Repair target lacks a saved receipt for this exact source, route and checkpoint", 409);
}

async function buildCopyFirstRequestBody(
  walk: ImageLedWalkDoc,
  index: number,
  cap: Awaited<ReturnType<typeof imageLedCapabilities>>,
  routeIntent: ReturnType<typeof imageLedRouteIntent>,
) {
  // The turn comes from the drawn route in the map image: an estimate, never ground yaw.
  const raw = walk.frames[index - 1]!.raw!;
  const yaw = routeIntent.checkpoints[index]!.turn_from_previous_degrees;
  const max = Number(cap.parameters.max_turn_degrees);
  if (Math.abs(yaw) > max) {
    fail(`This step turns ${Math.abs(yaw).toFixed(1)}° on the map image; a copied view allows ${max}°. Quote a generated painting for it.`);
  }
  const copy_first = { prior_raw_sha256: raw.sha256, yaw_degrees: yaw };
  const body = { profile: IMAGE_LED_WALK_PROFILE, ...cap, prior: await readVerifiedImageDescriptor(raw) };
  return { body, copy_first };
}

async function buildStillRequestBody(
  walk: ImageLedWalkDoc,
  index: number,
  cap: Awaited<ReturnType<typeof imageLedCapabilities>>,
  context: Awaited<ReturnType<typeof requireImageLedCurrent>>,
  source: Awaited<ReturnType<typeof readVerifiedImageDescriptor>>,
  route: Record<string, unknown>,
  routeIntent: ReturnType<typeof imageLedRouteIntent>,
  parent: ImageLedImage | undefined,
  repair: ImageLedRepair | undefined,
): Promise<Record<string, unknown>> {
  const landmarks = await Promise.all(walk.landmarks.map(async l => ({
    id: l.id, label: l.label, visual: l.visual, source_rectangle: l.source_rectangle, image: await readVerifiedImageDescriptor(l.image),
  })));
  const prior = parent ? { checkpoint_index: index ? index - 1 : 0, reviewed_sha256: parent.sha256, image: await readVerifiedImageDescriptor(parent) } : undefined;
  const repairPayload = repair ? {
    ...repair,
    image: await readVerifiedImageDescriptor(repair.image),
    ...(repair.mask ? { mask: await repairMaskDescriptor(repair.mask) } : {}),
  } : undefined;
  return {
    profile: IMAGE_LED_WALK_PROFILE, ...cap, prompt: walk.prompt, source_projection: context.source.source_projection,
    source, landmarks, route, route_intent: routeIntent,
    ...(prior ? { prior } : {}),
    ...(repairPayload ? { repair: repairPayload } : {}),
  };
}

async function buildVideoRequestBody(
  walk: ImageLedWalkDoc,
  index: number,
  cap: Awaited<ReturnType<typeof imageLedCapabilities>>,
  route: Record<string, unknown>,
  routeIntent: ReturnType<typeof imageLedRouteIntent>,
): Promise<Record<string, unknown>> {
  const a = walk.frames[index]!.image!;
  const b = walk.frames[index + 1]!.image!;
  if (a.width !== b.width || a.height !== b.height || a.bytes > 4 * 1024 * 1024 || b.bytes > 4 * 1024 * 1024 || a.sha256 === b.sha256) {
    fail("Reviewed clip endpoints need distinct bounded images with the same dimensions");
  }
  return {
    profile: IMAGE_LED_WALK_PROFILE, ...cap, prompt: walk.prompt, source_sha256: walk.source.image.sha256,
    route, route_intent: routeIntent,
    landmarks: walk.landmarks.map(({ id, label, visual }) => ({ id, label, visual })),
    start: await readVerifiedImageDescriptor(a),
    end: await readVerifiedImageDescriptor(b),
  };
}

function validateStepStillInputs(
  walk: ImageLedWalkDoc,
  kind: "still" | "video",
  index: number,
  cap: Awaited<ReturnType<typeof imageLedCapabilities>>,
  parent: ImageLedImage | undefined,
  repair: ImageLedRepair | undefined,
  copy: boolean,
) {
  if (copy) {
    validateCopyFirstPreconditions(walk, index, repair);
    return;
  }
  if (kind !== "still") return;
  const images = [
    ...(repair ? [repair.image] : []),
    ...(parent ? [parent] : []),
    walk.source.image,
    ...walk.landmarks.map(l => l.image),
  ];
  validateImageLedStillInputs(cap.model, cap.parameters, images, repair);
}

async function buildStepPayload(
  walk: ImageLedWalkDoc,
  kind: "still" | "video",
  index: number,
  cap: Awaited<ReturnType<typeof imageLedCapabilities>>,
  copy: boolean,
  context: Awaited<ReturnType<typeof requireImageLedCurrent>>,
  source: Awaited<ReturnType<typeof readVerifiedImageDescriptor>>,
  route: Record<string, unknown>,
  routeIntent: ReturnType<typeof imageLedRouteIntent>,
  parent: ImageLedImage | undefined,
  repair: ImageLedRepair | undefined,
): Promise<{ body: Record<string, unknown>; copy_first?: { prior_raw_sha256: string; yaw_degrees: number } }> {
  if (copy) return buildCopyFirstRequestBody(walk, index, cap, routeIntent);
  if (kind === "still") {
    return { body: await buildStillRequestBody(walk, index, cap, context, source, route, routeIntent, parent, repair) };
  }
  return { body: await buildVideoRequestBody(walk, index, cap, route, routeIntent) };
}

function buildStepFingerprint(
  walk: ImageLedWalkDoc,
  kind: "still" | "video",
  index: number,
  cap: Awaited<ReturnType<typeof imageLedCapabilities>>,
  routeIntent: ReturnType<typeof imageLedRouteIntent>,
  repair: ImageLedRepair | undefined,
  playback: ReturnType<typeof imageLedPlayback> | undefined,
  copyFirst: { prior_raw_sha256: string; yaw_degrees: number } | undefined,
) {
  return {
    source: walk.source, landmarks: walk.landmarks, route: walk.route, route_intent: routeIntent, prompt: walk.prompt,
    seed: walk.seed ?? null, kind, index, parent: index > 0 ? walk.frames[index - 1] : null,
    ...(kind === "video" ? { frames: walk.frames, prior_legs: walk.legs.slice(0, index) } : {}),
    model: cap.model, parameters: cap.parameters, reservation: cap.reservation,
    ...(repair ? { repair } : {}), ...(playback ? { playback } : {}), ...(copyFirst ? { copy_first: copyFirst } : {}),
  };
}

async function assertWalkSeedCurrent(db: Db, walk: ImageLedWalkDoc) {
  if (!walk.seed) return;
  const freshSeed = await imageLedSeed(db, walk.session_id, walk.seed, walk.source.image.sha256);
  if (imageLedHash(freshSeed) !== imageLedHash(walk.seed)) fail("Starting artwork changed");
}

export async function imageLedInputs(db: Db, walk: ImageLedWalkDoc, kind: "still" | "video", index: number, cap: Awaited<ReturnType<typeof imageLedCapabilities>>, repairInput?: ImageLedRepair) {
  const repair = parseImageLedRepair(repairInput, walk, index);
  if (repair && kind !== "still") fail("Video requests do not support repair inputs", 400);
  const parent = index > 0 ? walk.frames[index - 1]?.image : walk.seed?.image;
  const copy = kind === "still" && cap.model === IMAGE_LED_DEPTH_MODEL;
  validateStepStillInputs(walk, kind, index, cap, parent, repair, copy);
  imageLedEligible(walk, kind, index);
  const context = await requireImageLedCurrent(db, walk);
  await assertRepairReceipt(db, walk, index, repair);
  await assertWalkSeedCurrent(db, walk);
  const source = await readVerifiedImageDescriptor(walk.source.image);
  const route = { frame: walk.route.frame, points: walk.route.points, checkpoint_index: index, map_sha256: walk.source.image.sha256 };
  const route_intent = imageLedRouteIntent({ source: walk.source.image, points: walk.route.points, landmarks: walk.landmarks, checkpointIndex: index });
  const { body, copy_first } = await buildStepPayload(walk, kind, index, cap, copy, context, source, route, route_intent, parent, repair);
  const playback = kind === "still" ? imageLedPlayback(walk) : undefined;
  const fingerprint = buildStepFingerprint(walk, kind, index, cap, route_intent, repair, playback, copy_first);
  return { body, sha256: imageLedHash(fingerprint), ...(playback ? { playback } : {}), ...(copy_first ? { copy_first } : {}) };
}
export function imageLedWire(walk: ImageLedWalkDoc): ImageLedWalkWire {
  const base = `/api/world/${encodeURIComponent(walk.session_id)}/image-led-walks/${encodeURIComponent(walk.id)}/files`, image = ({ key: _key, ...v }: ImageLedImage) => v;
  const { _id, source, landmarks, frames, legs, seed, created_at, updated_at, ...rest } = walk;
  return { ...rest, created_at: created_at.toISOString(), updated_at: updated_at.toISOString(), source: { node_id: source.node_id, map_frame: source.map_frame, source_projection: source.source_projection, binding_sha256: source.binding_sha256, image: image(source.image), image_url: `${base}/source` }, landmarks: landmarks.map((l, i) => ({ ...l, image: image(l.image), image_url: `${base}/landmark-${i}` })), frames: frames.map(f => ({ ...f, ...(f.raw ? { raw: image(f.raw), raw_url: `${base}/raw-${f.index}` } : {}), ...(f.image ? { image: image(f.image), image_url: `${base}/frame-${f.index}` } : {}) })), legs: legs.map(l => { const { original, video, ...value } = l; return { ...value, ...(original ? { original: (({ key: _key, ...v }) => v)(original) } : {}), ...(video ? { video: (({ key: _key, ...v }) => v)(video), video_url: `${base}/video-${l.index}` } : {}) }; }), ...(seed ? { seed: { ...seed, image: image(seed.image) } } : {}) };
}
async function ownedWalk(db: Db, sid: string, id: string) { if (!isSafeId(id)) fail("Invalid walk id", 400); const walk = await db.collection<ImageLedWalkDoc>("image_led_walks").findOne({ _id: `${sid}:${id}`, session_id: sid }); if (!walk) fail("Image-led walk not found", 404); return walk; }
export async function imageLedLibrary(sid: string, sourceNode?: string) {
  const db = await requireCreator(sid), walks = await db.collection<ImageLedWalkDoc>("image_led_walks").find({ session_id: sid, ...(sourceNode ? { "source.node_id": sourceNode } : {}) }).sort({ created_at: -1 }).limit(30).toArray();
  if (!sourceNode) return { walks: walks.map(imageLedWire) };
  const value = await imageLedSourceContext(db, sid, sourceNode), seeds = [];
  const views = await db.collection<PlaceViewDoc>("place_views").find({ session_id: sid, accepted_illustration_id: { $exists: true }, walk_checkpoint: { $ne: true } }).limit(100).toArray();
  for (const view of views) { try { const asset = await db.collection<MeshAssetDoc>("illustration_assets").findOne({ _id: `${sid}:${view.accepted_illustration_id}`, session_id: sid }); if (!asset) continue; const seed = await imageLedSeed(db, sid, { view_id: view.id, asset_id: asset.id, sha256: asset.sha256 }, value.source.image.sha256); seeds.push({ view_id: seed.view_id, asset_id: seed.asset_id, sha256: seed.sha256, label: view.label || `Reviewed artwork ${view.id}`, image_url: `/api/world/${sid}/illustrations/${asset.id}` }); } catch { /* Historical/unselected artwork is not a starting seed. */ } }
  const { key: _key, ...image } = value.source.image;
  return { walks: walks.map(imageLedWire), source: { node_id: sourceNode, map_frame: value.source.map_frame, image, image_url: `/api/world/${sid}/image-led-walks/source/${sourceNode}`, landmarks: value.recipes.map(r => ({ id: r.id, entity_id: r.entity_id, label: r.label, visual: r.visual, crop_available: !!r.source_rectangle, ...(r.source_rectangle ? { source_rectangle: r.source_rectangle } : {}) })), seeds } };
}
export async function createImageLedWalk(sid: string, input: Record<string, unknown>) {
  const db = await requireCreator(sid), body = parseImageLedCreate(input), requestHash = imageLedHash(body), key = `${sid}:${body.id}`, col = db.collection<ImageLedWalkDoc>("image_led_walks"), old = await col.findOne({ _id: key, session_id: sid });
  const same = (walk: ImageLedWalkDoc) => { if (walk.request_sha256 !== requestHash) fail("Walk request id already belongs to another source or route"); return { walk: imageLedWire(walk) }; }; if (old) return same(old);
  const context = await imageLedSourceContext(db, sid, body.source_node_id, body.landmark_ids, body.landmark_crops); if (!isDeepStrictEqual(context.source.map_frame, body.map_frame)) fail("Source map frame changed; reopen this artwork");
  const landmarks = await prepareImageLedLandmarks(sid, context), seed = body.seed ? await imageLedSeed(db, sid, body.seed, context.source.image.sha256) : undefined, now = new Date();
  const walk: ImageLedWalkDoc = { _id: key, id: body.id, session_id: sid, profile: IMAGE_LED_WALK_PROFILE, created_at: now, updated_at: now, request_sha256: requestHash, status: "draft", source: context.source, landmarks, route: imageLedRoute(body.points, context.source.image.sha256), prompt: body.prompt?.trim() || "Continue through this original illustrated world at street level, preserving its recognizable architecture and atmosphere.", ...(seed ? { seed } : {}), frames: body.points.map((_, index) => ({ index, status: index === 0 && seed ? "ready" : "empty", ...(index === 0 && seed ? { raw: seed.image, image: seed.image } : {}), review: { identity: "pending", route: "pending", spatial: "unmeasured", ...(index === 0 && seed ? { sha256: seed.sha256 } : {}) } })), legs: body.points.slice(1).map((_, index) => ({ index, from: index, to: index + 1, status: "empty", review: { temporal: "pending" } })), revision: 1 };
  return withDbTransaction(async (tx, session) => { const collection = tx.collection<ImageLedWalkDoc>("image_led_walks"), old = await collection.findOne({ _id: key }, { session }); if (old) return same(old); if (await collection.countDocuments({ session_id: sid }, { session }) >= 30) fail("This world already has 30 image-led routes"); await fenceImageLedSource(tx, session, walk); if (seed) await imageLedSeed(tx, sid, seed, walk.source.image.sha256, session); await collection.insertOne(walk, { session }); return { walk: imageLedWire(walk) }; });
}
export async function imageLedQuote(db: Db, walk: ImageLedWalkDoc, kind: "still" | "video", index: number, repairInput?: ImageLedRepair, mode?: "copy_first") {
  const repair = parseImageLedRepair(repairInput, walk, index);
  if (mode && kind !== "still") fail("Only artwork steps can be copied", 400);
  const cap = await imageLedCapabilities(db, mode ?? kind), inputs = await imageLedInputs(db, walk, kind, index, cap, repair), quote = { version: 1 as const, profile: IMAGE_LED_WALK_PROFILE, kind, index, ...cap, retry_allowance: 0 as const, source_sha256: walk.source.image.sha256, binding_sha256: walk.source.binding_sha256, route_sha256: walk.route.sha256, inputs_sha256: inputs.sha256, spatial_validation: "unmeasured" as const, ...(repair ? { repair } : {}) };
  const prepared = { ...quote, ...(inputs.playback ? { playback: inputs.playback } : {}), ...(inputs.copy_first ? { copy_first: inputs.copy_first } : {}) };
  return { ...prepared, quote_sha256: imageLedHash(prepared) };
}
export async function imageLedDetail(sid: string, id: string, kind?: string, index?: number, mode?: string) {
  const db = await requireCreator(sid), walk = await ownedWalk(db, sid, id); let quote: ImageLedWalkQuote | null = null, reason: string | undefined;
  if (kind !== undefined) { if (!["still", "video"].includes(kind) || !Number.isInteger(index) || ![undefined, "copy_first"].includes(mode)) fail("Invalid quote checkpoint", 400); try { quote = await imageLedQuote(db, walk, kind as "still" | "video", index!, undefined, mode as "copy_first" | undefined); } catch (error) { reason = error instanceof CreatorError ? error.message : "Image-led quote unavailable"; } }
  return { walk: imageLedWire(walk), quote, ...(reason ? { reason } : {}) };
}

async function quoteImageLedAction(db: Db, walk: ImageLedWalkDoc, input: Record<string, unknown>) {
  const valid = hasOnlyKeys(input, ["action", "kind", "index", "repair", "mode"])
    && ["still", "video"].includes(String(input.kind))
    && Number.isInteger(input.index)
    && [undefined, "copy_first"].includes(input.mode as string | undefined);
  if (!valid) fail("Invalid quote checkpoint", 400);
  const index = input.index as number;
  const repair = parseImageLedRepair(input.repair, walk, index);
  const quote = await imageLedQuote(db, walk, input.kind as "still" | "video", index, repair, input.mode as "copy_first" | undefined);
  return { walk: imageLedWire(walk), quote };
}

function parseScheduleActionInput(input: Record<string, unknown>) {
  const valid = input.action === "schedule"
    && hasOnlyKeys(input, ["action", "id", "kind", "index", "quote", "confirmed"])
    && imageLedUuid(input.id)
    && input.confirmed === true
    && ["still", "video"].includes(String(input.kind))
    && Number.isInteger(input.index);
  if (!valid) fail("Explicit current quote consent is required", 400);
  return { stepId: input.id as string, kind: input.kind as "still" | "video", index: input.index as number };
}

const STEP_SPEND_CONFIG = {
  still: { kind: "illustration" as const, envKey: "ILLUSTRATION_DAILY_CAP_USD", defaultCap: "4", slot: "frames" as const },
  video: { kind: "motion" as const, envKey: "MOTION_DAILY_CAP_USD", defaultCap: "3", slot: "legs" as const },
};

async function scheduleImageLedStep(
  db: Db,
  sid: string,
  id: string,
  walk: ImageLedWalkDoc,
  input: Record<string, unknown>,
) {
  const { stepId, kind, index } = parseScheduleActionInput(input);
  const key = `${sid}:${stepId}`;
  const requestHash = imageLedHash(input);
  const old = await db.collection<ImageLedStepDoc>("image_led_walk_steps").findOne({ _id: key });
  if (old) {
    if (old.walk_id !== id || old.request_sha256 !== requestHash) fail("Step request id already belongs to another action");
    return { walk: imageLedWire(await ownedWalk(db, sid, id)) };
  }
  const repair = object(input.quote) ? parseImageLedRepair(input.quote.repair, walk, index) : undefined;
  const mode = object(input.quote) && input.quote.copy_first ? "copy_first" : undefined;
  const quote = await imageLedQuote(db, walk, kind, index, repair, mode);
  if (!isDeepStrictEqual(input.quote, quote)) fail("Artwork, review or price changed; review the current quote");
  return withDbTransaction(async (tx, session) => {
    const jobs = tx.collection<ImageLedStepDoc>("image_led_walk_steps"), options = { session };
    const existing = await jobs.findOne({ _id: key }, options);
    if (existing) {
      if (existing.walk_id !== id || existing.request_sha256 !== requestHash) fail("Step request id already belongs to another action");
      return { walk: imageLedWire((await tx.collection<ImageLedWalkDoc>("image_led_walks").findOne({ _id: walk._id }, options))!) };
    }
    const current = await tx.collection<ImageLedWalkDoc>("image_led_walks").findOne({ _id: walk._id, revision: walk.revision }, options);
    if (!current) fail("Walk review changed before scheduling");
    imageLedEligible(current, kind, index);
    await fenceImageLedSource(tx, session, current);
    if (current.seed) await imageLedSeed(tx, sid, current.seed, current.source.image.sha256, session);
    const spend = STEP_SPEND_CONFIG[kind];
    const now = new Date();
    const ledger_ids = await reserveGenerationSpend(tx, session, sid, spend.kind, quote.reservation, spend.envKey, now, spend.defaultCap);
    await jobs.insertOne({ _id: key, id: stepId, session_id: sid, walk_id: id, kind, index, status: "scheduled", request_sha256: requestHash, quote, input_sha256: quote.inputs_sha256, ledger_ids, created_at: now, updated_at: now }, options);
    await tx.collection<ImageLedWalkDoc>("image_led_walks").updateOne({ _id: current._id, revision: current.revision }, { $set: { [`${spend.slot}.${index}.status`]: "scheduled", [`${spend.slot}.${index}.job_id`]: stepId, status: "active", updated_at: now }, $inc: { revision: 1 } }, options);
    const updatedSlots = (kind === "still" ? current.frames : current.legs).map((s, i) => i === index ? { ...s, status: "scheduled", job_id: stepId } : s);
    return { walk: imageLedWire({ ...current, [spend.slot]: updatedSlots, status: "active", updated_at: now, revision: current.revision + 1 } as ImageLedWalkDoc) };
  });
}

export async function imageLedAction(sid: string, id: string, input: Record<string, unknown>) {
  const db = await requireCreator(sid), walk = await ownedWalk(db, sid, id);
  if (input.action === "fork") return forkImageLedWalk(db, walk, input);
  if (input.action === "quote") return quoteImageLedAction(db, walk, input);
  if (input.action === "review") return reviewImageLedWalk(db, walk, input);
  return scheduleImageLedStep(db, sid, id, walk, input);
}

function parseForkInput(input: Record<string, unknown>, walk: ImageLedWalkDoc) {
  const validKeys = hasOnlyKeys(input, ["action", "id", "index", "revision"]);
  const validId = imageLedUuid(input.id) && input.id !== walk.id;
  const validIndex = Number.isInteger(input.index) && Number(input.index) >= 0 && Number(input.index) < walk.frames.length;
  if (!validKeys || !validId || !validIndex || !Number.isSafeInteger(input.revision)) fail("Invalid repair fork", 400);
  return { forkId: input.id as string, index: Number(input.index), revision: Number(input.revision) };
}

async function verifyPreservedFrameFiles(frames: ImageLedWalkDoc["frames"]) {
  const files = frames.flatMap(frame => [frame.raw, frame.image]).filter((file): file is ImageLedImage => !!file);
  for (const file of files) {
    const read = await readImageLedImage(file.key, file);
    if (read.image.width !== file.width || read.image.height !== file.height || read.image.content_type !== file.content_type) {
      fail("Preserved artwork dimensions or format changed");
    }
  }
}

async function verifyPreservedPriorLegs(legs: ImageLedWalkDoc["legs"]) {
  for (const leg of legs) {
    if (leg.status !== "ready") continue;
    const hashMismatch = leg.review.sha256 !== undefined && leg.review.sha256 !== leg.video?.sha256;
    if (!leg.video || !leg.original || hashMismatch || !await verified(leg.video) || !await verified(leg.original)) {
      fail("Preserved clip bytes changed", 503);
    }
  }
}

function buildForkedWalkDoc(
  walk: ImageLedWalkDoc,
  forkId: string,
  key: string,
  requestHash: string,
  index: number,
  seed: ImageLedSeed | undefined,
  now: Date,
): ImageLedWalkDoc {
  const frames: ImageLedWalkDoc["frames"] = walk.frames.map((f, i) => i < index
    ? {
        index: i, status: "ready",
        ...(f.raw ? { raw: structuredClone(f.raw) } : {}),
        image: structuredClone(f.image!),
        ...(f.derivative ? { derivative: structuredClone(f.derivative) } : {}),
        ...(f.copy_first ? { copy_first: structuredClone(f.copy_first) } : {}),
        review: structuredClone(f.review),
      }
    : { index: i, status: "empty", review: { identity: "pending", route: "pending", spatial: "unmeasured" } });
  const legs: ImageLedWalkDoc["legs"] = walk.legs.map((leg, i) => i < index - 1 && leg.status === "ready"
    ? {
        index: i, from: leg.from, to: leg.to, status: "ready",
        original: structuredClone(leg.original!), video: structuredClone(leg.video!),
        ...(leg.media ? { media: structuredClone(leg.media) } : {}),
        review: structuredClone(leg.review),
      }
    : { index: i, from: leg.from, to: leg.to, status: "empty", review: { temporal: "pending" } });
  return {
    _id: key, id: forkId, session_id: walk.session_id, profile: walk.profile, created_at: now, updated_at: now,
    request_sha256: requestHash, status: "draft", revision: 1,
    source: structuredClone(walk.source), landmarks: structuredClone(walk.landmarks), route: structuredClone(walk.route), prompt: walk.prompt,
    ...(seed ? { seed: structuredClone(seed) } : {}),
    frames, legs,
  };
}

/** Explicit owner fork reuses exact reviewed content, never a provider request. */
async function forkImageLedWalk(db: Db, walk: ImageLedWalkDoc, input: Record<string, unknown>) {
  const { forkId, index, revision } = parseForkInput(input, walk);
  const key = `${walk.session_id}:${forkId}`;
  const requestHash = imageLedHash({ action: "fork", id: forkId, index, revision, parent_walk_id: walk.id });
  const same = (old: ImageLedWalkDoc) => {
    if (old.request_sha256 !== requestHash) fail("Fork request id already belongs to another action");
    return { walk: imageLedWire(old) };
  };
  const existing = await db.collection<ImageLedWalkDoc>("image_led_walks").findOne({ _id: key, session_id: walk.session_id });
  if (existing) return same(existing);
  if (walk.status === "archived" || walk.archive_provenance || walk.revision !== revision) fail("Reopen the current owned walk before forking");
  if ([...walk.frames, ...walk.legs].some(s => !["empty", "ready", "failed"].includes(s.status))) fail("Resolve the existing submission before forking");
  const prefix = walk.frames.slice(0, index);
  if (prefix.some(f => !isFrameApproved(f) || !f.review.reviewed_at)) fail("Review each preserved artwork before forking");
  await requireImageLedCurrent(db, walk);
  await verifyPreservedFrameFiles(prefix);
  await verifyPreservedPriorLegs(walk.legs.slice(0, Math.max(0, index - 1)));
  const seed = index > 0 ? walk.seed : undefined;
  if (seed && imageLedHash(await imageLedSeed(db, walk.session_id, seed, walk.source.image.sha256)) !== imageLedHash(seed)) fail("Starting artwork changed");
  return withDbTransaction(async (tx, session) => {
    const col = tx.collection<ImageLedWalkDoc>("image_led_walks"), options = { session };
    const old = await col.findOne({ _id: key }, options);
    if (old) return same(old);
    if (await col.countDocuments({ session_id: walk.session_id }, options) >= 30) fail("This world already has 30 image-led routes");
    await fenceImageLedSource(tx, session, walk);
    if (seed) await imageLedSeed(tx, walk.session_id, seed, walk.source.image.sha256, session);
    const now = new Date();
    const bump = await col.updateOne({ _id: walk._id, session_id: walk.session_id, revision: walk.revision }, { $inc: { revision: 1 }, $set: { updated_at: now } }, options);
    if (!bump.matchedCount) fail("Walk review changed before forking");
    const next = buildForkedWalkDoc(walk, forkId, key, requestHash, index, seed, now);
    await col.insertOne(next, options);
    return { walk: imageLedWire(next) };
  });
}

const REVIEW_VERDICTS = ["approved", "rejected"];

function assertReviewVerdictsValid(kind: "still" | "video", input: Record<string, unknown>) {
  const valid = kind === "still"
    ? REVIEW_VERDICTS.includes(String(input.identity)) && REVIEW_VERDICTS.includes(String(input.route)) && input.temporal === undefined
    : REVIEW_VERDICTS.includes(String(input.temporal)) && input.identity === undefined && input.route === undefined;
  if (!valid) fail("Identity, route and temporal reviews are separate", 400);
}

function isValidReviewNotes(notes: unknown): notes is string | undefined {
  return notes === undefined || (typeof notes === "string" && notes.length <= 2000);
}

function parseReviewInput(input: Record<string, unknown>) {
  const validKeys = hasOnlyKeys(input, ["action", "kind", "index", "sha256", "identity", "route", "temporal", "notes"]);
  const validKind = input.kind === "still" || input.kind === "video";
  const validIndex = typeof input.index === "number" && Number.isInteger(input.index) && input.index >= 0;
  if (!validKeys || !validKind || !validIndex || typeof input.sha256 !== "string" || !isValidReviewNotes(input.notes)) {
    fail("Invalid artwork review", 400);
  }
  const kind = input.kind as "still" | "video";
  assertReviewVerdictsValid(kind, input);
  return { kind, index: input.index as number, sha256: input.sha256, notes: input.notes };
}

function buildReviewPayload(kind: "still" | "video", input: Record<string, unknown>, sha256: string) {
  return kind === "still"
    ? { identity: input.identity, route: input.route, spatial: "unmeasured", sha256 }
    : { temporal: input.temporal, sha256 };
}

function isWalkCompleteAfterReview(walk: ImageLedWalkDoc, kind: "still" | "video", index: number, temporal: unknown): boolean {
  if (kind !== "video" || temporal !== "approved") return false;
  return walk.legs.every((leg, i) => i === index || isLegApproved(leg));
}

function resolveReviewSlot(walk: ImageLedWalkDoc, kind: "still" | "video", index: number) {
  return kind === "still"
    ? { slot: walk.frames[index], file: walk.frames[index]?.image }
    : { slot: walk.legs[index], file: walk.legs[index]?.video };
}

async function loadAndVerifyReviewTarget(walk: ImageLedWalkDoc, kind: "still" | "video", index: number, sha256: string) {
  const { slot, file } = resolveReviewSlot(walk, kind, index);
  if (!slot || slot.status !== "ready" || !file || file.sha256 !== sha256) fail("Review the exact saved artwork or clip");
  if (kind === "still") await readImageLedImage(file.key, file as ImageLedImage);
  else if (!await verified(file)) fail("Saved clip bytes changed", 503);
  return { slot, file };
}

function matchesImmutableReview(
  oldReview: Record<string, unknown>,
  next: Record<string, unknown>,
  notes: string | undefined,
): boolean {
  if (!oldReview.reviewed_at) return false;
  const { reviewed_at: _at, notes: _notes, ...prior } = oldReview;
  if (!isDeepStrictEqual(prior, next) || (oldReview.notes ?? "") !== (notes ?? "")) {
    fail("This saved review is immutable; preserve rejected drafts separately");
  }
  return true;
}

async function reviewImageLedWalk(db: Db, walk: ImageLedWalkDoc, input: Record<string, unknown>) {
  const { kind, index, sha256, notes } = parseReviewInput(input);
  if (walk.archive_provenance || walk.status === "archived") fail("Imported reviews are historical");
  await requireImageLedCurrent(db, walk);
  const { slot, file } = await loadAndVerifyReviewTarget(walk, kind, index, sha256);
  const next = buildReviewPayload(kind, input, file.sha256);
  if (matchesImmutableReview(slot.review as unknown as Record<string, unknown>, next, notes)) {
    return { walk: imageLedWire(walk) };
  }
  return withDbTransaction(async (tx, session) => {
    await fenceImageLedSource(tx, session, walk);
    const review = { ...next, reviewed_at: new Date().toISOString(), ...(notes ? { notes } : {}) };
    const path = `${kind === "still" ? "frames" : "legs"}.${index}.review`;
    const complete = isWalkCompleteAfterReview(walk, kind, index, input.temporal);
    const result = await tx.collection<ImageLedWalkDoc>("image_led_walks").findOneAndUpdate(
      { _id: walk._id, revision: walk.revision },
      { $set: { [path]: review, status: complete ? "complete" : "needs_review", updated_at: new Date() }, $inc: { revision: 1 } },
      { session, returnDocument: "after" },
    );
    if (!result) fail("Review changed; reopen the saved work");
    return { walk: imageLedWire(result) };
  });
}
export { ownedWalk as readImageLedWalk };
