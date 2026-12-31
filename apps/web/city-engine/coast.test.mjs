// A city with land outside its wall: the edge of the city is not its wall, and the shore is a beach and no quay.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { land, WATER } from "./rules.mjs";
import { places } from "./places.mjs";
import { floors } from "./floors.mjs";
import { IRON, L, mesher, tree } from "./mesh.mjs";
import { boat } from "./shapes.mjs";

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
test("a beach goes down into the water", () => {
  const L = land(island()),
    at = (x) => L.height(x, 0);
  assert.ok(at(60) > 0 && at(76) > -0.6, "dry land " + at(76));
  assert.ok(Math.abs(at(90) - WATER) < 0.35, "the shore is where the water begins: " + at(90));
  assert.ok(at(102) < WATER - 1.2, "deep: " + at(102));
  for (let x = 60; x < 110; x += 0.5) assert.ok(at(x) - at(x + 0.5) < 0.3, "no step at " + x);
  assert.equal(name(island(), "Quay").length, 0);
});
// ---- a shore that nobody calls a beach
const river = (more = {}) =>
  island({
    scene: {},
    water: [
      [
        [90, -140],
        [110, -140],
        [110, 140],
        [90, 140],
      ],
    ],
    ...more,
  }); // a river of 20 m through a meadow
test("a wild bank goes down into the water by itself", () => {
  const L = land(river());
  for (const z of [-60, 0, 60]) {
    assert.ok(Math.abs(L.height(90, z) - WATER) < 0.35 && Math.abs(L.height(110, z) - WATER) < 0.35, "the shore: " + L.height(90, z));
    assert.ok(L.height(79, z) > 0 && L.height(100, z) < WATER - 1, "a dry meadow, and deep water");
    for (let x = 70; x < 100; x += 0.5) assert.ok(L.height(x, z) - L.height(x + 0.5, z) < 0.3, "no step at " + x);
  }
  assert.equal(name(river(), "Quay").length, 0);
});
test("a river keeps its bends far outside the map", () => {
  const middle = (z) => 100 + 60 * Math.sin((Math.abs(z) - 200) / 150),
    far_ = Array.from({ length: 24 }, (_, i) => 200 + i * 25),
    all = [...far_.map((z) => -z).reverse(), ...Array.from({ length: 1599 }, (_, i) => (i - 799) / 4), ...far_], // many points in the painting, few behind it
    shore = (side) => all.map((z) => [(Math.abs(z) < 200 ? 100 : middle(z)) + side * 14, z]),
    L = land(river({ water: [[...shore(1), ...shore(-1).reverse()]] }));
  for (let z = 280; z < 700; z += 20) {
    assert.ok(L.river(middle(z), z) < -3, `the middle of the river at z = ${z}: ${L.river(middle(z), z)}`);
    assert.ok(L.river(middle(z) + 40, z) > 5, `the meadow beside it at z = ${z}: ${L.river(middle(z) + 40, z)}`);
  }
});
test("a narrow stream outside the wall has water on its whole way", () => {
  const line = Array.from({ length: 120 }, (_, i) => [i * 3 - 180, 170 + 14 * Math.sin(i / 9)]),
    L = land(island({ scene: {}, edge: square(120), water: [[...line.map(([x, z]) => [x, z - 3]), ...line.map(([x, z]) => [x, z + 3]).reverse()]] }));
  for (const [x, z] of line.slice(5, -5)) {
    assert.ok(L.river(x, z) < -1.5, `at x = ${x}: ${L.river(x, z)}`);
    assert.ok(L.height(x, z) < WATER, `the bed of the stream at x = ${x}: ${L.height(x, z)}`);
  }
});
test("a mountain at the water ends as a cliff, and nobody looks below the ground", () => {
  const L = land(river(), () => 12);
  assert.ok(L.height(90, 0) < WATER + 0.35, "the shore: " + L.height(90, 0));
  assert.ok(L.height(79, 0) > 11.9, "and its top stays: " + L.height(79, 0));
});
test("a quay holds the ground only where the town stands at the water", () => {
  const at = (v, l) => ({ name: "Thing", at: v, size: [6, 6], ...l });
  for (const [what, more] of Object.entries({
    house: { houses: [[850, 0, 0, 800, 800, 2, 0, 0]] },
    square: { squares: [{ name: "Square", line: square(10).map(([x, z]) => [x + 79, z]) }] },
    landmark: { models: [{ name: "Tower", at: [83, 0], r: 6, high: 9 }] },
    thing: { things: [at([86, 0], { kind: "well" })] },
    wall: { wall: square(88), ring: { tall: 8, thick: 3, smooth: false, towers: [] }, open: [0, 2, 3] },
    pier: {
      piers: [
        [
          [88, 0],
          [104, 0],
        ],
      ],
    },
    bridge: {
      bridges: [
        {
          name: "Bridge",
          kind: "stone",
          wide: 5,
          line: [
            [88, 0],
            [112, 0],
          ],
        },
      ],
    },
  })) {
    const city = river(more),
      L = land(city),
      quays = places(city, L, null).filter((e) => e.name === "Quay" && e.x < 100);
    assert.ok(L.height(89.6, 0) > -0.1, `${what}: the ground stays high, ${L.height(89.6, 0)}`);
    assert.ok(
      quays.some((e) => Math.abs(e.z) < e.r),
      what + ": stones hold it",
    );
    if (what === "wall") continue;
    assert.ok(Math.abs(L.height(90, 60) - WATER) < 0.35, what + ": far from it the bank is wild");
    for (let z = -60; z < 60; z += 0.5) assert.ok(Math.abs(L.height(90, z) - L.height(90, z + 0.5)) < 0.9, `${what}: a step at z = ${z}`);
  }
});
test("a bridge has the color that the painter gave it", () => {
  const stones = (more) => {
    const got = [],
      M = new Proxy(
        {},
        {
          get:
            () =>
            (...a) => (got.push(...a.filter((m) => m?.c && m.l === L.stone).map((m) => m.c)), 0),
        },
      ),
      line = [
        [-20, 0],
        [20, 0],
      ];
    for (const e of name(island({ bridges: [{ name: "Brass Bridge", kind: "stone", wide: 6, line, ...more }] }), "Brass Bridge")) e.draw(M);
    return got;
  };
  const [r, g, b] = stones({ color: "#c9a23e" })[0];
  assert.ok(r > g && g > 1.4 * b, `brass: ${[r, g, b]}`);
  const [x, y, z] = stones({})[0];
  assert.ok(Math.max(x, y, z) < 1.5 * Math.min(x, y, z), `stone: ${[x, y, z]}`);
  assert.equal(stones({ color: "#c9a23e", metal: true }).length, 0, "a bridge of metal is no masonry");
});
test("a bridge has as many arches as painters give to one of its length", () => {
  const piers = (long) => {
    const at = [],
      M = new Proxy({}, { get: (_, k) => (...a) => (k === "box" && a[2] === -5 && at.push(a[4]), 0) }),
      line = [
        [-long / 2, 0],
        [long / 2, 0],
      ];
    for (const e of name(island({ bridges: [{ name: "Bridge", kind: "stone", wide: 6, line }] }), "Bridge")) e.draw(M);
    return new Set(at).size;
  };
  // measured in nine painted bridges: one arch for 10 to 21 meters, three for 49
  assert.deepEqual([10, 21, 49].map(piers), [0, 0, 2]);
});
test("a lantern on a bridge stands on its pillar, and nothing sticks out into the air", () => {
  const boxes = [],
    M = new Proxy({}, { get: (_, k) => (...a) => (k === "box" && boxes.push(a), 0) }),
    line = [
      [-24, 0],
      [24, 0],
    ];
  for (const e of name(island({ bridges: [{ name: "Bridge", kind: "stone", wide: 6, line }] }), "Bridge")) e.draw(M);
  const iron = boxes.filter((b) => b[6] === IRON),
    pillars = boxes.filter((b) => b[2] > -5 && b[6] !== IRON && Math.abs(b[1] - b[0] - 0.7) < 0.01);
  assert.equal(pillars.length, 4);
  for (const [u0, u1, , top, v0, v1] of pillars) {
    const own = iron.filter((b) => b[0] > u0 - 1 && b[1] < u1 + 1 && b[4] > v0 - 1 && b[5] < v1 + 1);
    assert.ok(own.length && own.every((b) => b[4] > v0 && b[5] < v1), `past the pillar: ${own.map((b) => [b[4] - v0, b[5] - v1])}`);
    assert.ok(Math.abs(Math.min(...own.map((b) => b[2])) - top) < 0.01, "it touches the stone");
  }
});
const plot = (paved, shore) => (x, z, c) => (c ? -6 * shore(x, z) : -10 * paved(x, z)); // the picture of the ground
test("a short gap between two houses stays stone, and a small island stays above the water", () => {
  const row = (z) => [850, z * 10, 0, 800, 800, 2, 0, 0],
    gap = land(river({ houses: [row(-11), row(11)] }));
  for (let z = -11; z <= 11; z += 1) assert.ok(gap.height(89.6, z) > -0.2, `at ${z}: ${gap.height(89.6, z)}`);
  const small = land(
    island({ scene: {}, wall: [], water: [square(far), square(6)] }),
    undefined,
    plot(
      () => 12,
      (x, z) => 6 - Math.max(Math.abs(x), Math.abs(z)),
    ),
  );
  assert.ok(
    small.height(0, 0) > WATER + 1.5 && Math.abs(small.height(6, 0) - WATER) < 0.35,
    `its middle: ${small.height(0, 0)}, its shore: ${small.height(6, 0)}`,
  );
});
test("paved ground at the water has a quay, and the picture of the ground knows where the water begins", () => {
  const paved = (x, z) => Math.hypot(Math.max(0, Math.abs(x - 79) - 10), Math.max(0, Math.abs(z) - 20)), // metres to a paved place of 20 × 40 m
    L = land(
      river(),
      undefined,
      plot(paved, (x) => Math.abs(x - 100) - 9),
    );
  assert.ok(L.height(90.5, 0) > -0.1 && L.height(90.5, 15) > -0.1);
  assert.ok(Math.abs(L.height(91, 60) - WATER) < 0.35 && L.height(90, 60) > WATER + 0.1, "the shore is at 91 m");
});
test("a quay ends softly: its stones follow the ground down to the water", () => {
  const city = river({ houses: [[850, 0, 0, 800, 800, 2, 0, 0]] }),
    M = mesher(9000);
  for (const e of name(city, "Quay")) e.draw(M);
  const { P } = M.take(),
    tops = [];
  for (let i = 0; i < P.length; i += 3) if (P[i + 1] > -4) tops.push([Math.abs(P[i + 2]), P[i + 1]]);
  assert.ok(Math.max(...tops.filter(([z]) => z < 3).map(([, y]) => y)) > 0.2, "high at the house");
  const far = Math.max(...tops.map(([z]) => z));
  assert.ok(far > 12 && far < 28, "it ends as a ramp: " + far);
  assert.ok(Math.max(...tops.filter(([z]) => z > far - 0.1).map(([, y]) => y)) < WATER + 0.7, "and it ends at the water");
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
test("the sail of a ship hangs on its yard, and its castles stand on its hull", () => {
  const M = mesher(9000),
    size = 2;
  boat(M, 0, 0, 0, size, 2, [1, 1, 1]);
  const m = M.take(),
    all = Array.from({ length: m.K.length / 4 }, (_, i) => ({ of: m.K[i * 4], v: m.P[i * 3] / size, y: (m.P[i * 3 + 1] - WATER - 0.1) / size, u: Math.abs(m.P[i * 3 + 2]) / size })),
    wood = all.filter((q) => q.of === L.wood),
    yard = Math.min(...wood.filter((q) => q.u > 1.7 && q.y > 3).map((q) => q.y)),
    sail = Math.max(...all.filter((q) => q.of === L.cloth && q.u > 1.5).map((q) => q.y));
  assert.ok(Math.abs(yard - sail) < 0.1, `sail ${sail.toFixed(2)}, yard ${yard.toFixed(2)}`);
  const back = Math.min(...wood.map((q) => q.v)),
    widest = (low, high) => Math.max(...wood.filter((q) => q.v < back + 0.8 && q.y > low && q.y < high).map((q) => q.u));
  assert.ok(widest(1.2, 2.2) < widest(0.9, 1.15) + 0.05, "the castle is not wider than the hull below it");
});
