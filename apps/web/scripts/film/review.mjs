// The two independent reviews of a start picture and of a film.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { deriveVideoBinding, evaluateVideoGate, extractClipEvidence, inspectVideoReports, registerVideoReview } from "../image-led-video-preview-gate.mjs";
import { pinFile } from "../map-walk/evidence.mjs";
import { filmName, save } from "./buy.mjs";
import { filmManifest, has, motionFile, readJson } from "./folder.mjs";

export const scopes = ["source_identity", "route_context"];
export const stopsName = "phone-stops";
const web = fileURLToPath(new URL("../..", import.meta.url));

/** The scopes that have no complete report. A film needs one report for its stops and one for all frames. */
export const missing = (files, id) =>
  scopes.filter((scope) => !(id === filmName ? [id, stopsName] : [id]).every((name) => files.includes(name + "-" + scope + ".json")));

// This script holds the review of the pictures. It ends with 2 for a rejected picture.
function sequence(...args) {
  const script = join(web, "scripts/review-local-sequence.mjs");
  const run = spawnSync(process.execPath, ["--import", "tsx", script, ...args], { cwd: web, encoding: "utf8" });
  if ([0, 2].includes(run.status)) return;
  // Node prints the line of code, the error and the stack. Show only the error.
  throw new Error(run.stderr.match(/^\w*Error.*?: (.+)/m)?.[1] ?? run.stderr);
}

async function decode(root) {
  sharp.concurrency(1);
  sharp.cache(false);
  const raw = await pinFile(root, filmName + "-original.mp4");
  const playback = await pinFile(root, filmName + "-playback.mp4");
  const receipt = await readJson(root, filmName + "-receipt.json");
  assert.deepEqual([receipt.raw_sha256, receipt.playback_sha256], [raw.sha256, playback.sha256]);
  const { controls } = await readJson(root, filmName + "-plan.json");
  const input = { kind: "atlas-phone-walk-v1", id: filmName, seconds: controls.duration, raw, playback };
  const folder = join(root, filmName + "-frames");
  await rm(folder, { recursive: true, force: true }); // An earlier run can stop before it saves the list of frames.
  await save(root, filmName + ".clip.json", await extractClipEvidence(input, root, folder));
}

/** Write the comparison sheets, the pinned list of files and the instructions. The instructions come last. */
export async function prepare(root, id) {
  if (id !== filmName) sequence(root, "start", id, "sheets");
  else {
    if (!(await has(root, filmName + ".clip.json"))) await decode(root);
    sequence(root, "film", stopsName, "sheets");
    const manifest = await filmManifest(root);
    const { binding_sha256 } = await deriveVideoBinding(manifest, root);
    if (!(await has(root, filmName + ".base.json"))) await save(root, filmName + ".base.json", { ...manifest, binding_sha256 });
  }
  const text = await instructions(root, id);
  await writeFile(join(root, id + "-review.md"), text, { flag: "wx", mode: 0o600 });
}

export const requests = (id, wanted) =>
  wanted.map((scope) =>
    [
      "Your name is " + id + "-" + scope.split("_")[0] + ".",
      "Your scope is " + scope + ".",
      "Read " + id + "-review.md in this folder and do this review alone.",
    ].join(" "),
  );

/** Start one process for each reviewer. They share no context. The request arrives on the standard input. */
export async function startReviewers(root, wanted, { FILM_REVIEWER, ...env }) {
  // A reviewer gets no key for the provider and no address of the database.
  const own = { ...env, FAL_KEY: undefined, MONGODB_URI: undefined };
  const runs = wanted.map((request) => {
    const child = spawn(FILM_REVIEWER, { cwd: root, shell: true, env: own, stdio: ["pipe", "ignore", "inherit"] });
    child.stdin.end(request);
    return new Promise((done, fail) => child.on("error", fail).on("close", done));
  });
  assert((await Promise.all(runs)).every((code) => code === 0), "A reviewer did not finish. Use review again. It starts only the missing reviewer.");
}

export async function gate(root, id) {
  if (id !== filmName) {
    sequence(root, "start", id, "gate");
    return readJson(root, id + ".result.json");
  }
  const manifest = await readJson(root, filmName + ".base.json");
  for (const scope of scopes) {
    const path = filmName + "-" + scope + ".json";
    const { judge_id } = await readJson(root, path).catch((error) => assert.fail(path + ": " + error.message));
    manifest.reports.push({ scope, judge_id, ...(await pinFile(root, path)) });
  }
  // A decision keeps its reports in the journal. Find a mistake in each report before the first decision.
  await inspectVideoReports(manifest, root);
  sequence(root, "film", stopsName, "gate");
  await save(root, filmName + ".reviewed.json", manifest);
  await registerVideoReview(filmName + ".reviewed.json", root);
  const result = await evaluateVideoGate(manifest, root);
  await save(root, filmName + ".result.json", result);
  return result;
}

/** Put the same window of several pictures on one sheet. This helps a reviewer to compare them. */
export async function strip(root, out, window, zoom, names) {
  const [left, top, width, height] = window.split(",").map(Number);
  const size = { width: Math.round(width * zoom), height: Math.round(height * zoom) };
  const file = (name) => (/^\d+$/.test(name) ? filmName + "-frames/frames/frame-" + name.padStart(5, "0") + ".png" : name);
  const columns = Math.max(1, Math.floor(1600 / size.width));
  const label = (text) =>
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="18"><text x="3" y="13" font-size="12" fill="#fff">${text}</text></svg>`);
  const tiles = [];
  for (const [i, name] of names.entries()) {
    assert(/^[a-z0-9-]+(\.png)?$/.test(name), "Give frame numbers or picture names.");
    const at = { left: (i % columns) * size.width, top: Math.floor(i / columns) * (size.height + 18) };
    const cut = await sharp(join(root, file(name))).extract({ left, top, width, height }).resize(size).png().toBuffer();
    tiles.push({ input: label(name), ...at }, { input: cut, left: at.left, top: at.top + 18 });
  }
  const sheet = {
    width: size.width * Math.min(columns, names.length),
    height: (size.height + 18) * Math.ceil(names.length / columns),
    channels: 3,
    background: "#222",
  };
  await writeFile(out, await sharp({ create: sheet }).composite(tiles).png().toBuffer(), { flag: "wx" });
}

const list = (title, items) => (items?.length ? ["## " + title, "", ...items.map((item) => "- " + item), ""] : []);
const quoted = (text) => text.replace(/\s+/g, " ").trim();

const pictureSchema = (id) => `{kind:"image-led-preview-judge-v2",judge_id:"your name",scope:"your scope",binding_sha256:b.binding_sha256,
 positions:b.candidates.map((c,i)=>({position:c.position,candidate_sha256:c.sha256,native_sha256:c.sha256,
 predecessor_sha256:i?b.candidates[i-1].sha256:null,verdict,evidence,
 // Only for source_identity:
 comparison_sheets:sheets[i],
 buildings:Object.fromEntries(b.references.map(r=>[r.id,{seen_as,source_diffs:[],predecessor_diffs:[],verdict}]))}))}
 // b = ${id}.base.json, sheets = ${id}-sheets.json`;

const filmSchema = `{kind:"image-led-video-preview-judge-v1",judge_id:"your name",scope:"your scope",binding_sha256:b.binding_sha256,
 clips:b.clips.map(c=>({id:c.id,video_sha256:c.raw.sha256,start_sha256:c.start.sha256,end_sha256:c.end.sha256,
 playback_sha256:c.playback.sha256,checkpoint_sha256s:c.checkpoints.map(s=>s.sha256),
 verdict,temporal_verdict,evidence,temporal_evidence,
 inspection:{method:"complete-decoded-frame-sequence",frame_count:c.decoded_sequence.frames.length,
 adjacent_progression_checked:true,joins_checked:true,
 native_samples:c.samples.map(s=>({index:s.index,time_seconds:s.time_seconds,image_sha256:s.image.sha256})),
 contact_sheet_sha256s:c.decoded_sequence.contact_sheets.map(s=>s.image.sha256)}}))}
 // b = ${filmName}.base.json`;

const common = (plan, id) => [
  "This review is private and independent.",
  "",
  "- Look at each picture yourself with a tool that shows pictures. Do not judge from file names, captions or scores.",
  "- Do not read the report of the other reviewer or earlier reports. Do not run a renderer or the tests.",
  "- Do not send pictures to another person or agent. Do not publish a file.",
  "- If you are unsure, do not pass. A wrong pass costs more than a wrong fail.",
  "- Check all pinned files one time: `pnpm --silent --dir " + JSON.stringify(web) + " film <this folder> check`",
  "",
  "## The map and the route",
  "",
  "- `map.png` is the original map. It decides how each place looks.",
  "- `route.png` shows the route on an enlarged part of the map. `detail.png` shows the same part without the line.",
  "- Each marker is a stop. Its wedge opens in the direction of the view. The line gives the turns as they appear on the drawing. It does not give distances or angles on the ground.",
  "- Stops: " + plan.labels.map((label, i) => i + 1 + ". " + label).join(", ") + ".",
  "- Source crops: " + plan.references.map((ref, i) => "`reference-" + (i + 1) + ".png` = " + ref.label + " (" + ref.id + ")").join(", ") + ".",
  "- The intended start: " + quoted(plan.view),
  "",
  ...list("Rules for this place", plan.rules),
  "## Compare each picture with the source first",
  "",
  "Open the comparison sheets in `" + (id === filmName ? stopsName : id) + "-sheets/`. Each sheet shows the source crop, the picture before (if there is one) and the new picture.",
  "",
  "- Compare each building with its source crop first. Then compare it with the picture before.",
  "- Check roofs and side wings, projecting parts, the visible doors and windows with their number, signs, lamps, fountains, statues, walls, water and the width of the street.",
  "- A part that the source shows and that has another shape, number or place is a fail. An earlier pass does not make a change correct.",
  "- A part that is hidden, cut or too small is not confirmed. Say so. Do not call it correct because the type of building looks right.",
  "- A new angle, a part that covers another one and a new area at the edge are not mistakes.",
  "- These defects always fail: a map label, letters, the route line, the paper of the map, a frame, a stair or rail that leads nowhere, parts that merge, a person or an animal with a wrong number of limbs.",
  "",
];

function pictureText(plan, id) {
  return [
    "# Review the start picture of " + JSON.stringify(plan.name) + " in " + plan.city,
    "",
    ...common(plan, id),
    "## Your scope",
    "",
    "- `source_identity`: Decide if each place is the place on the map. List the visible parts of each building with their number and position. The review of the film uses this list.",
    "- `route_context`: Decide if the picture shows the view from stop 1 in the direction of the first part of the line, at the eye level of a person who stands on the ground. Check which places must be left, right and ahead. Check that the way is free for the whole route.",
    "",
    "## Parts that touch",
    "",
    "Name each pair of parts that touch in the picture, for example a hand on a rail or a lamp in front of a wall. Say if both parts seem to be at the same distance. The film can separate parts that only seem to touch. The owner needs this list before the film.",
    "",
    "## Report",
    "",
    "Write `" + id + "-<your scope>.json` one time. Use PASS, FAIL, UNCERTAIN or UNMEASURED. Each evidence text needs at least 12 characters and names positions in pixels.",
    "",
    "```js",
    pictureSchema(id),
    "```",
    "",
    "End with a short message: the verdict and each defect.",
    "",
  ].join("\n");
}

function filmText(plan, motion, clip, indices) {
  const last = clip.decoded_sequence.frames.length;
  return [
    "# Review the film " + JSON.stringify(plan.name) + " in " + plan.city,
    "",
    ...common(plan, filmName),
    ...list("Text of the film", motion.steps),
    ...list("Planned changes", motion.planned),
    "## Look at the complete film",
    "",
    "- `" + filmName + "-frames/contact-sheet-*.png` show all " + last + " frames in order. Look at every sheet.",
    "- Look at these frames in full size: the first three, the last three, the " + clip.samples.length + " samples in the list and three frames around each stop. The stops are the frames " + indices.map((i) => i + 1).join(", ") + " (file numbers).",
    "- The first frame must show the reviewed start picture, `" + clip.start.path + "`.",
    "- Look at the frames before and after each possible defect. To see one area of several frames on one sheet: `pnpm --silent --dir " + JSON.stringify(web) + " film <this folder> strip <new file outside this folder> <left,top,width,height> <zoom> <frame numbers>`",
    "",
    "## Your scope",
    "",
    "- `source_identity`: Follow each building, door, window, sign and person through the film and count the parts in frames that are next to each other. A part that changes its number or shape, melts, slides, grows or appears in open view is a fail. A new area that was hidden before is not a defect when it agrees with the source.",
    "- `route_context`: Check the start, each turn, the places at each stop and the end against the map and the line. The camera must not touch or pass through a wall, a person or an object.",
    "- Both scopes: Follow each pair of parts that touch in the first frame. They must keep their contact in the film and in the pictures at the stops. A hand that leaves its rail or a lamp that leaves its wall is a fail.",
    "- Both scopes, for the temporal verdict: pace, height of the eye, near parts that pass faster than far parts, jumps, pauses, flicker and a calm camera. Name frames or times.",
    "",
    "## Reports",
    "",
    "Write two files one time. Use PASS, FAIL or UNMEASURED. Each evidence text for the film needs at least 24 characters. Confirm only the checks that you made. `joins_checked` confirms the first frame against the start picture.",
    "",
    "1. `" + stopsName + "-<your scope>.json` for the pictures at the stops:",
    "",
    "```js",
    pictureSchema(stopsName),
    "```",
    "",
    "2. `" + filmName + "-<your scope>.json` for the film:",
    "",
    "```js",
    filmSchema,
    "```",
    "",
    "End with a short message: both verdicts and each defect with its frames.",
    "",
  ].join("\n");
}

async function instructions(root, id) {
  const plan = { rules: [], ...(await readJson(root, "plan.json")) };
  if (id !== filmName) return pictureText(plan, id);
  const motion = (await has(root, motionFile)) ? await readJson(root, motionFile) : plan;
  const { clips } = await readJson(root, filmName + ".base.json");
  const { route } = await readJson(root, stopsName + ".base.json");
  return filmText(plan, motion, clips[0], route.capture.indices);
}
