// A free check before the film: estimated depth, the settings of the camera and a rough preview.
// These numbers are estimates in one picture. They are not measurements of a real place.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { prepareDepth } from "../../components/fieldbook/depth.ts";
import { depthAssets } from "../fieldbook-depth.mjs";
import { cameraPath, checkpointsOf, readJson } from "./folder.mjs";

// The provider returns frames of this size for a picture in 16:9.
const frame = { width: 1344, height: 768 };
const eye = 1.6; // The height of the eye sets the unit. The phone recording uses the same unit.
const { atan, PI, round, max, min } = Math;

/** The depth model of the studio. It gives a high value for a near part. */
async function modelNearness(png) {
  const files = await depthAssets().catch((error) => assert.fail(error.code === "ENOENT" ? "Get the depth model first: pnpm fieldbook:setup" : error.message));
  const data = (name) => Buffer.from(files[name], "base64");
  // The runtime is a browser script. It works in Node with these two paths.
  const runtime = new Function(data("ort.wasm.min.js").toString() + ";return ort")();
  runtime.env.wasm.numThreads = 1;
  runtime.env.wasm.wasmBinary = data("ort-wasm-simd-threaded.wasm");
  runtime.env.wasm.wasmPaths = { mjs: new URL("../../public/fieldbook/runtime/ort-wasm-simd-threaded.mjs", import.meta.url).href };
  const model = await runtime.InferenceSession.create(data("model.onnx"), { executionProviders: ["wasm"] });
  const original = await sharp(png).metadata();
  const { width, height } = prepareDepth(original.width, original.height);
  const rgb = await sharp(png).removeAlpha().resize(width, height, { fit: "fill" }).raw().toBuffer();
  const mean = [0.485, 0.456, 0.406],
    deviation = [0.229, 0.224, 0.225];
  const count = width * height;
  const input = Float32Array.from({ length: 3 * count }, (_, i) => {
    const c = Math.floor(i / count);
    return (rgb[(i % count) * 3 + c] / 255 - mean[c]) / deviation[c];
  });
  const output = await model.run({ [model.inputNames[0]]: new runtime.Tensor("float32", input, [1, 3, height, width]) });
  const depth = output[model.outputNames[0]];
  const [rows, columns] = depth.dims.slice(-2);
  await model.release();
  return { width: columns, height: rows, data: Float32Array.from(depth.data) };
}

// Read a value between the cells of the map. The position is in pixels of the picture.
function sampler({ width, height, data }, size) {
  return (x, y) => {
    const u = max(0, min(width - 1.001, (x * width) / size.width - 0.5));
    const v = max(0, min(height - 1.001, (y * height) / size.height - 0.5));
    const i = Math.floor(v) * width + Math.floor(u),
      a = u % 1,
      b = v % 1;
    return (data[i] * (1 - a) + data[i + 1] * a) * (1 - b) + (data[i + width] * (1 - a) + data[i + width + 1] * a) * b;
  };
}

/** The visible floor sets the scale. On a level floor, nearness grows with the distance below the eye line. */
export function fitFloor(map, { focal, meets, floor }, size) {
  const value = sampler(map, size);
  const points = floor.flatMap(([left, top, right, bottom]) => {
    const found = [];
    for (let y = top + 2; y < bottom; y += 4)
      for (let x = left + 2; x < right; x += 4) if (y > meets[1] + 8) found.push([(y - meets[1]) / (eye * focal), value(x, y)]);
    return found;
  });
  assert(points.length > 50, "Mark a part of the floor below the point where the edges of the way meet.");
  const average = (pick) => points.reduce((sum, p) => sum + pick(p), 0) / points.length;
  const x0 = average((p) => p[0]),
    y0 = average((p) => p[1]);
  const slope = average((p) => (p[0] - x0) * (p[1] - y0)) / average((p) => (p[0] - x0) ** 2);
  const base = y0 - slope * x0;
  const error = Math.sqrt(average((p) => (slope * p[0] + base - p[1]) ** 2) / average((p) => (p[1] - y0) ** 2));
  const at = (x, y) => 1 / max(1 / 60, min(1 / 1.2, (value(x, y) - base) / slope));
  return { at, error };
}

const degrees = (value) => round((value * 1800) / PI) / 10 || 0;

/** The direction of the first picture against the direction of the walk. */
export function viewOf({ focal, meets: [x, y] }, { width, height }) {
  return { yaw_degrees: degrees(atan((width / 2 - x) / focal)), pitch_degrees: degrees(atan((y - height / 2) / focal)) };
}

/** Parts that touch must have about the same distance. */
export function compareContacts(at, parts, contacts) {
  return contacts.map((names) => {
    const distances = names.map((name) => {
      assert(parts?.[name], "Give the position of " + name + " in parts.");
      return at(...parts[name]);
    });
    // ponytail: one threshold for all pictures. Measure more films before you change it.
    return { names, distances, apart: max(...distances) / min(...distances) > 1.1 };
  });
}

/** Paint each point of the picture where the moved camera sees it. Grey areas were hidden before. */
export function render({ pixels, distance, width, height }, pose, focal) {
  const out = Buffer.alloc(width * height * 3, 105);
  const nearest = new Float32Array(width * height).fill(Infinity);
  const [a, b, c] = pose;
  for (let i = 0; i < distance.length; i++) {
    const z = distance[i];
    const p = [(((i % width) - width / 2) * z) / focal - a[3], ((Math.floor(i / width) - height / 2) * z) / focal - b[3], z - c[3]];
    const seen = [0, 1, 2].map((j) => a[j] * p[0] + b[j] * p[1] + c[j] * p[2]);
    if (seen[2] < 0.4) continue;
    const u = Math.floor((seen[0] / seen[2]) * focal + width / 2 + 1e-6);
    const v = Math.floor((seen[1] / seen[2]) * focal + height / 2 + 1e-6);
    // Fill the next three cells too. They close the gaps when a part grows up to double size.
    for (const [x, y] of [[u, v], [u + 1, v], [u, v + 1], [u + 1, v + 1]]) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const at = y * width + x;
      const own = x === u && y === v;
      if (own ? nearest[at] < seen[2] : nearest[at] <= seen[2]) continue;
      nearest[at] = seen[2];
      pixels.copy(out, at * 3, i * 3, i * 3 + 3);
    }
  }
  return out;
}

const label = (text) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="672" height="20"><rect width="90" height="20"/><text x="6" y="14" font-size="13" fill="#fff">${text}</text></svg>`);

// Show each stop and the middle of each part.
async function preview(png, size, at, focal, { c2w }, travel) {
  const { width, height } = frame;
  const scale = max(width / size.width, height / size.height);
  const left = (size.width * scale - width) / 2,
    top = (size.height * scale - height) / 2;
  const pixels = await sharp(png).removeAlpha().resize({ ...frame, fit: "cover", position: "centre" }).raw().toBuffer();
  const distance = Float32Array.from({ length: width * height }, (_, i) => at(((i % width) + left) / scale, (Math.floor(i / width) + top) / scale));
  const tiles = [];
  for (let i = 0; i < c2w.length; i += 36) {
    const pose = c2w[i].slice(0, 3).map((row) => [...row.slice(0, 3), row[3] * travel]);
    const view = render({ pixels, distance, width, height }, pose, focal * scale);
    const tile = await sharp(view, { raw: { width, height, channels: 3 } }).resize(672, 384).png().toBuffer();
    const place = { left: (tiles.length % 3) * 672, top: Math.floor(tiles.length / 3) * 384 };
    tiles.push({ input: await sharp(tile).composite([{ input: label((i / 24).toFixed(1) + " s"), left: 0, top: 0 }]).png().toBuffer(), ...place });
  }
  const sheet = { width: 672 * min(3, tiles.length), height: 384 * Math.ceil(tiles.length / 3), channels: 3, background: "#222" };
  return sharp({ create: sheet }).composite(tiles).jpeg({ quality: 88 });
}

/** Measure the start picture. Print the values for motion.json and write depth-preview.jpg. */
export async function measure(root, id, { log, nearness = modelNearness }) {
  const png = await readFile(join(root, id + ".png")).catch(() => assert.fail("There is no start picture yet."));
  const { width, height } = await sharp(png).metadata();
  const size = { width, height };
  const motion = await readJson(root, "motion.json");
  assert(motion.lens?.meets, "Set lens.meets in motion.json. It is the point in pixels of the start picture where the edges of the way meet.");
  // The first film moved like this lens. The floor is normally at the bottom of the picture.
  const usual = { focal: 0.787 * width, floor: [[0.3 * width, 0.85 * height, 0.7 * width, height]] };
  const lens = { ...usual, ...motion.lens };
  const { at, error } = fitFloor(await nearness(png), lens, size);
  log("The floor fits with an error of " + round(error * 100) + " percent." + (error > 0.3 ? " This is too much. Mark a free part of the floor in lens.floor." : ""));

  const all = [];
  for (let y = 2; y < height; y += 6) for (let x = 2; x < width; x += 6) all.push(at(x, y));
  const nearest = all.sort((a, b) => a - b)[Math.floor(all.length / 100)];
  log('The nearest part is ' + nearest.toFixed(1) + ' units away. In motion.json: "nearest": ' + Number(nearest.toFixed(1)));
  log("The first view against the direction of the walk. Start looks in motion.json with: " + JSON.stringify(viewOf(lens, size)).replace(/([:,])/g, "$1 "));
  for (const [name, point] of Object.entries(motion.parts ?? {})) log(name + ": " + at(...point).toFixed(1) + " units");
  for (const { names, distances, apart } of compareContacts(at, motion.parts, motion.contacts ?? []))
    if (apart) log(names.join(" and ") + " touch in the picture, but their distances are " + distances.map((d) => d.toFixed(1)).join(" and ") + ". The film can separate them. Repair the picture first.");

  const path = await cameraPath(motion, checkpointsOf(await readJson(root, "plan.json"), await sharp(join(root, "map.png")).metadata()));
  await (await preview(png, size, at, lens.focal, path, nearest / (motion.nearest ?? nearest))).toFile(join(root, "depth-preview.jpg"));
  log("Look at " + join(root, "depth-preview.jpg") + ". Grey areas are not in the start picture. The film model must invent them.");
  return { nearest, error };
}
