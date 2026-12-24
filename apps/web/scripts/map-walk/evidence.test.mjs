import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import sharp from "sharp";
import { sha256 } from "../image-led-preview-gate.mjs";
import { checkCrop, inspectLink, inspectRepair, mapOnly } from "./evidence.mjs";

function pair() {
  const frames = ["a", "b", "c"].map((name) => ({ path: name + ".png", sha256: sha256(name) }));
  const candidates = frames.map((f, i) => ({ ...f, position: i + 1 }));
  const route = {
    start: { position: { x: 0, y: 0 } },
    points: [
      { x: 0, y: 0 },
      { x: 0.5, y: 0.25 },
      { x: 1, y: 0 },
    ],
    plan: { sha256: sha256("plan") },
    route_drawing: { sha256: sha256("drawing") },
  };
  const previous = {
    source: { sha256: sha256("map") },
    references: [{ id: "gate" }],
    candidates: candidates.slice(0, 2),
    route,
  };
  const next = structuredClone({
    ...previous,
    candidates,
    route: {
      ...route,
      prior: frames.slice(0, 2).map((image, i) => ({ position: i + 2, image })),
      continuation: { conditioning: [frames[1]], native: frames[2] },
    },
  });
  return { next, previous };
}
test("a link retains the entire earlier route and its latest picture", () => {
  const { next, previous } = pair();
  inspectLink(next, previous);
  next.route.continuation.conditioning[0] = next.route.prior[0].image;
  assert.throws(() => inspectLink(next, previous), /last approved/);
});
function repair() {
  const { next: target, previous } = pair();
  target.route.continuation.ledger = { path: "b.reviewed.json", sha256: sha256("review") };
  const next = structuredClone(target);
  const link = next.route.continuation;
  link.repair = { path: "c.reviewed.json", sha256: sha256("rejection") };
  link.conditioning.unshift(structuredClone(link.native));
  link.native = { path: "edited.png", sha256: sha256("edit") };
  next.candidates[2] = { ...link.native, position: 3 };
  return { target, previous, next };
}
test("a repair uses the rejected image and the last approved view of the same route", () => {
  const { next, previous, target } = repair();
  inspectLink(next, previous);
  inspectRepair(next, target, previous);
  next.route.continuation.conditioning.pop();
  assert.throws(() => inspectLink(next, previous), /last approved/);
});
test("a repair must refer to the exact rejected image, review and path", () => {
  for (const change of ["file", "review", "points", "reuse"]) {
    const { next, target, previous } = repair();
    const link = next.route.continuation;
    if (change === "file") link.conditioning[0].sha256 = sha256("another file");
    if (change === "review") target.route.continuation.ledger.sha256 = sha256("another ledger");
    if (change === "points") target.route.points.pop();
    if (change === "reuse") link.native.sha256 = link.conditioning[0].sha256;
    assert.throws(() => inspectRepair(next, target, previous));
  }
});
for (const key of ["start", "points", "plan", "route_drawing", "prior"]) {
  test("a change to " + key + " blocks the gallery", () => {
    const { next, previous } = pair();
    next.route[key] = null;
    assert.throws(() => inspectLink(next, previous));
  });
}
test("a change to a previous picture, the native file or the source blocks a link", () => {
  for (const item of ["earlier", "file", "map"]) {
    const { next, previous } = pair();
    if (item === "earlier") next.candidates[0].sha256 = sha256("different");
    if (item === "file") next.route.continuation.native.path = "new.png";
    if (item === "map") next.source.sha256 = sha256("new map");
    assert.throws(() => inspectLink(next, previous));
  }
});
test("the camera draft has only the original pixels and rejects a different map", async (t) => {
  const dir = await mkdtemp(resolve(tmpdir(), "map-plan-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = resolve(dir, "map.png");
  const img = await sharp({ create: { width: 160, height: 80, channels: 3, background: "#035" } })
    .png()
    .toBuffer();
  await writeFile(file, img);
  const plan = {
    name: "Test",
    city: "City",
    pixels: [
      [20, 10],
      [40, 20],
    ],
    source_sha256: sha256(img),
    references: [],
    frames: [{ image: "hidden" }],
  };
  await writeFile(resolve(dir, "plan.json"), JSON.stringify(plan));
  const book = await mapOnly(dir);
  assert.deepEqual(book.frames, []);
  assert.deepEqual(book.points, [
    { x: 0.125, y: 0.125 },
    { x: 0.25, y: 0.25 },
  ]);
  assert(!JSON.stringify(book).includes("hidden"));
  await writeFile(file, "different");
  await assert.rejects(mapOnly(dir), /original review/);
});
test("a crop is correct when its pixels are the pixels of the map", async () => {
  const picture = (svg) => sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48">' + svg + "</svg>"));
  const map = await picture('<rect width="64" height="48" fill="#cba"/><rect x="20" width="9" height="30" fill="#345"/>')
    .png()
    .toBuffer();
  const place = { left: 16, top: 8, width: 24, height: 20 };
  const crop = await sharp(map).extract(place).png({ compressionLevel: 0 }).toBuffer();
  assert.notEqual(sha256(crop), sha256(await sharp(map).extract(place).png().toBuffer()));
  await checkCrop(map, place, crop);
  await assert.rejects(checkCrop(map, { ...place, left: 17 }, crop), /crop/);
  const blank = { left: 0, top: 31, width: 20, height: 12 };
  const turned = await sharp(map).extract({ ...blank, width: 12, height: 17 }).resize(12, 20).png().toBuffer();
  await assert.rejects(checkCrop(map, blank, turned), /crop/);
});
