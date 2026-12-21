import assert from "node:assert/strict";
import { imageLedRouteIntent } from "../../lib/image-led-route-intent.ts";
import { canonical, deriveBinding, REVIEW_INDEX, sha256 } from "../image-led-preview-gate.mjs";
import {
  assembleBook,
  assembleFrames,
  bytes,
  checkReview,
  generation,
  mapOnly,
  pinFile as pin,
  reviewed,
} from "./evidence.mjs";

export function spliceView(original, points, request, conditioning, native) {
  const { candidates, source, route } = original;
  const i = request.position - 1;
  assert(Number.isInteger(i) && i > 0 && i < candidates.length, "Choose two adjacent views.");
  assert.equal(request.source, source.path);
  assert.equal(request.predecessor, candidates[i - 1].path);
  assert.equal(request.destination, candidates[i].path);
  assert.deepEqual(points.toSpliced(i, 1), route.points, "Keep all original camera positions.");
  for (const key of ["x", "y"]) {
    const midpoint = (points[i - 1][key] + points[i + 1][key]) / 2;
    assert(Math.abs(points[i][key] - midpoint) < 1e-10, "Use the midpoint on the map.");
  }
  const images = candidates.map(({ position, ...image }, index) => {
    assert.equal(position, index + 1);
    return image;
  });
  assert.deepEqual(
    conditioning.slice(0, 2),
    images.slice(i - 1, i + 1),
    "Use both adjacent pictures in order.",
  );
  assert(![...images, ...conditioning, source].some((image) => image.sha256 === native.sha256));
  return images.toSpliced(i, 0, native).map((image, index) => ({ position: index + 1, ...image }));
}

export async function originalReview(root, origin, name) {
  assert.match(name, /^[a-z][a-z0-9-]{0,40}$/);
  const path = name + ".reviewed.json";
  const history = await reviewed(origin, path);
  await assembleBook(origin, history);
  const original = await pin(root, path);
  const original_journal = await pin(root, "original-journal.jsonl");
  assert.deepEqual(JSON.parse(await bytes(origin, path)), history.latest);
  assert.deepEqual(original, await pin(origin, path));
  assert.equal(original_journal.sha256, sha256(history.journal));
  return { previous: history.latest, original, original_journal };
}

export async function insertView(root, id, origin, name, stopAtNewView = false) {
  assert.match(id, /^i[1-9]\d*$/);
  const { previous, original, original_journal } = await originalReview(root, origin, name);
  const { source, references } = previous;
  const { points, landmarks, source: map } = await mapOnly(root);
  assert.equal(map.sha256, source.sha256);
  assert.deepEqual(
    landmarks,
    references.map(({ id, label, source_rectangle }) => ({ id, label, source_rectangle })),
  );
  const { request, input, conditioning, native } = await generation(root, id);
  const all = spliceView(previous, points, input, conditioning, native);
  const candidates = stopAtNewView ? all.slice(0, input.position) : all;
  const route = {
    registration: previous.route.registration,
    stage: stopAtNewView ? "midpoint" : "near",
    points,
    plan: await pin(root, "plan.json"),
    route_drawing: await pin(root, "bend-route.png"),
    start: previous.route.start,
    route_intent: imageLedRouteIntent({
      source,
      points,
      landmarks: references,
      checkpointIndex: input.position - 1,
    }),
    prior: candidates.slice(0, -1).map(({ position, ...image }) => ({ position: position + 1, image })),
    infill: { original, original_journal, request, conditioning, native },
  };
  const manifest = {
    ...previous,
    route,
    candidates,
    requested_positions: candidates.map((c) => c.position),
    reports: [],
  };
  manifest.binding_sha256 = (await deriveBinding(manifest, root)).binding_sha256;
  return manifest;
}

export async function confirmReview(root, id, expected) {
  const journal = await bytes(root, REVIEW_INDEX);
  const latest = await checkReview(root, await pin(root, id + ".reviewed.json"), journal);
  assert.equal(
    canonical({ ...latest, reports: [] }),
    canonical(expected),
    "Review this exact change to the route.",
  );
  return { latest, journal };
}

export async function readInsertedBook(root, id, origin, name) {
  const expected = await insertView(root, id, origin, name);
  return assembleBook(root, await confirmReview(root, id, expected));
}

export async function readMidpoint(root, id, origin, name) {
  const expected = await insertView(root, id, origin, name, true);
  const book = await assembleFrames(root, await confirmReview(root, id, expected));
  return { ...book, title: book.title + " · First half", points: book.points.slice(0, book.frames.length) };
}

// Keep the final camera. Replace the picture after the new midpoint if the quay changes.
export async function retake(root, id, origin, name, prefix) {
  assert.match(id, /^v[1-9]\d*$/);
  const expected = await insertView(root, prefix, origin, name, true);
  const { latest: before } = await confirmReview(root, prefix, expected);
  const { source, references, route: old } = before;
  const i = before.candidates.length;
  assert.equal(old.points.length, i + 2);
  const original = JSON.parse(await bytes(root, old.infill.original.path));
  const finish = original.candidates.at(-1);
  const { request, input, conditioning, native } = await generation(root, id);
  assert.equal(input.position, i + 1);
  assert.equal(input.source, source.path);
  assert.equal(input.predecessor, before.candidates.at(-1).path);
  assert.equal(input.destination, finish.path);
  assert.deepEqual(conditioning[0], old.infill.native);
  assert.deepEqual({ ...conditioning[1], position: finish.position }, finish);
  assert(![...original.candidates, ...conditioning].some((c) => c.sha256 === native.sha256));
  const candidates = [...before.candidates, { position: i + 1, ...native }, { ...finish, position: i + 2 }];
  const route = {
    ...old,
    stage: "near",
    route_intent: imageLedRouteIntent({
      source,
      points: old.points,
      landmarks: references,
      checkpointIndex: i,
    }),
    prior: candidates.slice(0, -1).map(({ position, ...image }) => ({ position: position + 1, image })),
    retake: { ledger: await pin(root, prefix + ".reviewed.json"), request, conditioning, native },
  };
  const manifest = {
    ...before,
    route,
    candidates,
    requested_positions: candidates.map((c) => c.position),
    reports: [],
  };
  manifest.binding_sha256 = (await deriveBinding(manifest, root)).binding_sha256;
  return manifest;
}

export async function readRetake(root, id, origin, name, prefix) {
  const expected = await retake(root, id, origin, name, prefix);
  return assembleBook(root, await confirmReview(root, id, expected));
}
