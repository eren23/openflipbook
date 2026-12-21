import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { chromium } from "@playwright/test";
import { sha256 } from "../image-led-preview-gate.mjs";

const [dir, file = "index.html"] = process.argv.slice(2);
assert(
  dir && ["index.html", "planner.html", "share.html"].includes(file),
  "Select the map viewer or camera planner.",
);
const browser = await chromium.launch();
const button = (page, name) => page.getByRole("button", { name, exact: true });
const click = (page, name) => button(page, name).click();
const errors = [];
async function download(page) {
  const done = page.waitForEvent("download");
  await click(page, "Save camera plan");
  return JSON.parse(await readFile(await (await done).path(), "utf8"));
}
async function open(page) {
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => { console.error(error.message); errors.push(error.message); });
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  await page.goto(pathToFileURL(resolve(dir, file)).href);
  await page.getByRole("heading", { level: 1 }).waitFor();
}
async function lookAround(page) {
  const scene = page.locator(".mw-window");
  const view = scene.locator("img");
  const image = await view.getAttribute("alt");
  await click(page, "Look around");
  assert.equal(await scene.getAttribute("data-looking"), "true");
  await click(page, "Look right");
  await page.keyboard.press("d");
  assert(await button(page, "Look right").isDisabled());
  const box = await scene.boundingBox();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.55);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.65, { steps: 5 });
  await page.mouse.up();
  assert(!(await button(page, "Look right").isDisabled()));
  await page.keyboard.press("ArrowLeft");
  assert.equal(await view.getAttribute("alt"), image);
  await page.keyboard.press("Escape");
  assert.equal(await scene.getAttribute("data-looking"), "false");
  await page.keyboard.press("s");
  assert.equal(await button(page, "Camera 1").getAttribute("aria-pressed"), "true");
  await page.keyboard.press("a");
  assert.equal(await scene.getAttribute("data-looking"), "true");
  await page.keyboard.press("w");
  assert.equal(await button(page, "Camera 2").getAttribute("aria-pressed"), "true");
  assert.equal(await scene.getAttribute("data-looking"), "false");
}
async function checkTurns(page) {
  const exits = await page.locator("#book").evaluate((el) => {
    const { otherExit, frames } = JSON.parse(el.textContent);
    if (!otherExit) return null;
    return [otherExit.frame, frames.at(-1)].map(({ name, sha256 }) => ({
      name,
      sha256,
    }));
  });
  if (!exits) return;
  await click(page, "Previous view");
  for (const [i, exit] of exits.entries()) {
    const arrows = page.locator(".mw-ahead");
    assert.equal(await arrows.count(), 2);
    const left = await page.locator('.mw-ahead[data-turn="0"]').boundingBox();
    const right = await page.locator('.mw-ahead[data-turn="1"]').boundingBox();
    assert(
      left.x >= 0 && left.x + left.width < right.x && right.x + right.width <= page.viewportSize().width,
    );
    const choice = button(page, "Continue to " + exit.name);
    assert.equal(await choice.getAttribute("aria-description"), "Still view");
    await choice.click();
    const src = await page.locator(".mw-window img").evaluate(async (img) => {
      await img.decode();
      return img.src;
    });
    assert.equal(sha256(Buffer.from(src.split(",")[1], "base64")), exit.sha256);
    assert.equal(await button(page, "Show " + exit.name).getAttribute("aria-pressed"), "true");
    if (file === "index.html") {
      await click(page, "Plan a route");
      const last = (await download(page)).shots.at(-1);
      const target = await page
        .locator("#book")
        .evaluate((el, side) => JSON.parse(el.textContent).paths[side].points[1], i);
      assert.deepEqual(last.point, target);
      await click(page, "Explore");
    }
    if (i === 0) await click(page, "Back to Sator Square");
  }
}

async function explore(page) {
  const gallery = page.locator(".mw-photo picture img");
  const data = await page
    .locator("#book")
    .evaluate((el) => JSON.parse(el.textContent).frames.map((f) => f.sha256));
  assert(data.length >= 2);
  for (const [i, digest] of data.entries()) {
    if (i) await click(page, "Step forward");
    assert.equal(await gallery.count(), 1, "Check the street picture at position " + (i + 1));
    const url = await gallery.evaluate(async (img) => {
      await img.decode();
      return img.src;
    });
    assert.equal(sha256(Buffer.from(url.split(",")[1], "base64")), digest);
  }
  assert.equal(await page.locator("video").count(), 0);
  await checkTurns(page);
  await click(page, "Compare");
  assert.equal(await page.locator("dialog img").count(), 2);
  await page.keyboard.press("Escape");
  await click(page, "Restart");
  await page.keyboard.press("ArrowRight");
  assert.equal(await button(page, "Camera 2").getAttribute("aria-pressed"), "true");
  await click(page, "Full map");
  assert.equal(await page.locator(".mw-chart .mw-map .mw-pin").count(), 1);
  await click(page, "Zoom to camera 2");
  assert.equal(await button(page, "Camera 2").getAttribute("aria-pressed"), "true");
  await click(page, "Enlarge view");
  await click(page, "Close full view");
  await lookAround(page);
  await page.locator(".mw-record summary").first().click();
  await page.locator(".mw-record-row svg").waitFor();
  await page.locator(".mw-record summary").first().click();
  await play(page);
  if (file === "share.html") {
    assert.equal(await button(page, "Plan a route").count(), 0);
    assert.equal(await page.locator("#decision").count(), 0);
    return;
  }
  await checkDownload(page);
  await click(page, "Plan a route");
}

async function play(page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await click(page, "Play storyboard");
  await click(page, "Pause");
  await click(page, "Skip map");
  await click(page, "Resume");
  const slider = page.getByRole("slider", { name: "Seek through walk" });
  await page.waitForFunction(() => Number(document.querySelector(".mw-tour input")?.value) > 3.06);
  await click(page, "Pause");
  await slider.press("End");
  await click(page, "Replay");
  await click(page, "Skip map");
  await page.locator(".mw-chapters").getByRole("button", { name: "Camera 2", exact: true }).click();
  await click(page, "Explore here");
  assert.equal(await button(page, "Camera 2").getAttribute("aria-pressed"), "true");
  await page.locator(".mw-ahead").first().click();
  await click(page, "Previous view");
}

async function checkDownload(page) {
  const done = page.waitForEvent("download");
  await click(page, "Save offline walk");
  const data = await readFile(await (await done).path(), "utf8");
  assert(data.includes('data-share="true"'));
  assert(!data.includes('id="decision"'));
  const match = /<script type="application\/json" id="book">(.+?)<\/script>/.exec(data);
  const bytes = await page.locator("#book").textContent();
  assert.equal(sha256(match[1]), sha256(bytes));
}
const upload = (page, data) =>
  page.locator("aside input[type=file]").setInputFiles({
    name: "camera.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
async function place(page, x, y) {
  const map = page.locator(".mw-draft .mw-map");
  const rect = await map.boundingBox();
  const ratio = await map.locator("img").evaluate(async (img) => {
    await img.decode();
    return img.naturalWidth / img.naturalHeight;
  });
  assert(Math.abs(rect.width / rect.height - ratio) < 0.002);
  await map.click({ position: { x: x * rect.width, y: y * rect.height } });
}
async function draft(page) {
  await click(page, "1");
  const original = await download(page);
  const input = page.getByRole("textbox", { name: "Camera instruction" });
  await input.fill("Turn camera 2 left 25 degrees");
  await click(page, "Apply");
  assert((await download(page)).shots[1].aim);
  await click(page, "Undo");
  assert.deepEqual(await download(page), original);
  await click(page, "Clear");
  assert(await button(page, "Save camera plan").isDisabled());
  await click(page, "Undo");
  assert.deepEqual(await download(page), original);
  await click(page, "Aim");
  await place(page, 0.1, 0.15);
  await page.locator("select").selectOption("Rooftop");
  const changed = await download(page);
  assert.equal(changed.shots[0].height, "Rooftop");
  assert(changed.shots[0].aim);
  assert.deepEqual(changed.route, original.route);
  const saving = page.waitForEvent("download", { timeout: 22000 });
  await click(page, "Save guide for camera 1");
  const guide = await readFile(await (await saving).path());
  assert.equal(guide.toString("hex", 0, 8), "89504e470d0a1a0a");
  assert.deepEqual([guide.readUInt32BE(16), guide.readUInt32BE(20)], [1680, 980]);
  await upload(page, original);
  await page.waitForFunction(() => document.querySelector("select").value === "Street");
  assert.deepEqual(await download(page), original);
}
async function alternate(page) {
  const old = await download(page);
  const buffer = await sharp({ create: { width: 640, height: 360, channels: 3, background: "white" } })
    .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect x="50" y="40" width="110" height="90" fill="black"/><rect x="300" y="230" width="80" height="50" fill="black"/></svg>') }])
    .png().toBuffer();
  const source = { name: "blocks.png", mimeType: "image/png", buffer };
  const digest = sha256(buffer);
  if (old.source.sha256 === digest) return;
  await page.locator(".mw-note input[type=file]").setInputFiles(source);
  await page.getByText("Start a path").waitFor();
  await upload(page, old);
  await page.getByText("Open the matching map first.").waitFor();
  await place(page, 0.3, 0.7);
  await place(page, 0.65, 0.41);
  const fresh = await download(page);
  assert.equal(fresh.source.sha256, digest);
  assert.equal(fresh.shots.length, 2);
  assert.deepEqual(fresh.landmarks, []);
  assert(Math.abs(fresh.shots[0].point.x - 0.3) < 0.01 && Math.abs(fresh.shots[1].point.y - 0.41) < 0.01);
  await click(page, "Return to original map");
  assert.deepEqual(await download(page), old);
  await page.locator(".mw-note input[type=file]").setInputFiles(source);
  await button(page, "Return to original map").waitFor();
  assert.deepEqual(await download(page), fresh);
  await click(page, "Find landmarks");
  await page
    .getByText(/^(Roof|Detail) 1 ·/)
    .first()
    .waitFor();
  const withRoofs = await download(page);
  assert(withRoofs.landmarks.length > 0 && withRoofs.landmarks.length <= 8);
  await click(page, "Undo");
  assert.deepEqual(await download(page), fresh);
  await upload(page, withRoofs);
  await page
    .getByText(/^(Roof|Detail) 1 ·/)
    .first()
    .waitFor();
  assert.deepEqual(await download(page), withRoofs);
}
async function paths(page) {
  const exits = await page.locator("#book").evaluate((el) => JSON.parse(el.textContent).paths);
  if (!exits?.length) return;
  const original = await download(page);
  await click(page, "Explore");
  const fork = await page.locator("#book").evaluate((el) => {
    const { points, paths } = JSON.parse(el.textContent);
    const first = paths[0].points[0];
    return points.findIndex((p) => p.x === first.x && p.y === first.y);
  });
  assert(fork >= 0);
  await page.locator(".mw-thumbs button[aria-label]").nth(fork).click();
  const results = [];
  for (const [i, path] of exits.entries()) {
    await click(page, path.title);
    const plan = await download(page);
    assert.deepEqual(
      plan.shots.map((s) => s.point),
      path.points,
    );
    if (i === 0) await page.locator("select:visible").selectOption("Low");
    results.push(await download(page));
    await click(page, "Back to walk");
  }
  assert.notDeepEqual(results[0].route, results[1].route);
  await click(page, exits[0].title);
  assert.deepEqual(await download(page), results[0]);
  await click(page, "Plan a route");
  assert.deepEqual(await download(page), original);
}
try {
  for (const [width, height] of [
    [1440, 900],
    [375, 812],
  ]) {
    const page = await browser.newPage({ offline: true, viewport: { width, height }, hasTouch: width < 600 });
    await open(page);
    if (file === "index.html" || file === "share.html") await explore(page);
    if (file === "index.html" || file === "planner.html") {
      if (await button(page, "Save camera plan").isDisabled()) {
        await place(page, 0.3, 0.7);
        await place(page, 0.65, 0.41);
      }
      await draft(page);
      await alternate(page);
      if (file === "index.html") await paths(page);
    }
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await page.close();
    assert.deepEqual(errors, []);
    console.log(file, width, "passed offline.");
  }
} finally {
  await browser.close();
}
