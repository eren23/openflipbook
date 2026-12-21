import assert from "node:assert/strict";
import test from "node:test";
import { spliceView } from "./insert.mjs";

function route() {
  const views = ["a", "b", "c"].map((id) => ({ path: id + ".png", sha256: id.repeat(64) }));
  const points = [
    { x: 0, y: 1 },
    { x: 0.6, y: 0.7 },
    { x: 0.5, y: 0.4 },
    { x: 0.4, y: 0.1 },
  ];
  const original = {
    candidates: views.map((view, i) => ({ ...view, position: i + 1 })),
    source: { path: "map.png" },
    route: { points: points.toSpliced(2, 1) },
  };
  const request = { position: 3, source: "map.png", predecessor: "b.png", destination: "c.png" };
  const fresh = { path: "d.png", sha256: "d".repeat(64) };
  return [original, points, request, views.slice(1), fresh];
}

test("the new camera keeps both endpoints and the original review order", () => {
  const args = route();
  const earlier = structuredClone(args[0]);
  const result = spliceView(...args);
  assert.deepEqual(
    result.map((v) => [v.position, v.path]),
    [
      [1, "a.png"],
      [2, "b.png"],
      [3, "d.png"],
      [4, "c.png"],
    ],
  );
  assert.deepEqual(args[0], earlier);
});

for (const [defect, change] of Object.entries({
  "new ending": (args) => {
    args[1][3] = { x: 0.21, y: 0.1 };
  },
  "off-path camera": (args) => {
    args[1][2].x += 0.01;
  },
  "wrong predecessor": (args) => {
    args[2].predecessor = "a.png";
  },
  "wrong destination": (args) => {
    args[2].destination = "a.png";
  },
  "reversed inputs": (args) => args[3].reverse(),
  "missing endpoint": (args) => args[3].pop(),
  "duplicate picture": (args) => {
    args[4].sha256 = args[0].candidates[0].sha256;
  },
  "appended position": (args) => {
    args[2].position = 4;
  },
})) {
  test("reject a midpoint with a " + defect, () => {
    const args = route();
    change(args);
    assert.throws(() => spliceView(...args));
  });
}
