import test from "node:test";
import assert from "node:assert/strict";
import { film, PER, PICTURES } from "./film.mjs";
import { straight } from "./way.mjs";
// one letter is one square of four metres. #: a house. The eyes are 1.66 m above the ground
const ground = (text, height = () => 0) => {
    const rows = text.trim().split("\n"),
      at = (v) => Math.floor(v / 4),
      open = (x, z) => (rows[at(z)]?.[at(x)] ?? "#") !== "#";
    return {
      can: (x0, z0, x, z) => [-0.34, 0.34].every((a) => [-0.34, 0.34].every((b) => open(x + a, z + b))),
      eye: (x, z) => height(x, z) + 1.66,
    };
  },
  field = ground(Array(40).fill(".".repeat(40)).join("\n")),
  deg = Math.PI / 180,
  steps = (list, get) => list.slice(1).map((p, n) => get(list[n], p)),
  metres = (list) => steps(list, (a, b) => Math.hypot(b.x - a.x, b.z - a.z)),
  turns = (list) => steps(list, (a, b) => (b.yaw - a.yaw) / deg),
  most = (list) => Math.max(...list.map(Math.abs)),
  north = (from, to) => [
    [80, from],
    [80, to],
  ];

function calm(list) {
  assert.equal(list.length, PICTURES);
  assert.ok(most(turns(list)) * PER < 30.1, `turns ${most(turns(list)) * PER} degrees in a second`);
  assert.ok(most(steps(turns(list), (a, b) => b - a)) * PER < 5, "the head turns with a jerk");
  assert.ok(most(steps(metres(list), (a, b) => b - a)) * PER < 1.5, "the feet jerk");
  assert.ok(most(list.map((p) => p.pitch)) < 12.01 * deg);
}

test("the film has 6.4 seconds, an even pace, a soft start and a soft stop", () => {
  const list = film(north(120, 80), [80, 80, 0, 0], field),
    m = metres(list),
    pace = m[70];
  calm(list);
  assert.equal(Math.round((PICTURES / PER) * 10), 64);
  assert.deepEqual([list[0].x, list[0].z, list.at(-1).x, list.at(-1).z].map(Math.round), [80, 120, 80, 80]);
  assert.ok(m.slice(14, -26).every((v) => Math.abs(v - pace) < 0.001));
  assert.ok(m[0] < pace / 10 && m.at(-1) < pace / 10);
  assert.ok(list.every((p) => p.y === 1.66));
});

test("of a long way it shows the last 45 metres, and a short way is walked and not crept", () => {
  assert.ok(Math.abs(film(north(150, 20), [80, 20, 0, 0], field)[0].z - 65) < 0.01);
  const short = film(north(90, 80), [80, 80, 0, 0], field);
  assert.ok(Math.abs(metres(short)[40] * PER - 2.9) < 0.01);
  assert.ok(Math.abs(short.at(-30).z - 80) < 0.01, "it waits at the goal");
});

const lanes = ground(`
##########
#........#
#.######.#
#.######.#
#.######.#
#.######.#
##########
`),
  around = [
    [6, 22],
    [6, 6],
    [34, 6],
    [34, 22],
  ];
test("around corners you look where the way goes, and no wall is touched", () => {
  const list = film(around, [34, 22, Math.PI, 0], lanes);
  calm(list);
  list.slice(1).forEach((p, n) => assert.ok(straight([list[n].x, list[n].z], [p.x, p.z], lanes.can), "through a wall at picture " + n));
  const lane = list.find((p) => p.x > 14),
    heading = steps(list, (a, b) => Math.atan2(b.x - a.x, a.z - b.z));
  assert.ok(Math.abs(lane.yaw / deg - 90) < 5, "on the middle lane it looks east: " + lane.yaw / deg);
  assert.ok(most(steps(heading.slice(1, -1), (a, b) => b - a)) < 0.2, "the way bends softly");
});

test("a wall right at the corner keeps the way as it is", () => {
  const post = ground(`
#####
#...#
#.#.#
#.#.#
#####
`),
    line = [
      [7.5, 15],
      [7.5, 7.5],
      [12.5, 7.5],
      [12.5, 15],
    ],
    list = film(line, [12.5, 15, Math.PI, 0], post);
  list.slice(1).forEach((p, n) => assert.ok(straight([list[n].x, list[n].z], [p.x, p.z], post.can)));
});

test("at the end you look at the goal, and up as far as it needs, but at most 12 degrees", () => {
  for (const yaw of [0, 60, -90, 135, 180, 265]) {
    const list = film(north(120, 80), [80, 80, yaw * deg, 0.12], field),
      { yaw: a, pitch } = list.at(-1);
    calm(list);
    assert.ok(Math.abs(Math.sin((a - yaw * deg) / 2)) < 0.01, `${yaw}: ${a / deg}`);
    assert.ok(Math.abs(pitch - 0.12) < 0.003);
  }
  const high = film(north(120, 80), [80, 80, 60 * deg, 0.35], field);
  assert.ok(Math.abs(high.at(-1).pitch / deg - 12) < 0.1);
  assert.ok(Math.abs(high[PICTURES - 1 - 3 * PER].yaw) < 3 * deg, "until then it looks along the way");
  assert.ok(Math.abs(high[PICTURES - 1 - 3 * PER].pitch) < 1 * deg);
});

test("on stairs the eyes do not bob, and they look up the hill", () => {
  const stairs = ground(Array(40).fill(".".repeat(40)).join("\n"), (x, z) => (z < 110 && z > 90 ? Math.floor((110 - z) / 0.6) * 0.17 : z <= 90 ? 5.61 : 0)),
    list = film(north(120, 80), [80, 80, 0, 0], stairs),
    up = steps(list, (a, b) => b.y - a.y);
  calm(list);
  assert.ok(up.every((v) => v > -1e-6));
  assert.ok(most(steps(up, (a, b) => b - a)) < 0.012, "" + most(steps(up, (a, b) => b - a)));
  assert.ok(Math.abs(list.at(-1).y - 5.61 - 1.66) < 0.01);
  assert.ok(list[60].pitch > 5 * deg);
});
