import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { sha256 } from "../image-led-preview-gate.mjs";
import { publish } from "./publish.mjs";
import { readCorner } from "./corner-motion.mjs";
import { observedPace } from "./corner-pacing.mjs";

const [folder, take, output, ...options] = process.argv.slice(2);
assert(folder && take && output, "Choose a review folder, a view and an output folder.");
assert(!options.length || (options.length === 1 && options[0] === "--timing"), "Use only --timing. This viewer excludes generated video.");
const { book, views, track, clip } = await readCorner(resolve(folder), take);
const [, before, after] = book.frames;
const { credit, license, data: source } = JSON.parse(track);
const data = {
  views,
  credit, license, source,
  eaveX: options.length ? await observedPace(resolve(folder), after.sha256) : null,
  start: before.sha256,
  end: after.sha256,
  track: sha256(track),
  recording: sha256(clip),
};
const template = await readFile(new URL("./corner.html", import.meta.url), "utf8");
const html = template
  .replace("__BEFORE__", before.image)
  .replace("__AFTER__", after.image)
  .replace("__CLIP__", clip.toString("base64"))
  .replace("__GUIDE__", JSON.stringify(data).replaceAll("<", "\\u003c"));
await publish(resolve(output), "post-office-lane.png", Buffer.from(after.image.split(",")[1], "base64"));
await publish(resolve(output), "index.html", html);
console.log("Checked the square and the lane.", before.sha256, after.sha256, sha256(html));
