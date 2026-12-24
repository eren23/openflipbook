import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import sharp from "sharp";
import { imageLedRouteIntent } from "../../lib/image-led-route-intent.ts";
import { deriveBinding, registerPreviewReview, REVIEW_INDEX, sha256 } from "../image-led-preview-gate.mjs";
import { readBook } from "./evidence.mjs";
import { insertView, readInsertedBook } from "./insert.mjs";

// Use only solid colors in a temporary journal. No project artwork enters this fixture.
async function fixture(t) {
  const root = await mkdtemp(resolve(tmpdir(), "map-walk-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(resolve(root, REVIEW_INDEX), "");
  const save = async (path, data, folder = root) => {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
    await writeFile(resolve(folder, path), bytes, { flag: "wx" });
    return { path, sha256: sha256(bytes), bytes: bytes.length };
  };
  const solid = (background) =>
    sharp({ create: { width: 128, height: 64, channels: 3, background } })
      .png()
      .toBuffer();
  const image = await solid("#456");
  const source = { ...(await save("map.png", image)), width: 128, height: 64 };
  const rect = { left: 20, top: 15, width: 32, height: 20 };
  const landmark = { id: "box", label: "Box", source_rectangle: rect };
  const references = [
    // An earlier encoder writes other bytes for the same pixels.
    { ...landmark, ...(await save("box.png", await sharp(image).extract(rect).png({ compressionLevel: 0 }).toBuffer())) },
  ];
  const plan = await save("plan.json", {
    city: "Test",
    name: "Box",
    pixels: [
      [32, 32],
      [32, 16],
    ],
    labels: ["A", "B"],
    references: [landmark],
    source_sha256: source.sha256,
  });
  const points = [
    { x: 0.25, y: 0.5 },
    { x: 0.25, y: 0.25 },
  ];
  const intent = (checkpointIndex) =>
    imageLedRouteIntent({ source, points, landmarks: references, checkpointIndex });
  const first = await save("first.png", await solid("#007"));
  const inputs = await save("start.json", {
    position: 1,
    source: "map.png",
    predecessor: null,
    references: ["map"],
  });
  const start = {
    position: points[0],
    heading: { frame: "source-image-estimated", heading_degrees: 0 },
    seed: null,
    inputs,
    conditioning: [source],
    native: first,
  };
  const route = {
    registration: "estimated",
    points,
    plan,
    route_drawing: await save("drawing.png", await solid("#fff")),
    start,
    route_intent: intent(0),
    prior: null,
  };
  const base = {
    kind: "image-led-preview-manifest-v1",
    review_protocol: "v2-source-first",
    source,
    references,
    route,
    candidates: [{ ...first, position: 1 }],
    requested_positions: [1],
  };
  async function register(name, manifest, fail, folder = root) {
    const { binding_sha256 } = await deriveBinding(manifest, folder);
    const reports = [];
    for (const scope of ["source_identity", "route_context"]) {
      const positions = manifest.candidates.map((c, i) => {
        const predecessor_sha256 = manifest.candidates[i - 1]?.sha256 ?? null;
        const verdict = fail && i === 1 && scope === "source_identity" ? "FAIL" : "PASS";
        const box = { seen_as: "Test square", source_diffs: [], predecessor_diffs: [], verdict };
        const sheet = {
          ...references[0],
          landmark: "box",
          source_sha256: references[0].sha256,
          candidate_sha256: c.sha256,
          predecessor_sha256,
        };
        return {
          position: i + 1,
          candidate_sha256: c.sha256,
          native_sha256: c.sha256,
          predecessor_sha256,
          verdict,
          evidence: "Synthetic color fixture",
          buildings: { box },
          comparison_sheets: [sheet],
        };
      });
      const judge_id = "test-" + scope;
      const report = { kind: "image-led-preview-judge-v2", judge_id, scope, positions, binding_sha256 };
      reports.push({ ...(await save(name + "-" + scope + ".json", report, folder)), judge_id, scope });
    }
    const pin = await save(name + ".json", { ...manifest, binding_sha256, reports }, folder);
    await registerPreviewReview(pin.path, folder);
    return pin;
  }
  const ledger = await register("first-review", base, false);
  const next = async (name, color, target, fail = false) => {
    const native = await save(name + ".png", await solid(color));
    const conditioning = target ? [target.native, first] : [first];
    const request = await save(name + "-request.json", {
      position: 2,
      source: "map.png",
      predecessor: first.path,
      references: conditioning.map((c) => c.path.slice(0, -4)),
      repair_of: target?.native.path,
    });
    const continuation = { native, request, conditioning, ledger, ...(target ? { repair: target.pin } : {}) };
    const current = {
      ...base,
      candidates: [...base.candidates, { position: 2, ...native }],
      requested_positions: [1, 2],
      route: { ...route, route_intent: intent(1), prior: [{ position: 2, image: first }], continuation },
    };
    const pin = await register(name, current, fail);
    return { native, pin, current };
  };
  return { root, first, ledger, next, register, solid };
}

test("a midpoint needs its own review and the unchanged original journal", async (t) => {
  const { root, next, register, solid } = await fixture(t);
  const end = await next("end", "#297");
  await register("original.reviewed", end.current, false);
  const dir = await mkdtemp(resolve(tmpdir(), "map-insert-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const name of ["original.reviewed.json", "map.png", "box.png", "first.png", "end.png", "start.json"]) {
    await copyFile(resolve(root, name), resolve(dir, name));
  }
  await copyFile(resolve(root, REVIEW_INDEX), resolve(dir, "original-journal.jsonl"));
  await writeFile(resolve(dir, REVIEW_INDEX), "");
  const plan = JSON.parse(await readFile(resolve(root, "plan.json")));
  plan.pixels.splice(1, 0, [32, 24]);
  plan.labels.splice(1, 0, "Middle");
  await writeFile(resolve(dir, "plan.json"), JSON.stringify(plan));
  await writeFile(resolve(dir, "bend-route.png"), await solid("#999"));
  await writeFile(resolve(dir, "i1.png"), await solid("#299"));
  const request = {
    position: 2,
    source: "map.png",
    predecessor: "first.png",
    destination: "end.png",
    references: ["first", "end"],
  };
  await writeFile(resolve(dir, "i1-inputs.json"), JSON.stringify(request));
  const args = [dir, "i1", root, "original"];
  const proposal = await insertView(...args);
  await assert.rejects(readInsertedBook(...args));
  await register("i1.reviewed", proposal, false, dir);
  const result = await readInsertedBook(...args);
  assert.deepEqual(
    result.frames.map((f) => f.name),
    ["A", "Middle", "B"],
  );
  await register("another-review", end.current, false);
  await assert.rejects(readInsertedBook(...args));
});

test("the viewer includes only cleared pixels and honors later audits of a corrected position", async (t) => {
  const { root, first, ledger, next, register } = await fixture(t);
  await assert.rejects(readBook(root, ledger.path), /Complete all positions/);
  const bad = await next("wrong", "#900", null, true);
  await assert.rejects(readBook(root, bad.pin.path), /review status/);
  const retry = await next("retry", "#910", bad, true);
  const final = await next("final", "#090", retry);
  const book = await readBook(root, final.pin.path);
  assert.deepEqual(
    book.frames.map((f) => f.sha256),
    [first.sha256, final.native.sha256],
  );
  const extra = await next("uncalled", "#950", final);
  await assert.rejects(readBook(root, extra.pin.path), /review status/);
  await register("later-audit", final.current, true);
  await assert.rejects(readBook(root, final.pin.path), /review status/);
});

const exporter = fileURLToPath(new URL("./export.mjs", import.meta.url));
function runExport(root, out, ...args) {
  return execFileSync(process.execPath, ["--import", "tsx", exporter, root, out, ...args], { stdio: "pipe" });
}

async function payload(path) {
  const html = await readFile(path, "utf8");
  const block = html.match(/<script type="application\/json" id="book">(.+?)<\/script>/);
  assert(block);
  return { html, book: JSON.parse(block[1]) };
}

test("bundle the exact accepted pictures and block changes to the final picture", async (t) => {
  const { root, next, register, first, solid } = await fixture(t);
  const end = await next("end", "#297");
  await register("walk.reviewed", end.current, false);
  const out = resolve(root, "export");
  runExport(root, out, "walk");
  const { html, book } = await payload(resolve(out, "share.html"));
  assert.match(html, /data-share="true"/);
  assert(!html.includes(root));
  assert.doesNotMatch(html, /data:video|test-source_identity|id="decision"|first-review\.json/);
  assert.deepEqual(book.frames.map((f) => sha256(Buffer.from(f.image.split(",")[1], "base64"))),
    [first.sha256, end.native.sha256]);
  assert.deepEqual((await payload(resolve(out, "index.html"))).book, book);
  assert.throws(() => runExport(root, out, "walk", "--film"), /excludes generated video/);
  await writeFile(resolve(root, "end.png"), await solid("#396"));
  assert.throws(() => runExport(root, resolve(root, "changed"), "walk"));
  await assert.rejects(readFile(resolve(root, "changed/share.html")), { code: "ENOENT" });
});

test("plan from the original map without reading any adjacent candidate files", async (t) => {
  const { root, solid } = await fixture(t);
  const source = resolve(root, "map.png");
  const out = resolve(root, "new");
  await writeFile(resolve(root, "unreviewed.png"), await solid("#311"));
  runExport(source, out, "--map");
  const { book, html } = await payload(resolve(out, "planner.html"));
  assert.deepEqual(book.frames, []);
  assert.deepEqual(book.points, []);
  assert.equal(book.source.sha256, sha256(await readFile(source)));
  assert(!html.includes(root));
  await assert.rejects(readFile(resolve(out, "share.html")), { code: "ENOENT" });
  assert.throws(() => runExport(source, out, "--map", "--motion"));
});
