import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { evaluateGate, REVIEW_INDEX, sha256, secureFile } from "../image-led-preview-gate.mjs";
import { imageLedRouteIntent } from "../../lib/image-led-route-intent.ts";

export const bytes = async (root, name) => readFile(await secureFile(root, name));
export async function pinFile(root, path) {
  const file = await bytes(root, path);
  return { path, sha256: sha256(file), bytes: file.length };
}
export async function generation(root, id) {
  const request = await pinFile(root, id + "-inputs.json");
  const input = JSON.parse(await verified(root, request));
  const conditioning = await Promise.all(input.references.map((n) => pinFile(root, n + ".png")));
  const native = await pinFile(root, id + ".png");
  return { request, input, conditioning, native };
}
async function verified(root, pin) {
  const data = await bytes(root, pin.path);
  assert.equal(sha256(data), pin.sha256, "Check the file against the original review.");
  return data;
}
const picture = (data) => "data:image/png;base64," + data.toString("base64");

// Each version of the encoder can write other PNG bytes for the same pixels.
export async function checkCrop(map, rectangle, crop) {
  const [part, saved] = await Promise.all(
    [sharp(map).extract(rectangle), sharp(crop)].map((image) =>
      image.ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
    ),
  );
  assert(
    saved.info.width === part.info.width && saved.data.equals(part.data),
    "Check the crop against the map.",
  );
}

export async function mapOnly(root) {
  const plan = JSON.parse(await bytes(root, "plan.json"));
  const data = await verified(root, { path: "map.png", sha256: plan.source_sha256 });
  const { width, height, format } = await sharp(data).metadata();
  assert.equal(format, "png");
  const source = { name: plan.city, width, height, sha256: sha256(data), image: picture(data) };
  const points = plan.pixels.map(([x, y]) => ({ x: x / width, y: y / height }));
  const landmarks = plan.references.map(({ id, label, source_rectangle }) => ({
    id,
    label,
    source_rectangle,
  }));
  imageLedRouteIntent({ source, points, landmarks, checkpointIndex: 0 });
  return { title: plan.name, source, points, landmarks, frames: [] };
}

export function inspectLink(manifest, previous) {
  const { candidates, route } = manifest;
  const { conditioning, native, repair } = route.continuation;
  assert.deepEqual(previous.candidates, candidates.slice(0, -1));
  assert.deepEqual(previous.references, manifest.references);
  assert.deepEqual(previous.source, manifest.source);
  for (const key of ["start", "points", "plan", "route_drawing"])
    assert.deepEqual(previous.route[key], route[key]);
  assert.deepEqual(
    route.prior,
    previous.candidates.map(({ position, ...image }) => ({ position: position + 1, image })),
  );
  const { position, ...input } = candidates.at(-2);
  assert.equal(position, candidates.length - 1);
  assert.deepEqual(conditioning[repair ? 1 : 0], input, "Use the last approved view for continuity.");
  const { position: last, ...image } = candidates.at(-1);
  assert.equal(last, candidates.length);
  assert.deepEqual(native, image);
}

async function inspectPositions(root, manifest, report) {
  const { positions } = JSON.parse(await verified(root, report));
  for (const [i, p] of positions.entries()) {
    assert.equal(p.native_sha256, manifest.candidates[i].sha256);
    assert.equal(p.predecessor_sha256, manifest.candidates[i - 1]?.sha256 ?? null);
    if (report.scope !== "source_identity") continue;
    for (const ref of manifest.references) {
      if (p.verdict === "PASS") assert.equal(p.buildings[ref.id].verdict, "PASS");
      const sheet = p.comparison_sheets.find((s) => s.landmark === ref.id);
      assert.equal(sheet.source_sha256, ref.sha256);
      assert.equal(sheet.candidate_sha256, p.native_sha256);
      assert.equal(sheet.predecessor_sha256, p.predecessor_sha256);
    }
  }
  return positions.at(-1).verdict;
}

async function checkInputs(root, manifest) {
  const { route, candidates, source } = manifest;
  const current = route.continuation ?? route.start;
  const args = JSON.parse(await verified(root, current.request ?? current.inputs));
  assert.equal(args.position, candidates.length);
  assert.equal(args.source, source.path);
  assert.equal(args.predecessor, candidates.at(-2)?.path ?? null);
  assert.equal(args.repair_of ?? null, current.repair ? current.conditioning[0].path : null);
  assert.deepEqual(
    args.references.map((name) => name + ".png"),
    current.conditioning.map((pin) => pin.path),
  );
  assert.equal(current.native.path, candidates.at(-1).path);
}

export async function checkReview(root, pin, journal, rejected = false) {
  const data = await verified(root, pin);
  const manifest = JSON.parse(data);
  const result = await evaluateGate(manifest, root);
  assert.equal(result.status, rejected ? "REJECTED" : "CLEARED", "Check the review status of this view.");
  assert.equal(result.review_index_sha256, sha256(journal));
  const lines = journal
    .toString()
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const registration = lines.find((r) => r.manifest.path === pin.path && r.manifest.sha256 === pin.sha256);
  assert.deepEqual(registration?.reports, manifest.reports, "Register the exact reports for every step.");
  assert.equal(manifest.review_protocol, "v2-source-first");
  const verdicts = [];
  for (const report of manifest.reports) verdicts.push(await inspectPositions(root, manifest, report));
  assert.equal(
    verdicts.some((v) => v !== "PASS"),
    rejected,
    "Check the last position in the reports.",
  );
  return manifest;
}

async function checkPrefix(root, pin, journal, rejected = false) {
  const manifest = await checkReview(root, pin, journal, rejected);
  assert.equal(manifest.route.route_intent.checkpoint_index, manifest.candidates.length - 1);
  await checkInputs(root, manifest);
  return manifest;
}

export function inspectRepair(current, target, previous) {
  inspectLink(target, previous);
  const { conditioning, ledger, native } = current.route.continuation;
  assert.deepEqual(target.route.continuation.ledger, ledger);
  assert.deepEqual(
    target.route.continuation.native,
    conditioning[0],
    "Check the original image for this repair.",
  );
  assert.notEqual(native.sha256, conditioning[0].sha256);
}

async function checkRepairs(root, current, previous, journal) {
  const seen = new Set();
  while (current.route.continuation.repair) {
    const pin = current.route.continuation.repair;
    assert(!seen.has(pin.sha256), "Check the repair history for a loop.");
    seen.add(pin.sha256);
    const target = await checkPrefix(root, pin, journal, true);
    inspectRepair(current, target, previous);
    current = target;
  }
}

export async function reviewed(root, name) {
  const journal = await bytes(root, REVIEW_INDEX);
  const initial = { path: name, sha256: sha256(await bytes(root, name)) };
  const latest = await checkPrefix(root, initial, journal);
  let current = latest;
  while (current.candidates.length > 1) {
    const before = await checkPrefix(root, current.route.continuation.ledger, journal);
    inspectLink(current, before);
    await checkRepairs(root, current, before, journal);
    current = before;
  }
  assert.equal(current.route.start.native.sha256, current.candidates[0].sha256);
  assert.equal(current.route.prior, null);
  return { latest, journal };
}

export async function inspectRejected(root, name, previous, journal) {
  const pin = { path: name, sha256: sha256(await bytes(root, name)) };
  const rejected = await checkPrefix(root, pin, journal, true);
  inspectLink(rejected, previous);
  await checkRepairs(root, rejected, previous, journal);
  return rejected;
}

export async function observations(root, manifest) {
  const pin = manifest.reports.find((r) => r.scope === "source_identity");
  const report = JSON.parse(await verified(root, pin));
  return report.positions.map((p) =>
    Object.fromEntries(manifest.references.map(({ id }) => [id, p.buildings[id].seen_as ?? ""])),
  );
}

export async function readBook(root, manifestName) {
  return assembleBook(root, await reviewed(root, manifestName));
}

export async function assembleBook(root, history) {
  const { latest } = history;
  assert.equal(latest.candidates.length, latest.route.points.length, "Complete all positions before export.");
  return assembleFrames(root, history);
}

export async function assembleFrames(root, { latest, journal }) {
  const book = await mapOnly(root);
  const plan = JSON.parse(await verified(root, latest.route.plan));
  assert.equal(latest.route.plan.path, "plan.json");
  assert.equal(latest.source.sha256, book.source.sha256);
  assert.deepEqual(latest.route.points, book.points);
  const map = await verified(root, latest.source);
  for (const [i, ref] of latest.references.entries()) {
    const { id, label, source_rectangle } = ref;
    assert.deepEqual({ id, label, source_rectangle }, book.landmarks[i]);
    await checkCrop(map, source_rectangle, await verified(root, ref));
  }
  assert.equal(latest.references.length, book.landmarks.length);
  const notes = await observations(root, latest);
  for (const [i, c] of latest.candidates.entries()) {
    const file = await verified(root, c);
    assert.equal((await sharp(file).metadata()).format, "png");
    book.frames.push({
      name: plan.labels[i],
      image: picture(file),
      sha256: c.sha256,
      observations: notes[i],
    });
  }
  assert.equal(sha256(await bytes(root, REVIEW_INDEX)), sha256(journal), "Check the new review journal.");
  return book;
}
