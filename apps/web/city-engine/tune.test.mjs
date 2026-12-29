// The color match against a small model of the page: light, material, tone curve. usage: node --test tune.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { MEAN } from "./rules.mjs";
import { apart, BRIGHT, DARK, fit, groups, LEAVES, linear, margin, MEADOW, painted, points, SHADED, SUNNY, undo, usual } from "./tune.mjs";

// The tone curve of the page (ACES in three.js), with the brightness of the hour
const mixed = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]),
  screen = (light, bright) =>
    mixed(
      [
        [1.60475, -0.53108, -0.07367],
        [-0.10208, 1.10813, -0.00605],
        [-0.00327, -0.07276, 1.07602],
      ],
      mixed(
        [
          [0.59719, 0.35458, 0.04823],
          [0.076, 0.90834, 0.01566],
          [0.0284, 0.13383, 0.83777],
        ],
        light.map((v) => (v * bright) / 0.6),
      ).map((v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081)),
    ).map((v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

const curve = (v) => {
  const y = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081),
    s = Math.max(0, Math.min(1, y));
  return 255 * (s <= 0.0031308 ? s * 12.92 : 1.055 * s ** (1 / 2.4) - 0.055);
};
const CITY = {
  scene: {},
  models: [{}, {}, {}],
  colors: { walls: "#968a78" },
  houses: Array.from({ length: 9 }, (_, i) => [...Array(11).fill(0), [150 + i, 90, 60], [205, 190, 160]]),
};
const SUN = [1.9, 1.7, 1.3],
  SHADE = [0.7, 0.8, 1];
const page = (m, city = CITY) => {
  // what the page would show with these numbers
  const p = painted(city),
    at = (albedo, gain, sun) =>
      albedo.map((a, i) => Math.round(curve(a * gain[i] * m.light * (SHADE[i] * m.soft[i % m.soft.length] + sun * SUN[i])))),
    stone = linear(p.wall),
    tiles = linear(p.roofs);
  return {
    walls: at(stone, m.walls, 0.7),
    roofs: at(tiles, m.roofs, 0.8),
    bright: at(tiles, m.roofs, 1),
    dark: at(tiles, m.roofs, 0),
    paving: at([0.12, 0.11, 0.1], m.paving, 0.8),
    leaves: at([0.05, 0.09, 0.04], m.leaves, 0.6),
    0: at([0.3, 0.25, 0.2], m.bodies[0], 0.7),
    1: at([0.2, 0.2, 0.2], m.bodies[1], 0.7),
  };
};
const run = async (want, city = CITY, show = page) => (await fit(city, want, (m) => show(m, city))).m;

test("the tone curve and its way back belong together", () => {
  for (const c of [
    [40, 120, 200],
    [90, 90, 90],
    [230, 210, 170],
  ])
    undo(c).forEach((v, i) => assert.ok(Math.abs(curve(v) - c[i]) < 0.6));
});
test("the city gets the colors of the painting", async () => {
  const want = {
      walls: [178, 160, 130],
      roofs: [170, 105, 70],
      bright: [190, 120, 78],
      dark: [120, 78, 60],
      paving: [160, 145, 120],
      leaves: [70, 100, 60],
      0: [150, 130, 105],
      1: [120, 118, 112],
    },
    m = await run(want);
  assert.ok(apart(want, page(m)) < 6, "still " + apart(want, page(m)));
});
test("what nobody measured keeps its usual color, and a body that nobody saw gets the brightness of the others", async () => {
  const m = await run({ walls: [178, 160, 130], roofs: [170, 105, 70], 0: [150, 130, 105], 1: [120, 118, 112] });
  for (const n of ["sand", "meadow", "green", "flags", "water"]) assert.deepEqual(m[n], [1, 1, 1], n);
  const mid = (b) => Math.exp(b.reduce((s, v) => s + Math.log(v), 0) / 3),
    [a, b, c] = m.bodies.map(mid);
  assert.ok(c > 0.5 * Math.min(a, b) && c < 2 * Math.max(a, b), [a, b, c].join(" "));
  assert.ok(m.light > 0.05 && m.light < 3, "light " + m.light);
});
test("pale roofs on paper are not brighter than their picture can be", async () => {
  const city = { ...CITY, houses: CITY.houses.map((h) => [...h.slice(0, 11), [230, 210, 170], [235, 220, 185]]) },
    m = await run({ roofs: [228, 208, 168] }, city);
  assert.ok(Math.max(...linear([230, 210, 170]).map((v, i) => (v / MEAN.tiles[i]) * m.roofs[i])) < 1.61);
});
test("a material that the page does not show at its points keeps its usual color, and the others still get theirs", async () => {
  const want = { walls: [178, 160, 130], roofs: [170, 105, 70], leaves: [114, 125, 73], flags: [233, 218, 190], paving: [160, 145, 120] },
    show = (m, city) => ({ ...page(m, city), leaves: [160, 180, 101], flags: [226, 209, 165] }), // sand between palms, and people on a square
    m = await run(want, CITY, show);
  assert.deepEqual(
    [m.leaves, m.flags],
    [
      [1, 1, 1],
      [1, 1, 1],
    ],
  );
  const got = page(m);
  for (const n of ["walls", "roofs", "paving"]) want[n].forEach((v, i) => assert.ok(Math.abs(v - got[n][i]) < 8, n + " " + got[n]));
});
test("a wall that never answers does not make the light brighter, and the others still get their colors", async () => {
  const want = { walls: [205, 191, 159], roofs: [160, 123, 90], paving: [160, 145, 120], 0: [150, 130, 105], 1: [120, 118, 112] },
    lawn = [154, 148, 110], // a tree or a bank of earth stands before the wall
    m = await run(want, CITY, (m, city) => ({ ...page(m, city), walls: lawn })),
    usual = await run(Object.fromEntries(Object.entries(want).filter(([n]) => n !== "walls")));
  assert.ok(Math.abs(Math.log(m.light / usual.light)) < 0.3, `light ${m.light}, without the wall ${usual.light}`);
  const got = page(m);
  for (const n of ["roofs", "paving"]) want[n].forEach((v, i) => assert.ok(Math.abs(v - got[n][i]) < 8, n + " " + got[n]));
});
test("roofs under snow tell how light the shade is, although the page never makes them as white as paper", async () => {
  const want = { roofs: [160, 123, 90], bright: [250, 251, 250], dark: [171, 188, 201] }, // the snow lies on a part of the roofs only
    share = (c) => linear(c.dark).reduce((a, b) => a + b) / linear(c.bright).reduce((a, b) => a + b),
    m = await run(want);
  assert.ok(Math.abs(Math.log(share(page(m)) / share(want))) < 0.15, `${share(page(m))} and not ${share(want)}, soft ${m.soft}`);
});
test("points belong to their material, and the usual color is the one of the brighter part", () => {
  const seen = Uint8Array.from([0, 1, 1, 1, 1, 2, DARK, BRIGHT, 7, 9, LEAVES, MEADOW]),
    g = groups(seen);
  assert.deepEqual(g, { walls: [1, 2, 3, 4], roofs: [5, 6, 7], dark: [6], bright: [7], 0: [8], 2: [9], leaves: [10], meadow: [11] });
  const rgba = new Uint8Array(40);
  [
    [9, 9, 9],
    [200, 100, 50],
    [202, 102, 52],
    [10, 5, 0],
  ].forEach((c, k) => rgba.set(c, (k + 1) * 4));
  assert.deepEqual(usual(rgba, g.walls), [200, 100, 50]);
});
test("where all roofs are flat, the walls of the houses tell how light the shade is", () => {
  assert.deepEqual(groups(Uint8Array.from([2, SHADED, SUNNY, SHADED])), { roofs: [0], dark: [1, 3], bright: [2] });
});
test("a large picture is compared at every second point, and its lowest row comes first", () => {
  const [w, h] = [8, 4],
    seen = Uint8Array.from({ length: w * h }, (_, i) => i),
    all = points(seen, w, h);
  assert.deepEqual([all.w, all.h, all.least, ...all.up.subarray(0, 3)], [8, 4, 60, 24, 25, 26]);
  const some = points(seen, w, h, 8);
  assert.deepEqual([some.w, some.h, some.least, ...some.up], [4, 2, 15, 25, 27, 29, 31, 9, 11, 13, 15]);
});
test("the mist beside the painting is blue over the sea and green over the meadow", () => {
  const w = 200,
    h = 112,
    at = (x, y) => (y > 90 ? [53, 93, 114] : x < 40 ? [140, 160, 90] : y < 20 ? [120, 120, 125] : [200, 60, 40]), // the sea below, a meadow at the left, mountains above, red roofs in the middle
    rgba = Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => [...at((i >> 2) % w, Math.floor((i >> 2) / w)), 255][i & 3]);
  const lens = { tilt: 38, fov: 24, width: 1664, height: 928, distance: 600 },
    bright = 1.02,
    got = margin(rgba, w, h, lens, [0, -60], Array(33).fill(230), bright),
    like = (k, c) => screen(got[k], bright).forEach((v, i) => assert.ok(Math.abs(v - c[i]) < 6, `direction ${k}: ${screen(got[k], bright)} on the screen for ${c}`));
  assert.equal(got.length, 33);
  like(8, [53, 93, 114]); // toward the painter
  like(16, [140, 160, 90]);
  like(24, [120, 120, 125]);
  assert.deepEqual(got[0], got[32]);
});
test("one small field at the edge of the painting does not color that whole side", () => {
  const w = 200,
    h = 112,
    [grass, wheat] = [[140, 160, 90], [235, 190, 100]],
    at = (x, y) => (x > 187 && y > 35 && y < 47 ? wheat : grass),
    rgba = Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => [...at((i >> 2) % w, Math.floor((i >> 2) / w)), 255][i & 3]),
    [red] = screen(margin(rgba, w, h, { tilt: 38, fov: 24, width: 1664, height: 928, distance: 600 }, [0, -60], Array(33).fill(230), 1)[0], 1);
  assert.ok(red < grass[0] + (wheat[0] - grass[0]) * 0.4, `${red} is the wheat`);
});
