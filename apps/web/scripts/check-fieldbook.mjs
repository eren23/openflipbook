import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile, mkdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../test-results/fieldbook/", import.meta.url));
const file = new URL("../../../docs/research/assets/fieldbook-2026-12-15/index.html", import.meta.url);
const url = process.argv[2];
const demo = fileURLToPath(new URL("../public/fieldbook/tidal-city.webp", import.meta.url));
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
const p = await browser.newPage({ viewport: { width: 1366, height: 850 } });
p.setDefaultTimeout(18000);
const errors = [];
p.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
const button = (name) => p.getByRole("button", { name, exact: true });
const click = (name) => button(name).click();
const title = async (name) => p.getByRole("heading", { name, exact: true, level: 1 }).waitFor();
const shot = (name) => p.screenshot({ path: dir + name + ".png", timeout: 50000 });
const ready = () => p.locator(".fb-camera[data-ready=true]").waitFor();
const save = async (control, name) => {
  const [file] = await Promise.all([p.waitForEvent("download"), control.click()]);
  await file.saveAs(dir + name);
  assert((await stat(dir + name)).size > 500);
  return file;
};
async function drag(target, from, to) {
  const box = await target.boundingBox();
  assert(box);
  const move = ([x, y]) => p.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps: 10 });
  await move(from);
  await p.mouse.down();
  await move(to);
  await p.mouse.up();
}
async function basic() {
  await title("Port of Tides");
  await p.locator(".fb-art img").evaluate((img) => img.decode());
  assert.equal(await p.evaluate(() => scrollY), 0);
  await shot("port");
  await p.getByLabel("Selection name").fill("My conservatory");
  await button("Enter glasshouse").waitFor();
  await click("Waterwheel");
  await click("Explain how it works");
  await title("From water to motion");
  await click("Explain how it works");
  await title("Why the small gear spins twice");
  await click("Find a related idea");
  await title("A solar system in brass");
  await click("See the sketch");
  await title("Sketch for an orrery");
  await click("Compare");
  await p.locator(".fb-pair img").first().waitFor();
  await shot("comparison");
  await click("Close");
  await p.locator(".fb-history nav button").first().click();
  await click("Glasshouse");
  await click("Look closer");
  await title("Glasshouse");
  await click("Back one page");
  await title("Port of Tides");
  assert.equal(await p.locator(".fb-history nav button").count(), 6);
  console.log("Illustrated lessons, branches and side-by-side comparison passed.");
}
async function camera() {
  await click("Enter glasshouse");
  await ready();
  await shot("glasshouse");
  await click("Add camera");
  await p.getByLabel("Camera name").fill("My view");
  await p.getByLabel("Height", { exact: true }).press("ArrowRight");
  await click("Save view");
  await click("Move forward");
  await click("Record path");
  await p.keyboard.down("a");
  await p.waitForTimeout(770);
  await p.keyboard.up("a");
  await click("Stop path recording");
  assert.equal(await p.getByLabel("Camera path", { exact: true }).inputValue(), "0");
  await p.getByLabel("Camera path", { exact: true }).selectOption("-1");
  await click("Record viewport video");
  await click("Play path");
  await p.waitForTimeout(1400);
  await click("Pause path");
  await click("Stop viewport recording");
  await save(p.getByRole("link", { name: "Download viewport video" }), "test.webm");
  await click("Snapshot");
  await title("My view");
  await click("Back one page");
  await title("Port of Tides");
  console.log("Camera placement, path capture, replay, video download and snapshot passed.");
}
async function recovery() {
  await click("Projects");
  await save(button("Download project"), "book.json");
  await click("Close");
  const project = JSON.parse(await readFile(dir + "book.json", "utf8"));
  assert.equal(project.pages.length, 7);
  assert.equal(project.pages[0].tracks.garden.cameras.at(-1).name, "My view");
  assert(project.pages[0].tracks.garden.takes.length === 1);
  assert(project.pages.at(-1).image.length > 40000);
  await p.getByText("Saved on this device", { exact: true }).waitFor();
  await p.reload();
  await title("Port of Tides");
  await click("Projects");
  await p
    .getByRole("button", { name: /Port of Tides.*7 pages/ })
    .first()
    .click();
  await click("Enter glasshouse");
  await ready();
  assert.equal(await p.getByLabel("Camera name").inputValue(), "My view");
  await p.setViewportSize({ width: 390, height: 844 });
  await shot("mobile-glasshouse");
  await click("Back to page");
  await shot("mobile-port");
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.setViewportSize({ width: 1280, height: 800 });
  await click("Draw");
  await drag(p.getByLabel("Drawing surface"), [0.2, 0.3], [0.75, 0.65]);
  await click("Keep drawing");
  await title("My drawing");
  await p.getByLabel("Open book").setInputFiles(dir + "book.json");
  await title("Port of Tides");
  assert.equal(await p.locator(".fb-history nav button").count(), 7);
  console.log("Reload, saved cameras, phone width, a new drawing and portable project import passed.");
}
async function upload() {
  await p.getByLabel("Upload picture").setInputFiles(demo);
  await title("tidal-city");
  await drag(p.locator(".fb-art"), [0.12, 0.15], [0.4, 0.74]);
  await p.getByLabel("Selection name").fill("My area");
  await click("Place a camera");
  await p.locator(".fb-camera[data-ready=true]").waitFor({ timeout: 50000 });
  await click("Aim at focus");
  await shot("depth");
  await click("Back to page");
  await click("More ways to explore");
  await click("Plan a model test");
  await p.getByLabel("Model test").selectOption("edit");
  await save(button("Download test inputs"), "test-input.json");
  await p.getByLabel("Comparison picture").setInputFiles(demo);
  await p.locator(".fb-pair img").first().waitFor();
  await click("Close");
  await click("Back one page");
  const packet = JSON.parse(await readFile(dir + "test-input.json", "utf8"));
  assert(packet.dryRun && packet.files["local:selection-mask"] && packet.sha256.length === 64);
  await click("Look closer");
  await title("My area");
  const width = await p.locator(".fb-art img").evaluate((img) => img.naturalWidth);
  assert(width > 420 && width < 510);
  console.log("Uploaded artwork, local neural depth, mask export and crop coordinates passed.");
}
async function layout() {
  await click("Try a city map");
  await title("Guild Quarter");
  await click("Edit 3D layout");
  await ready();
  await shot("district");
  await p.getByLabel("Active camera").selectOption("1");
  await shot("street");
  await click("Aerial");
  await click("Expand map");
  await drag(p.getByLabel("Layout map").locator("image"), [0.04, 0.42], [0.12, 0.62]);
  await p.getByLabel("Roof shape").selectOption("flat");
  await p.getByLabel("Building height").press("ArrowRight");
  await click("Close map");
  await click("Place camera");
  await drag(p.getByLabel("Layout map").locator("image"), [0.53, 0.7], [0.47, 0.35]);
  await click("Eye level");
  await click("Add camera");
  await p.getByLabel("Camera name").fill("Crossing");
  await click("Save view");
  await click("Back to page");
  await click("Projects");
  await save(button("Download project"), "map.json");
  const book = JSON.parse(await readFile(dir + "map.json", "utf8"));
  const track = book.pages[1].tracks.layout;
  assert.equal(track.edits.buildings.length, 19);
  assert.equal(track.edits.buildings.at(-1).shape, "flat");
  assert.equal(track.cameras.at(-1).name, "Crossing");
  await click("Close");
  await p.getByLabel("Open book").setInputFiles(dir + "map.json");
  await click("Edit 3D layout");
  await ready();
  assert.equal(await p.getByLabel("Camera name").inputValue(), "Crossing");
  await p.setViewportSize({ width: 390, height: 844 });
  await shot("mobile-layout");
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click("Back to page");
  await click("Back one page");
  await title("Ankh-Morpork");
  console.log("Source map, building edits, eye-level camera and portable layout passed.");
}
async function roofReview() {
  await p.goto(new URL("auto-map.html", file).href);
  await title("Saffron Quay");
  await ready();
  const roofs = p.getByRole("checkbox", { name: /^Roof \d+$/ });
  await button("Add 27 buildings").waitFor();
  assert.equal(await roofs.count(), 27);
  const primary = await button("Add 27 buildings").boundingBox();
  assert(primary && primary.y >= 0 && primary.y + primary.height <= p.viewportSize().height);
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot("quay-mobile");
  await p.setViewportSize({ width: 1366, height: 850 });
  await shot("quay");
  await click("Expand map");
  await shot("quay-map");
  await roofs.first().click();
  await button("Add 26 buildings").waitFor();
  await roofs.first().press("Space");
  await button("Add 27 buildings").waitFor();
  await click("Close map");
  await click("Pick color");
  const map = await p.getByLabel("Roof suggestions").locator("image").boundingBox();
  await p.mouse.click(map.x + map.width * 0.09, map.y + map.height * 0.08);
  await button("All colors").waitFor();
  assert((await roofs.count()) > 0 && (await roofs.count()) < 27);
  await click("All colors");
  await button("Add 27 buildings").waitFor();
  await click("Cancel");
  assert.equal(await p.locator(".fc-plan rect").count(), 0);
  assert(await button("Undo").isDisabled());
  await click("Find roofs");
  await click("Add 27 buildings");
  assert.equal(await p.locator(".fc-plan rect").count(), 27);
  await click("Undo");
  assert.equal(await p.locator(".fc-plan rect").count(), 0);
  await click("Find roofs");
  await click("Clear");
  await click("Select all");
  await p.getByLabel("Building floors").selectOption("2");
  await click("Add 27 buildings");
  await click("Find roofs");
  await button("Draw by hand").waitFor();
  await click("Draw by hand");
  await click("Eye level");
  await shot("quay-eye");
  await click("Add camera");
  await p.getByLabel("Camera name").fill("Quay lane");
  await click("Save view");
  await click("Back to page");
  await click("Projects");
  await save(button("Download project"), "quay.json");
  const saved = JSON.parse(await readFile(dir + "quay.json", "utf8"));
  const places = saved.pages[0].tracks.layout.edits.buildings;
  assert.equal(places.length, 27);
  assert(places.every((b) => b.height === 5.4 && (b.x + b.w < 690 || b.x > 760)));
  await click("Close");
  await p.getByLabel("Open book").setInputFiles(dir + "quay.json");
  await click("Edit 3D layout");
  await ready();
  assert.equal(await p.getByLabel("Camera name").inputValue(), "Quay lane");
  assert.equal(await p.locator(".fc-plan rect").count(), 27);
  await click("Back to page");
  console.log(
    "The empty plan produced 27 roofs. Review, cancel, undo, color, height and camera recovery passed.",
  );
}

async function roofUpload() {
  const png = await p.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 160;
    const c = canvas.getContext("2d");
    c.fillStyle = "white";
    c.fillRect(0, 0, 240, 160);
    for (const x of [24, 96, 168]) {
      c.fillStyle = "#98522e";
      c.fillRect(x, 16, 36, 32);
    }
    return canvas.toDataURL();
  });
  const upload = (src, name) =>
    p.getByLabel("Upload picture").setInputFiles({
      name: name + ".png",
      mimeType: "image/png",
      buffer: Buffer.from(src.split(",")[1], "base64"),
    });
  await upload(png, "Terrace");
  await title("Terrace");
  await click("Build from map");
  await ready();
  await button("Add 3 buildings").waitFor();
  await click("Clear");
  await p.getByRole("checkbox", { name: "Roof 1", exact: true }).click();
  await click("Add 1 building");
  const first = p.locator(".fc-plan rect").first();
  const grip = p.getByLabel("Resize building");
  const width = async () => Number(await first.getAttribute("width"));
  const before = await width();
  await first.click();
  await grip.press("ArrowRight");
  assert((await width()) > before);
  await click("Undo");
  assert.equal(await width(), before);
  await first.click();
  await drag(grip, [0.5, 0.5], [1.8, 1.2]);
  assert((await width()) > before);
  await click("Undo");
  assert.equal(await width(), before);
  await first.click();
  await p.getByLabel("Roof shape").selectOption("flat");
  await click("Match this roof");
  await click("Add 2 buildings");
  assert.equal(await p.locator(".fc-plan rect").count(), 3);
  await click("Undo");
  assert.equal(await p.locator(".fc-plan rect").count(), 1);
  await click("Back to page");
  const guild = JSON.parse(await readFile(dir + "map.json", "utf8")).pages[1];
  await upload(guild.image, "Without traces");
  await title("Without traces");
  await click("Build from map");
  await ready();
  await p.locator(".fc-choices").waitFor();
  const bounds = await p.locator(".fc-roofs [role=checkbox]").evaluateAll((rects) =>
    rects.map((r) => {
      const v = r.ownerSVGElement.viewBox.baseVal;
      return {
        x: r.x.baseVal.value / v.width,
        y: r.y.baseVal.value / v.height,
        w: r.width.baseVal.value / v.width,
        h: r.height.baseVal.value / v.height,
      };
    }),
  );
  function overlaps({ x, y, w, h }, trace) {
    const span = (a, b, c, d) => Math.max(0, Math.min(a + b, c + d) - Math.max(a, c));
    const area = span(x, w, trace.x / 1000, trace.w / 1000) * span(y, h, trace.y / 1000, trace.h / 1000);
    return area / (w * h + (trace.w * trace.h) / 1e6 - area) >= 0.5;
  }
  const traced = guild.tracks.layout.edits.buildings.slice(0, 18);
  const matched = traced.filter((t) => bounds.some((b) => overlaps(b, t))).length;
  assert(matched >= 3);
  console.log(
    "On the untraced Guild Quarter crop,",
    matched,
    "of",
    traced.length,
    "traces matched at 50% intersection over union from",
    bounds.length,
    "suggestions.",
  );
  await click("Back to page");
  await click("New");
  await p.getByRole("button", { name: /Saffron Quay/ }).click();
  await title("Saffron Quay");
}
async function shortcuts() {
  for (const [view, name] of [
    ["map", "Guild Quarter"],
    ["camera", "Port of Tides"],
    ["lesson", "From water to motion"],
    ["sketch", "Sketch for an orrery"],
  ]) {
    await p.goto(new URL(view + ".html", file).href);
    await title(name);
    if (view === "map" || view === "camera") await ready();
  }
  console.log("The other four standalone launchers opened the correct chapters.");
}
async function capacity() {
  const data = JSON.parse(await readFile(dir + "book.json", "utf8"));
  const tiny = await p.evaluate(() => document.createElement("canvas").toDataURL());
  data.active = data.pages[0].id;
  while (data.pages.length < 60) {
    data.pages.push({
      id: "test" + data.pages.length,
      parent: data.active,
      intent: "closer",
      image: tiny,
      title: "Tiny",
      note: "",
    });
  }
  await p.getByLabel("Open book").setInputFiles({
    name: "full.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await title("Port of Tides");
  await click("More ways to explore");
  await click("Draw on picture");
  const canvas = p.getByLabel("Drawing surface");
  await p.waitForFunction(() => document.querySelector(".fb-draw")?.width === 1672);
  await drag(canvas, [0.2, 0.3], [0.75, 0.65]);
  const before = await canvas.evaluate((node) => node.toDataURL());
  await click("Keep drawing");
  await p.getByRole("alert").waitFor();
  assert.equal((await canvas.evaluate((node) => node.toDataURL())) === before, true);
  await save(button("Download PNG"), "drawing.png");
  await click("Close");
  await click("Enter glasshouse");
  await ready();
  await click("Snapshot");
  await p.locator(".fb-camera-alert").waitFor();
  await save(p.getByRole("link", { name: "Download PNG" }), "still.png");
  await click("Back to page");
  console.log("The 60-page limit preserved the drawing and camera view for PNG download.");
}
async function storageFailure() {
  await p.addInitScript(() =>
    Object.defineProperty(window, "indexedDB", {
      value: {
        open() {
          throw new Error("storage disabled");
        },
      },
    }),
  );
  await p.goto(file.href);
  await click("Look closer");
  await title("Glasshouse");
  await p.getByText("Storage unavailable · Download a copy").waitFor();
  await click("New");
  await p.getByRole("button", { name: /^Ankh-Morpork/ }).click();
  await save(button("Download project"), "unsaved.json");
  await click("Stay here");
  await title("Glasshouse");
  await p.getByLabel("Upload picture").setInputFiles(demo);
  await click("Discard changes and switch");
  await title("tidal-city");
  console.log("Blocked browser storage preserves the current book until download or explicit discard.");
}
async function perspective() {
  await click("Canal street");
  await title("Canal street");
  const photo = p.locator(".fp-stage img");
  await photo.evaluate((img) => img.decode());
  assert.deepEqual(await photo.evaluate((img) => [img.naturalWidth, img.naturalHeight]), [1672, 941]);
  await shot("street");
  await click("Detail");
  await drag(p.locator(".fp-stage"), [0.35, 0.5], [0.61, 0.46]);
  await shot("street-detail");
  await click("Fit");
  await p.getByLabel("Change location").selectOption({ label: "Boat workshop" });
  await title("Boat workshop");
  await photo.evaluate((img) => img.decode());
  await shot("workshop");
  await p.setViewportSize({ width: 390, height: 844 });
  await button("Fit").waitFor();
  await shot("mobile-workshop");
  await click("Fit");
  await button("Detail").waitFor();
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click("Show camera on source");
  await title("Bellwater");
  await p.setViewportSize({ width: 1366, height: 850 });
}
async function panoramaDetail() {
  const enhanced = button("Enhance panorama");
  await enhanced.waitFor({ timeout: 30000 });
  assert.match(await enhanced.innerText(), /5322/);
  const surface = p.getByLabel("Camera view", { exact: true });
  const after = await surface.screenshot();
  await shot("market-hi");
  await enhanced.click();
  assert.match(await enhanced.innerText(), /1774/);
  const before = await surface.screenshot();
  assert(!after.equals(before));
  await shot("market-lo");
  await enhanced.click();
  assert.equal(await enhanced.getAttribute("aria-pressed"), "true");
}
async function bellwater() {
  await p.setViewportSize({ width: 1366, height: 850 });
  await p.goto(new URL("bellwater.html", file).href);
  await title("Bellwater");
  await p.locator(".fb-art img").evaluate((img) => img.decode());
  await shot("bellwater");
  await perspective();
  await click("Enter spice market");
  await ready();
  await p.getByLabel("Panorama directions").waitFor();
  await panoramaDetail();
  await shot("market");
  await p.getByLabel("Change location").selectOption({ label: "Bell tower" });
  await title("Bell tower");
  await ready();
  await button("Enhance panorama").waitFor({ timeout: 30000 });
  await shot("tower");
  await p.getByLabel("Active camera").selectOption("2");
  await shot("tower-seam-hi");
  await p.getByLabel("Change location").selectOption({ label: "Boat workshop" });
  await title("Boat workshop");
  await p.getByLabel("Change location").selectOption({ label: "Bell tower" });
  await ready();
  await click("Bellwater");
  await title("Bellwater");
  await click("Bell tower");
  await click("Enter bell tower");
  await ready();
  await p.getByLabel("Change location").selectOption({ label: "Spice market" });
  await title("Spice market");
  await ready();
  assert.equal(await p.getByLabel("Height", { exact: true }).count(), 0);
  assert.equal(await button("Move forward").count(), 0);
  const heading = p.getByLabel("Heading", { exact: true });
  await click("Turn right");
  assert(Number(await heading.inputValue()) > 0);
  await p.getByLabel("Active camera").selectOption("3");
  assert.equal(await heading.inputValue(), "-90");
  await shot("market-west");
  await click("Add camera");
  await p.getByLabel("Camera name").fill("My panorama");
  await drag(p.getByLabel("Panorama directions"), [0.2, 0.5], [0.84, 0.42]);
  await click("Save view");
  const saved = await heading.inputValue();
  assert(Number(saved) > 100);
  await click("Back to page");
  await click("Projects");
  await save(button("Download project"), "bellwater.json");
  await click("Close");
  await p.getByLabel("Open book").setInputFiles(dir + "bellwater.json");
  await click("Look around in 360°");
  await ready();
  assert.equal(await heading.inputValue(), saved);
  await p.setViewportSize({ width: 390, height: 844 });
  await shot("mobile-market");
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click("Snapshot");
  await title("My panorama");
  await click("Back one page");
  await click("Back one page");
  await title("Bellwater");
  await p.goto(new URL("street.html", file).href);
  await title("Canal street");
  await p.goto(new URL("workshop.html", file).href);
  await title("Boat workshop");
  await p.goto(new URL("tower.html", file).href);
  await ready();
  await title("Bell tower");
  await p.goto(new URL("market.html", file).href);
  await ready();
  await title("Spice market");
  await click("Back to page");
  await p.setViewportSize({ width: 1366, height: 850 });
  console.log("Generated market, panorama camera, snapshots, mobile and project restore passed.");
}
async function offline() {
  p.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push("Unexpected network request");
  });
  await p.goto(file.href);
  await basic();
  await camera();
  await recovery();
  await upload();
  await layout();
  await roofReview();
  await roofUpload();
  await shortcuts();
  await bellwater();
  await capacity();
  await storageFailure();
}
async function online() {
  const requests = [],
    views = [],
    submissions = [];
  const market =
    "data:image/webp;base64," +
    (await readFile(new URL("../public/fieldbook/market.webp", import.meta.url))).toString("base64");
  const image = "data:image/webp;base64," + (await readFile(demo)).toString("base64");
  await p.route("**/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    requests.push(path);
    if (path === "/api/creator/worlds") return route.fulfill({ json: { worlds: [], next_cursor: null } });
    if (path === "/api/generate-page") {
      const body = req.postDataJSON();
      assert.equal(body.max_attempts, 1);
      if (body.mode === "query") assert.equal(body.query, "How do tides work?");
      if (body.edit_instruction && body.query.startsWith("360°")) views.push(body);
      if (body.edit_instruction && body.query.startsWith("Keep camera")) views.push(body);
      if (body.edit_instruction && body.query.startsWith("Down a street")) views.push(body);
      submissions.push([body.session_id, req.headers()["idempotency-key"]]);
      assert(req.headers()["idempotency-key"]);
      const event = {
        type: "final",
        image_data_url: body.query.startsWith("Down a street")
          ? image
          : body.edit_instruction
            ? market
            : image,
        page_title: body.edit_instruction || "Tidal cycle",
        session_id: body.session_id,
        image_model: "test",
        prompt_author_model: "test",
        final_prompt: body.query,
      };
      return route.fulfill({
        contentType: "text/event-stream",
        body: "data: " + JSON.stringify(event) + "\n\n",
      });
    }
    if (path === "/api/nodes" && submissions.length > 1)
      return route.fulfill({ status: 503, json: { error: "unavailable" } });
    if (path === "/api/nodes")
      return route.fulfill({ json: { id: "test-node", image_url: "/fieldbook/tidal-city.webp" } });
    if (path === "/api/nodes/test-node")
      return route.fulfill({ json: { id: "test-node", session_id: "hosted", page_title: "Reopened scene" } });
    if (path === "/api/image/test-node") return route.fulfill({ path: demo, contentType: "image/webp" });
    return route.fulfill({ json: {} });
  });
  await p.goto(url);
  await p.getByLabel("Describe an idea").fill("How do tides work?");
  await shot("home");
  await click("Review idea");
  await button("Generate a page").waitFor();
  assert(!requests.includes("/api/generate-page"));
  await click("Generate a page");
  await button("Keep in My Worlds").waitFor();
  assert(!requests.includes("/api/nodes"));
  await click("Keep in My Worlds");
  await title("Tidal cycle");
  assert.equal(requests.filter((path) => path === "/api/generate-page").length, 1);
  await click("Open in editor");
  assert.match(await p.getByRole("link", { name: /Explore in Play/ }).getAttribute("href"), /node=test-node/);
  await p.goto(url + "/create?node=test-node");
  await title("Reopened scene");
  assert.equal((await p.locator(".fb-actions button").first().innerText()).trim(), "Generate a view");
  await click("Try in 3D");
  await ready();
  await click("Back to page");
  await p.goto(url + "/create");
  await title("Port of Tides");
  await shot("web-port");
  await click("Enter glasshouse");
  await ready();
  await shot("web-glasshouse");
  await click("Back to page");
  for (let i = 0; i < 2; i++) {
    await click("More ways to explore");
    await p.getByRole("button", { name: /^Explain/ }).click();
    assert.equal(await p.getByLabel("Generation instructions").getAttribute("maxlength"), "240");
    await click("Generate an explanation");
    await button("Keep on this device").waitFor();
    if (i === 0) await click("Discard");
  }
  assert.equal(submissions[1][0], submissions[2][0]);
  assert.notEqual(submissions[1][1], submissions[2][1]);
  await click("Keep in My Worlds");
  await p.getByRole("alert").waitFor();
  await save(p.getByRole("link", { name: "Download picture" }), "recovered.png");
  await click("Keep on this device");
  await title("Tidal cycle");
  assert.equal(await p.locator(".fb-history nav button").count(), 2);
  console.log("Retries share one spending session. A result survived an unavailable save service.");
  for (let n = 0; n < 2; n++) {
    await click("New");
    await p.getByLabel("Your idea").fill("How do tides work?");
    await click("Review idea");
    await click("Generate a page");
    await button("Keep on this device").waitFor();
    if (!n) await click("Discard");
  }
  assert.notEqual(submissions[2][0], submissions[3][0]);
  assert.equal(submissions[3][0], submissions[4][0]);
  await click("Keep on this device");
  await click("Projects");
  await save(button("Download project"), "new-project.json");
  const project = JSON.parse(await readFile(dir + "new-project.json", "utf8"));
  assert.equal(submissions[4][0], "session_" + project.id);
  console.log("A new idea has its own spending session through discard, retry and acceptance.");
  await p.goto(url + "/create?open=bellwater");
  await title("Bellwater");
  await click("Generate a view");
  await p.getByLabel("View type").selectOption("panorama");
  await p.getByLabel("View instructions").fill("Paint the spice stalls at dusk.");
  await p.locator(".fb-frame").click({ position: { x: 52, y: 85 } });
  await shot("director");
  assert.equal(submissions.length, 5);
  await click("Generate this view");
  await button("Keep on this device").waitFor();
  assert.equal(views.length, 1);
  assert(views[0].edit_instruction.includes("Imagine the camera at"));
  assert(views[0].edit_instruction.includes("Paint the spice stalls at dusk."));
  assert.deepEqual(views[0].condition_roles, ["style"]);
  assert(views[0].condition_image_urls[0].startsWith("data:image/"));
  assert(views[0].image !== views[0].condition_image_urls[0]);
  assert(!views[0].edit_mask);
  await click("Adjust view");
  assert.equal(await p.getByLabel("View type").inputValue(), "panorama");
  assert.equal(await p.getByLabel("View instructions").inputValue(), "Paint the spice stalls at dusk.");
  await button("Reset position").waitFor();
  await click("Back to result");
  assert.equal(submissions.length, 6);
  await click("Keep on this device");
  await title("360° panorama · Spice market");
  await click("Back one page");
  await title("Bellwater");
  await shot("camera-pin");
  await click("Reopen view 6 · 360° panorama · Spice market");
  await title("360° panorama · Spice market");
  assert.equal(submissions.length, 6);
  await ready();
  await click("Turn left");
  await click("Generate from this camera");
  await p.getByRole("img", { name: "Current camera frame" }).waitFor();
  assert.equal(await p.getByLabel("View type").inputValue(), "frame");
  await shot("generate-camera");
  assert.equal(views.length, 1);
  await click("Generate this view");
  await button("Keep on this device").waitFor();
  assert.equal(views.length, 2);
  assert.equal(
    await p.getByRole("img", { name: "Your camera frame", exact: true }).getAttribute("src"),
    views[1].image,
  );
  assert.equal(views[1].session_id, views[0].session_id);
  assert(views[1].condition_image_urls[0] === market);
  assert(views[1].image !== market && views[1].image.startsWith("data:image/png"));
  await click("Discard");
  assert.equal(await p.locator(".fb-history nav button").count(), 6);
  await click("Back one page");
  await click("Canal street");
  await click("Generate another angle");
  await p.getByLabel("View type").selectOption("along");
  await drag(p.locator(".fb-frame"), [0.25, 0.65], [0.73, 0.42]);
  await shot("shoot-street");
  assert.equal(submissions.length, 7);
  await click("Generate this view");
  await button("Keep on this device").waitFor();
  assert.equal(views.length, 3);
  assert.match(views[2].edit_instruction, /Look along the street/);
  assert.match(views[2].edit_instruction, /25(\.\d)?% across/);
  assert.match(views[2].edit_instruction, /73(\.\d)?% across/);
  await click("Keep on this device");
  await click("Open full view");
  await p.getByLabel("Show camera on source").waitFor();
  await click("Back to page");
  console.log(
    "Map crop, camera frame and street direction reached three explicit generation requests with mock responses.",
  );
  console.log(
    "Web creation, generation preview, explicit save, editor handoff and source import passed with mock API responses.",
  );
}
try {
  if (url) await online();
  else await offline();
  assert.deepEqual(errors, []);
} catch (e) {
  await shot("failure");
  console.log(errors, (await p.locator("body").innerText()).slice(-540));
  throw e;
} finally {
  await browser.close();
}
