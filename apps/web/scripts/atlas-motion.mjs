import assert from "node:assert/strict";
import { canonical, sha256 } from "./image-led-preview-gate.mjs";

const isHash = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const png = "data:image/png;base64,";
const controls = {
  duration: 5,
  resolution: "720p",
  aspect_ratio: "auto",
  hdr: false,
  prompt: [
    "One continuous pedestrian shot between the supplied views, at eye level.",
    "Walk forward at a steady pace with gentle footfall movement. Stop at the last viewpoint.",
    "Let the foreground pass faster than the distant street. Keep the focal length fixed.",
    "Keep the architecture, fixtures, painted lines, light and shadows stable.",
    "Keep the path empty. Avoid cuts, dissolves, zooms and moving scenery.",
  ].join(" "),
};

function validate({ frames, evidence, target, points }) {
  assert(typeof target === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(target), "Use a short landmark ID.");
  for (const { x, y } of points) {
    assert([x, y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1), "Use normalized map points.");
  }
  for (const key of ["binding_sha256", "manifest_sha256", "review_index_sha256"])
    assert(isHash(evidence[key]), "Check the latest review evidence.");
  const order = frames.map((f) => f.sha256);
  assert.deepEqual(order, evidence.ordered_sha256);
  assert.equal(new Set(order).size, frames.length, "Use distinct paintings.");
  for (const f of frames) {
    assert(f.image.startsWith(png));
    const bytes = Buffer.from(f.image.slice(png.length), "base64");
    assert.equal(sha256(bytes), f.sha256, "Check the original painting.");
  }
}

// Build the two inputs in memory. Keep image data and provider credentials out of the plan.
export function motionInput(plan, images) {
  return {
    ...plan.controls,
    start_image_url: images[0].image,
    ...(images.length > 2 ? { middle_image_urls: images.slice(1, -1).map((f) => f.image) } : {}),
    end_image_url: images.at(-1).image,
  };
}

function variant(plan, images) {
  const frames = images.map((f) => f.sha256);
  const body_sha256 = sha256(canonical(motionInput(plan, images)));
  return { frames, body_sha256, input_sha256: sha256(canonical({ plan, frames, body_sha256 })) };
}

export function motionComparison(map) {
  const r = map.review;
  if (!r || r.frames.length < 3 || r.frames.length !== r.points.length) return null;
  assert(r.frames.length <= 10, "Use at most eight intermediate views.");
  assert(isHash(map.sha256), "Check the source hash.");
  validate(r);
  const { binding_sha256, review_index_sha256, manifest_sha256, ordered_sha256 } = r.evidence;
  const plan = {
    kind: "offline-motion-comparison-v1",
    source_sha256: map.sha256,
    target: r.target,
    points: r.points.map(({ x, y }) => ({ x, y })),
    evidence: { binding_sha256, review_index_sha256, manifest_sha256, ordered_sha256: [...ordered_sha256] },
    model: "kling/v4/reference-to-video",
    controls: { ...controls },
  };
  const ends = [r.frames[0], r.frames.at(-1)];
  return { ...plan, variants: [variant(plan, ends), variant(plan, r.frames)] };
}
