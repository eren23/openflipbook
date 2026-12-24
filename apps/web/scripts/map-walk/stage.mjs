import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { deriveBinding, secureFile, sha256 } from "../image-led-preview-gate.mjs";
import { plan, restore } from "../../components/fieldbook/map-walk/route.ts";
import { checkCrop } from "./evidence.mjs";

export function drawing(source, shots) {
  const px = ({ point: p }) => [p.x * source.width, p.y * source.height];
  const line = shots.map((s) => px(s).join(",")).join(" ");
  const stops = shots.map((s) => {
    const [x, y] = px(s);
    return (
      '<g transform="translate(' +
      x +
      " " +
      y +
      ')"><path d="M0 -6L-5 -19L5 -19Z" fill="#ffd075" stroke="#0c2531" transform="rotate(' +
      s.look_degrees +
      ')"/><circle r="7" stroke="#103e43" stroke-width="2" fill="#fff3ca"/><text text-anchor="middle" y="3.5" font-size="10">' +
      s.position +
      "</text></g>"
    );
  });
  return Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      source.width +
      '" height="' +
      source.height +
      '"><polyline points="' +
      line +
      '" stroke="#123b46" stroke-width="5" fill="none"/><polyline points="' +
      line +
      '" stroke="#fcc668" stroke-width="2" fill="none"/>' +
      stops.join("") +
      "</svg>",
  );
}
export function landmarks(input) {
  assert(
    Array.isArray(input) && input.length > 0 && input.length <= 8,
    "Choose 1 to 8 landmarks before you save the plan.",
  );
  return input.map(({ id, label, source_rectangle: r }) => {
    assert.match(id, /^[a-z][a-z0-9-]{0,40}$/);
    assert(typeof label === "string" && label.trim() && label.length <= 100);
    const { left, top, width, height } = r;
    return { id, label, source_rectangle: { left, top, width, height } };
  });
}
function cues({ shots, route }) {
  return shots.map(({ position, height, look_degrees, angle }, i) => {
    const step = route.checkpoints[i];
    return (
      "View " +
      position +
      ". Path cue on the map is " +
      step.turn +
      ". Use the " +
      height.toLowerCase() +
      " viewpoint. Aim " +
      Math.round(look_degrees) +
      " degrees clockwise from the top of the map with a " +
      angle +
      " degree view angle. Treat angles as drawing cues."
    );
  });
}
async function readMap(file, source) {
  const raw = await readFile(file);
  assert.equal(sha256(raw), source.sha256, "Choose the matching original picture.");
  assert(raw.length <= 32 * 1024 * 1024);
  const art = sharp(raw, { limitInputPixels: 4096 * 4096 });
  const m = await art.metadata();
  assert(["png", "webp", "jpeg"].includes(m.format));
  const png = m.format === "png" && !m.orientation ? raw : await art.rotate().png().toBuffer();
  const { width, height } = await sharp(png).metadata();
  assert.deepEqual([width, height], [source.width, source.height]);
  return png;
}
export async function stage(file, settings, root) {
  const data = await readFile(settings);
  assert(data.length < 500000);
  const draft = JSON.parse(data);
  const png = await readMap(file, draft.source);
  const cameras = restore(draft.source, draft);
  const refs = landmarks(draft.landmarks);
  const source = { ...draft.source, sha256: sha256(png) };
  const recipe = plan(source, cameras, refs);
  const steps = cues(recipe);
  const guide = await sharp(png)
    .composite([{ input: drawing(source, recipe.shots) }])
    .png()
    .toBuffer();
  const summary = {
    city: basename(file),
    name: "Camera study",
    source_sha256: source.sha256,
    original_sha256: draft.source.sha256,
    pixels: cameras.map(({ point }) => [point.x * source.width, point.y * source.height]),
    labels: recipe.shots.map((s) => "View " + s.position),
    steps,
    references: refs,
  };
  const names = refs.map((_, i) => "reference-" + (i + 1));
  const initial = {
    source: "map.png",
    position: 1,
    predecessor: null,
    references: ["map", "route", ...names],
    prompt: [
      "Draw the first street picture from the map, the path and the original source crops.",
      steps[0],
      "Keep building shapes, street widths, openings and fixtures. Follow the first marker. Omit the diagram and all map labels.",
    ].join(" "),
  };
  await mkdir(root, { mode: 0o700 });
  const save = (name, value) =>
    writeFile(join(root, name), Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
  await save("map.png", png);
  await save("route.png", guide);
  await save("plan.json", summary);
  await save("s1-inputs.json", initial);
  for (const [i, ref] of refs.entries())
    await save(names[i] + ".png", await sharp(png).extract(ref.source_rectangle).png().toBuffer());
}
export async function firstView(root, id) {
  assert.match(id, /^s[1-9]\d*$/);
  const bytes = async (name) => readFile(await secureFile(root, name));
  const pin = async (path) => {
    const b = await bytes(path);
    return { path, sha256: sha256(b), bytes: b.length };
  };
  const summary = JSON.parse(await bytes("plan.json"));
  const file = id + "-inputs.json";
  const request = JSON.parse(await bytes(file));
  assert.equal(request.position, 1);
  assert.equal(request.source, "map.png");
  assert.equal(request.predecessor, null);
  assert.deepEqual(request.references, [
    "map",
    "route",
    ...summary.references.map((_, i) => "reference-" + (i + 1)),
  ]);
  const map = await bytes("map.png");
  const { width, height } = await sharp(map).metadata();
  const source = { ...(await pin("map.png")), width, height };
  assert.equal(summary.source_sha256, source.sha256);
  const references = [];
  for (const [i, ref] of landmarks(summary.references).entries()) {
    const name = "reference-" + (i + 1) + ".png";
    await checkCrop(map, ref.source_rectangle, await bytes(name));
    references.push({ ...ref, ...(await pin(name)) });
  }
  const points = summary.pixels.map(([x, y]) => ({ x: x / width, y: y / height }));
  const { imageLedRouteIntent } = await import("../../lib/image-led-route-intent.ts");
  const intent = imageLedRouteIntent({ source, points, landmarks: references, checkpointIndex: 0 });
  const native = await pin(id + ".png");
  assert(![source, ...references].some((ref) => ref.sha256 === native.sha256));
  const conditioning = await Promise.all(request.references.map((name) => pin(name + ".png")));
  const start = {
    position: points[0],
    heading: { frame: "source-image-estimated", heading_degrees: intent.checkpoints[0].heading_degrees },
    seed: null,
    note: request.prompt,
    inputs: await pin(file),
    conditioning,
    native,
  };
  const route = {
    registration: "estimated",
    stage: "start",
    points,
    plan: await pin("plan.json"),
    route_drawing: await pin("route.png"),
    start,
    route_intent: intent,
    prior: null,
  };
  const manifest = {
    kind: "image-led-preview-manifest-v1",
    review_protocol: "v2-source-first",
    source,
    references,
    route,
    candidates: [{ position: 1, ...native }],
    requested_positions: [1],
    reports: [],
  };
  const { binding_sha256 } = await deriveBinding(manifest, root);
  return { ...manifest, binding_sha256 };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await stage(...process.argv.slice(2));
