// a building as a list of parts, as the builder reads them from a painting
import test from "node:test";
import assert from "node:assert/strict";
import { landmark } from "./kinds.mjs";
import { L, MEAN, mesher, undyed } from "./mesh.mjs";
import { linear } from "./tune.mjs";

const plan = (parts) =>
    landmark({ name: "Reed Hall", kind: "hall", size: [10, 8, 9], painted: true, walls: "plaster", parts }, 0, 0, 0, Math.PI / 2), // x: to the right, z: to the front
  points = (parts) => {
    const M = mesher();
    plan(parts).draw(M);
    const { P, N, C, K } = M.take();
    return Array.from({ length: P.length / 3 }, (_, i) => ({
      x: P[i * 3],
      y: P[i * 3 + 1],
      z: P[i * 3 + 2],
      front: N[i * 4 + 2] / 127,
      on: K[i * 4],
      color: [0, 1, 2].map((k) => undyed(C[i * 4 + k])),
    }));
  },
  of = (list, layer) => list.filter((p) => p.on === L[layer]),
  block = (on, more) => {
    const wall = { on, color: "#c08850" };
    return { shape: "body", at: [0, 0], y: 0, w: 10, d: 8, h: 5, rows: 0, trim: false, wall, lid: wall, ...more };
  };

test("a timber wall is plaster between dark beams, also in the gable", () => {
  const built = (on) => {
      const roof = { shape: "roof", at: [0, 0], y: 5, w: 10, d: 8, h: 4, along: "u", over: 0.35, on: "tiles", color: "#a05038" };
      return points([block(on), { ...roof, wall: { on, color: "#c08850" } }]);
    },
    timber = built("timber"),
    plain = built("plaster"),
    gable = (p) => p.y > 5.5 && Math.abs(p.x) > 4.99 && Math.abs(p.x) < 5.1;
  assert.equal(of(timber, "plaster").length, of(plain, "plaster").length);
  assert.ok(of(plain, "plaster").some(gable), "the wall goes on below the roof");
  assert.equal(of(plain, "wood").filter(gable).length, 0);
  assert.ok(of(timber, "wood").filter(gable).length > 20);
  const posts = new Set(
    of(timber, "wood")
      .filter((p) => p.z > 4.05 && p.front > 0.9 && p.y > 4.99)
      .map((p) => p.x.toFixed(1)),
  );
  assert.ok(posts.size >= 7 && posts.size < 20, "a post about every 1.7 m: " + [...posts]);
});
test("a row of windows has the painted number, and all look out of their wall", () => {
  const row = { shape: "openings", at: [0, 4], turn: 0, y: 1, w: 9, h: 1.6 },
    glass = of(points([block("plaster"), { ...row, n: 5 }]), "window");
  assert.equal(glass.length, 5 * 4);
  assert.ok(glass.every((p) => p.front > 0.9 && p.z > 4.02 && p.z < 4.3 && p.y > 0.99 && p.y < 2.61 && Math.abs(p.x) < 4.5));
  const door = points([block("plaster"), { ...row, y: 0, w: 1.4, h: 2.2, n: 1, door: { on: "planks", color: "#5a4030" } }]);
  assert.equal(of(door, "window").length, 0);
  assert.ok(of(door, "wood").some((p) => p.front > 0.9 && p.z > 4));
});
test("a painted color keeps its light on every surface", () => {
  // the page corrects walls, roofs and houses as groups (tune.mjs). In such a group stone is drawn at 0.8 and a roof at 1.35 of the painted light
  const want = linear([0xc0, 0x88, 0x50]);
  for (const [on, layer, mean, k] of [
    ["plaster", "plaster", MEAN.plaster, 1],
    ["timber", "plaster", MEAN.plaster, 1],
    ["brick", "brick", MEAN.brick, 1],
    ["planks", "wood", MEAN.boards, 1],
    ["cloth", "cloth", MEAN.cloth, 1],
    ["stone", "stone", MEAN.stone, 0.8],
    ["tiles", "tiles", MEAN.tiles, 1.35],
    ["straw", "straw", MEAN.straw, 1.35],
  ])
    of(points([block(on)]), layer)[0].color.forEach((v, i) =>
      assert.ok(Math.abs((v * mean[i]) / (want[i] * k) - 1) < 0.08, `${on} ${i}: ${(v * mean[i]) / want[i]}`),
    );
});
test("nobody walks through a wall of parts, and stairs and arches stay open", () => {
  const { solids } = plan([block("stone"), block("stone", { y: 5 })]);
  assert.deepEqual(
    solids.map(({ x, z, w, d }) => [x, z, w, d].map((v) => Math.round(v * 100) / 100)),
    [[0, 0, 5, 4]],
  );
  assert.deepEqual(plan([{ shape: "flight", at: [0, 0], y: 0, w: 3, l: 4, h: 2, climb: 1 }]).solids, []);
  const arch = { shape: "arches", at: [0, 0], y: 0, w: 10, d: 1, h: 5, n: 2, open: 3 };
  assert.deepEqual(
    plan([arch]).solids.map((s) => Math.round(s.w * 20) / 10),
    [1, 2, 1],
  );
});
test("a lean-to roof goes down to its front", () => {
  const p = of(
      points([{ shape: "slope", at: [0, 0], y: 3, w: 6, d: 4, h: 2, on: "tiles", color: "#a05038", wall: block("planks").wall }]),
      "tiles",
    ),
    high = (f) => Math.max(...p.filter(f).map((q) => q.y));
  assert.ok(high((q) => q.z < 0) > 4.9 && high((q) => q.z > 1.9) < 3.4);
});
test("the page knows every surface that the builder can name", () => {
  // SURFACES in apart.py. One name without a picture would stop the whole page
  for (const on of ["plaster", "timber", "planks", "stone", "brick", "tiles", "slate", "straw", "metal", "cloth", "leaves"])
    assert.ok(points([block(on), { shape: "dome", at: [0, 0], y: 5, r: 3, h: 3, on, color: "#5c9c8a" }]).length > 20, on);
});
