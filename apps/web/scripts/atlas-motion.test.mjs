import test from "node:test";
import assert from "node:assert/strict";
import { canonical, sha256 } from "./image-led-preview-gate.mjs";
import { motionComparison } from "./atlas-motion.mjs";

function example() {
  const frames = ["square", "middle", "threshold"].map((name) => ({
    sha256: sha256(name),
    image: "data:image/png;base64," + Buffer.from(name).toString("base64"),
  }));
  return {
    sha256: sha256("map"),
    review: {
      target: "gate",
      points: [0.8, 0.6, 0.4].map((y) => ({ x: 0.5, y })),
      frames,
      evidence: {
        binding_sha256: sha256("binding"),
        review_index_sha256: sha256("journal"),
        manifest_sha256: sha256("manifest"),
        ordered_sha256: frames.map((f) => f.sha256),
      },
    },
  };
}

test("change only the middle frame between control and trial", () => {
  const map = example();
  const result = motionComparison(map);
  const [a, b, c] = map.review.frames.map((f) => f.sha256);
  const [control, trial] = result.variants;
  assert.deepEqual(control.frames, [a, c]);
  assert.deepEqual(trial.frames, [a, b, c]);
  assert.notEqual(control.input_sha256, trial.input_sha256);
  const [start, middle, end] = map.review.frames.map((f) => f.image);
  const input = { ...result.controls, start_image_url: start, end_image_url: end };
  assert.equal(control.body_sha256, sha256(canonical(input)));
  assert.equal(trial.body_sha256, sha256(canonical({ ...input, middle_image_urls: [middle] })));
  assert.equal(result.controls.aspect_ratio, "auto");
  assert.equal(result.controls.duration, 5);
  assert(!JSON.stringify(result).includes("data:"));
  assert.deepEqual(motionComparison(map), result);
});

test("omit motion for a start, a partial route or a map without paintings", () => {
  const map = example();
  map.review.frames.pop();
  assert.equal(motionComparison(map), null);
  map.review.frames.pop();
  assert.equal(motionComparison(map), null);
  assert.equal(motionComparison({}), null);
});

test("keep multiple intermediate views in route order and enforce the reference limit", () => {
  const map = example();
  const r = map.review;
  const extra = "new middle";
  r.frames.splice(1, 0, {
    image: "data:image/png;base64," + Buffer.from(extra).toString("base64"),
    sha256: sha256(extra),
  });
  r.points.splice(1, 0, { x: 0.5, y: 0.7 });
  r.evidence.ordered_sha256.splice(1, 0, sha256(extra));
  const result = motionComparison(map);
  const [first, a, b, last] = r.frames.map((f) => f.image);
  const fields = { start_image_url: first, middle_image_urls: [a, b], end_image_url: last };
  assert.equal(result.variants[1].body_sha256, sha256(canonical({ ...result.controls, ...fields })));
  r.frames.length = 11;
  r.points.length = 11;
  assert.throws(() => motionComparison(map), /eight intermediate/);
});

test("reject substitutions, changes in order, repeated images and missing evidence", () => {
  for (const change of [
    (r) => { r.frames[1].image = r.frames[0].image; },
    (r) => r.frames.reverse(),
    (r) => { r.frames[2] = r.frames[1]; r.evidence.ordered_sha256[2] = r.frames[1].sha256; },
    (r) => { delete r.evidence.review_index_sha256; },
  ]) {
    const map = example();
    change(map.review);
    assert.throws(() => motionComparison(map));
  }
});

test("reject bad coordinates and keep private fields out of both variant hashes", () => {
  const map = example();
  const baseline = motionComparison(map);
  map.review.points[0].note = "private";
  map.review.evidence.notes = "private";
  assert.deepEqual(motionComparison(map), baseline);
  map.review.points[0].y = -1;
  assert.throws(() => motionComparison(map), /normalized/);
  map.review.points[0].y = 0.1;
  assert.equal(baseline.points[0].y, 0.8);
  delete map.review.target;
  assert.throws(() => motionComparison(map), /landmark/);
});

test("bind both variants to the source, route, still manifest and current review journal", () => {
  const baseline = motionComparison(example());
  for (const change of [
    (m) => { m.sha256 = sha256("new map"); },
    (m) => { m.review.points[1].x = 0.51; },
    (m) => { m.review.evidence.manifest_sha256 = sha256("new review"); },
    (m) => { m.review.evidence.review_index_sha256 = sha256("new record"); },
  ]) {
    const map = example();
    change(map);
    const changed = motionComparison(map);
    for (let i = 0; i < 2; i++) {
      assert.notEqual(changed.variants[i].input_sha256, baseline.variants[i].input_sha256);
    }
  }
});
