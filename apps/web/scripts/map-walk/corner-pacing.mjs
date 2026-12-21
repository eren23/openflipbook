import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { sha256 } from "../image-led-preview-gate.mjs";
import { bytes } from "./evidence.mjs";

// Follow a small patch at the eave. These samples help locate frames for visual inspection.
const width = 642, height = 362;
const size = width * height;
const playback = "b3617edda09fc01d34bcd30066ca5bd3bc83d03b232dc0bc8fa33151c2b532e5";

function patchError(a, b, i, j) {
  let total = 0;
  for (let y = -9; y <= 9; y += 2) {
    for (let x = -9; x <= 9; x += 2) {
      const offset = y * width + x;
      total += Math.abs(a[i + offset] - b[j + offset]);
    }
  }
  return total / 100;
}

function closestMark(a, b, previous) {
  const offset = previous.y * width + previous.x;
  let best = { error: Infinity };
  for (let y = previous.y - 9; y <= previous.y + 9; y++) {
    for (let x = previous.x - 26; x <= previous.x + 12; x++) {
      const error = patchError(a, b, offset, y * width + x);
      if (error < best.error) best = { x, y, error };
    }
  }
  return best;
}

export function trackEave(gray) {
  assert.equal(gray.length, 73 * size, "Check the frame count and size of the corner clip.");
  const frames = Array.from({ length: 73 }, (_, i) => gray.subarray(i * size, (i + 1) * size));
  const track = [{ x: 489, y: 118, error: 0 }];
  for (let i = 1; i < frames.length; i++) {
    const best = closestMark(frames[i - 1], frames[i], track.at(-1));
    assert(best.error < 23 && best.x > 36 && best.x < width - 22 && best.y > 18 && best.y < height - 19,
      "Check the eave in the adjacent frames.");
    track.push(best);
  }
  return track;
}

export async function observedPace(root, endpoint) {
  const receipt = JSON.parse(await bytes(root, "office-corner-receipt.json"));
  const movie = await bytes(root, "office-corner-playback.mp4");
  assert.equal(receipt.frames.at(-1), endpoint);
  assert.equal(receipt.playback_sha256, playback);
  assert.equal(sha256(movie), playback, "Use the same take for the roofline marks.");
  const gray = execFileSync("ffmpeg", [
    "-nostdin", "-v", "error", "-threads", "1", "-i", "pipe:0",
    "-map", "0:v:0", "-vf", "scale=642:362", "-pix_fmt", "gray", "-f", "rawvideo", "-",
  ], { input: movie, maxBuffer: 24e6 });
  const track = trackEave(gray);
  assert(Math.abs(track.at(-1).x - 240) < 6, "Check the patch against the final eave.");
  return track.map((point) => point.x);
}
