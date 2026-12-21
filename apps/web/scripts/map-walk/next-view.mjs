import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { secureFile, sha256, REVIEW_INDEX, canonical } from "../image-led-preview-gate.mjs";
import { inspectRejected, observations, reviewed } from "./evidence.mjs";
import { imageLedRouteIntent } from "../../lib/image-led-route-intent.ts";

const digest = (value) => sha256(canonical(value));
const load = async (root, pin) => {
  const data = await readFile(await secureFile(root, pin.path));
  assert.equal(sha256(data), pin.sha256);
  return JSON.parse(data);
};
export async function inspectFailure(root, manifest) {
  const failed = [];
  for (const report of manifest.reports) {
    const { positions } = await load(root, report);
    assert(
      positions.slice(0, -1).every((p) => p.verdict === "PASS"),
      "Correct the earlier view first.",
    );
    const last = positions.at(-1);
    if (last.verdict === "PASS") continue;
    assert.equal(last.verdict, "FAIL", "Resolve the uncertain review before a repair.");
    if (report.scope !== "source_identity") return { status: "replan", reason: last.evidence };
    for (const [id, b] of Object.entries(last.buildings)) {
      if (b.verdict === "PASS") continue;
      assert.equal(b.verdict, "FAIL");
      failed.push({ id, differences: [...b.source_diffs, ...b.predecessor_diffs], evidence: last.evidence });
    }
  }
  assert(failed.length > 0, "Identify the feature to correct before a repair.");
  return { status: "repair", failed };
}
function strip(pin) {
  assert.match(pin.path, /^[a-z0-9-]+\.png$/);
  return pin.path.slice(0, -4);
}
export function makeRequest({ manifest, history, plan, fix, bad }) {
  const { candidates, source, route, references } = manifest;
  const i = candidates.length;
  assert(i < route.points.length);
  const last = candidates.at(-1);
  const path = imageLedRouteIntent({
    source,
    points: route.points,
    landmarks: references,
    checkpointIndex: i,
  });
  const step = path.checkpoints[i];
  const memory = history.map((notes, index) => ({ view: index + 1, picture: candidates[index], notes }));
  const refs = [
    ...(bad ? [bad] : []),
    last,
    source,
    ...references,
    route.route_drawing,
    ...candidates.slice(0, -1).reverse(),
  ];
  const used = refs.slice(0, 14);
  const instruction = bad
    ? [
        "Edit only the listed differences in the first picture. Keep the camera and every other feature fixed.",
        ...fix.failed.map((f) => f.id + " — " + f.differences.concat(f.evidence).join(" ")),
      ]
    : ["Draw one eye-level continuation of the first picture.", plan.steps[i]];
  const prompt = [
    ...instruction,
    "Check the original map and each source crop before using the earlier views.",
    "Keep fixtures and openings consistent when a hidden wall returns. Leave out map marks and labels.",
    "The map heading is " +
      step.heading_degrees +
      " degrees clockwise from the top. Treat this as a drawing cue.",
    "Preserve the relative order of " + references.map((r) => r.label).join(", ") + ".",
  ].join(" ");
  const inputs = {
    position: i + 1,
    source: source.path,
    predecessor: last.path,
    ...(bad ? { repair_of: bad.path } : {}),
    references: used.map(strip),
    prompt,
  };
  return {
    kind: "private-view-request-v1",
    status: bad ? "repair" : "continue",
    inputs,
    history: memory,
    intent: path,
    images: used,
    failures: fix?.failed ?? [],
    estimate: { art_reservation_usd: 0.15, live_quote_required: true },
  };
}
export async function nextView(root, prior, reject) {
  const file = prior + ".reviewed.json";
  const { latest, journal } = await reviewed(root, file);
  if (latest.candidates.length === latest.route.points.length)
    return { status: "complete", positions: latest.candidates.length };
  const plan = await load(root, latest.route.plan);
  assert.equal(plan.source_sha256, latest.source.sha256);
  const history = await observations(root, latest);
  const failed = reject ? await inspectRejected(root, reject + ".reviewed.json", latest, journal) : null;
  const fix = failed ? await inspectFailure(root, failed) : null;
  if (fix?.status === "replan") return fix;
  const request = makeRequest({ manifest: latest, history, plan, fix, bad: failed?.candidates.at(-1) });
  assert.equal(sha256(await readFile(await secureFile(root, REVIEW_INDEX))), sha256(journal));
  const order = {
    ...request,
    journal_sha256: sha256(journal),
    approved_sha256: digest(latest),
    rejected_sha256: failed ? digest(failed) : null,
  };
  return { ...order, request_sha256: digest(order) };
}
async function run([dir, prior, id, reject]) {
  for (const name of [id, prior, reject].filter(Boolean)) assert.match(name, /^[a-z][a-z0-9-]{0,40}$/);
  const root = resolve(dir);
  const order = await nextView(root, prior, reject);
  console.log(
    order.status,
    order.inputs?.position ?? order.positions,
    order.failures?.map((f) => f.id) ?? [],
  );
  if (!order.inputs) return;
  assert.match(id, /^[mn]\d+$/);
  const save = (file, data) =>
    writeFile(join(root, file), JSON.stringify(data, null, 2), { flag: "wx", mode: 0o600 });
  await save(id + "-order.json", order);
  await save(id + "-inputs.json", order.inputs);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await run(process.argv.slice(2));
