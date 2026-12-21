import assert from "node:assert/strict";
import { imageLedRouteIntent } from "../../lib/image-led-route-intent.ts";
import { deriveBinding, sha256 } from "../image-led-preview-gate.mjs";
import { mapOnly, assembleBook, bytes, generation, pinFile } from "./evidence.mjs";
import { confirmReview, originalReview } from "./insert.mjs";

export function connect(previous, step, first, inputs) {
  const last = previous.candidates.at(-1);
  assert.equal(last.position, previous.route.points.length);
  assert.equal(step.position, 2);
  assert.equal(step.source, previous.source.path);
  assert.equal(step.predecessor, last.path, "Start with the previous final picture.");
  assert.deepEqual(first, previous.route.points.at(-1), "Start at the final position.");
  assert.deepEqual({ ...inputs[0], position: last.position }, last);
  return inputs[0];
}

export async function chapter(root, id, origin, name) {
  assert.match(id, /^q[1-9]\d*$/);
  const { previous, original, original_journal } = await originalReview(root, origin, name);
  const { source, references } = previous;
  const { points, source: map, landmarks } = await mapOnly(root);
  assert.equal(points.length, 2);
  assert.equal(map.sha256, source.sha256);
  assert.deepEqual(
    landmarks,
    references.map(({ id, label, source_rectangle }) => ({ id, label, source_rectangle })),
  );
  const { request, input, conditioning, native } = await generation(root, id);
  const image = connect(previous, input, points[0], conditioning);
  assert(![...previous.candidates, ...conditioning].some((c) => c.sha256 === native.sha256));
  const intent = imageLedRouteIntent({ source, points, landmarks: references, checkpointIndex: 1 });
  const plan = await pinFile(root, "plan.json");
  const route = {
    registration: "estimated",
    stage: "near",
    points,
    plan,
    route_drawing: await pinFile(root, "route.png"),
    route_intent: intent,
    start: {
      position: points[0],
      heading: { frame: "source-image-estimated", heading_degrees: intent.checkpoints[0].heading_degrees },
      seed: null,
      note: JSON.parse(await bytes(root, plan.path)).view,
      original,
      original_journal,
      native: image,
    },
    prior: [{ position: 2, image }],
    continuation: { request, conditioning, native },
  };
  const candidates = [
    { position: 1, ...image },
    { position: 2, ...native },
  ];
  const manifest = { ...previous, route, candidates, requested_positions: [1, 2], reports: [] };
  manifest.binding_sha256 = (await deriveBinding(manifest, root)).binding_sha256;
  return manifest;
}

export function joinChapter(book, next) {
  assert.equal(book.source.sha256, next.source.sha256);
  assert.deepEqual(book.landmarks, next.landmarks);
  assert.deepEqual(book.points.at(-1), next.points[0]);
  assert.equal(book.frames.at(-1).sha256, next.frames[0].sha256);
  assert(!book.film && !book.reels, "Check the film separately before you add a street.");
  return {
    ...book,
    title: book.title + " · " + next.title,
    points: [...book.points, ...next.points.slice(1)],
    frames: [...book.frames, ...next.frames.slice(1)],
  };
}

export async function readChapter(root, id, origin, name) {
  const expected = await chapter(root, id, origin, name);
  return assembleBook(root, await confirmReview(root, id, expected));
}

export async function street(root, id, square, prior, origin, name) {
  assert.match(id, /^e[1-9]\d*$/);
  const expected = await chapter(square, prior, origin, name);
  const history = await confirmReview(square, prior, expected);
  const previous = await assembleBook(square, history);
  const { latest: before } = history;
  const { source, references, candidates } = before;
  const draft = await mapOnly(root);
  assert.equal(draft.source.sha256, source.sha256);
  assert.deepEqual(draft.landmarks, previous.landmarks);
  const { points } = draft;
  assert.deepEqual(points.slice(0, -1), before.route.points);
  const ledger = await pinFile(root, prior + ".reviewed.json");
  assert.deepEqual(ledger, await pinFile(square, ledger.path));
  assert.deepEqual(JSON.parse(await bytes(root, ledger.path)), before);
  const journal = await pinFile(root, "square-journal.jsonl");
  assert.equal(journal.sha256, sha256(history.journal));
  const { request, input, conditioning, native } = await generation(root, id);
  assert.equal(input.position, points.length);
  assert.equal(input.source, source.path);
  assert.equal(input.predecessor, candidates.at(-1).path);
  assert.deepEqual(conditioning[0], before.route.continuation.native);
  assert(![...candidates, ...conditioning].some((c) => c.sha256 === native.sha256));
  const route = {
    ...before.route,
    points,
    plan: await pinFile(root, "plan.json"),
    route_drawing: await pinFile(root, "route.png"),
    route_intent: imageLedRouteIntent({
      source,
      points,
      landmarks: references,
      checkpointIndex: points.length - 1,
    }),
    prior: candidates.map(({ position, ...image }) => ({ position: position + 1, image })),
    continuation: { ledger, journal, request, conditioning, native },
  };
  const views = [...candidates, { position: points.length, ...native }];
  const manifest = {
    ...before,
    route,
    candidates: views,
    requested_positions: views.map((v) => v.position),
    reports: [],
  };
  manifest.binding_sha256 = (await deriveBinding(manifest, root)).binding_sha256;
  return manifest;
}

export async function readStreet(root, id, square, prior, origin, name) {
  const expected = await street(root, id, square, prior, origin, name);
  return assembleBook(root, await confirmReview(root, id, expected));
}
