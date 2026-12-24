import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { camera, plan } from "../../components/fieldbook/map-walk/route.ts";
import { sha256 } from "../image-led-preview-gate.mjs";
import { film, state } from "./film.mjs";
import { memory, provider } from "./stand-ins.mjs";

const svg = (width, height, shapes) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes}</svg>`));
const map = () =>
  svg(400, 240, '<rect width="400" height="240" fill="#d8c9a3"/><path d="M200 200V40" stroke="#fff" stroke-width="14"/><circle cx="200" cy="50" r="18" fill="#357"/><path d="M120 90h40v50h-40z" fill="#a43"/>').png().toBuffer();
const street = (tone) =>
  svg(640, 360, `<rect width="640" height="360" fill="#bcd"/><path d="M0 360L300 180h40L640 360" fill="${tone}"/><path d="M40 90h150v190H40z" fill="#a43"/>`).png().toBuffer();
const settings = {
  name: "Through the market",
  city: "Testford",
  map: "map.png",
  pixels: [[200, 180], [200, 120]],
  labels: ["South gate", "Market"],
  references: [
    { id: "tower", label: "Blue tower", source_rectangle: { left: 178, top: 28, width: 44, height: 44 } },
    { id: "hall", label: "Red hall", source_rectangle: { left: 118, top: 88, width: 44, height: 54 } },
  ],
  view: "Paint the street from the south gate. The blue tower stands at its end.",
  rules: ["The red hall stands on the left side of the street."],
  motion: {
    steps: ["Start at the south gate.", "Walk to the market."],
    nearest: 5,
    phone_rotation: 0.35,
    planned: ["The red hall leaves the picture on the left."],
  },
};

let folder, mp4;
test.before(async () => {
  folder = await mkdtemp(join(tmpdir(), "film-"));
  mp4 = join(folder, "provider.mp4");
  const source = "testsrc2=size=320x180:rate=24:duration=3.04";
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", source, "-pix_fmt", "yuv420p", mp4]);
  await writeFile(join(folder, "map.png"), await map());
  await writeFile(join(folder, "film.json"), JSON.stringify(settings));
});
test.after(() => rm(folder, { recursive: true }));

async function setup(name, change = {}) {
  const root = join(folder, name);
  const { client, rows } = memory();
  const fake = provider({
    "https://v3.fal.media/files/one.png": await street("#998"),
    "https://v3.fal.media/files/two.png": await street("#887"),
    "https://v3.fal.media/files/film.mp4": await readFile(mp4),
  });
  const lines = [];
  const reviewer = fileURLToPath(new URL("stand-in-reviewer.mjs", import.meta.url));
  const tools = {
    env: { ...process.env, FAL_KEY: "test-key", FILM_LIMIT_USD: "5", FILM_REVIEWER: `node "${reviewer}"`, ...change },
    fetch: fake.fetch,
    connect: () => client,
    log: (...text) => lines.push(text.join(" ")),
  };
  const run = (...args) => film(args, tools);
  const next = async () => (await state(root)).next;
  // Read the number of the quote from the command that the tool shows.
  const buyShown = async () => {
    await run(root, "price");
    const { command } = await state(root);
    assert.match(command, / buy [a-f0-9]{64}$/);
    await run(root, "buy", command.split(" ").at(-1));
  };
  // A reviewer can make a mistake in the form of a report. The correct report must still count.
  const refuseReport = async (name, edit) => {
    const good = await readFile(join(root, name), "utf8");
    const report = JSON.parse(good);
    edit(report);
    await writeFile(join(root, name), JSON.stringify(report));
    await assert.rejects(run(root, "gate"), new RegExp("^Error: " + name));
    assert.equal(await next(), "gate");
    await writeFile(join(root, name), good);
  };
  return { root, run, next, buyShown, refuseReport, tools, sent: fake.sent, rows, lines };
}

test("make a film of an invented town from the map to the page", async () => {
  const { root, run, next, buyShown, refuseReport, tools, sent, rows, lines } = await setup("market");
  await run("new", root, join(folder, "film.json"));
  assert.equal(await next(), "price");
  await assert.rejects(run(root, "get"), /nothing to collect/);
  await assert.rejects(run(root, "check"), /nothing to check/);
  await assert.rejects(run(root, "depth"), /no start picture/);
  await buyShown();
  assert.equal(await next(), "get");
  // The text can change by mistake after the payment. The claim keeps the text that was sent.
  const inputs = await readFile(join(root, "s1-inputs.json"), "utf8");
  await writeFile(join(root, "s1-inputs.json"), inputs.replace("Paint one new", "Paint a second"));
  await assert.rejects(run(root, "get"), /Restore .* s1-claim\.json/);
  const { input } = JSON.parse(await readFile(join(root, "s1-claim.json")));
  await writeFile(join(root, "s1-inputs.json"), JSON.stringify({ ...JSON.parse(inputs), prompt: input.prompt }));
  const { prompt, image_urls } = JSON.parse(sent[0].body);
  assert.match(prompt, /Image 4 is Red hall/);
  assert.equal(image_urls.length, 4, "Send the map, the route and one crop for each landmark.");
  await run(root, "get");
  assert.equal(await next(), "use");
  await run(root, "use", "2");
  assert.equal(await next(), "review");
  await run(root, "review");
  assert.equal(await next(), "gate");
  await run(root, "check");
  assert.match(lines.at(-1), /match/);
  await refuseReport("s1-source_identity.json", ({ positions }) => (positions[0].evidence = "Short."));
  await run(root, "gate");
  assert.equal(await next(), "approve");

  // The camera and the text of the film can change without a new review of the start picture.
  const motion = JSON.parse(await readFile(join(root, "motion.json")));
  await writeFile(join(root, "motion.json"), JSON.stringify({ ...motion, nearest: undefined }));
  await assert.rejects(run(root, "approve", "Yes."), /Measure the start picture/);
  assert.equal(await next(), "approve");
  await writeFile(join(root, "motion.json"), JSON.stringify({ ...motion, nearest: 6 }));
  await run(root, "approve", "Yes, make this film.");
  assert.equal(await next(), "price");
  await writeFile(join(root, "motion.json"), JSON.stringify({ ...motion, nearest: 7 }));
  await assert.rejects(run(root, "price"), /Approve it again/);
  await writeFile(join(root, "motion.json"), JSON.stringify({ ...motion, nearest: 0 }));
  await assert.rejects(run(root, "approve", "Yes."), /Measure the start picture/);
  assert.equal(await next(), "price", "A mistake keeps the earlier approval.");
  await writeFile(join(root, "motion.json"), JSON.stringify({ ...motion, nearest: 7 }));
  await run(root, "approve", "Yes, with the longer steps.");
  for (const part of ["owner", "plan", "motion"])
    assert.equal((await readdir(root)).filter((name) => name.startsWith("route-phone-" + part)).length, 2, "Keep the earlier " + part + ".");
  // Another terminal can buy the film while this approval still computes the plan.
  const { env } = tools;
  const mark = join(root, "route-phone-claim.json");
  tools.env = {
    ...env,
    get FILM_LIMIT_USD() {
      writeFileSync(mark, "{}");
      return env.FILM_LIMIT_USD;
    },
  };
  const approval = await readFile(join(root, "route-phone-owner.json"));
  await assert.rejects(run(root, "approve", "Yes, another one."), /already sent/);
  assert.deepEqual(await readFile(join(root, "route-phone-owner.json")), approval);
  tools.env = env;
  await rm(mark);
  // An approval can stop between two files. The next approval must still work.
  await rename(join(root, "route-phone-owner.json"), join(root, "route-phone-owner-stopped.json"));
  assert.equal(await next(), "approve");
  await run(root, "approve", "Yes, once more.");

  // The provider takes the request, but its answer gets lost. Do not pay for the film twice.
  const { fetch } = tools;
  tools.fetch = async (url, options) => {
    const reply = await fetch(url, options);
    if (options.method === "POST" && url.startsWith("https://queue.fal.run/")) throw new Error("socket closed");
    return reply;
  };
  await assert.rejects(buyShown(), /Do not send it again/);
  tools.fetch = fetch;
  assert.equal(await next(), "lost");
  // The next start picture must not hide a film that is paid for.
  await copyFile(join(root, "s1-inputs.json"), join(root, "s2-inputs.json"));
  assert.equal(await next(), "lost");
  await rm(join(root, "s2-inputs.json"));
  await run(root);
  assert.match(lines.at(-1), /get <number>/);
  await assert.rejects(run(root, "approve", "Change it again."), /already sent/);
  await assert.rejects(run(root, "price"), /already sent/);
  await assert.rejects(run(root, "buy", "0".repeat(64)), /already sent/);
  // The owner can already plan another film in the same file. The paid film keeps its own copy.
  await writeFile(join(root, "motion.json"), JSON.stringify({ ...motion, nearest: 9, planned: ["Another film."] }));
  await run(root, "get", "request-0001");
  await rm(join(root, "motion.json"));
  assert.equal(await next(), "review");
  // An earlier review stopped while it saved the frames.
  await mkdir(join(root, "route-phone-frames/frames"), { recursive: true });
  await writeFile(join(root, "route-phone-frames/frames/frame-00001.png"), "half");
  await run(root, "review");
  assert.equal(await next(), "gate");
  // One reviewer starts again. The report of the other reviewer stays.
  for (const name of ["phone-stops", "route-phone"]) await rm(join(root, name + "-route_context.json"));
  assert.equal(await next(), "reports");
  await run(root, "review");
  assert.equal(await next(), "gate");
  await run(root, "check");
  assert.match(lines.at(-1), /match/);
  const text = await readFile(join(root, "route-phone-review.md"), "utf8");
  const frameCount = JSON.parse(await readFile(join(root, "route-phone.clip.json"))).decoded_sequence.frames.length;
  for (const part of [settings.motion.planned[0], settings.rules[0], "the frames 1, " + frameCount + " (file numbers)"]) assert(text.includes(part), part);
  const sheet = join(folder, "strip.png");
  await run(root, "strip", sheet, "10,20,100,60", "2", "1", "40", "s1.png");
  const { width, height } = await sharp(sheet).metadata();
  assert.deepEqual([width, height], [600, 138]);
  await assert.rejects(run(root, "strip", sheet, "10,20,100,60", "1", "1"), /EEXIST/, "Keep each earlier file.");
  await refuseReport("route-phone-route_context.json", ({ clips }) => (clips[0].temporal_evidence = "Short."));
  // The reviewer with the mistake can also start again. Then both of its reports are new.
  for (const name of ["phone-stops", "route-phone"]) await rm(join(root, name + "-route_context.json"));
  await run(root, "review");
  await run(root, "gate");
  assert.equal(await next(), "page");
  // The gate can stop before it saves the result.
  await rm(join(root, "route-phone.result.json"));
  assert.equal(await next(), "gate");
  await run(root, "gate");
  assert.equal(await next(), "page");
  assert.equal(sent.length, 2, "Send one request for the picture and one for the film.");
  assert.equal(Math.round(rows("spend_ledger").get("film:total").total * 100), 39);

  const out = join(folder, "page");
  await run("page", out, "market=" + root);
  const html = await readFile(join(out, "index.html"), "utf8");
  assert(html.includes("<h1>Through the market</h1>") && html.includes("Testford") && !/__[A-Z]+__/.test(html));
  assert.deepEqual(await readFile(join(out, "market", "crossing.mp4")), await readFile(join(root, "route-phone-playback.mp4")));
  assert(!lines.join().includes("test-key"));

  // Continue the walk from the last frame of this film.
  const second = join(folder, "tower");
  const more = {
    ...settings,
    name: "To the tower",
    map: undefined,
    after: "market",
    pixels: [[200, 120], [200, 60]],
    labels: ["Market", "Tower"],
  };
  await writeFile(join(folder, "next.json"), JSON.stringify(more));
  await run("new", second, join(folder, "next.json"));
  assert.equal((await state(second)).next, "review");
  const frames = (await readdir(join(root, "route-phone-frames/frames"))).sort();
  assert.deepEqual(await readFile(join(second, "s1.png")), await readFile(join(root, "route-phone-frames/frames", frames.at(-1))));
  await writeFile(join(folder, "wrong.json"), JSON.stringify({ ...more, pixels: [[201, 120], [201, 60]] }));
  await assert.rejects(run("new", join(folder, "wrong"), join(folder, "wrong.json")), /last position/);
});

test("keep a rejected picture and a rejected film private", async () => {
  await writeFile(join(folder, "start.png"), await street("#776"));
  await writeFile(join(folder, "own.json"), JSON.stringify({ ...settings, picture: "start.png" }));
  const { root, run, next } = await setup("rejected", { STAND_IN_FAIL: "s1 route_context" });
  await run("new", root, join(folder, "own.json"));
  assert.equal(await next(), "review", "Use your own start picture.");
  await run(root, "review");
  await run(root, "gate");
  assert.equal(await next(), "again");
  await assert.rejects(run(root, "approve", "Make it."), /Repair the start picture/);
  // The next number keeps the rejected picture and gets its own review.
  await copyFile(join(root, "s1-inputs.json"), join(root, "s2-inputs.json"));
  await writeFile(join(root, "s2.png"), await street("#667"));
  await run(root, "review");
  await run(root, "gate");
  assert.equal(await next(), "approve");
  await run(root, "approve", "Make it with the second picture.");
  const approved = async () => JSON.parse(await readFile(join(root, "route-phone-owner.json"))).still_manifest;
  assert.equal(await approved(), "s2.reviewed.json");
  assert.equal(await next(), "price");
  // A newer start picture needs its own approval.
  await copyFile(join(root, "s1-inputs.json"), join(root, "s3-inputs.json"));
  await writeFile(join(root, "s3.png"), await street("#556"));
  await run(root, "review");
  await run(root, "gate");
  assert.equal(await next(), "approve");
  await run(root, "approve", "Make it with the third picture.");
  assert.equal(await approved(), "s3.reviewed.json");
  assert.equal((await readdir(root)).filter((name) => name.startsWith("route-phone-owner")).length, 2, "Keep the earlier approval.");

  const { root: other, run: go, next: then, buyShown } = await setup("rejected-film", {
    STAND_IN_FAIL: "route-phone source_identity",
  });
  await go("new", other, join(folder, "own.json"));
  await go(other, "review");
  await go(other, "gate");
  await go(other, "approve", "Make it.");
  await buyShown();
  await go(other, "get");
  await go(other, "review");
  await go(other, "gate");
  assert.equal(await then(), "stop");
  await assert.rejects(go("page", join(folder, "private"), "film=" + other), /private/);
  const after = { ...settings, map: undefined, after: "rejected-film", pixels: [[200, 120], [200, 60]] };
  await writeFile(join(folder, "after.json"), JSON.stringify(after));
  await assert.rejects(go("new", join(folder, "no"), join(folder, "after.json")), /cleared/);

  // The owner can accept the film. It stays private, but the walk can continue from it.
  await assert.rejects(go(other, "accept", " "), /words/);
  await go(other, "accept", "I like it as it is.");
  assert.equal(await then(), "accepted");
  await assert.rejects(go(other, "accept", "Again."), /rejected/);
  await assert.rejects(go("page", join(folder, "private"), "film=" + other), /private/);
  const third = join(folder, "after-accepted");
  await go("new", third, join(folder, "after.json"));
  assert.equal((await state(third)).next, "review");
  const { origin } = JSON.parse(await readFile(join(third, "s1-inputs.json")));
  assert.equal(origin.sha256, sha256(await readFile(join(third, "s1.png"))));

  const frame = join(other, "route-phone-frames/frames/frame-00010.png");
  await writeFile(frame, await street("#123"));
  await assert.rejects(go(other, "check"));
});

test("show the newest price", async () => {
  const root = await mkdtemp(join(folder, "quotes-"));
  const save = (name, value) => writeFile(join(root, name), JSON.stringify(value));
  await save("plan.json", {});
  await save("s1-inputs.json", {});
  const quotes = [["0", 5], ["7", 1], ["f", 8]].map(([digit, minutes]) => [digit.repeat(64), minutes]);
  for (const [quote_sha256, minutes] of quotes)
    await save("s1-quote-" + quote_sha256 + ".json", { quote_sha256, estimated_at: new Date(Date.now() - minutes * 60000) });
  const { command } = await state(root);
  assert(command.endsWith(" buy " + "7".repeat(64)), command);
});

test("take the stops and the landmarks from the planner of the app", async () => {
  const { root, run } = await setup("planned");
  const { pixels, references, ...rest } = settings;
  const source = { name: "Testford", image: "", width: 400, height: 240, sha256: sha256(await map()) };
  const cameras = pixels.map(([x, y]) => camera({ x: x / 400, y: y / 240 }));
  await writeFile(join(folder, "walk.json"), JSON.stringify(plan(source, cameras, references)));
  await writeFile(join(folder, "planned.json"), JSON.stringify({ ...rest, camera_plan: "walk.json" }));
  await run("new", root, join(folder, "planned.json"));
  const saved = JSON.parse(await readFile(join(root, "plan.json")));
  assert.deepEqual([saved.pixels, saved.references], [pixels, references]);
  await writeFile(join(folder, "planned-empty.json"), JSON.stringify({ ...rest, references: [], camera_plan: "walk.json" }));
  await run("new", root + "-empty", join(folder, "planned-empty.json"));
  assert.deepEqual(JSON.parse(await readFile(join(root + "-empty", "plan.json"))).references, references);
  await writeFile(join(folder, "other.png"), await street("#555"));
  await writeFile(join(folder, "planned-other.json"), JSON.stringify({ ...rest, map: "other.png", camera_plan: "walk.json" }));
  await assert.rejects(run("new", join(folder, "no-plan"), join(folder, "planned-other.json")), /matching map/);
});

test("write instructions for reviewers without a command to start them", async () => {
  const { root, run, next, lines } = await setup("by-hand", { FILM_REVIEWER: "" });
  await writeFile(join(folder, "own-hand.json"), JSON.stringify({ ...settings, picture: "map.png" }));
  await assert.rejects(run("new", root, join(folder, "own-hand.json")), /different from the map/);
  await run("new", root, join(folder, "own.json"));
  await run(root, "review");
  assert.equal(await next(), "reports");
  const text = await readFile(join(root, "s1-review.md"), "utf8");
  for (const part of ["Testford", settings.rules[0], "Blue tower", "`s1-<your scope>.json`"]) assert(text.includes(part), part);
  assert(lines.some((line) => line.includes("Your scope is route_context.")));
  await assert.rejects(run(root, "gate"), /two reports/);
});

test("read each path from the folder where the command was typed", async () => {
  const web = fileURLToPath(new URL("../..", import.meta.url));
  const args = ["--import", "tsx", "scripts/film/film.mjs", "new", "typed", "film.json"];
  const text = execFileSync(process.execPath, args, { cwd: web, env: { ...process.env, INIT_CWD: folder }, encoding: "utf8" });
  assert.match(text, /Next: Check the price/);
  assert((await readdir(join(folder, "typed"))).includes("plan.json"));
});

test("start with the example of the guide", async () => {
  const { root, run, next, lines } = await setup("example");
  await run("new", root, fileURLToPath(new URL("example.json", import.meta.url)));
  assert.equal(await next(), "price");
  assert.match(lines.join(), /Stop 2: right/);
  // The enlarged part of the map shows the places around the route.
  const { detail, references } = JSON.parse(await readFile(join(root, "plan.json")));
  const tower = references[1].source_rectangle;
  assert(detail.left <= tower.left && detail.left + detail.width >= tower.left + tower.width, JSON.stringify(detail));
  assert(detail.top <= tower.top && detail.top + detail.height >= tower.top + tower.height);

  const wide = await setup("wide");
  await writeFile(join(folder, "wide.json"), JSON.stringify({ ...settings, pixels: [[10, 100], [390, 100]] }));
  await wide.run("new", wide.root, join(folder, "wide.json"));
  assert.deepEqual(JSON.parse(await readFile(join(wide.root, "plan.json"))).detail, { left: 0, top: 0, width: 400, height: 240 });
});

test("check the settings of a new film", async () => {
  const { run } = await setup("settings");
  await assert.rejects(run("new", join(folder, "bad")), /settings file/);
  const refuse = async (change, message) => {
    await writeFile(join(folder, "bad.json"), JSON.stringify({ ...settings, ...change }));
    await assert.rejects(run("new", join(folder, "bad"), join(folder, "bad.json")), message);
  };
  await refuse({ labels: ["Gate"] }, /each stop/);
  await refuse({ motion: { ...settings.motion, steps: ["Walk."] } }, /each stop/);
  await refuse({ pixels: [[200, 180], [900, 120]] }, /map/);
  await refuse({ map: undefined }, /map or after/);
  await refuse({ pixels: Array.from({ length: 7 }, (_, i) => [200, 200 - i * 10]), labels: Array(7).fill("Stop") }, /2 to 6 stops/);
  await assert.rejects(run(join(folder, "missing")), /film folder/);
});
