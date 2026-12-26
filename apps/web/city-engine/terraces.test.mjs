// The walls of a garden in steps look out, their edge stones look up, and a stair leaves the edge open.
import test from "node:test";
import assert from "node:assert/strict";
import { places } from "./places.mjs";
import { mesher } from "./mesh.mjs";

const square = [
    [0, 0],
    [20, 0],
    [20, 12],
    [0, 12],
  ],
  flight = { at: [10, 12], a: Math.PI / 2, wide: 3, long: 3.4, low: 0, high: 1.9 };
const world = (line) => ({
  gates: [],
  wall: [],
  open: [],
  towers: [],
  water: [],
  bridges: [],
  piers: [],
  boats: [],
  statues: [],
  places: [],
  edges: [],
  streets: [],
  squares: [],
  scene: {},
  terraces: [{ line, y: 1.9, low: 0 }],
  flights: [flight],
});
const land = { height: () => 0, river: () => 99, outside: () => 99, match: {} };
function faces(name, city) {
  // middle and direction of each triangle; the direction comes from the order of the corners, as the graphics card sees it
  const M = mesher(9000);
  for (const e of places(city, land, null)) if (e.name === name) e.draw(M);
  const m = M.take(),
    out = [];
  for (let i = 0; i < m.solid; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => Array.from(m.P.subarray(m.X[i + k] * 3, m.X[i + k] * 3 + 3))),
      u = b.map((v, k) => v - a[k]),
      v = c.map((q, k) => q - a[k]),
      n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]],
      l = Math.hypot(...n) || 1;
    out.push({
      at: [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3),
      n: n.map((q) => q / l),
      tall: Math.max(a[1], b[1], c[1]) - Math.min(a[1], b[1], c[1]),
    });
  }
  return out;
}
const away = (f) => f.n[0] * (f.at[0] - 10) + f.n[2] * (f.at[2] - 6) > 0;
for (const [name, line] of [
  ["one way round", square],
  ["the other way round", [...square].reverse()],
])
  test("garden walls look out, " + name, () => {
    const all = faces("Terrace", world(line)),
      walls = all.filter((f) => Math.abs(f.n[1]) < 0.1 && f.tall > 1.2);
    assert.ok(walls.length >= 8);
    assert.ok(walls.every(away));
    const tops = all.filter((f) => Math.abs(f.n[1]) > 0.9 && f.at[1] > 1.9);
    assert.ok(tops.length && tops.every((f) => f.n[1] > 0));
    assert.ok(!tops.some((f) => Math.abs(f.at[0] - 10) < 1.2 && f.at[2] > 11.3), "a stair comes up here");
    assert.ok(tops.some((f) => f.at[0] < 7 && f.at[2] > 11.3));
  });
test("a stair climbs from low to high", () => {
  const steps = faces("Stairs", world(square))
    .filter((f) => f.n[1] > 0.9 && Math.abs(f.at[0] - 10) < 1.4)
    .sort((a, b) => b.at[2] - a.at[2]);
  assert.ok(steps.length > 18);
  assert.ok(steps[0].at[1] < 0.3 && steps.at(-1).at[1] > 1.6);
  steps.reduce((a, b) => (assert.ok(b.at[1] >= a.at[1] - 0.01), b));
});
