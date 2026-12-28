import test from "node:test";
import assert from "node:assert/strict";
import { ahead, facing, lookout } from "./landing.mjs";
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
