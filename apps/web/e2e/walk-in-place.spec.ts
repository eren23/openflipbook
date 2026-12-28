import { expect, test } from "@playwright/test";

import { clickAtImageFraction, waitForStableImage } from "./helpers";

// Type a place, press one button, see the price, walk in it. In the mock stack the plan of the place is ready, and its
// drawing is the painting. The map, the price, the build, the save, the walk page and the flight are the real ones.
test("a typed place is planned from above, painted, and becomes a place to walk in", async ({ page }) => {
  test.setTimeout(360_000); // the build and the page without a graphics card are real work
  const places = page.waitForResponse((r) => /\/api\/world\/[^/]+\/extract$/.test(r.url()) && r.ok(), { timeout: 120_000 });
  await page.goto("/play?q=" + encodeURIComponent("a small harbor town"));
  await expect(page.getByText(/This is the plan of "Reed Bank" from straight above/)).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Walk in this place" }).click();
  await waitForStableImage(page);
  // The plan knows each place in the picture. Nobody has to look for them.
  expect(JSON.stringify(await (await places).json())).toContain("Lantern Tower");
  await expect(page.getByText(/planned in meters before it was painted/)).toBeVisible();
  await expect(page.getByText("At most $0.32")).toBeVisible();
  const map = page.getByRole("link", { name: "Map from above" });
  expect((await page.request.get((await map.getAttribute("href"))!)).headers()["content-type"]).toBe("image/jpeg");
  await page.getByRole("button", { name: "Build it" }).click();
  const walk = page.getByRole("link", { name: "Walk in it" });
  await expect(walk).toBeVisible({ timeout: 180_000 });

  await page.reload();
  await waitForStableImage(page);
  await expect(walk).toBeVisible();

  await clickAtImageFraction(page, 0.5, 0.5, "right");
  await page.getByRole("button", { name: "Fly there" }).click();
  await expect(page).toHaveURL(/\/walk\/city_[0-9a-f]+\?at=/);
  const engine = page.frameLocator("iframe").locator("body");
  await expect(engine).toHaveClass(/ready/, { timeout: 90_000 });
  // "above" goes away when the flight from the picture down to the street begins.
  await expect(engine).not.toHaveClass(/above/, { timeout: 30_000 });
  // The keys work without a click into the picture first. V lifts you over the roofs.
  await page.keyboard.press("v");
  await expect.poll(() => page.frame({ url: /city-engine/ })?.evaluate("window.city.me.fly")).toBe(true);
  await page.getByRole("link", { name: "Back to the picture" }).click();
  await waitForStableImage(page);
});
