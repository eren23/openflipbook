import test from "node:test";
import assert from "node:assert/strict";
import { Quaternion, Vector3 } from "three";
import { readTrack } from "../map-walk/courtyard.mjs";
import { followRoute, picturePrompt, poseScale, recording, selectWalk, walkPrompt } from "./path.mjs";

const samples = Array.from({ length: 265 }, (_, i) =>
  [i / 24, 0, 0.03 * Math.sin(i / 2), -i / 24, 0, 0, Math.SQRT1_2, Math.SQRT1_2].join(" "),
);
const walk = selectWalk(readTrack(samples.join("\n")), 9);
const checkpoints = [15, 350, 18, 18].map((heading_degrees) => ({ heading_degrees }));
const c2w = followRoute(walk.samples, checkpoints, { slide: true }); // The first films use this path.

test("keep the recorded steps and cross north in both directions without a full spin", () => {
  assert.equal(c2w.length, 217);
  for (const [i, p] of c2w.entries()) {
    assert(Math.abs(p[2][3] - i / 24) < 1e-8);
    assert(Math.abs(p[1][3] + walk.samples[i].p.y - walk.samples[0].p.y) < 1e-8);
    if (i) assert(Math.abs(p[0][2] - c2w[i - 1][0][2]) < 0.02);
  }
  assert(c2w[72][0][2] < 0 && c2w[144][0][2] > 0);
  assert.throws(() => followRoute(walk.samples, []));
  assert.throws(() => followRoute(walk.samples, [0, 45, 95, 95].map((heading_degrees) => ({ heading_degrees }))), /90 degrees/);
  assert.throws(() => selectWalk(readTrack(samples.slice(0, 100).join("\n")), 9));
});

test("walk along the line in the direction of the view after a turn", () => {
  // This walker swings 2 cm to each side.
  const swing = Array.from({ length: 160 }, (_, i) =>
    [i / 24, 0.02 * Math.sin(i / 3), 0, -i / 24, 0, 0, Math.SQRT1_2, Math.SQRT1_2].join(" "),
  );
  const { samples: steps } = selectWalk(readTrack(swing.join("\n")), 6, 0);
  for (const angle of [50, -80]) {
    const corner = [0, angle, angle].map((heading_degrees) => ({ heading_degrees }));
    const path = followRoute(steps, corner, { rotation: 0 });
    const at = (i) => new Vector3(path[i][0][3], 0, path[i][2][3]);
    const bearing = (from, to) => {
      const { x, z } = at(to).sub(at(from));
      return (Math.atan2(x, z) * 180) / Math.PI;
    };
    assert(Math.abs(bearing(0, 60)) < 1.5, "Walk straight to the stop: " + bearing(0, 60));
    assert(Math.abs(bearing(84, 144) - angle) < 1.5, "Walk where the camera looks: " + bearing(84, 144));
    // The corner of the line is 3 units ahead. The walk stays near it and keeps its pace.
    assert(at(72).distanceTo(new Vector3(0, 0, 3)) < 0.25);
    let last = 0;
    for (let i = 12; i < path.length; i += 12) {
      const step = at(i).distanceTo(at(i - 12));
      assert(Math.abs(step - 0.5) < 0.05, "Keep the pace: " + step);
      const change = Math.abs(bearing(i - 12, i) - last);
      assert(change < Math.abs(angle) * 0.6 + 8, "Turn without a jump: " + change);
      last = bearing(i - 12, i);
    }
  }
});

test("steady the phone without changing the steps or the planned turns", () => {
  const nod = Array.from({ length: 265 }, (_, i) => {
    const q = new Quaternion(0, 0, Math.SQRT1_2, Math.SQRT1_2);
    q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.15 * Math.sin(i / 9)));
    return [i / 24, 0, 0, -i / 24, ...q.toArray()].join(" ");
  });
  const { samples: steps } = selectWalk(readTrack(nod.join("\n")), 9);
  const full = followRoute(steps, checkpoints);
  const calm = followRoute(steps, checkpoints, { rotation: 0.35 });
  const dip = (path) => Math.max(...path.map((m) => Math.abs(Math.asin(m[1][2]))));
  const yaw = (m) => Math.atan2(m[0][2], m[2][2]);
  const place = (m) => m.map((row) => row[3]);
  assert(dip(full) > 0.14);
  assert(Math.abs(dip(calm) / dip(full) - 0.35) < 0.02);
  for (const [i, m] of calm.entries()) assert.deepEqual(place(m), place(full[i]));
  for (const i of [0, 72, 144, 216]) assert(Math.abs(yaw(calm[i]) - yaw(full[i])) < 1e-9);
  assert.deepEqual(followRoute(steps, checkpoints, { rotation: 1, turn: 1 }), full);
  for (const bad of [-0.1, 1.1, NaN]) {
    assert.throws(() => followRoute(steps, checkpoints, { rotation: bad }));
    assert.throws(() => followRoute(steps, checkpoints, { turn: bad }));
  }
});

test("turn the camera and the path by a part of the map angle", () => {
  const path = followRoute(walk.samples, checkpoints, { turn: 0.5 });
  const degrees = (m) => (Math.atan2(m[0][2], m[2][2]) * 180) / Math.PI;
  for (const [i, turn] of [0, -12.5, 1.5, 1.5].entries()) assert(Math.abs(degrees(path[i * 72]) - turn) < 1e-6);
  const [x, z] = [0, 2].map((row) => path[132][row][3] - path[84][row][3]);
  assert(Math.abs((Math.atan2(x, z) * 180) / Math.PI + 12.5) < 1e-6);
});

test("walk level from a picture that looks down and to the right of the walk", () => {
  const straight = [18, 18, 18, 18].map((heading_degrees) => ({ heading_degrees }));
  const first_view = { yaw_degrees: 3.3, pitch_degrees: -4 };
  const path = followRoute(walk.samples, straight, { rotation: 0, first_view });
  for (const m of path) assert.deepEqual(m[3], [0, 0, 0, 1], "Send rigid camera poses.");
  assert.deepEqual(path[0], [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ]);
  // The bridge edges meet 61 px left of and 74 px above the center at a focal length of 1058 px.
  const near = (actual, expected) => assert(Math.abs(actual - expected) < 0.005, actual + " " + expected);
  const [x, y, z] = path[216].map((row) => row[3]);
  near(x / z, -61 / 1058);
  near(y / z, -74 / 1058);
  near(Math.hypot(x, y, z), 9);
  // The view turns to the walk during the first leg and stays there.
  const away = (m) => (Math.acos((m[0][2] * x + m[1][2] * y + m[2][2] * z) / Math.hypot(x, y, z)) * 180) / Math.PI;
  assert(Math.abs(away(path[36]) - 2.6) < 0.2);
  for (const i of [72, 144, 216]) assert(away(path[i]) < 0.3);
});

test("look up during the last leg and keep the walk level", () => {
  const straight = checkpoints.map(() => ({ heading_degrees: 0 }));
  const view = (pitch_degrees, yaw_degrees = 0) => ({ yaw_degrees, pitch_degrees });
  const looks = [5, 5, 5, 23].map((pitch) => view(pitch));
  const film = followRoute(walk.samples, straight, { rotation: 0, looks });
  // These angles start at the first picture. It already looks up by 5 degrees.
  const lift = (m) => (Math.asin(-m[1][2]) * 180) / Math.PI;
  for (const [i, angle] of [[0, 0], [72, 0], [144, 0], [180, 9], [216, 18]])
    assert(Math.abs(lift(film[i]) - angle) < 1e-6, i + " " + lift(film[i]));
  const [x, y, z] = film[216].map((row) => row[3]);
  assert(Math.abs(x) < 1e-9);
  assert(Math.abs((Math.atan2(y, z) * 180) / Math.PI - 5) < 0.3, "Walk along the floor, not along the view.");
  const first_view = view(-4, 3.3);
  assert.deepEqual(
    followRoute(walk.samples, checkpoints, { rotation: 0.35, first_view }),
    followRoute(walk.samples, checkpoints, { rotation: 0.35, looks: [first_view, view(0), view(0), view(0)] }),
  );
  assert.throws(() => followRoute(walk.samples, straight, { looks: looks.slice(1) }), /each stop/);
});

test("describe a room with its own closing lines", () => {
  const street = walkPrompt({ steps: ["Walk to the gate."] });
  assert(street.startsWith("One continuous first-person walk on foot at eye level."));
  assert(street.includes("Walk to the gate. The foreground passes more quickly than the far buildings."));
  const room = walkPrompt({ steps: ["Walk to the desk."], scene: ["Keep the shelves still."] });
  assert(room.endsWith("Walk to the desk. Keep the shelves still.") && !room.includes("far buildings"));
});

test("scale the steps by the nearest part of the picture", () => {
  // The first films have no value of their own. Their requests must stay the same.
  assert.equal(poseScale({}), 0.23562954311412554);
  assert.equal(poseScale({ nearest: 6.4 }), 1 / 6.4);
  for (const nearest of [0, -1, NaN, 200]) assert.throws(() => poseScale({ nearest }), /nearest/);
});

test("find the calmest part of the recording or start at the chosen part", async () => {
  const chosen = selectWalk(readTrack(samples.join("\n")), 9, 24);
  assert.equal(chosen.start, 24);
  assert(Math.abs(chosen.samples[0].p.z + 1) < 1e-9);
  assert.throws(() => selectWalk(readTrack(samples.join("\n")), 9, 120), /inside the recording/);
  const track = await recording();
  assert.equal(track.length, 6744);
  assert.equal(selectWalk(track, 9).start, 2400, "The first film used this part.");
});

test("tell the picture model what each image shows", () => {
  const references = [{ label: "Blue tower" }, { label: "Red hall" }];
  const text = picturePrompt({ view: "Stand at the gate.", rules: ["The hall is on the left."], references, style: "s.png" });
  const parts = ["Image 1 is the complete map", "Image 3 is Blue tower", "Image 4 is Red hall", "Image 5 shows only the paint style"];
  for (const part of [...parts, "Stand at the gate.", "The hall is on the left."]) assert(text.includes(part), part);
  assert(!picturePrompt({ view: "Stand at the gate.", references }).includes("Image 5"));
});
