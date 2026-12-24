// The private folder of one film: the settings, the plan of the request and the evidence for the reviews.
import assert from "node:assert/strict";
import { access, mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import sharp from "sharp";
import { imageLedRouteIntent } from "../../lib/image-led-route-intent.ts";
import { inspectMotionArchiveVideos } from "../../lib/motion-video.ts";
import { restore } from "../../components/fieldbook/map-walk/route.ts";
import { REVIEW_INDEX, canonical, deriveBinding, evaluateGate, sha256 } from "../image-led-preview-gate.mjs";
import { assembleFrames, bytes, pinFile, reviewed } from "../map-walk/evidence.mjs";
import { drawing, landmarks } from "../map-walk/stage.mjs";
import { digest, filmModel, filmName, filmOrder, filmRequest, save } from "./buy.mjs";
import { followRoute, picturePrompt, poseScale, recording, selectWalk, trackHash, walkPrompt } from "./path.mjs";

const videoIndex = "image-led-video-review-index.jsonl";
export const has = (root, name) => access(join(root, name)).then(() => true, () => false);
export const readJson = async (root, name) => JSON.parse(await bytes(root, name));

async function asPng(raw) {
  const art = sharp(raw, { limitInputPixels: 4096 * 4096 });
  const { format, orientation } = await art.metadata();
  return format === "png" && !orientation ? raw : art.rotate().png().toBuffer();
}

const route = (source, points, landmarks = []) =>
  imageLedRouteIntent({ source, points, landmarks, checkpointIndex: 0 }).checkpoints;

// The owner can accept a film that a reviewer rejected. The gate and the page do not change.
async function accepted(root, { binding_sha256, clips }) {
  if (!(await has(root, "owner-acceptance.json"))) return false;
  const owner = await readJson(root, "owner-acceptance.json");
  return owner.binding_sha256 === binding_sha256 && owner.playback_sha256 === clips[0].playback.sha256;
}

// Start with the last frame of the film before this one.
async function continueFilm(film) {
  const { evaluateVideoGate } = await import("../image-led-video-preview-gate.mjs");
  const manifest = await readJson(film, filmName + ".reviewed.json");
  const gate = await evaluateVideoGate(manifest, film);
  assert(
    gate.status === "CLEARED" || (await accepted(film, manifest)),
    "Continue from a film that both reviewers cleared or that the owner accepted.",
  );
  const stops = await readJson(film, "phone-stops.reviewed.json");
  const [clip] = manifest.clips;
  const picture = await bytes(film, clip.end.path);
  assert.equal(sha256(picture), clip.end.sha256, "Check the evidence of the earlier film.");
  const origin = {
    film: clip.id,
    binding_sha256: manifest.binding_sha256,
    playback_sha256: clip.playback.sha256,
    frame_index: clip.samples.at(-1).frame_index,
    sha256: clip.end.sha256,
  };
  return { raw: await bytes(film, stops.source.path), picture, origin, line: stops.route.points };
}

// The new camera path starts along its first leg. The film before it ends with a known heading.
function checkJoin(source, line, checkpoints) {
  const end = route(source, line).at(-1);
  const [start] = checkpoints;
  assert.deepEqual(start.point, end.point, "Start at the last position of the earlier film.");
  const turn = ((start.heading_degrees - end.heading_degrees + 540) % 360) - 180;
  assert(Math.abs(turn) < 1, "Keep the last heading of the earlier film on the first leg.");
}

// The planner in the app saves a camera plan. It can give the stops and the landmarks.
async function drawn(draft, near, source) {
  if (!draft.camera_plan) return draft;
  const plan = JSON.parse(await readFile(near(draft.camera_plan)));
  const cameras = restore(source, plan);
  const pixels = cameras.map(({ point }) => [point.x * source.width, point.y * source.height]);
  return { ...draft, references: draft.references?.length ? draft.references : plan.landmarks, pixels };
}

function checkDraft({ pixels, labels, motion, view }, { width, height }) {
  assert(pixels?.length >= 2 && pixels.length <= 6, "Use 2 to 6 stops. Each part of the film takes 3 seconds.");
  assert(pixels.every(([x, y]) => x >= 0 && y >= 0 && x <= width && y <= height), "Keep each stop on the map.");
  assert.equal(labels?.length, pixels.length, "Give one label for each stop.");
  assert.equal(motion?.steps?.length, pixels.length, "Give one text for each stop in motion.steps.");
  assert(view?.trim(), "Describe the start picture in view.");
}

// Enlarge a square around the route. It is three times as long as the route and shows the places near the way.
function around(pixels, { width, height }) {
  const axes = [0, 1].map((i) => pixels.map((p) => p[i])).map((values) => [Math.min(...values), Math.max(...values)]);
  const side = Math.ceil(Math.max(64, ...axes.map(([low, high]) => 3 * (high - low))));
  const part = ([low, high], size) => {
    const length = Math.min(size, side);
    return [Math.round(Math.max(0, Math.min(size - length, (low + high - length) / 2))), length];
  };
  const [left, w] = part(axes[0], width);
  const [top, h] = part(axes[1], height);
  return { left, top, width: w, height: h };
}

async function drawRoute(map, source, detail, checkpoints) {
  const scale = Math.max(1, Math.min(12, Math.round(1200 / Math.max(detail.width, detail.height))));
  const width = detail.width * scale,
    height = detail.height * scale;
  const area = await sharp(map).extract(detail).resize(width, height, { kernel: "nearest" }).png().toBuffer();
  const shots = checkpoints.map(({ point, heading_degrees }, i) => ({
    position: i + 1,
    look_degrees: heading_degrees,
    point: {
      x: (point.x * source.width - detail.left) / detail.width,
      y: (point.y * source.height - detail.top) / detail.height,
    },
  }));
  // Draw the markers at double size.
  const markers = drawing({ width: width / 2, height: height / 2 }, shots);
  const input = await sharp(markers, { density: 144 }).resize(width, height).png().toBuffer();
  return { area, line: await sharp(area).composite([{ input }]).png().toBuffer() };
}

/** Write the folder of a new film. An existing folder stays as it is. */
export async function newFilm(root, file) {
  const settings = JSON.parse(await readFile(file));
  const near = (path) => resolve(dirname(file), path);
  assert(settings.map || settings.after, "Give a map or after, the folder of the film before this one.");
  const earlier = settings.after && (await continueFilm(near(settings.after)));
  const raw = earlier?.raw ?? (await readFile(near(settings.map)));
  const map = await asPng(raw);
  const { width, height } = await sharp(map).metadata();
  const source = { width, height, sha256: sha256(map) };
  const draft = await drawn(settings, near, { ...source, sha256: sha256(raw) });
  checkDraft(draft, source);
  const references = landmarks(draft.references);
  const points = draft.pixels.map(([x, y]) => ({ x: x / width, y: y / height }));
  const checkpoints = route(source, points, references);
  if (earlier) checkJoin(source, earlier.line, checkpoints);
  const picture = earlier?.picture ?? (draft.picture && (await asPng(await readFile(near(draft.picture)))));
  assert(!picture || sha256(picture) !== source.sha256, "Choose a start picture that is different from the map.");
  const detail = draft.detail ?? around(draft.pixels, source);
  const { area, line } = await drawRoute(map, source, detail, checkpoints);
  const names = references.map((_, i) => "reference-" + (i + 1));
  const { name, city, pixels, labels, view, rules, style } = draft;
  const prompt = picturePrompt({ view, rules, references, style });

  await mkdir(root, { mode: 0o700 });
  await save(root, "map.png", map);
  await save(root, "detail.png", area);
  await save(root, "route.png", line);
  for (const [i, { source_rectangle }] of references.entries())
    await save(root, names[i] + ".png", await sharp(map).extract(source_rectangle).png().toBuffer());
  if (style) await save(root, "style.png", await asPng(await readFile(near(style))));
  if (picture) await save(root, "s1.png", picture);
  // The review of the start picture pins the plan. The motion can change until the owner approves the film.
  await save(root, "plan.json", { name, city, source_sha256: source.sha256, pixels, labels, detail, references, view, rules });
  await save(root, "motion.json", draft.motion);
  const inputs = { source: "map.png", position: 1, predecessor: null, references: ["map", "route", ...names], prompt };
  await save(root, "s1-inputs.json", { ...inputs, ...(earlier && { origin: earlier.origin }) });
  for (const journal of [REVIEW_INDEX, videoIndex]) await save(root, journal, Buffer.alloc(0));
  return checkpoints;
}

/** The copy of motion.json from the approval. */
export const motionFile = filmName + "-motion.json";

async function motionOf(root, plan, file) {
  // The first films keep these settings in the plan.
  if (!(await has(root, file))) return { motion: await readJson(root, plan.path) };
  const motion = await readJson(root, file);
  assert(motion.nearest, "Measure the start picture with depth. Then set nearest in motion.json.");
  return { motion, pin: { ...(await pinFile(root, file)), path: motionFile } };
}

export const checkpointsOf = ({ pixels }, { width, height }) =>
  route({ width, height, sha256: "0".repeat(64) }, pixels.map(([x, y]) => ({ x: x / width, y: y / height })));

/** The camera path: 3 seconds for each part of the route, one pose for each frame. */
export async function cameraPath(motion, checkpoints, slide = false) {
  const duration = (checkpoints.length - 1) * 3;
  assert(duration >= 3 && duration <= 15);
  const { start, samples } = selectWalk(await recording(), duration, motion.phone_start);
  const { phone_rotation: rotation, map_turn: turn, first_view, looks } = motion;
  return { duration, start, c2w: followRoute(samples, checkpoints, { rotation, turn, first_view, looks, slide }) };
}

/** Build the exact request of the film from the reviewed start picture, the route and the motion. */
export async function plannedFilm(root, file, settings = motionFile) {
  assert(/^[a-z][a-z0-9-]{0,40}\.reviewed\.json$/.test(file));
  const history = await reviewed(root, file);
  const { latest } = history;
  const { frames, points } = await assembleFrames(root, history);
  assert.equal(frames.length, 1, "Use one cleared start picture.");
  const [first] = frames;
  const { motion, pin } = await motionOf(root, latest.route.plan, settings);
  const { duration, start, c2w } = await cameraPath(motion, latest.route.route_intent.checkpoints, !pin);
  const controls = {
    duration,
    resolution: "768P",
    seed: start,
    enable_safety_checker: true,
    sync_mode: false,
    prompt_expansion_mode: "disabled",
    camera_poses: { convention: "opencv", c2w },
    camera_poses_scale: poseScale(motion),
    prompt: walkPrompt(motion),
  };
  const evidence = {
    ordered_sha256: [first.sha256],
    manifest: await pinFile(root, file),
    binding_sha256: latest.binding_sha256,
    source: latest.source,
    plan: latest.route.plan,
    ...(pin && { motion: pin }),
    drawing: latest.route.route_drawing,
    points,
    recording: trackHash,
    start_sample: start,
  };
  const request = filmRequest({ kind: "atlas-phone-route-v1", model: filmModel, evidence, controls }, first);
  return { ...request, latest };
}

/** The reviewed positions of the film: one frame for each stop on the map. */
export async function filmStops(root) {
  const pin = (file) => pinFile(root, file);
  const owner = await readJson(root, filmName + "-owner.json");
  const { latest } = await reviewed(root, owner.still_manifest);
  assert.equal(latest.binding_sha256, owner.binding_sha256);
  const { source, references, route } = latest;
  const clip = await readJson(root, filmName + ".clip.json");
  const { frames } = clip.decoded_sequence;
  const { points } = route;
  const indices = points.map((_, i) => Math.round((i * (frames.length - 1)) / (points.length - 1)));
  const candidates = indices.map((index, i) => ({ position: i + 1, ...frames[index].image }));
  assert.deepEqual(clip.raw, await pin(filmName + "-original.mp4"));
  assert.deepEqual(clip.playback, await pin(filmName + "-playback.mp4"));
  const capture = {
    indices,
    ledger: await pin(owner.still_manifest),
    decision: await pin(filmName + "-owner.json"),
    plan: await pin(filmName + "-plan.json"),
    receipt: await pin(filmName + "-receipt.json"),
    footage: clip.raw,
    playback: clip.playback,
  };
  const checkpointIndex = points.length - 1;
  const manifest = {
    ...latest,
    candidates,
    requested_positions: candidates.map((c) => c.position),
    reports: [],
    route: {
      ...route,
      stage: "near",
      capture,
      route_intent: imageLedRouteIntent({ source, points, landmarks: references, checkpointIndex }),
      prior: candidates.slice(0, -1).map(({ position, ...image }) => ({ position: position + 1, image })),
    },
  };
  manifest.binding_sha256 = (await deriveBinding(manifest, root)).binding_sha256;
  return manifest;
}

function checkReceipt(receipt, { quote, queue, order, clip }) {
  assert.equal(queue._id, order.key);
  assert.equal(queue.quote_sha256, quote.quote_sha256);
  assert.deepEqual(receipt, {
    kind: "atlas-motion-receipt-v1",
    name: quote.name,
    request_id: queue.request_id,
    quote_sha256: quote.quote_sha256,
    model: quote.model,
    input_sha256: quote.input_sha256,
    body_sha256: quote.body_sha256,
    frames: quote.frames,
    queue_sha256: digest(queue),
    raw_sha256: clip.raw.sha256,
    playback_sha256: clip.playback.sha256,
  });
}

/** Everything that the reviewers of the film must see, with the hash of each file. */
export async function filmManifest(root) {
  const read = (file) => readJson(root, file);
  const pin = (file) => pinFile(root, file);
  const stops = await filmStops(root);
  const owner = await read(filmName + "-owner.json");
  const { plan, body, latest } = await plannedFilm(root, owner.still_manifest);
  assert.deepEqual(plan, await read(filmName + "-plan.json"));
  const clip = await read(filmName + ".clip.json");
  assert.deepEqual([clip.id, clip.kind], [filmName, "atlas-phone-walk-v1"]);
  assert.equal(filmSeconds(clip), plan.controls.duration, "Check the clip against the length in the plan.");
  const order = filmOrder({ plan, body }, owner);
  const receipt = await read(filmName + "-receipt.json");
  const quoteFile = "quote-" + receipt.quote_sha256 + ".json";
  const quote = await read(quoteFile);
  const estimateFile = "estimate-" + quote.estimate_sha256 + ".json";
  assert.deepEqual(quote, order.quote(await read(estimateFile)));
  checkReceipt(receipt, { quote, queue: await read(filmName + "-queue.json"), order, clip });
  const checkpoints = stops.candidates;
  const [start] = latest.candidates;
  assert.equal(quote.frames[0], start.sha256);
  for (const [i, index] of stops.route.capture.indices.entries()) {
    const sample = clip.samples.find((s) => s.frame_index === index);
    assert.deepEqual({ ...sample.image, position: i + 1 }, checkpoints[i]);
  }
  const files = [quoteFile, estimateFile, ...["-queue", "-receipt", "-plan", "-owner"].map((s) => filmName + s + ".json")];
  return {
    kind: "atlas-phone-walk-manifest-v1",
    still_manifest: await pin(owner.still_manifest),
    stops: await pin("phone-stops.base.json"),
    evidence: await Promise.all(files.map(pin)),
    clips: [{ ...clip, checkpoints, start, end: checkpoints.at(-1) }],
    reports: [],
  };
}

// The record of the first film does not contain its length.
const filmSeconds = (clip) => clip.seconds ?? 9;

/** The video gate calls this function to check the manifest against all files. */
export async function filmBinding(manifest, root, { readPin, verifyDecodedEvidence }) {
  const saved = { ...manifest };
  delete saved.binding_sha256;
  delete saved.reports;
  assert.deepEqual({ ...saved, reports: [] }, await filmManifest(root));
  const still = await filmStops(root);
  assert.deepEqual(still, JSON.parse((await readPin(root, manifest.stops)).bytes));
  const [clip] = manifest.clips;
  const raw = await readPin(root, clip.raw);
  const silent = await readPin(root, clip.playback);
  const probe = JSON.parse((await readPin(root, clip.probe)).bytes);
  await inspectMotionArchiveVideos(raw.bytes, silent.bytes);
  await verifyDecodedEvidence(clip, root, raw, probe, undefined, filmSeconds(clip));
  const { source, references, route, candidates } = still;
  const binding = { source, references, route, candidates, ...saved, kind: "atlas-phone-walk-binding-v1" };
  const stillGate = await evaluateGate(JSON.parse((await readPin(root, manifest.still_manifest)).bytes), root);
  assert.equal(stillGate.status, "CLEARED");
  return { binding, binding_sha256: sha256(canonical(binding)), stillGate };
}

export async function checkStops(root) {
  const stops = await readJson(root, "phone-stops.reviewed.json");
  assert.deepEqual({ ...stops, reports: [] }, await filmStops(root));
  const { status } = await evaluateGate(stops, root);
  assert.equal(status, "CLEARED", "Keep the film private until all positions pass.");
}
