import test from "node:test";
import assert from "node:assert/strict";
import { blocked, facing, flight, hide, inPicture, lookout, meant, meets, roomy, SIGHTS, spread } from "./landing.mjs";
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
test("nobody stands right before you when you land", () => {
  const north = 0,
    east = Math.PI / 2;
  assert.deepEqual(roomy(flat, [], 3, 4, north), [3, 4], "nobody is there: nobody moves you");
  assert.deepEqual(roomy(flat, [[3, 6]], 3, 4, north), [3, 4], "somebody behind you is not in the way");
  assert.deepEqual(roomy(flat, [[3, -4]], 3, 4, north), [3, 4], "somebody far away belongs to the picture");
  for (const [who, yaw] of [
    [[3.2, 2], north],
    [[5, 4], east],
  ]) {
    const [x, z] = roomy(flat, [who], 3, 4, yaw),
      off = Math.abs(Math.atan2(who[0] - x, z - who[1]) - yaw),
      far = Math.hypot(who[0] - x, who[1] - z);
    assert.ok(Math.hypot(x - 3, z - 4) <= 3, "a few steps, so you see what you wanted to see");
    assert.ok(far > 4.5 || off > 0.4, `${far.toFixed(1)} m away, ${off.toFixed(2)} beside the middle of your picture`);
  }
  assert.deepEqual(
    roomy(() => false, [[3.2, 2]], 3, 4, north),
    [3, 4],
    "without another free place you stay",
  );
});
// a wall of 60 m x 10 m that faces south, at z = 0
const corners = [
    [-30, 0, 0],
    [30, 0, 0],
    [30, 10, 0],
    [-30, 10, 0],
  ],
  wall = spread((i, k) => corners[i][k], [0, 1, 2, 0, 2, 3]),
  open = Array.from({ length: SIGHTS }, () => []);
test("the points of a landmark lie on all of its surface, each one for the same area", () => {
  assert.equal(wall.length, 300);
  const share = (f) => wall.filter(f).length / 300;
  assert.ok(Math.abs(share(([x]) => x < -15) - 0.25) < 0.04 && Math.abs(share(([, y]) => y > 5) - 0.5) < 0.04);
  assert.ok(wall.every(([x, y, z]) => Math.abs(x) <= 30 && y >= 0 && y <= 10 && z === 0));
});
test("a line meets a box, a tree or nothing", () => {
  const box = { x: 0, z: -20, a: Math.PI / 2, w: 5, d: 2 }; // 10 m wide, its front looks south
  assert.ok(Math.abs(meets(box, 0, 0, 0, -1) - 18) < 1e-9);
  assert.equal(meets(box, 5.1, 0, 0, -1), Infinity, "past its corner");
  assert.equal(meets(box, 0, 0, 0, 1), Infinity, "behind you");
  assert.equal(meets(box, 0, -20, 0, -1), 0, "you stand in it");
  assert.ok(Math.abs(meets({ x: 0, z: -20, r: 0.3, crown: 3 }, 0, 0, 0, -1) - 17) < 1e-9, "a tree hides with its crown");
  assert.equal(meets({ x: 4, z: -20, r: 3 }, 0, 0, 0, -1), Infinity);
});
test("how much of a landmark is in your picture", () => {
  const see = (z, rays = open, yaw = 0) => inPicture(wall, [0, 1.65, z], yaw, 0.1, 0.5, rays).seen,
    near = (a, b, more) => assert.ok(Math.abs(a - b) < 0.05, `${more}: ${a}`);
  assert.equal(see(60), 1, "from 60 m all of it");
  assert.ok(see(8) < 0.4, "right before it only a piece of wall: " + see(8));
  assert.equal(see(60, open, Math.PI), 0, "with your back to it nothing");
  near(
    see(
      60,
      open.map(() => [[30, 0.0725]]),
    ),
    0.48,
    "a row of low houses hides the lower 6 of its 10 m, but its top counts more",
  ); // 3.8 m high, half way
  assert.equal(
    see(
      60,
      open.map(() => [[70, 9]]),
    ),
    1,
    "what stands behind it hides nothing",
  );
  near(
    see(
      60,
      open.map((_, k) => (k < SIGHTS / 2 ? [[5, 9]] : [])),
    ),
    0.5,
    "a tree right before your left eye hides one half",
  );
});
test("from below the edge of its hill you see most of it, but not where it stands on the ground", () => {
  const see = (top) =>
    inPicture(
      wall,
      [0, 1.65, 60],
      0,
      0.1,
      0.5,
      open.map(() => [[30, top]]),
    );
  assert.equal(see(-0.05).foot, 1);
  assert.equal(see(0.02).foot, 0);
  assert.ok(see(0.02).seen > 0.75, "" + see(0.02).seen);
  const door = (x) =>
    inPicture(
      wall,
      [0, 1.65, 60],
      0,
      0.1,
      0.5,
      open.map((_, k) => (k < SIGHTS / 2 ? [[30, 1]] : [])),
      [[x, 2, 0]],
    ).foot;
  assert.deepEqual([door(-10), door(10)], [0, 1], "a house stands before the left half: there is no way in to see");
});
test("how large it is in your picture", () => {
  const size = (points, z) => inPicture(points, [0, 1.65, z], 0, 0.1, 0.5, open).size,
    mast = wall.map(([x, y, z]) => [x / 60, y * 5, z]); // 1 m wide and 50 m high
  assert.ok(Math.abs(size(wall, 60) - Math.atan(30 / 60) / 0.7) < 0.03, "a wide wall by its width");
  assert.ok(Math.abs(size(mast, 60) - (Math.atan(48.35 / 60) + Math.atan(1.65 / 60)) / 1) < 0.03, "a high mast by its height");
});
test("a landmark hides its own far side, and in its yard or right at its wall it is much too large", () => {
  const side = [
      [-20, -20],
      [20, -20],
      [20, 20],
      [-20, 20],
    ],
    at = side.flatMap(([x, z]) => [
      [x, 0, z],
      [x, 8, z],
    ]),
    yard = spread(
      (i, k) => at[i][k],
      [0, 1, 2, 3].flatMap((i) => [2 * i, 2 * ((i + 1) % 4), 2 * i + 1, 2 * i + 1, 2 * ((i + 1) % 4), 2 * ((i + 1) % 4) + 1]),
    ),
    see = (z) => {
      const rays = open.map(() => []);
      hide(rays, yard, [0, 1.65, z], 0);
      return inPicture(yard, [0, 1.65, z], 0, 0.1, 0.5, rays);
    };
  assert.ok(Math.abs(see(60).seen - 0.25) < 0.08, "of its four walls you see one: " + see(60).seen);
  assert.ok(see(60).size < 0.9 && see(26).size > 1.5 && see(0).size > 4, [60, 26, 0].map((z) => see(z).size).join(" "));
});
test("a wall right beside you takes the edge of your picture", () => {
  const house = { x: 5.07, z: -5.04, a: 0.11, w: 4.045, d: 4.495, top: 8.5 }, // its front corner is one step to your right
    part = (thing) => blocked([{ ...house, ...thing }], [0, 1.7, 0], -0.6, 0.35, 0.5);
  assert.ok(part() > 0.08 && part() < 0.2, "the edge: " + part());
  assert.ok(part({ x: 0, z: -7 }) > 0.5, "right before you it is most of what you see: " + part({ x: 0, z: -7 }));
  assert.ok(part({ x: 0, z: -7, top: 2 }) < 0.2, "over a low wall you see the rest: " + part({ x: 0, z: -7, top: 2 }));
  assert.equal(part({ x: 20 }), 0, "a house across the street stands where it should");
  assert.equal(blocked([], [0, 1.7, 0], 0, 0.35, 0.5), 0);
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

test("a tap beside a thin lamp finds the lamp, and other taps stay where they are", () => {
  const at = (x, y) => (y < -40 ? null : [x, y]), // no city in the sky
    lamp = ([x, y]) => Math.abs(x - 7) < 2 && Math.abs(y) < 30;
  assert.ok(lamp(meant(at, lamp, 8)), "it is seven points to the right");
  assert.deepEqual(meant(at, lamp, 4), [0, 0], "too far away");
  const near = (x, y) => at(x + 7, y);
  assert.deepEqual(meant(near, lamp, 8), [7, 0], "right on it");
  assert.equal(
    meant((x, y) => at(x, y - 90), lamp, 8),
    null,
    "the sky",
  );
});
test("the flight begins with the painter's view, ends with yours, and comes down over the roofs, not through the houses behind you", () => {
  const to = { x: 30, y: 1.7, z: 40, yaw: 0.6, pitch: 0.1, fov: 62 };
  for (const far of [400, 3000]) {
    const from = { x: 0, y: far * 0.6, z: 40 + far * 0.8, yaw: 0, pitch: -0.64, fov: 24 },
      same = (p, q) => Object.keys(q).every((k) => Math.abs(p[k] - q[k]) < 1e-6);
    assert.ok(same(flight(0, from, to), from) && same(flight(1, from, to), to));
    for (let k = 0; k < 1; k += 0.002) {
      const { x, y, z } = flight(k, from, to),
        beside = Math.hypot(x - to.x, z - to.z);
      assert.ok(y > 15 || beside < 5, `${beside.toFixed(1)} m beside your place at only ${y.toFixed(1)} m`);
    }
  }
});
test("on the way down the picture only grows, also when the painter stood far away with a narrow lens", () => {
  const to = { x: 30, y: 1.7, z: 40, yaw: 0.6, pitch: 0.1, fov: 62 };
  for (const [far, fov] of [
    [690, 24],
    [3234, 6],
  ]) {
    const from = { x: 0, y: far * 0.6, z: 40 + far * 0.8, yaw: 0, pitch: -0.64, fov },
      wide = (k) => {
        const c = flight(k, from, to);
        return Math.hypot(c.x - to.x, c.y - to.y, c.z - to.z) * Math.tan((c.fov * Math.PI) / 360); // half of the metres that you see at the place where you land
      };
    for (let k = 0.01; k <= 1; k += 0.01) assert.ok(wide(k) <= wide(k - 0.01) * 1.01, `lens ${fov}: at ${k.toFixed(2)} you see ${wide(k).toFixed(0)} m, before it ${wide(k - 0.01).toFixed(0)} m`);
  }
});
test("on the way down the lens has no sudden change", () => {
  const to = { x: 30, y: 1.7, z: 40, yaw: 0.6, pitch: 0.1, fov: 62 },
    step = 0.001;
  for (const [far, fov] of [
    [690, 24],
    [3234, 6],
  ]) {
    const from = { x: 0, y: far * 0.6, z: 40 + far * 0.8, yaw: 0, pitch: -0.64, fov },
      zoom = (k) => Math.log(Math.tan((flight(k, from, to).fov * Math.PI) / 360));
    for (let k = 0.01; k < 0.99; k += step) {
      const jump = Math.abs(zoom(k + step) - 2 * zoom(k) + zoom(k - step)) / step;
      assert.ok(jump < 1, `lens ${fov}: at ${k.toFixed(3)} the zoom changes its speed by ${jump.toFixed(2)}`);
    }
  }
});
