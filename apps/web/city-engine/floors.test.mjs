import test from "node:test";
import assert from "node:assert/strict";
import { FLAT, colored, floors, slopes } from "./floors.mjs";
test("stairs can be climbed, a wall and a closed place cannot", () => {
  const wide = 40,
    d = new Uint8Array(wide * 40 * 3),
    put = (i, j, r, g = 0) => d.set([r, g, 0], (j * wide + i) * 3);
  for (let j = 0; j < 40; j++) for (let i = 10; i < 20; i++) put(i, j, Math.min(30, (i - 9) * 6)); // stairs of 0.6 m, then a floor 3 m high, then a drop
  for (let j = 0; j < 40; j++) put(30, j, 0, 255);
  const f = floors({ x: 0, z: 0, cell: 0.5, step: 0.1 }, d, wide),
    walk = (x, to) => {
      for (const s = Math.sign(to - x) * 0.12; Math.abs(to - x) > 0.12; x += s) if (!f.step(x, 5, x + s, 5) || f.shut(x + s, 5)) return x;
      return to;
    };
  assert.equal(walk(2, 9), 9);
  assert.ok(Math.abs(f.up(8.5, 5) - 3) < 0.01);
  assert.ok(walk(9, 14) < 10, "no step over the edge");
  assert.ok(walk(12, 18) > 14.4 && walk(12, 18) < 14.75, "a closed place stops you before your shoulder is in it");
  assert.equal(f.up(-50, 5), 0);
});
test("you keep a little distance from a wall that is too high for a step", () => {
  const wide = 40,
    d = new Uint8Array(wide * 40 * 3);
  for (let j = 0; j < 40; j++) for (let i = 20; i < 40; i++) d[(j * wide + i) * 3] = 20; // a terrace 2 m high from x = 10
  const f = floors({ x: 0, z: 0, cell: 0.5, step: 0.1 }, d, wide),
    walk = (x, z, dx, dz) => {
      for (let k = 0; k < 60; k++) {
        if (!f.step(x, z, x + dx, z + dz)) break;
        x += dx;
        z += dz;
      }
      return [x, z];
    };
  const [x] = walk(6, 9, 0.1, 0);
  assert.ok(x > 8 && f.up(x + 0.4, 9) - f.up(x, 9) < 0.9, "stops in front of it: " + x);
  assert.ok(walk(x, 9, 0, 0.1)[1] > 14.9, "you can walk along it");
  assert.ok(walk(x, 9, -0.1, 0)[0] < x - 5, "and away from it");
  assert.ok(f.tight(9.7, 9) && !f.tight(6, 9));
});
test("a visitor may arrive in the forest, and a hill is no forest", () => {
  const d = new Uint8Array(4 * 4 * 3),
    f = floors({ x: 0, z: 0, cell: 1, step: 0.1 }, d, 4);
  d[2] = 64;
  d[5] = 128;
  assert.ok(f.wild(0.5, 0.5) && !f.made(0.5, 0.5));
  assert.ok(f.made(1.5, 0.5) && !f.wild(1.5, 0.5));
  assert.ok(!f.wild(2.5, 0.5) && !f.wild(-9, 0));
});
test("near white land all of it falls as snow, and in a green valley it rains", () => {
  const wide = 100,
    d = new Uint8Array(wide * wide * 3),
    white = (share) => {
      for (let i = 0; i < wide * wide; i++) d[i * 3 + 2] = i % wide < 50 && (i * 7) % 10 < share * 10 ? 32 : 64; // up to x = 150 a part of the land is white, the rest is wild
      return floors({ x: 0, z: 0, cell: 3, step: 0.1 }, d, wide);
    };
  for (const share of [1, 0.5]) assert.equal(white(share).snow(75, 150), 1, `${share * 100} % of the land is white: rocks and paths lie between the snow, and still no rain falls`);
  const f = white(1);
  assert.equal(f.snow(240, 150), 0);
  assert.ok(f.snow(178, 150) > 0.1 && f.snow(178, 150) < 0.9, "both of them where the snow ends: " + f.snow(178, 150));
  assert.ok(!f.wild(75, 150) && !f.made(75, 150));
  for (let i = 0; i < wide * wide; i++) d[i * 3 + 2] = (i * 7) % 10 < 2 ? 32 : 0;
  assert.equal(f.snow(75, 150), 1, "a village in the snow: houses and lanes cover most of the land, and all the rest is white");
  d.fill(0);
  assert.equal(f.snow(75, 150), 0, "a town without any open land");
  d.fill(255);
  assert.equal(f.snow(75, 150), 0, "a garden from before");
  assert.equal(FLAT.snow(0, 0), 0);
});
test("the map of heights gives the ground between its numbers, and nothing outside", () => {
  const data = new Int16Array(16);
  data[5] = 400; // 40 m at x = 104, z = -96
  const up = slopes({ x: 100, z: -100, cell: 4, step: 0.1, wide: 4 }, new Uint8Array(data.buffer));
  assert.ok(Math.abs(up(104, -96) - 40) < 1e-6 && Math.abs(up(106, -96) - 20) < 1e-6);
  assert.equal(up(100, -100), 0);
  assert.equal(up(0, 0), 0);
  assert.equal(up(1e5, 1e5), 0);
});
test("the ground of a city from before keeps its colors", () => {
  const light = (v) => (v / 128) ** 3; // what the page makes of a number
  const now = colored([128, 64, 255, 45, 128, 200], 2); // before: the color itself, 128 is the usual one
  assert.equal(now.length, 8);
  [1, 0.5, 1.99].forEach((v, i) => assert.ok(Math.abs(light(now[i]) - v) < 0.03, `${light(now[i])} for ${v}`));
  assert.ok(Math.abs(light(now[4]) - 45 / 128) < 0.02);
  const own = [128, 64, 255, 45, 128, 200]; // today: its third root
  assert.deepEqual([...colored(own, { wide: 2 })], [128, 64, 255, 0, 45, 128, 200, 0]);
});
