import { expect, test } from "@playwright/test";

import { clickAtImageFraction, waitForStableImage } from "./helpers";

// Type a place, press one button, see the price, walk in it. In the mock stack the plan of the place is ready, and its
// drawing is the painting. The map, the price, the build, the save, the walk page and the flight are the real ones.
test("a typed place is planned from above, painted, and becomes a place to walk in", async ({ page }) => {
  test.setTimeout(900_000); // The build is real work. A machine without a graphics card draws the page in 4 to 8 minutes.
  const places = page.waitForResponse((r) => /\/api\/world\/[^/]+\/extract$/.test(r.url()) && r.ok(), { timeout: 120_000 });
  await page.goto("/play?q=" + encodeURIComponent("a small harbor town"));
  // The free painter needs only a second, so this looks at each frame and not once a second.
  const planned = 'This is the plan of "Reed Bank" from straight above';
  await page.waitForFunction((text) => document.body.innerText.includes(text), planned, { timeout: 60_000 });
  const offer = page.getByRole("button", { name: "Walk in this place" });
  await expect(offer).toBeInViewport(); // above the picture: nobody has to scroll for it
  await offer.click();
  await waitForStableImage(page);
  // The plan knows each place in the picture. Nobody has to look for them.
  expect(JSON.stringify(await (await places).json())).toContain("Lantern Tower");
  await expect(page.getByText(/planned in meters before it was painted/)).toBeVisible();
  await expect(page.getByText("At most $0.32")).toBeVisible();
  const map = page.getByRole("link", { name: "Map from above" });
  expect((await page.request.get((await map.getAttribute("href"))!)).headers()["content-type"]).toBe("image/jpeg");
  await page.getByRole("button", { name: "Build it" }).click();
  const walk = page.getByRole("link", { name: "Walk in this place" });
  await expect(walk).toBeVisible({ timeout: 180_000 });

  await page.reload();
  await waitForStableImage(page);
  await expect(walk).toBeVisible();

  // Built once more, from the saved answers. The flight below goes into this second build.
  const built = (await map.getAttribute("href"))!.replace("/map", "");
  const again = await page.evaluate(async (url) => {
    const { pathname, searchParams } = new URL(url, location.href);
    const body = { node_id: searchParams.get("node"), max_usd: "0.32", confirmed: true, again: true };
    const r = await fetch(pathname, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return ((await r.json()) as { place: { state: string } }).place.state;
  }, built);
  expect(again).toBe("running");
  const state = async () => ((await (await page.request.get(built)).json()) as { place: { state: string } }).place.state;
  await expect.poll(state, { timeout: 180_000 }).toBe("ready");

  await clickAtImageFraction(page, 0.5, 0.5, "right");
  await page.getByRole("button", { name: "Fly there" }).click();
  await expect(page).toHaveURL(/\/walk\/city_[0-9a-f]+\?at=/);
  await page.setViewportSize({ width: 640, height: 400 }); // CI has no graphics card. A small window is faster.
  const engine = page.frameLocator("iframe").locator("body");
  await expect(engine).toHaveClass(/ready/, { timeout: 90_000 });
  // "above" goes away when the flight from the picture down to the street begins.
  await expect(engine).not.toHaveClass(/above/, { timeout: 30_000 });
  const inPage = (code: string) => page.frame({ url: /city-engine/ })?.evaluate(code);
  // You land exactly where the page found the best view, not on the next street. Behind each yard stands a pretend landmark.
  const moved = (await inPage(`(() => {
    const { land, free, front, go, me } = window.city, off = (x, z) => (go(x, z), Math.hypot(me.x - x, me.z - z)), all = [];
    for (let x = -200; x <= 200; x += 10)
      for (let z = -200; z <= 200; z += 10)
        if (land.outside(x, z) < -6 && free(x, z) && off(x, z) > 0.5) {
          const at = [x, z - 14.8], foot = land.height(...at);
          const points = [1, 3, 5, 7, 9].flatMap((y) => [-4, 0, 4].map((s) => [x + s, foot + y, at[1]]));
          all.push(off(...front({ at, foot, high: foot + 9, r: 6, points })));
        }
    return all;
  })()`)) as number[];
  expect(moved.length).toBeGreaterThan(0);
  expect(Math.max(...moved)).toBeLessThan(0.5);
  // P in a room: the way up begins with free ground before you, not right at a wall.
  const ahead = (await inPage(`(() => {
    const { inns, enter, ascend, travel, trip, me, free } = window.city;
    travel(9); // the rest of the flight
    return inns.map((h) => {
      me.yaw = h.a - Math.PI / 2; // as you walked in
      enter(h);
      ascend();
      [trip.k, trip.go] = [1, 0];
      let d = 0;
      while (d < 20 && free(me.x + Math.sin(me.yaw) * d, me.z - Math.cos(me.yaw) * d)) d++;
      return d;
    });
  })()`)) as number[];
  expect(ahead.length).toBeGreaterThan(0);
  expect(Math.min(...ahead)).toBeGreaterThan(4);
  // Paint turns with a door: one bright color on the shut door is still on its leaves when it opens.
  const painted = (await inPage(`(() => {
    const { inns: [inn], enter, leave, go, quick, paint, U } = window.city, [w, h] = [64, 36];
    enter(inn);
    const { x, z, w: a } = U.gate.value, yaw = a - Math.PI / 2; // the middle of the door, and the way in
    const view = { at: [x + 4 * Math.cos(a), inn.ground + 1.6, z + 4 * Math.sin(a)], yaw, fov: 40, w, h };
    const left = () => {
      const { coated } = paint.see({ ...view, distance: false }), on = [];
      for (let y = 12; y < 24; y++)
        for (const u of [-6, -5, -4, 4, 5, 6]) {
          const [red, green] = coated.slice((y * w + w / 2 + u) * 4);
          on.push(red > 160 && green < 90);
        }
      return on.filter(Boolean).length / on.length;
    };
    leave();
    const bare = left();
    const rgba = Uint8Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 1 ? 0 : 255)); // no green
    paint.add({ name: "bright", w, h, rgba, dist: paint.half(paint.see({ ...view, picture: false }).data), ...paint.lens(view) });
    go(x + 2 * Math.cos(a), z + 2 * Math.sin(a), yaw);
    const shut = left();
    enter(inn);
    for (let i = 0; i < 12; i++) quick();
    const open = left();
    leave();
    paint.clear();
    return { bare, shut, open };
  })()`)) as { bare: number; shut: number; open: number };
  expect(painted).toMatchObject({ bare: 0, shut: 1 });
  expect(painted.open).toBeGreaterThan(0.5);
  // A tap in the last second of the way up counts: you land in the street again.
  await inPage("window.city.travel(9), window.city.ascend(), (window.city.trip.k = 0.1)");
  await engine.click({ position: { x: 320, y: 200 } });
  await expect.poll(() => inPage("window.city.travel(9), window.city.trip.k")).toBe(1);
  // A film needs a line first. The button leads up to the picture, where you draw it, also in the middle of a flight down.
  const draw = page.getByRole("button", { name: "Draw a line to make a film" });
  await inPage("([window.city.trip.k, window.city.trip.go] = [0.5, 1])");
  await draw.click();
  await expect.poll(() => inPage("window.city.trip.go || window.city.trip.k")).toBeLessThanOrEqual(0);
  await inPage("window.city.travel(9)");
  expect(await inPage("window.city.trip.k")).toBe(0);
  // In the picture it shows where the page tells you how. This movement can end before a slow test looks, so the test notes its start.
  await inPage(`(() => {
    const hint = document.getElementById("hint"), animate = hint.animate;
    hint.animate = (...how) => ((window.moved = Boolean(how[0].scale)), animate.apply(hint, how));
  })()`);
  await draw.click();
  await expect.poll(() => inPage("window.moved")).toBe(true);
  // A line between two places in the picture is a walk along the streets, from the first place to the second.
  const walked = (await inPage(`(() => {
    const { ascend, travel, spots, step, me } = window.city, view = document.getElementById("view");
    ascend();
    travel(9);
    window.city.look();
    const [a, b] = spots().filter((q) => Math.abs(q.x) < 0.9 && Math.abs(q.y) < 0.9);
    const touch = (type, q) =>
      view.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: ((q.x + 1) / 2) * innerWidth, clientY: ((1 - q.y) / 2) * innerHeight }));
    touch("pointerdown", a);
    touch("pointermove", b);
    const line = document.body.classList.contains("line");
    touch("pointerup", b);
    const to = me.to;
    travel(9);
    for (let n = 0; me.auto && n < 120 * 400; n++) step(); // at most 400 seconds of the city
    return { line, off: Math.hypot(me.x - to[0], me.z - to[1]) };
  })()`)) as { line: boolean; off: number };
  expect(walked.line).toBe(true);
  expect(walked.off).toBeLessThan(2.5);
  // The name of a street belongs to the street, not to the way up and down and not to the picture.
  // Up there the air is clear: haze on the land beside the painting, and none on the painting, would show its edge.
  const named = await inPage(`(async () => {
    const { trip, U } = window.city, seen = [];
    for (const k of [1, 0.5, 0, 0.5, 1]) {
      trip.k = k;
      await new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next)));
      seen.push(getComputedStyle(document.getElementById("name")).visibility + (U.haze.value > 0 ? ", haze" : ""));
    }
    return seen;
  })()`);
  expect(named).toEqual(["visible, haze", "hidden", "hidden", "hidden", "visible, haze"]);
  const flies = () => inPage("window.city.me.fly");
  // The keys work without a click into the picture first. V lifts you over the roofs.
  await page.keyboard.press("v");
  await expect.poll(flies).toBe(true);

  // Paint what you see. The painter of this stack is free. The take, the check, the save and the walls are the real ones.
  const city = page.url().replace("/walk/", "/api/city/").replace(/\?.*/, "");
  const plates = async () => (await page.request.get(`${city}/plates.json`)).json();
  /** How much paint the walls have, as soon as the place is open. */
  const walls = () =>
    page.frame({ url: /city-engine/ })?.evaluate('document.body.classList.contains("ready") && window.city.paint.plates.length').catch(() => null);
  await page.keyboard.press("v");
  await page.frame({ url: /city-engine/ })?.evaluate("window.city.travel(9)"); // the rest of the flight
  await page.getByRole("button", { name: "Paint this view · about $0.08" }).click();
  // The keys still work after a press on the button.
  await page.keyboard.press("v");
  await expect.poll(flies).toBe(true);
  await expect(page.getByText("Painted. It stays on the walls.")).toBeVisible({ timeout: 120_000 });
  expect(await plates()).toHaveLength(1);
  expect(await walls()).toBe(1);

  // The line from before becomes a film. The free film is the walk itself. The pictures, the order, the join and the save are the real ones.
  await inPage("(window.city.renderer.render = () => {})"); // 385 large pictures need too long without a graphics card. These are black.
  await page.getByRole("button", { name: "Make it a film · about $1.75" }).click();
  const film = page.getByRole("dialog", { name: "The film of the walk" });
  await expect(film).toBeVisible({ timeout: 180_000 });
  const clip = await page.request.get((await film.locator("video").getAttribute("src"))!, { headers: { Range: "bytes=0-7" } });
  expect([clip.status(), clip.headers()["content-type"], (await clip.text()).slice(4)]).toEqual([206, "video/mp4", "ftyp"]);
  await page.keyboard.press("Escape");
  await expect(film).toBeHidden();

  await page.reload();
  await expect.poll(walls, { timeout: 120_000 }).toBe(1);
  await page.getByRole("button", { name: "Take the last paint off" }).click();
  await expect.poll(plates).toEqual([]);
  await expect(page.getByRole("button", { name: "Show the film" })).toBeVisible();

  // The painted view and the film are also pages, one step below the picture.
  const back = page.getByRole("link", { name: "Back to the picture" });
  const at = new URL((await back.getAttribute("href"))!, page.url()).searchParams;
  const { nodes } = await (await page.request.get(`/api/sessions/${at.get("continue")}`)).json();
  const below = { parent_id: at.get("node"), relation: "descend" };
  expect(nodes.at(-2)).toMatchObject({ ...below, page_title: expect.stringMatching(/, from the street$|^Street view$/) });
  expect(nodes.at(-1)).toMatchObject({ ...below, page_title: expect.stringMatching(/^A walk from .+ to /), film: true });
  await back.click();
  await waitForStableImage(page);
});
