// One page that plays one cleared film or more films in a row.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { authorizeVideoViewerFile } from "../image-led-video-preview-gate.mjs";
import { bytes } from "../map-walk/evidence.mjs";
import { publish } from "../map-walk/publish.mjs";
import { filmName } from "./buy.mjs";
import { has, readJson } from "./folder.mjs";

const filename = "crossing.mp4";

async function clearedFilm(root) {
  const secret = "Keep the film private until both reviewers pass it.";
  assert(await has(root, filmName + ".reviewed.json"), secret);
  const manifest = await readJson(root, filmName + ".reviewed.json");
  const [clip] = manifest.clips;
  const movie = await bytes(root, clip.playback.path);
  const viewerReceipt = { kind: "cleared-phone-route-v1", binding_sha256: manifest.binding_sha256 };
  const { gate, allowed } = await authorizeVideoViewerFile({ manifest, assetRoot: root, filename, bytes: movie, viewerReceipt });
  assert(allowed && gate.status === "CLEARED", secret);
  const { labels, name, city } = await readJson(root, "plan.json");
  // The start picture can have repairs. Its record names the film frame that it comes from.
  const still = await readJson(root, manifest.still_manifest.path);
  const { origin } = await readJson(root, still.route.start.inputs.path);
  const stops = clip.checkpoints.map((c, i) => ({
    label: labels[i],
    time: clip.samples.find((s) => s.image.sha256 === c.sha256).time_seconds,
  }));
  return { name, city, movie, clip, stops, origin: origin?.sha256 };
}

const escaped = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

async function filmPage(films) {
  const walk = films.map(({ name, folder, clip, stops }, i) => {
    const next = films[i + 1];
    if (next) assert.equal(next.origin, clip.end.sha256, "Start each film with the last frame before it.");
    // The next film names the shared stop.
    const own = next ? stops.slice(0, -1) : stops;
    return { name, file: folder + "/" + filename, seconds: clip.duration_seconds, stops: own };
  });
  const html = await readFile(new URL("page.html", import.meta.url), "utf8");
  return html
    .replaceAll("__TITLE__", () => escaped(films.map(({ name }) => name).join(" to ")))
    .replaceAll("__CITY__", () => escaped(films[0].city))
    .replace("__WALK__", () => JSON.stringify(walk).replace(/</g, "\\u003c"));
}

/** Each source is name=folder. The page keeps the exact reviewed bytes of each film. */
export async function buildPage(out, sources) {
  assert(sources.length, "Give the output folder, then name=folder for each film.");
  const films = [];
  for (const source of sources) {
    const [folder, root] = source.split("=");
    assert.match(folder, /^[a-z][a-z-]{0,20}$/, "Use a short name with small letters for each film.");
    films.push({ folder, ...(await clearedFilm(root)) });
  }
  for (const { folder, movie } of films) await publish(join(out, folder), filename, movie);
  await publish(out, "index.html", await filmPage(films));
}
