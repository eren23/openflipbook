import assert from "node:assert/strict";
import test from "node:test";
import { describe, poseAt, readTrack, worldPlay } from "./courtyard.mjs";

const row = (t, x, y, z, sign = 1) => [t, x, y, z, 0, 0, sign * Math.SQRT1_2, sign * Math.SQRT1_2].join(" ");
const close = (a, b) => assert(Math.abs(a - b) < 1e-8);

test("interpolate positions and equivalent opposite quaternion signs", () => {
  const track = readTrack([row(4, 0, 0, 0), row(4.05, 0.1, 0.05, -0.5, -1)].join("\n"));
  const [a, b] = describe([poseAt(track, 4), poseAt(track, 4.025)]);
  assert.equal(a.source, 0);
  close(b.forward, 0.25);
  close(b.right, 0.05);
  close(b.height, 0.025);
  close(b.turn, 0);
});

test("reject invalid rotations, clock changes, large gaps and extrapolation", () => {
  const first = row(0, 0, 0, 0);
  assert.throws(() => readTrack(first + "\n" + first));
  assert.throws(() => readTrack("0 1 1 1 1 1 1 1"));
  const track = readTrack(first + "\n" + row(0.15, 0, 0, -0.1));
  for (const t of [-1, 0.1, 2]) assert.throws(() => poseAt(track, t));
});

test("export 32 relative camera-to-world poses in the required axis order", () => {
  const track = readTrack(
    Array.from({ length: 125 }, (_, i) => row(i / 24, 3 + i / 100, 2 + i / 200, 1 - i / 24)).join("\n"),
  );
  const samples = track.map(({ time }) => poseAt(track, time));
  assert.throws(() => worldPlay(samples.slice(1)));
  const poses = worldPlay(samples);
  assert.equal(Object.keys(poses).length, 32);
  for (const [i, pose] of Object.entries(poses)) {
    const m = pose.extrinsic;
    for (let j = 0; j < 4; j++) close(m[j][j], 1);
    close(m[0][3], (4 * i) / 100);
    close(m[1][3], (-4 * i) / 200);
    close(m[2][3], (4 * i) / 24);
    assert.equal(pose.K[0][2] / pose.K[1][2], 16 / 9);
  }
});

test("turn right through the angle wrap", () => {
  const p = poseAt(readTrack(row(0, 0, 0, 0)), 0);
  const radians = (deg) => (deg * Math.PI) / 180;
  const trail = describe([
    { ...p, yaw: radians(178) },
    { ...p, yaw: radians(-175) },
  ]);
  close(trail[1].turn, 7);
});
