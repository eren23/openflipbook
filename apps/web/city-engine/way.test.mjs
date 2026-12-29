import test from "node:test";
import assert from "node:assert/strict";
import { along, detour, straight } from "./way.mjs";
// one letter is one metre. #: wall or water
const ground = (text) => {
    const rows = text.trim().split("\n");
    return (x0, z0, x, z) => (rows[Math.round(z)]?.[Math.round(x)] ?? "#") !== "#";
  },
  yard = ground(`
.........#....
.........#....
.........#....
.........#....
..............
`),
  street = [
    [13, 0],
    [13, 4],
  ];
test("a line on free ground is straight, and a wall cuts it", () => {
  assert.ok(straight([1, 1], [8, 3], yard));
  assert.ok(!straight([1, 1], [13, 1], yard), "through the wall");
  assert.ok(!straight([1, 1], [1, 7], yard), "out of the map");
});
test("without a wall you go straight to the street", () => {
  assert.deepEqual(detour([10, 1], [street], yard), [
    [10, 1],
    [13, 1],
  ]);
});
test("around the wall, along free lines, and with few corners", () => {
  const way = detour([1, 1], [street], yard);
  assert.deepEqual(way[0], [1, 1]);
  assert.equal(way.at(-1)[0], 13);
  assert.ok(way.length < 6, "corners: " + way.length);
  way.slice(1).forEach((p, n) => assert.ok(straight(way[n], p, yard)));
});
test("on an islet you walk to its far end, and in a closed yard nowhere", () => {
  const islet = ground(`
......#.
.####.#.
......#.
`),
    beyond = [
      [7, 0],
      [7, 2],
    ];
  const way = detour([5, 2], [beyond], islet);
  assert.deepEqual(way.at(-1), [0, 0]);
  way.slice(1).forEach((p, n) => assert.ok(straight(way[n], p, islet)));
  assert.equal(detour([1, 1], [beyond], ground("###\n#.#\n###")), null);
});
test("nobody looks farther than told", () => {
  assert.ok(detour([1, 1], [street], yard, 6).at(-1)[0] < 9);
});
test("a drawn line follows the streets, and leaves them at the nearest point", () => {
  const lanes = [
      [
        [0, 4],
        [8, 4],
      ],
      [
        [8, 4],
        [13, 4],
        [13, 0],
      ],
    ],
    way = along(lanes, [3, 1], [11, 1], yard);
  assert.deepEqual(way, [
    [3, 1],
    [3, 4],
    [8, 4],
    [13, 4],
    [13, 1],
    [11, 1],
  ]);
  way.slice(1).forEach((p, n) => assert.ok(straight(way[n], p, yard)));
});
test("two places without a wall between them need no street, and a closed yard has no way", () => {
  assert.deepEqual(along([], [1, 1], [5, 3], yard), [
    [1, 1],
    [5, 3],
  ]);
  assert.equal(along([[[5, 0], [5, 2]]], [1, 1], [5, 1], ground("###..#\n#.#..#\n###..#")), null);
});
