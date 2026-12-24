import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import {
  canonical,
  deriveBinding,
  sha256,
  inspectReviews,
  registerPreviewReview,
  evaluateGate,
  secureFile,
} from "./image-led-preview-gate.mjs";
import { buildComparisonSheets } from "./image-led-v2-sheets.mjs";
import { imageLedRouteIntent } from "../lib/image-led-route-intent.ts";
import { firstView } from "./map-walk/stage.mjs";

const [root, prior, id, op] = process.argv.slice(2);
assert([prior, id].every((s) => /^[a-z][a-z0-9-]{0,40}$/.test(s)) && id !== prior);
assert(["sheets", "gate", "audit"].includes(op));
const dir = resolve(root);
const bytes = async (path) => readFile(await secureFile(dir, path));
const json = async (path) => JSON.parse(await bytes(path));
async function pin(path) {
  const b = await bytes(path);
  return { path, sha256: sha256(b), bytes: b.length };
}
async function save(path, data) {
  const b = Buffer.from(JSON.stringify(data, null, 2));
  try {
    await writeFile(join(dir, path), b, { flag: "wx", mode: 0o600 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    assert.deepEqual(await bytes(path), b);
  }
}

async function repairRecord(inputs, conditioning, before) {
  if (!inputs.repair_of) return {};
  assert.equal(conditioning[0].path, inputs.repair_of);
  assert(/^[mn]\d+\.png$/.test(inputs.repair_of));
  const repair = await pin(inputs.repair_of.replace(".png", ".reviewed.json"));
  const rejected = await json(repair.path);
  assert.equal((await evaluateGate(rejected, dir)).status, "REJECTED");
  assert.deepEqual(rejected.candidates.slice(0, -1), before.candidates);
  assert.deepEqual(rejected.route.points, before.route.points);
  assert.deepEqual(rejected.source, before.source);
  assert.equal(rejected.candidates.at(-1).sha256, conditioning[0].sha256);
  return { repair };
}

async function extend() {
  const ledger = await pin(prior + ".reviewed.json");
  const before = await json(ledger.path);
  assert.equal((await evaluateGate(before, dir)).status, "CLEARED", "Check the predecessor first.");
  assert.equal(before.review_protocol, "v2-source-first");
  const { source, references } = before;
  const i = before.candidates.length;
  assert(i < before.route.points.length);
  const points = before.route.points;
  const intent = imageLedRouteIntent({ source, points, landmarks: references, checkpointIndex: i });
  const request = await pin(id + "-inputs.json");
  const inputs = await json(request.path);
  const conditioning = await Promise.all(inputs.references.map((n) => pin(n + ".png")));
  const prev = before.candidates.at(-1);
  assert.equal(inputs.predecessor, prev.path);
  const correction = await repairRecord(inputs, conditioning, before);
  assert.equal(conditioning[correction.repair ? 1 : 0].sha256, prev.sha256);
  assert.equal(inputs.source, source.path);
  const image = await pin(id + ".png");
  assert(!before.candidates.some((c) => c.sha256 === image.sha256));
  const candidates = [...before.candidates, { position: i + 1, ...image }];
  const route = {
    ...before.route,
    stage: i + 1 === points.length ? "near" : "midpoint",
    route_intent: intent,
    prior: before.candidates.map(({ position, ...image }) => ({ position: position + 1, image })),
    continuation: { ledger, request, conditioning, native: image, ...correction },
  };
  const manifest = {
    ...before,
    route,
    candidates,
    requested_positions: candidates.map((c) => c.position),
    reports: [],
  };
  manifest.binding_sha256 = (await deriveBinding(manifest, dir)).binding_sha256;
  return manifest;
}

async function sheets(manifest) {
  const { candidates, references } = manifest;
  const labels = {};
  for (const c of candidates) {
    const { width, height } = await sharp(await bytes(c.path)).metadata();
    labels[c.position] = Object.fromEntries(
      references.map((r) => [r.id, { visible: true, box: [0, 0, width, height] }]),
    );
  }
  const { report } = await buildComparisonSheets({
    manifest,
    assetRoot: dir,
    labels,
    outputDir: join(dir, id + "-sheets"),
  });
  const all = candidates.map((c, i) =>
    references.map((r) => ({
      ...report["position-" + c.position][r.id],
      source_sha256: r.sha256,
      predecessor_sha256: candidates[i - 1]?.sha256 ?? null,
      candidate_sha256: c.sha256,
    })),
  );
  await save(id + "-sheets.json", all);
  console.log(
    manifest.binding_sha256,
    candidates.map((c) => c.sha256),
  );
}

async function checkReport(manifest, scope, path) {
  const report = await json(path);
  assert.equal(report.scope, scope, "Write the scope " + scope + ".");
  assert.equal(report.binding_sha256, manifest.binding_sha256, "Copy binding_sha256 from " + id + ".base.json.");
  const all = await json(id + "-sheets.json");
  assert.equal(report.positions?.length, manifest.candidates.length, "Give one entry for each picture.");
  for (const [i, p] of report.positions.entries()) {
    assert.equal(p.native_sha256, manifest.candidates[i].sha256, "Copy native_sha256 for each picture.");
    assert.equal(p.predecessor_sha256, manifest.candidates[i - 1]?.sha256 ?? null, "Copy predecessor_sha256 for each picture.");
    if (scope !== "source_identity") continue;
    assert.deepEqual(p.comparison_sheets, all[i], "Copy the comparison sheets of each picture.");
    for (const r of manifest.references) assert(p.buildings?.[r.id], "Give an entry for " + r.id + ".");
  }
  return { scope, judge_id: report.judge_id, ...(await pin(path)) };
}

const review = (manifest, scope, path = id + "-" + scope + ".json") =>
  checkReport(manifest, scope, path).catch((error) => {
    throw new Error(path + ": " + error.message);
  });

async function register(manifest, name) {
  // Find a mistake in a report before the first file of this decision.
  await inspectReviews(manifest, dir);
  await save(name + ".reviewed.json", manifest);
  await registerPreviewReview(name + ".reviewed.json", dir);
  const result = await evaluateGate(manifest, dir);
  await save(name + ".result.json", result);
  console.log(
    result.status,
    result.failures.map((f) => f.slice(0, 170)),
  );
  if (result.status !== "CLEARED") process.exitCode = 2;
}

// Keep the first decision intact when a later inspection finds a change.
async function audit(manifest) {
  const judge = process.argv.at(-1);
  assert.equal(process.argv.at(-2), "--judge");
  assert.match(judge, /^[a-z][a-z0-9_-]{0,40}$/);
  const original = await json(id + ".reviewed.json");
  assert.equal(canonical({ ...original, reports: [] }), canonical(manifest));
  const extra = await review(manifest, "source_identity", id + "-" + judge + ".json");
  assert.equal(extra.judge_id, judge);
  assert(!original.reports.some((r) => r.judge_id === judge));
  original.reports.push(extra);
  await register(original, id + "-audit-" + judge);
}

async function gate(manifest) {
  for (const scope of ["source_identity", "route_context"])
    manifest.reports.push(await review(manifest, scope));
  const extra = process.argv.indexOf("--also-route");
  if (extra !== -1) {
    const judge = process.argv[extra + 1];
    assert.match(judge, /^[a-z][a-z0-9_-]{0,40}$/);
    manifest.reports.push(await review(manifest, "route_context", id + "-" + judge + ".json"));
  }
  await register(manifest, id);
}
async function prepare() {
  if (prior === "start") return firstView(dir, id);
  if (prior === "film") {
    const { filmStops } = await import("./film/folder.mjs");
    return filmStops(dir);
  }
  if (prior === "street") {
    const { street } = await import("./map-walk/chapter.mjs");
    const [square, start, origin, name] = process.argv.slice(6);
    return street(dir, id, resolve(square), start, resolve(origin), name);
  }
  if (prior === "chapter") {
    const { chapter } = await import("./map-walk/chapter.mjs");
    return chapter(dir, id, resolve(process.argv[6]), process.argv[7]);
  }
  if (prior === "retake") {
    const { retake } = await import("./map-walk/insert.mjs");
    return retake(dir, id, resolve(process.argv[6]), process.argv[7], process.argv[8]);
  }
  if (!["insert", "midpoint"].includes(prior)) return extend();
  const { insertView } = await import("./map-walk/insert.mjs");
  return insertView(dir, id, resolve(process.argv[6]), process.argv[7], prior === "midpoint");
}
const manifest = await prepare();
await save(id + ".base.json", manifest);
if (op === "sheets") await sheets(manifest);
else if (op === "audit") await audit(manifest);
else await gate(manifest);
