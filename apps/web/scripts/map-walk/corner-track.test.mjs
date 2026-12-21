import assert from "node:assert/strict";
import test from "node:test";
import { phoneCrop, project, projectFrame, readGuide, squareView } from "./corner-track.mjs";
import { turnCues } from "./corner-motion.mjs";
import { trackEave } from "./corner-pacing.mjs";
const zero = { index: 0, seconds: 0, right: 0, forward: 0, height: 0, turn: 0 };
const close = (a, b) => assert(Math.abs(a - b) < 1e-8);

test("follow a known edge in both directions and flag a lost patch", () => {
  const size = 642 * 362;
  const gray = Buffer.alloc(73 * size);
  const column = (i) => 489 + (i <= 12 ? i : 12 - (i - 12) * 4);
  for (let i = 0; i < 73; i++) {
    for (let y = -9; y < 10; y++) {
      const start = i * size + (118 + y) * 642 + column(i) - 9;
      for (let x = 0; x < 19; x++) gray[start + x] = (x * 29 + y * 37 + 512) % 256;
    }
  }
  const marks = trackEave(gray);
  assert(marks.every((p, i) => p.x === column(i) && p.y === 118));
  assert.throws(() => trackEave(gray.subarray(1)), /frame count/);
  gray.fill(0, size, size * 2);
  assert.throws(() => trackEave(gray), /eave/);
});

test("the first sample keeps the original corners and window heights", () => {
  const { anchors, eaveDrop, baseRise } = projectFrame(zero);
  assert.deepEqual(anchors.corner, { x: 1255, y: 672, scale: 1 });
  close(anchors.portalEave.y, 312);
  close(eaveDrop, 0);
  close(baseRise, 0);
});

test("a step to the right moves close landmarks farther left than distant ones", () => {
  const pose = { ...zero, right: 1 };
  const { width, horizon, eye } = squareView;
  for (const base of [590, 840]) {
    const p = project([width / 2, base, base], pose);
    close(width / 2 - p.x, (base - horizon) / eye);
    close(p.y, base);
  }
  const { eaveDrop, baseRise } = projectFrame(pose);
  close(eaveDrop, 0);
  close(baseRise, 0);
});

test("a right turn changes the perspective even before the camera passes the corner", () => {
  const pose = { ...zero, turn: 35.229, right: 0.978, forward: 2.853, height: -0.057 };
  const { anchors, eaveDrop, baseRise } = projectFrame(pose);
  assert(anchors.statue.x < 0);
  assert(anchors.firstWindow.scale > anchors.secondWindow.scale);
  assert(anchors.corner.x < anchors.distantArch.x && anchors.distantArch.x < anchors.stall.x);
  assert.equal(Math.round(eaveDrop), 104);
  assert.equal(Math.round(baseRise), 44);
  const clipped = projectFrame({ ...pose, turn: 40 });
  assert(clipped.anchors.portal.x < 0 && clipped.anchors.corner.x > 0);
  assert(clipped.eaveDrop < clipped.anchors.cornerEave.y - clipped.anchors.portalEave.y);
});

test("reject unavailable geometry and a different recording", () => {
  assert.throws(() => project([0, 0, 560], zero));
  assert.throws(() => project([0, 0, 600], { ...zero, turn: NaN }));
  assert.equal(project([11, 12, 700], { ...zero, forward: 100 }), null);
  assert.throws(() => readGuide(Buffer.from("{}")), /original courtyard track/);
});

test("the lens changes the composition while the recording supplies the timing", () => {
  const poses = Array.from({ length: 73 }, (_, index) => ({
    ...zero,
    index,
    seconds: index / 24,
    turn: index / 2,
    forward: index / 25,
    right: index / 72,
  }));
  const frames = poses.map((pose) => projectFrame(pose, phoneCrop));
  assert(frames.at(-1).anchors.corner.x < projectFrame(poses.at(-1)).anchors.corner.x);
  const prompt = turnCues(poses, frames);
  assert.match(prompt, /0.5s 6 degrees, 1s 12 degrees/);
  assert.match(prompt, /3s 36 degrees/);
  assert.throws(() => turnCues(poses, frames.slice(0, 2)), /statue/);
});
