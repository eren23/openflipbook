// A city with land outside its wall: the edge of the city is not its wall, and the shore is a beach and no quay.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { land, WATER } from "./rules.mjs";
import { places } from "./places.mjs";
import { floors } from "./floors.mjs";
import { L, mesher, tree } from "./mesh.mjs";

const square = (r) => [
    [-r, -r],
    [r, -r],
    [r, r],
    [-r, r],
  ],
  far = 4000;
const island = (more = {}) => ({
  ground: [-200, -200, 400, 400],
  hills: [],
  stream: null,
  wall: square(40),
  open: [],
  towers: [],
  gates: [],
  bridges: [],
  boats: [],
  statues: [],
  places: [],
  edges: [],
  streets: [],
  squares: [],
  piers: [],
  districts: [{ look: {} }],
  country: {},
  scene: { beach: 1 },
  edge: square(150),
  water: [square(far), square(90)],
  ...more,
}); // sea around an island of 180 m
const name = (city, n) => places(city, land(city), null).filter((e) => e.name === n);

test("land between the wall and the edge belongs to the city", () => {
  const L = land(island());
  assert.ok(L.outside(0, 0) < 0 && L.outside(60, 0) < 0 && L.outside(100, 0) < 0, "a beach and a harbor are part of it");
  assert.ok(L.outside(180, 0) > 20);
  assert.ok(land(island({ edge: undefined })).outside(60, 0) > 10, "without an edge the wall is the edge");
});
test("a beach goes down into the water, a quay does not", () => {
  const L = land(island()),
    at = (x) => L.height(x, 0);
  assert.ok(at(60) > 0 && at(76) > -0.6, "dry land " + at(76));
  assert.ok(Math.abs(at(90) - WATER) < 0.35, "the shore is where the water begins: " + at(90));
  assert.ok(at(102) < WATER - 1.2, "deep: " + at(102));
  for (let x = 60; x < 110; x += 0.5) assert.ok(at(x) - at(x + 0.5) < 0.3, "no step at " + x);
  assert.equal(name(island(), "Quay").length, 0);
  assert.ok(name(island({ scene: {} }), "Quay").length > 0);
  assert.ok(land(island({ scene: {} })).height(88, 0) > -0.1, "a quay stands high");
});
test("the wall looks away from the city when the edge is far away", () => {
  for (const ring of [square(40), [...square(40)].reverse()]) {
    const M = mesher(9000),
      city = island({ wall: ring, ring: { tall: 8, thick: 3, smooth: false, towers: [] } });
    for (const e of name(city, "City wall")) e.draw(M);
    const m = M.take();
    let out = 0,
      back = 0;
    for (let i = 0; i < m.solid; i += 3) {
      const p = [0, 1, 2].map((k) => m.X[i + k] * 3);
      if (Math.min(...p.map((q) => m.P[q + 1])) < 8.1) continue;
      const r = p.reduce((s, q) => s + Math.max(Math.abs(m.P[q]), Math.abs(m.P[q + 2])), 0) / 3;
      r > 40 ? out++ : back++;
    }
    assert.ok(out > 100 && !back, `battlements outside ${out}, inside ${back}`);
  } // battlements stand on the outer edge
});
test("a pier is as wide as the painting shows it", () => {
  const wide = (w) => {
    const M = mesher(9000);
    name(island({ piers: [[[88, 0], [120, 0], w].filter((v) => v !== undefined)] }), "Pier")[0].draw(M);
    const z = Array.from(M.take().P).filter((_, i) => i % 3 === 2);
    return Math.max(...z) - Math.min(...z);
  };
  assert.ok(wide() < 4.4);
  assert.ok(wide(9) > 8.8 && wide(9) < 10);
});
test("a mole of stone has no wood and goes down into the water", () => {
  const M = mesher(9000);
  name(island({ piers: [[[88, 0], [120, 0], 7, 1]] }), "Pier")[0].draw(M);
  const m = M.take(),
    of = Array.from({ length: m.K.length / 4 }, (_, k) => m.K[k * 4]),
    y = of.map((_, k) => m.P[k * 3 + 1]);
  assert.ok(of.length > 0 && of.every((l) => l === L.stone));
  assert.ok(Math.min(...y) < WATER - 1 && Math.max(...y) > 0.2, "from the ground of the sea up to its edge stones");
});
test("a floor can lie higher than 25 m", () => {
  const wide = 40,
    d = new Uint8Array(wide * 40 * 3);
  for (let k = 0; k < wide * 40; k++) d.set([612 & 255, 612 >> 8, 0], k * 3);
  d.set([0, 255, 0], (10 * wide + 10) * 3);
  const f = floors({ x: 0, z: 0, cell: 0.5, step: 0.1 }, d, wide);
  assert.ok(Math.abs(f.up(9, 9) - 61.2) < 0.01);
  assert.ok(f.shut(5.2, 5.2) && !f.shut(9, 9));
  assert.ok(f.up(5.25, 5.25) < 30, "a closed place has no height of its own");
});
test("a palm has a bare trunk and its leaves at the top", () => {
  const M = mesher(9000);
  tree(M, 0, 0, 0, 1, 3, 2);
  const m = M.take(),
    y = (l) =>
      Array.from({ length: m.K.length / 4 }, (_, k) => k)
        .filter((k) => m.K[k * 4] === l)
        .map((k) => m.P[k * 3 + 1]),
    leaves = y(L.grass),
    trunk = y(L.wood);
  assert.ok(leaves.length > 200 && Math.min(...leaves) > 2.5, "lowest leaf " + Math.min(...leaves));
  assert.ok(Math.max(...trunk) > 5 && Math.min(...trunk) < 0);
});
const heights = (kind, full, forest) => {
  // the leaves of 40 trees of size 1: the usual highest and the usual lowest point
  const high = [],
    low = [];
  for (let i = 0; i < 40; i++) {
    const M = mesher(9000);
    tree(M, i * 7, 0, i * 3, 1, kind, full, forest);
    const m = M.take(),
      y = Array.from({ length: m.K.length / 4 }, (_, k) => k)
        .filter((k) => m.K[k * 4] !== L.wood)
        .map((k) => m.P[k * 3 + 1]);
    high.push(Math.max(...y));
    low.push(Math.min(...y));
  }
  return [high, low].map((v) => v.sort((a, b) => a - b)[20]);
};
test("the trees are as high as the builder believes, near and far", () => {
  const text = readFileSync(new URL("../../modal-backend/city/woods.py", import.meta.url), "utf8"),
    high = text
      .match(/^HIGH = \{(.+)\}/m)[1]
      .match(/[\d.]+/g)
      .map(Number);
  [0, 1, 3, 4].forEach((kind, i) => {
    for (const full of [0, 1, 2]) {
      const top = heights(kind, full, true)[0];
      assert.ok(Math.abs(top / high[i] - 1) < 0.12, `kind ${kind}, level ${full}: ${top.toFixed(1)} m, the builder believes ${high[i]} m`);
    }
  });
});
test("in a forest you walk below the branches of the firs", () => {
  for (const full of [1, 2]) {
    assert.ok(heights(4, full, true)[1] > 1.95, "forest");
    assert.ok(heights(4, full, false)[1] < 1, "alone, its branches reach the ground");
  }
});
