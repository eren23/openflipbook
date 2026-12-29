import assert from "node:assert/strict";
import { test } from "node:test";
import { STAYS } from "./glsl.mjs";
import { asked, pack, part, plate, SIZE, unpack, view } from "./views.mjs";

const app = {},
  page = { parent: app, location: { origin: "http://localhost:3000" } },
  ask = { source: app, origin: "http://localhost:3000", data: { type: "app", what: "take", id: "view-1" } };

test("only the app around this page can ask for something", () => {
  assert.equal(asked(ask, page), ask.data);
  for (const other of [
    { origin: "https://other.example" },
    { source: {} },
    { source: page },
    { data: { type: "city", what: "take" } },
    { data: "take" },
    { data: null },
  ])
    assert.equal(asked({ ...ask, ...other }, page), null, JSON.stringify(other));
  const alone = { location: page.location };
  alone.parent = alone;
  assert.equal(asked({ ...ask, source: alone }, alone), null, "a page without an app around it does not listen to itself");
});

// five points: a wall, a wall behind a person, crystals, the sky, a person before the sky
const solid = [1, 1, 0.25, 0, 0],
  far = [0.5, 0.25, 0.125, 0, 0],
  bare = { coated: new Uint8ClampedArray(20).fill(100), data: Float32Array.from(solid.flatMap((a, i) => [far[i], 0, 0, a])) },
  all = { coated: Uint8ClampedArray.from(bare.coated, (v, i) => (Math.floor(i / 4) % 3 === 1 ? v + 40 : v)) },
  half = Uint16Array.from([14336, 13312, 12288, 0, 0]); // the same distances as half floats

test("the third picture holds the distance of each point and what stands there", () => {
  const got = pack(bare, all, half);
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((i) => got[i * 4 + 2]),
    [255, 32, 96, 64, 0],
  );
  assert.ok(
    [3, 7, 11, 15, 19].every((i) => got[i] === 255),
    "a transparent point would lose its numbers in a picture file",
  );
});

test("paint that comes back lies at the same distance", () => {
  const { rgba, dist } = unpack(Uint8ClampedArray.from(all.coated), pack(bare, all, half));
  assert.deepEqual([...dist], [...half]);
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((i) => rgba[i * 4 + 3]),
    [255, 32, 96, 64, 0],
    "blue says how much of the paint counts",
  );
  assert.equal(rgba[4], 140);
});

test("a view tells the painter all that it needs", () => {
  const camera = { at: [1, 2, 3], yaw: 0.5, pitch: 0.1, fov: 62, ...SIZE },
    got = view(camera, { bare, all, half, shows: [] }, (data) => "picture of " + data.length / 4);
  assert.deepEqual(got, { ...camera, shows: [], full: "picture of 5", bare: "picture of 5", depth: "picture of 5" });
});

test("a landmark has a share of the picture and a place in it", () => {
  const on = new Uint8Array(20); // 5 wide, 4 high
  on[6] = on[7] = on[11] = 1;
  assert.deepEqual(part(on, 5), { share: 0.15, box: [0.2, 0.25, 0.4, 0.5] });
  assert.equal(part(new Uint8Array(20), 5).share, 0);
});

test("only a plate with a safe name and real numbers can hang", () => {
  const good = { id: "view-a1", at: [1, 2, 3], yaw: 0.5, pitch: 0, fov: 62, ...SIZE };
  assert.deepEqual(plate({ ...good, more: "x" }), good);
  for (const wrong of [
    { id: "painting" },
    { id: "view-../a" },
    { id: "view-A" },
    { at: [1, 2] },
    { at: [1, 2, "3"] },
    { yaw: NaN },
    { fov: 0 },
    { w: 640 },
  ])
    assert.throws(() => plate({ ...good, ...wrong }), /cannot hang/, JSON.stringify(wrong));
  assert.throws(() => plate(undefined), /cannot hang/);
});

test("a painted door stays when you stand before it, and coarse paint goes away", () => {
  const step = (a, b, x) => ((t) => t * t * (3 - 2 * t))(Math.min(1, Math.max(0, (x - a) / (b - a)))),
    left = new Function("big", "dens", "smoothstep", "max", "BLUR", `return ${STAYS};`), // the words that the drawing program has, too
    stays = (big, dens) => left(big, dens, step, Math.max, 2.4);
  for (const big of [0.5, 3, 12, 40]) assert.equal(stays(big, 30), 1, `30 points per metre, each ${big} points wide on the screen`);
  assert.equal(stays(1, 4), 1, "far away coarse paint is as good as any");
  assert.equal(stays(6, 4), 0, "up close it is only a stain");
});
