import assert from "node:assert/strict";
import { resolve } from "node:path";
import { sha256 } from "../image-led-preview-gate.mjs";
import { readStreet } from "./chapter.mjs";
import { phoneCrop, readGuide, squareView } from "./corner-track.mjs";
import { bytes } from "./evidence.mjs";

export async function readCorner(root, take) {
  const origin = resolve(root, "../ankh-brass-private-2026-12-17");
  const square = resolve(root, "../brass-square-private-2026-12-19");
  const phone = resolve(root, "../courtyard-motion-2026-12-20");
  const track = await bytes(phone, "motion.json");
  const clip = await bytes(phone, "courtyard.mp4");
  const start = await bytes(square, "q2.png");
  const book = await readStreet(root, take, square, "q2", origin, "n3");
  assert.equal(book.frames[1].sha256, sha256(start));
  assert.deepEqual(
    book.points,
    [[788, 408], [792, 392], [804, 381]].map(([x, y]) => ({ x: x / 1672, y: y / 941 })),
    "Check the path to the lane.",
  );
  const views = [squareView, phoneCrop].map((lens) => ({
    focal: lens.focal,
    frames: readGuide(track, clip, start, lens),
  }));
  return { book, views, track, clip };
}

export function turnCues(poses, guide) {
  const turn = (i) => Math.round(poses[i].turn);
  const exit = guide.find((frame) => frame.anchors.statue?.x < 0);
  assert(exit && exit.seconds > 0 && exit.seconds < 3, "Check when the statue leaves the view.");
  return [
    "One continuous first-person walk in the painted square, fixed lens, eye level. Move forward throughout.",
    "Start with a short straight step. Gradually steer to the right while walking.",
    "Use this approximate camera rhythm in degrees of total rightward turn from the start:",
    [12, 24, 36, 48, 60, 72].map((i) => poses[i].seconds + "s " + turn(i) + " degrees").join(", ") + ".",
    "The nearby statue passes rapidly out to the left around " + exit.seconds.toFixed(1) + " seconds.",
    "Continue stepping forward and right. The distant arch stays visible beyond the Post Office corner.",
    "The eaves slope down toward the receding corner as we pass the doorway. The stalls emerge on the right.",
    "Keep the paving, windows, three front window sections above the awning and barrels solidly in place.",
    "Gentle natural footfalls. Empty street. No moving buildings, stationary pan, zoom, dissolve or cut.",
  ].join(" ");
}
