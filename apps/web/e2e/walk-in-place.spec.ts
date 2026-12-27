import { expect, test } from "@playwright/test";

import { clickAtImageFraction, waitForStableImage } from "./helpers";

// Type a place, press one button, see the price, walk in it. The mock builder does the real steps with a small
// made-up town whose answers are ready: the price, the build, the save, the walk page and the flight are the real ones.
test("a typed place becomes a place to walk in, and it stays after a reload", async ({ page }) => {
  test.setTimeout(360_000); // the build and the page without a graphics card are real work
  await page.goto("/play?q=" + encodeURIComponent("a small harbor town"));
  await waitForStableImage(page);
  await page.getByRole("button", { name: "Walk in this place" }).click();
  await expect(page.getByText(/At most \$\d\.\d\d/)).toBeVisible();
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
