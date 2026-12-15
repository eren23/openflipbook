import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import sharp from "sharp";
import { imageLedRouteIntent } from "../lib/image-led-route-intent.ts";
import { deriveBinding, registerPreviewReview, REVIEW_INDEX, sha256 } from "./image-led-preview-gate.mjs";
import { planRoute } from "./plan-atlas-motion.mjs";

const points = [0.82, 0.62, 0.45].map((y) => ({ x: 0.4, y }));
const ids = ["start", "midpoint", "near"];

async function register(root, manifest, id, save, landmark, rejectLast = false) {
  manifest.binding_sha256 = (await deriveBinding(manifest, root)).binding_sha256;
  for (const scope of ["source_identity", "route_context"]) {
    const judge_id = "fixture-" + scope;
    const positions = manifest.candidates.map(({ position, sha256: candidate_sha256 }) => ({
      position, candidate_sha256, verdict: "PASS", evidence: "Use this record for the fixture only.",
      buildings: { [landmark]: { seen_as: "Gate", source_diffs: [], predecessor_diffs: [], verdict: "PASS" } },
      comparison_sheets: [{ ...manifest.references[0], landmark }],
    }));
    if (rejectLast && scope === "route_context") positions.at(-1).verdict = "FAIL";
    const record = {
      kind: "image-led-preview-judge-v2", scope, judge_id, binding_sha256: manifest.binding_sha256, positions,
    };
    const pin = await save(id + "-" + scope + ".json", record);
    manifest.reports.push({ ...pin, judge_id, scope });
  }
  const pin = await save(id + ".json", manifest);
  await registerPreviewReview(pin.path, root);
  return pin;
}

async function fixture(t, { wrongInput = false, landmark = "gate", repair } = {}) {
  const root = await mkdtemp(join(tmpdir(), "motion-plan-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, REVIEW_INDEX), "");
  const save = async (path, data) => {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
    await writeFile(join(root, path), bytes);
    return { path, sha256: sha256(bytes), bytes: bytes.length };
  };
  const paint = async (name, background) => save(name + ".png", await sharp({
    create: { width: 48, height: 32, channels: 3, background },
  }).png().toBuffer());
  const source = { ...await paint("map", "blue"), width: 48, height: 32 };
  const reference = {
    ...await paint("gate", "red"), id: "gate", label: "Gate",
    source_rectangle: { left: 10, top: 5, width: 20, height: 12 },
  };
  const route_drawing = await paint("route", "yellow");
  const intent = (checkpointIndex) => imageLedRouteIntent({ source, points, landmarks: [reference], checkpointIndex });
  const start = {
    position: points[0], seed: null, native: await paint("start", "white"),
    heading: { frame: "source-image-estimated", heading_degrees: intent(0).checkpoints[0].heading_degrees },
  };
  const prior = [], candidates = [];
  let ledger;
  for (const [i, id] of ids.entries()) {
    const native = i ? await paint(id, i === 1 ? "green" : "black") : start.native;
    const route = {
      points, route_drawing, registration: "estimated", route_intent: intent(i), stage: id,
      start, prior: i ? [...prior] : null,
    };
    if (i) {
      const index = wrongInput && i === 2 ? 0 : i - 1;
      const conditioning = [prior[index].image];
      const request = await save(id + "-input.json", {
        source: source.path, references: [ids[index]], predecessor: conditioning[0].path,
      });
      route.continuation = { ledger, native, request, conditioning };
    }
    prior.push({ position: i + 2, image: native });
    candidates.push({ position: i + 1, ...native });
    const manifest = {
      kind: "image-led-preview-manifest-v1", review_protocol: "v2-source-first", source,
      references: [reference], route, candidates, reports: [], requested_positions: candidates.map((c) => c.position),
    };
    if (repair && i === 2) {
      const bad = await paint("bad", "orange");
      const priorAttempt = structuredClone(manifest);
      priorAttempt.candidates[i] = { position: i + 1, ...bad };
      priorAttempt.route.continuation.native = bad;
      const pin = await register(root, priorAttempt, "bad", save, landmark, true);
      const c = route.continuation;
      c.request = await save("correction.json", {
        source: source.path, references: ["bad", "midpoint"], predecessor: "midpoint.png", repair_of: "bad.png",
      });
      c.conditioning.unshift(bad);
      c.repair = repair === "unrelated" ? ledger : pin;
    }
    ledger = await register(root, manifest, id, save, landmark);
  }
  return root;
}

test("plan a complete registered route without writing images or paths into the plan", async (t) => {
  const root = await fixture(t);
  const plan = await planRoute(root, "near.json", "gate");
  assert.deepEqual(plan.points, points);
  assert.deepEqual(plan.variants.map((v) => v.frames.length), [2, 3]);
  assert.doesNotMatch(JSON.stringify(plan), /data:|\.png|\.json/);
  assert.deepEqual(await planRoute(root, "near.json", "gate"), plan);
  await assert.rejects(planRoute(root, "midpoint.json", "gate"), /Finish the route/);
  await assert.rejects(planRoute(root, "near.json", "tower"), /landmark/);
  await writeFile(join(root, "start-source_identity.json"), "{}");
  await assert.rejects(planRoute(root, "near.json", "gate"), /both reviews/);
});

test("reject a final view that skips the reviewed midpoint", async (t) => {
  const root = await fixture(t, { wrongInput: true });
  await assert.rejects(planRoute(root, "near.json", "gate"), /midpoint\.png/);
});

test("verify the earlier attempt and keep its failed painting out of the plan", async (t) => {
  const valid = await fixture(t, { repair: "valid" });
  const result = await planRoute(valid, "near.json", "gate");
  const original = await fixture(t);
  const control = await planRoute(original, "near.json", "gate");
  assert.deepEqual(result.variants[1].frames, control.variants[1].frames);
  assert.notEqual(result.variants[1].input_sha256, control.variants[1].input_sha256);
  const changed = await fixture(t, { repair: "unrelated" });
  await assert.rejects(planRoute(changed, "near.json", "gate"), /repair target/);
});

test("reject evidence for another landmark", async (t) => {
  const root = await fixture(t, { landmark: "tower" });
  await assert.rejects(planRoute(root, "near.json", "gate"), /selected landmark/);
});
