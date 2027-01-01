import test from "node:test";
import assert from "node:assert/strict";
import { CUT, develop, film, HALF, halves, PER, PICTURES } from "./film.mjs";
import { straight } from "./way.mjs";
// one letter is one square of four metres. #: a house. The eyes are 1.66 m above the ground
const ground = (text, height = () => 0, body = 0.34) => {
    const rows = text.trim().split("\n"),
      cell = (v) => Math.floor(v / 4),
      open = (x, z) => (rows[cell(z)]?.[cell(x)] ?? "#") !== "#";
    return {
      can: (x0, z0, x, z) => [-body, body].every((a) => [-body, body].every((b) => open(x + a, z + b))),
      eye: (x, z) => height(x, z) + 1.66,
    };
  },
  field = ground(Array(40).fill(".".repeat(40)).join("\n")),
  deg = Math.PI / 180,
  steps = (list, get) => list.slice(1).map((p, n) => get(list[n], p)),
  metres = (list) => steps(list, (a, b) => Math.hypot(b.x - a.x, b.z - a.z)),
  turns = (list) => steps(list, (a, b) => (b.yaw - a.yaw) / deg),
  most = (list) => Math.max(...list.map(Math.abs)),
  at = (seconds) => Math.round(seconds * PER), // the number of the picture at this time
  north = (from, to) => [
    [80, from],
    [80, to],
  ];

function calm(list) {
  assert.equal(list.length, PICTURES);
  assert.ok(most(turns(list)) * PER < 30.1, `turns ${most(turns(list)) * PER} degrees in a second`);
  assert.ok(most(steps(turns(list), (a, b) => b - a)) * PER ** 2 < 120, "the head turns with a jerk");
  assert.ok(most([turns(list)[0], turns(list).at(-1)]) * PER < 2, "the head does not begin and end at rest");
  assert.ok(most(steps(metres(list), (a, b) => b - a)) * PER ** 2 < 36, "the feet jerk");
  assert.ok(most(list.map((p) => p.pitch)) < 12.01 * deg);
}

test("the walk has 60 pictures in a second, for 6.4 seconds, and both halves start at the picture in the middle", () => {
  assert.deepEqual([PER, (PICTURES - 1) / PER, (HALF - 1) / PER], [60, 6.4, 3.2]); // END in walk_film.py
  const list = Array.from({ length: PICTURES }, (_, n) => n),
    [back, on] = [halves(list).slice(0, HALF), halves(list).slice(HALF)];
  assert.deepEqual(back.reverse(), list.slice(0, HALF));
  assert.deepEqual(on, list.slice(HALF - 1));
});

test("the film has an even pace, a soft start and a soft stop", () => {
  const list = film(north(120, 80), [80, 80, 0, 0], field),
    m = metres(list),
    pace = m[at(3)];
  calm(list);
  assert.deepEqual([list[0].x, list[0].z, list.at(-1).x, list.at(-1).z].map(Math.round), [80, 120, 80, 80]);
  assert.ok(m.slice(at(0.6), -at(1.1)).every((v) => Math.abs(v - pace) < 0.001));
  assert.ok(m[0] < pace / 10 && m.at(-1) < pace / 10);
  assert.ok(list.every((p) => Math.abs(p.y - 1.66) < 1e-9));
});

test("of a long way it shows the last 45 metres, and a short way is walked and not crept", () => {
  assert.ok(Math.abs(film(north(150, 20), [80, 20, 0, 0], field)[0].z - 65) < 0.01);
  const short = film(north(90, 80), [80, 80, 0, 0], field);
  assert.ok(Math.abs(metres(short)[at(1.7)] * PER - 2.9) < 0.01);
  assert.ok(Math.abs(short.at(-at(1.25)).z - 80) < 0.01, "it waits at the goal");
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

test("it keeps away from a wall where there is room, and goes in the middle of a narrow lane", () => {
  // houses begin at x = 4 and end there, so the wide lane has 20 m and the narrow one 4 m
  const wide = ground(Array(20).fill("#.....#").join("\n")),
    narrow = ground(Array(20).fill("#.#").join("\n"));
  for (const [place, x] of [
    [wide, (v) => v > 5.8],
    [narrow, (v) => Math.abs(v - 6) < 0.3],
  ]) {
    const line = [
        [4.6, 60],
        [4.6, 20],
      ],
      list = film(line, [4.6, 20, 0, 0], place);
    calm(list);
    assert.ok(list.slice(at(1.7), at(4.6)).every((p) => x(p.x)), list.map((p) => p.x.toFixed(1)).join(" "));
  }
});

test("a way close around a corner does not cut it", () => {
  const post = `
#####
#...#
#.#.#
#.#.#
#####
`,
    slim = ground(post, undefined, 0.28).can, // half a hand less than the walker
    line = [
      [7.5, 15],
      [7.5, 7.5],
      [12.5, 7.5],
      [12.5, 15],
    ],
    list = film(line, [12.5, 15, Math.PI, 0], ground(post));
  list.slice(1).forEach((p, n) => assert.ok(straight([list[n].x, list[n].z], [p.x, p.z], slim), "through the post at picture " + n));
});

test("at the end you look at the goal, and up as far as it needs, but at most 12 degrees", () => {
  for (const yaw of [0, 60, -90, 135, 180, 265]) {
    const list = film(north(120, 80), [80, 80, yaw * deg, 0.12], field),
      { yaw: a, pitch } = list.at(-1);
    calm(list);
    assert.ok(Math.abs(Math.sin((a - yaw * deg) / 2)) < 0.01, `${yaw}: ${a / deg}`);
    assert.ok(Math.abs(pitch - 0.12) < 0.003);
    const shown = list.at(-1 - CUT); // the film ends here
    assert.ok(Math.abs(Math.sin((shown.yaw - a) / 2)) < Math.sin(2 * deg) && Math.abs(shown.pitch - pitch) < 1 * deg && shown.z - 80 < 1, "the film ends before you see the goal");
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
  assert.ok(most(steps(up, (a, b) => b - a)) * PER < 0.29, "the climb changes by so many metres in a second: " + most(steps(up, (a, b) => b - a)) * PER);
  assert.ok(Math.abs(list.at(-1).y - 5.61 - 1.66) < 0.01);
  assert.ok(list[at(2.5)].pitch > 5 * deg);
  const slope = ground(Array(40).fill(".".repeat(40)).join("\n"), (x, z) => (z - 80) / 6),
    down = film(north(120, 80), [80, 80, 0, 0], slope);
  assert.ok(Math.abs(down[1].y - down[0].y) < 0.001, "before the first step the eyes rest: " + (down[1].y - down[0].y));
});

test("each picture is there at once, also when the page never rests", () => {
  // toBlob answers only when the page has nothing to do: after 1 to 7 seconds for each picture, or never
  const canvas = (address) => ({ toBlob() {}, toDataURL: (type, quality) => address ?? `data:${type};base64,${btoa("\xff\xd8" + quality)}` });
  assert.equal(develop(canvas(), 0.9).size, 5);
  assert.throws(() => develop(canvas("data:,"), 0.9), /The graphics card gave no picture/);
});
