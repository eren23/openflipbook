// Make a reviewed walk film from a map. See docs/FILM.md.
import assert from "node:assert/strict";
import { copyFile, constants, readdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { deriveBinding } from "../image-led-preview-gate.mjs";
import { deriveVideoBinding } from "../image-led-video-preview-gate.mjs";
import { bytes, pinFile } from "../map-walk/evidence.mjs";
import { buy, checkOwner, digest, filmName, filmOrder, get, openDatabase, pictureOrder, price, save } from "./buy.mjs";
import { measure } from "./depth.mjs";
import { motionFile, newFilm, plannedFilm, readJson } from "./folder.mjs";
import { buildPage } from "./page.mjs";
import { gate, missing, prepare, requests, startReviewers, strip } from "./review.mjs";

const owned = filmName + "-owner.json";
const texts = {
  price: "Check the price. This step is free.",
  buy: "Send the request one time. This step costs money.",
  get: "Collect the result. This step is free. Repeat it while the provider works.",
  lost: 'The answer of the provider is missing. The request can still exist and cost money. Look for it in the request list of the provider. Read "If something goes wrong" in docs/FILM.md. Then use: get <number>',
  use: "Look at both pictures. Choose one with: use 1 or use 2.",
  review: "Prepare the two reviews. This step starts the reviewers if FILM_REVIEWER is set.",
  reports: "Wait for the reports. Give one request to each reviewer:",
  gate: "Read the two reports and decide.",
  again: "A reviewer rejected the start picture. Copy the inputs file to the next number, change its text and add the new picture or check its price.",
  approve: "The start picture is cleared. Set the camera in motion.json and look at depth. Show the picture, the route and the preview to the owner. Record the answer of the owner with: approve \"<words>\".",
  page: "Both reviewers cleared the film. Build the page.",
  stop: "A reviewer rejected the film. Keep it private and give the reports to the owner. If the owner accepts it, record the answer with: accept \"<words>\".",
  accepted: "The owner accepted this film. It stays private. A next film can start from its last frame. Name this folder as \"after\" in the settings.",
};

const newest = (files, pattern) => Math.max(0, ...files.map((name) => Number(name.match(pattern)?.[1] ?? 0)));

function reviewStep(files, id) {
  if (!missing(files, id).length) return "gate";
  return files.includes(id + "-review.md") ? "reports" : "review";
}

// A quote is good for 10 minutes. Show the newest one while it is still good.
async function buyStep(root, files, prefix, matches = () => true) {
  const names = files.filter((name) => new RegExp("^" + prefix + "quote-[a-f0-9]{64}\\.json$").test(name));
  const quotes = await Promise.all(names.map((name) => readJson(root, name)));
  const time = ({ estimated_at }) => Date.parse(estimated_at);
  const [quote] = quotes.filter(matches).sort((a, b) => time(b) - time(a));
  return quote && Date.now() - time(quote) < 9 * 60 * 1000 ? { next: "buy", argument: quote.quote_sha256 } : { next: "price" };
}

async function pictureStep(root, files, has, id) {
  if (has(id + ".result.json")) return { next: (await readJson(root, id + ".result.json")).status === "CLEARED" ? "approve" : "again" };
  if (has(id + ".png")) return { next: reviewStep(files, id) };
  if (has(id + "-receipt.json")) return { next: "use" };
  if (has(id + "-queue.json")) return { next: "get" };
  if (has(id + "-claim.json")) return { next: "lost" };
  return buyStep(root, files, id + "-");
}

async function filmStep(root, files, has) {
  if (has(filmName + ".result.json")) {
    const { status } = await readJson(root, filmName + ".result.json");
    if (status === "CLEARED") return { next: "page" };
    return { next: has("owner-acceptance.json") ? "accepted" : "stop" };
  }
  if (has(filmName + "-receipt.json")) return { next: reviewStep(files, filmName) };
  if (has(filmName + "-queue.json")) return { next: "get" };
  if (has(filmName + "-claim.json")) return { next: "lost" };
  const owner = digest(await readJson(root, owned));
  return buyStep(root, files, "", (quote) => quote.owner_sha256 === owner);
}

/** Read the files of the folder and name the next step. */
export async function state(root) {
  const files = await readdir(root).catch(() => []);
  const has = (name) => files.includes(name);
  assert(has("plan.json"), "Choose a film folder. To make one: pnpm film new <folder> <settings.json>");
  const id = "s" + newest(files, /^s(\d+)-inputs\.json$/);
  const picture = await pictureStep(root, files, has, id);
  const sent = has(filmName + "-queue.json") || has(filmName + "-claim.json");
  // An approval is good for one start picture. A newer picture does not hide a film that is sent.
  const approved = has(owned) && (await readJson(root, owned)).still_manifest === id + ".reviewed.json";
  const film = sent || (approved && picture.next === "approve");
  const { next, argument } = film ? await filmStep(root, files, has) : picture;
  const command = ["pnpm film", JSON.stringify(root), next, argument].filter(Boolean).join(" ");
  const name = film ? filmName : id;
  return { id, name, film, next, command, sent, reviewers: missing(files, name) };
}

async function order(root, { film, id, sent }) {
  if (film) {
    // After the payment, the owner can already plan another film in motion.json.
    const approved = await bytes(root, motionFile);
    assert(sent || approved.equals(await bytes(root, "motion.json")), "The film changed after the approval. Approve it again.");
    const owner = await readJson(root, owned);
    const request = await plannedFilm(root, owner.still_manifest);
    checkOwner(owner, request.plan);
    return filmOrder(request, owner);
  }
  const { prompt, references } = await readJson(root, id + "-inputs.json");
  const names = references.map((name) => name + ".png");
  if ((await readdir(root)).includes("style.png")) names.push("style.png");
  const images = [];
  for (const name of names) {
    const { sha256 } = await pinFile(root, name);
    images.push({ name, sha256, image: "data:image/png;base64," + (await bytes(root, name)).toString("base64") });
  }
  return pictureOrder(id, prompt, images);
}

const alreadySent = "This film was already sent. Make a new folder for another film.";
// Keep the earlier approval. A film that is already sent keeps its only approval.
async function approve(root, [words], { env, log }, { id, film, next, sent }) {
  assert(!sent, alreadySent);
  assert(film || next === "approve", next === "again" ? "Repair the start picture first." : "Finish the review of the start picture first.");
  assert(words?.trim(), "Record the words of the owner.");
  const limit_usd = Number(env.FILM_LIMIT_USD);
  assert(limit_usd > 0, "Set FILM_LIMIT_USD to the total that the owner allows for all films.");
  const manifest = id + ".reviewed.json";
  const { plan } = await plannedFilm(root, manifest, "motion.json");
  // Another terminal can buy the film while this step computes the plan.
  const files = await readdir(root);
  assert(!files.includes(filmName + "-claim.json"), alreadySent);
  if (files.includes(owned)) {
    const old = digest(await readJson(root, owned)).slice(0, 8);
    for (const name of [owned, filmName + "-plan.json", motionFile]) await rename(join(root, name), join(root, name.replace(".json", "-" + old + ".json")));
  }
  // An approval that stopped halfway leaves files without an owner. Write over them.
  const write = (name, value) => writeFile(join(root, name), JSON.stringify(value, null, 2), { mode: 0o600 });
  await copyFile(join(root, "motion.json"), join(root, motionFile));
  await write(filmName + "-plan.json", plan);
  await write(owned, {
    kind: "atlas-phone-route-owner-v1",
    identity: "accepted",
    route: "accepted",
    temporal: "pending",
    limit_usd,
    still_manifest: manifest,
    binding_sha256: plan.evidence.binding_sha256,
    positions: plan.evidence.ordered_sha256,
    variants: [plan.variants[0].input_sha256],
    plan_sha256: digest(plan),
    decision: words,
    reviewed_at: new Date().toISOString(),
  });
  log("Recorded the approval for " + plan.controls.duration + " seconds of film.");
}

async function accept(root, [words], { log }, { next }) {
  assert(next === "stop", "Only a film that a reviewer rejected needs this step.");
  assert(words?.trim(), "Record the words of the owner.");
  const { binding_sha256, clips } = await readJson(root, filmName + ".reviewed.json");
  await save(root, "owner-acceptance.json", {
    kind: "owner-film-acceptance-v1",
    answer: words,
    binding_sha256,
    raw_sha256: clips[0].raw.sha256,
    playback_sha256: clips[0].playback.sha256,
    gate: "REJECTED",
    recorded_at: new Date().toISOString(),
  });
  log("Recorded the answer of the owner.");
}

async function review(root, _, { env }, { name, next, reviewers }) {
  assert(["review", "reports"].includes(next), "There is nothing to review now.");
  if (next === "review") await prepare(root, name);
  if (env.FILM_REVIEWER) await startReviewers(root, requests(name, reviewers), env);
}

async function decide(root, _, { log }, { name, next }) {
  assert(next === "gate", "Wait for the two reports first.");
  const { status, failures } = await gate(root, name);
  log(status, ...failures.map((failure) => "\n- " + failure.slice(0, 600)));
}

async function use(root, [take], _, { id, next }) {
  assert(next === "use", "There is no picture to choose.");
  assert(/^[12]$/.test(take), "Choose 1 or 2.");
  await copyFile(join(root, id + "-take-" + take + ".png"), join(root, id + ".png"), constants.COPYFILE_EXCL);
}

async function check(root, _, { log }, { name, film }) {
  const saved = await readJson(root, name + ".base.json").catch(() => assert.fail("There is nothing to check yet."));
  const { binding_sha256 } = await (film ? deriveVideoBinding : deriveBinding)(saved, root);
  assert(binding_sha256 === saved.binding_sha256, "A file changed after the review started.");
  log(film ? "All files of this film match. The film decodes to the saved frames." : "All files of this picture match.");
}

const paid = (run, allowed, message) => async (root, rest, tools, current) => {
  assert(allowed.includes(current.next), message);
  await run(await order(root, current), tools, rest);
};
const unsent = [["price", "buy"], "There is nothing to buy now, or this request was already sent. Do not send it again."];
const steps = {
  price: paid(price, ...unsent),
  buy: paid((what, tools, [quote]) => buy(what, quote, tools), ...unsent),
  get: paid((what, tools, [number]) => get(what, tools, number), ["get", "lost"], "There is nothing to collect now."),
  use,
  review,
  gate: decide,
  approve,
  accept,
  check,
  depth: (root, _, tools, { id }) => measure(root, id, tools),
  strip: (root, [out, window, zoom, ...names]) => strip(root, resolve(out), window, Number(zoom), names),
};
const quiet = ["check", "strip"];

function show({ name, next, command, reviewers }, { env, log }) {
  log("Next: " + texts[next]);
  if (next === "reports" && !env.FILM_REVIEWER) for (const request of requests(name, reviewers)) log("  " + request);
  if (["price", "buy", "get", "review", "gate"].includes(next)) log("  " + command);
}

export async function film([first, second, ...rest], tools) {
  if (first === "page") return buildPage(resolve(second), rest);
  if (first === "new") {
    assert(second && rest[0], "Give the new folder and the settings file.");
    const checkpoints = await newFilm(resolve(second), resolve(rest[0]));
    for (const c of checkpoints) tools.log("Stop " + (c.index + 1) + ": " + c.turn + ", " + c.heading_degrees + " degrees on the drawing");
  }
  const root = resolve(first === "new" ? second : first ?? ".");
  const current = await state(root);
  if (first !== "new" && second) {
    assert(Object.hasOwn(steps, second), "Choose a step: " + Object.keys(steps).join(", ") + ".");
    await steps[second](root, rest, { ...tools, root }, current);
  }
  if (!quiet.includes(second)) show(await state(root), tools);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  // pnpm starts each script in the folder of the package. Read the paths from the folder of the user.
  if (process.env.INIT_CWD) process.chdir(process.env.INIT_CWD);
  film(process.argv.slice(2), { env: process.env, fetch, connect: openDatabase, log: console.log }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
