import test from "node:test";
import assert from "node:assert/strict";
import { ahead, facing, inWay, lookout, shown, whole } from "./landing.mjs";
const flat = () => true,
  near = (p, q, r) => (x, z) => Math.hypot(x - p, z - q) > r;
test("beside a tower you look at it from a few steps back", () => {
  const [x, z, a] = facing(near(0, 0, 5), flat, 0, 7, 0, 0);
  assert.ok(Math.abs(x) < 1e-9 && Math.abs(a) < 1e-9, "straight at it");
  assert.ok(z - 5 > 12 && z - 5 < 16, "far enough to see it: " + z);
  const east = facing(near(0, 0, 5), flat, 30, 0, 0, 0);
  assert.ok(Math.abs(east[2] + Math.PI / 2) < 1e-9 && east[0] === 30, "from the east you look west, and nobody moves you without a reason");
});
test("a high floor is a wall too, and without room there is no such view", () => {
  const edge = (x0, z0, x1, z1) => z1 > 5 || z0 < 5; // you cannot climb what begins at z = 5
  assert.ok(facing(flat, edge, 0, 7, 0, 0)[1] > 17);
  assert.equal(
    facing((x, z) => z > 5 && z < 9, flat, 0, 7, 0, 0),
    null,
  );
});
test("a tall tower shows over a low house, a low hall does not", () => {
  const house = [[20, 6]]; // 20 m before you, its roof 6 m above your eyes
  assert.ok(Math.abs(shown(house, 40, 48) - 0.75) < 1e-9, "it hides 12 m of 48 m");
  assert.equal(shown(house, 40, 10), 0);
  assert.equal(shown([], 40, 10), 1);
  assert.equal(shown([[20, -3]], 40, 10), 1, "nothing below your eyes hides anything");
  assert.equal(shown([...house, [30, 30]], 40, 48), 1 - 40 / 48, "the one that hides most counts");
  const stall = shown([[20, undefined]], 40, 48);
  assert.ok(stall > 0.95 && stall < 1, "a thing without a known height is as low as a stall");
});
test("the end of a long hall stands in the way too, the open ground beside it does not", () => {
  const tower = { at: [20, 0], r: 7 },
    hall = { at: [0, 0], r: 23 }; // a long hall fills only a strip of its circle
  assert.equal(inWay([tower, hall], true, -18, 0), hall);
  assert.equal(inWay([tower, hall], false, -18, 0), undefined);
  assert.equal(inWay([tower, hall], true, 18, 0), tower, "what stands at the foot of the tower is the tower");
  const hut = { at: [0, 26], r: 5 };
  assert.equal(inWay([hut, hall], true, 0, 21), hall, "the wall of the hall right before a hut is no part of the hut");
});
test("a house before one half of a landmark hides a part of it", () => {
  const m = { at: [10, 0], r: 10 };
  assert.equal(
    whole(() => 1, 10, 40, m),
    1,
  );
  const west = (x) => (x < 9 ? 0 : 1); // a house before its west side
  assert.ok(Math.abs(whole(west, 10, 40, m) - 2 / 3) < 1e-9);
  assert.equal(whole(west, -40, 0, m), 0, "from the west you see nothing");
});
test("right at a wall there is little free ground ahead", () => {
  const wall = (x, z) => z > -2;
  assert.ok(Math.abs(ahead(wall, 0, 0, 0) - 2) < 0.6, "2 m to the wall in the north");
  assert.equal(ahead(wall, 0, 0, Math.PI), 8, "nobody counts farther than this");
});
test("in the open you look away from the painter, and past the next tree", () => {
  assert.equal(lookout(flat, 0, 0), 0);
  const a = lookout(near(0.8, -5, 0.6), 0, 0); // a trunk a little to the right of the straight view
  assert.ok(a !== 0 && Math.abs(a) < 0.8, "a small turn: " + a);
  assert.ok(Math.abs(Math.abs(lookout((x, z) => z > -3, 0, 0)) - Math.PI / 2) < 0.4, "not at the wall in front of you");
});
test("a thin wall right before you is a wall too", () => {
  const thin = (x, z) => !(z < -0.8 && z > -1.7 && Math.abs(x) < 6); // a garden wall with the space that your body needs
  const a = lookout(thin, 0, 0);
  assert.ok(Math.abs(a) > 1.3, "you do not stand with your nose at it: " + a);
});
