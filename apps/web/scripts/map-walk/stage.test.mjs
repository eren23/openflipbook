import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import sharp from "sharp";
import { stage, firstView } from "./stage.mjs";
import { sha256 } from "../image-led-preview-gate.mjs";
import { mapOnly } from "./evidence.mjs";
import { camera, plan } from "../../components/fieldbook/map-walk/route.ts";

test("prepare a private first view with clean map crops and no approval", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "stage-views-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = join(dir, "run"),
    image = join(dir, "source.png"),
    settings = join(dir, "settings.json");
  const sample = async (background) =>
    sharp({ create: { width: 320, height: 180, channels: 3, background } })
      .png()
      .toBuffer();
  const map = await sample("#abc");
  await writeFile(image, map);
  const source = { sha256: sha256(map), name: "Test", image: "", width: 320, height: 180 };
  const shots = [camera({ x: 0.3, y: 0.7 }), camera({ x: 0.3, y: 0.3 })];
  const refs = [
    { id: "gate", label: "Gate", source_rectangle: { top: 10, left: 10, width: 60, height: 70 } },
  ];
  const file = plan(source, shots, refs);
  file.shots[0].look_degrees = 88;
  await writeFile(settings, JSON.stringify({ ...file, approved: true }));
  await stage(image, settings, output);
  const book = await mapOnly(output);
  assert.deepEqual(book.frames, []);
  assert.deepEqual(book.landmarks, refs);
  const request = JSON.parse(await readFile(join(output, "s1-inputs.json")));
  assert.match(request.prompt, /Aim 0 degrees/);
  assert.equal(request.approved, undefined);
  await assert.rejects(firstView(output, "s1"));
  await writeFile(join(output, "s1.png"), await sample("#345"));
  const crop = join(output, "reference-1.png");
  await writeFile(crop, await sharp(await readFile(crop)).png({ compressionLevel: 0 }).toBuffer());
  const first = await firstView(output, "s1");
  assert.deepEqual(first.reports, []);
  assert.equal(first.route.start.seed, null);
  assert.equal(first.route.route_intent.checkpoint_index, 0);
  const driver = fileURLToPath(new URL("../review-local-sequence.mjs", import.meta.url));
  execFileSync(process.execPath, ["--import", "tsx", driver, output, "start", "s1", "sheets"]);
  const sheets = JSON.parse(await readFile(join(output, "s1-sheets.json")));
  assert.equal(sheets[0][0].candidate_sha256, first.candidates[0].sha256);
  assert.equal(sheets[0][0].source_sha256, first.references[0].sha256);
  await writeFile(join(output, "reference-1.png"), map);
  await assert.rejects(firstView(output, "s1"));
  await assert.rejects(stage(image, settings, output));
  await writeFile(image, await sample("#fff"));
  await assert.rejects(stage(image, settings, join(dir, "wrong")), /matching/);
});
