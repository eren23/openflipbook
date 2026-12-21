import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { makeRequest, inspectFailure } from "./next-view.mjs";
import { sha256 } from "../image-led-preview-gate.mjs";

const source = { width: 1400, height: 890, path: "map.png", sha256: sha256("source") };
const route = {
  points: [
    { x: 0.1, y: 0.3 },
    { x: 0.1, y: 0.2 },
    { x: 0.2, y: 0.2 },
  ],
  route_drawing: { path: "route.png" },
};
const references = [
  {
    id: "banks",
    label: "Banks",
    path: "banks.png",
    source_rectangle: { left: 42, top: 69, width: 125, height: 30 },
  },
];
const candidates = [{ path: "s1.png" }, { path: "m6.png" }];
const manifest = { source, route, candidates, references };
const history = [{ banks: "Four posts before the steps." }, { banks: "The wall is out of view." }];
const plan = { steps: ["Start", "Look left", "Look right"] };
test("use the immediate predecessor, the map and the earlier quay when the wall returns", () => {
  const next = makeRequest({ manifest, history, plan });
  assert.equal(next.inputs.predecessor, "m6.png");
  assert.deepEqual(next.inputs.references, ["m6", "map", "banks", "route", "s1"]);
  assert.match(next.inputs.prompt, /Look right/);
  assert.deepEqual(
    next.history.map((h) => h.notes),
    history,
  );
  assert.equal(next.intent.checkpoint_index, 2);
});
test("target only the failed feature without treating the rejected image as a predecessor", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "fix-route-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function report(scope, verdict) {
    const buildings = {
      gate: { verdict: "PASS" },
      banks: { verdict, source_diffs: [], predecessor_diffs: ["Remove the extra ring."] },
    };
    const data = JSON.stringify({
      positions: [{ verdict: "PASS" }, { verdict, buildings, evidence: "Check the four posts." }],
    });
    await writeFile(join(root, scope), data);
    return { path: scope, scope, sha256: sha256(data) };
  }
  const id = await report("source_identity", "FAIL");
  const pass = await report("route_context", "PASS");
  const fix = await inspectFailure(root, { reports: [id, pass] });
  const order = makeRequest({ manifest, history, plan, fix, bad: { path: "n1.png" } });
  assert.deepEqual(
    order.failures.map((f) => f.id),
    ["banks"],
  );
  assert.deepEqual(order.inputs.references.slice(0, 2), ["n1", "m6"]);
  assert.equal(order.inputs.predecessor, "m6.png");
  assert.equal(order.inputs.repair_of, "n1.png");
  assert.match(order.inputs.prompt, /extra ring/);
  const wrong = await report("route_context", "FAIL");
  assert.equal((await inspectFailure(root, { reports: [id, wrong] })).status, "replan");
  await assert.rejects(inspectFailure(root, { reports: [id, pass] }));
  const unknown = await report("route_context", "UNCERTAIN");
  await assert.rejects(inspectFailure(root, { reports: [id, unknown] }));
});
