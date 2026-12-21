import assert from "node:assert/strict";
import { sha256 } from "../image-led-preview-gate.mjs";

// These values describe a trial lens and a level ground plane in the painting.
// The phone supplies motion only. Map pixels do not give us distances.
export const squareView = { width: 1672, height: 941, horizon: 560, focal: 1035, eye: 1.6 };
export const phoneCrop = { ...squareView, focal: (477.6982 * squareView.width) / 640 };
export const squareHash = "69325ec7c1df33a2800e4f38092bb060a2e8f4104e80319da23c8c7c5b3787cf";
const trackHash = "64eab801241a560f7836b19d598b6046e4f5ffd98b51e5c0ffb95706e624fc7b";

// Each tuple gives the column, feature row and ground row at the same depth in view 2.
const controls = {
  statue: [451, 871, 871],
  portal: [856, 672, 672],
  portalEave: [856, 312, 672],
  firstWindow: [1017, 416, 672],
  secondWindow: [1144, 416, 672],
  corner: [1255, 672, 672],
  cornerEave: [1255, 312, 672],
  roofTip: [1274, 306, 672],
  distantArch: [1305, 579, 579],
  stall: [1485, 628, 628],
  barrel: [1586, 648, 648],
};

export function project([x, y, base], pose, lens = squareView) {
  const { width, focal, horizon, eye } = lens;
  const { right, forward, height, turn } = pose;
  assert([x, y, base, width, focal, horizon, eye, right, forward, height, turn].every(Number.isFinite));
  assert(width > 0 && focal > 0 && eye > 0 && base > horizon, "Check the lens and the foot of the wall.");
  const z = (focal * eye) / (base - horizon);
  const dx = ((x - width / 2) * z) / focal - right;
  const dz = z - forward;
  const a = (turn * Math.PI) / 180;
  const depth = dx * Math.sin(a) + dz * Math.cos(a);
  if (depth <= 0) return null;
  return {
    x: width / 2 + (focal * (dx * Math.cos(a) - dz * Math.sin(a))) / depth,
    y: horizon + ((y - horizon) * z + height * focal) / depth,
    scale: z / depth,
  };
}

export function projectFrame(pose, lens = squareView) {
  const samples = Object.entries(controls).map(([name, point]) => [name, project(point, pose, lens)]);
  const anchors = Object.fromEntries(samples);
  const { portalEave, cornerEave, corner, portal } = anchors;
  assert(portalEave && cornerEave && corner && portal, "Keep the wall in front of the camera.");
  const fraction = Math.max(0, -portal.x) / (corner.x - portal.x);
  assert(fraction < 1, "The corner left the picture.");
  const left = (p, q) => p.y + fraction * (q.y - p.y);
  return {
    index: pose.index,
    seconds: pose.seconds,
    anchors,
    eaveDrop: cornerEave.y - left(portalEave, cornerEave),
    baseRise: left(portal, corner) - corner.y,
  };
}

export function readGuide(track, clip, start, lens = squareView) {
  assert.equal(sha256(track), trackHash, "Use the original courtyard track.");
  const motion = JSON.parse(track);
  assert.equal(sha256(clip), motion.clip_sha256, "Check the phone video against the track.");
  assert.equal(sha256(start), squareHash, "Mark the points again for a different painting.");
  return motion.frames.map((pose) => projectFrame(pose, lens));
}
