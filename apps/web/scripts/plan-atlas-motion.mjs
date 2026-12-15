import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { evaluateGate, REVIEW_INDEX, secureFile, sha256 } from "./image-led-preview-gate.mjs";
import { motionComparison } from "./atlas-motion.mjs";

async function checkedBytes(root, pin) {
  const bytes = await readFile(await secureFile(root, pin.path));
  assert.equal(sha256(bytes), pin.sha256, "The reviewed file changed.");
  return bytes;
}

async function checkLandmark(root, manifest, target) {
  const identity = manifest.reports.find((r) => r.scope === "source_identity");
  const { positions } = JSON.parse(await checkedBytes(root, identity));
  for (const pos of positions) {
    assert.equal(pos.buildings[target]?.verdict, "PASS", "Verify the selected landmark at every position.");
    assert(pos.comparison_sheets.some((sheet) => sheet.landmark === target), "Check the landmark sheets.");
  }
}

async function cleared(root, path, target, expected) {
  const bytes = await readFile(await secureFile(root, path));
  if (expected) assert.equal(sha256(bytes), expected.sha256, "The previous review changed.");
  const manifest = JSON.parse(bytes);
  const result = await evaluateGate(manifest, root);
  assert.equal(result.status, "CLEARED", "Withhold the street views until both reviews pass.");
  assert.equal(manifest.review_protocol, "v2-source-first");
  assert(manifest.references.some((r) => r.id === target), "Select a landmark from the original review.");
  await checkLandmark(root, manifest, target);
  const { binding_sha256, review_index_sha256, manifest_sha256 } = result;
  const journal = await readFile(await secureFile(root, REVIEW_INDEX), "utf8");
  assert.equal(sha256(journal), review_index_sha256, "The review journal changed. Repeat the export.");
  const digest = sha256(bytes);
  const event = journal.split("\n").filter(Boolean).map((line) => JSON.parse(line))
    .find((e) => e.manifest.path === path && e.manifest.sha256 === digest);
  assert(event, "Register this review before export.");
  assert.deepEqual(event.reports, manifest.reports);
  const ordered_sha256 = manifest.candidates.map((c) => c.sha256);
  return { manifest, evidence: { binding_sha256, review_index_sha256, manifest_sha256, ordered_sha256 } };
}

async function verifyChainLink(root, current, previous) {
  const { candidates, route } = current;
  const { request, conditioning, native, repair } = route.continuation;
  const inputs = JSON.parse(await checkedBytes(root, request));
  assert.deepEqual(
    inputs.references.map((n) => n + ".png"),
    conditioning.map((c) => c.path),
  );
  assert.equal(inputs.predecessor, previous.candidates.at(-1).path);
  assert.equal(inputs.source, current.source.path);
  assert.equal(repair ? inputs.repair_of : null, repair ? conditioning[0].path : null);
  const predecessor = conditioning[repair ? 1 : 0];
  assert.equal(predecessor.path, inputs.predecessor);
  assert.equal(predecessor.sha256, candidates.at(-2).sha256);
  assert.equal(native.sha256, candidates.at(-1).sha256);
  assert.equal(native.path, candidates.at(-1).path);
  assert.equal(route.route_intent.checkpoint_index, candidates.length - 1);
  assert.equal(route.stage, candidates.length === route.points.length ? "near" : "midpoint");
  assert(route.route_drawing?.path, "Supply the route drawing.");
  assert.deepEqual(route.route_drawing, previous.route.route_drawing);
}

// Every extension must use the previous cleared pixels from this exact path.
async function checkChain(root, latest, target) {
  let current = latest;
  while (current.candidates.length > 1) {
    const { candidates, route } = current;
    const { ledger } = route.continuation;
    const { manifest: previous } = await cleared(root, ledger.path, target, ledger);
    assert.deepEqual(previous.candidates, candidates.slice(0, -1));
    assert.deepEqual(previous.route.start, route.start);
    assert.deepEqual(previous.route.points, route.points);
    assert.deepEqual(previous.references, current.references);
    assert.deepEqual(previous.source, current.source);
    await verifyChainLink(root, current, previous);
    const chain = previous.candidates.map(({ position, ...image }) => ({ position: position + 1, image }));
    assert.deepEqual(route.prior, chain);
    current = previous;
  }
  assert.equal(current.route.stage, "start");
  assert.equal(current.route.route_intent.checkpoint_index, 0);
  assert.equal(current.route.prior, null);
  assert.equal(current.candidates[0].sha256, current.route.start.native.sha256);
}

export async function readReviewedSequence(root, manifestName, target) {
  const { manifest, evidence } = await cleared(root, manifestName, target);
  const reference = manifest.references.find((r) => r.id === target);
  await checkChain(root, manifest, target);
  const frames = [];
  for (const candidate of manifest.candidates) {
    const bytes = await checkedBytes(root, candidate);
    assert(bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")), "Use PNG paintings.");
    frames.push({ sha256: candidate.sha256, image: "data:image/png;base64," + bytes.toString("base64") });
  }
  await checkedBytes(root, { path: REVIEW_INDEX, sha256: evidence.review_index_sha256 });
  const review = { target, points: manifest.route.points, frames, evidence };
  return { sha256: manifest.source.sha256, reference, review };
}

export async function planRoute(root, manifestName, target) {
  const map = await readReviewedSequence(root, manifestName, target);
  const plan = motionComparison(map);
  assert(plan, "Finish the route with at least three reviewed positions.");
  return plan;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [root, manifestName, target] = process.argv.slice(2);
  try {
    assert(root && manifestName && target, "Specify the asset directory, review file and landmark ID.");
    console.log(JSON.stringify(await planRoute(root, manifestName, target), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
