import { expect, test } from "@playwright/test";

import { clickAtImageFraction, waitForStableImage } from "./helpers";

// "Make it move": the drawing of a page becomes a short loop. It is ordered once and stays with the page.
// The browser of these tests has no codec for the clip, so they look at its address and not at its frames.

test("a page starts to move, once, and every reader sees it", async ({ page }) => {
  const orders: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith("/loop")) orders.push(req.url());
  });
  await page.goto("/play?q=" + encodeURIComponent("how does a steam engine work"));
  await waitForStableImage(page);
  const move = page.getByRole("button", { name: "Make it move · $0.20" });
  const clip = page.locator("video");
  const words = page.getByRole("list", { name: "Open one of these" }).getByRole("button");
  await expect(clip).toHaveCount(0);

  await move.click();
  await expect(clip).toHaveAttribute("src", /^\/api\/nodes\/[^/]+\/loop$/);
  await expect(move).toHaveCount(0);
  const file = await page.request.get((await clip.getAttribute("src"))!);
  expect([file.status(), file.headers()["content-type"]]).toEqual([200, "video/mp4"]);

  // A tap goes through the clip to the drawing. The next page rests.
  await clickAtImageFraction(page, 0.5, 0.5);
  await expect(words.first()).toHaveText("Part 2.1");
  await expect(move).toBeVisible();
  await expect(clip).toHaveCount(0);

  // Back, after a reload, and for everybody who gets the page: it moves, and nobody orders it again.
  await page.getByRole("button", { name: "← back" }).click();
  await expect(words.first()).toHaveText("Part 1.1");
  await expect(clip).toHaveCount(1);
  await page.reload();
  await expect(clip).toHaveCount(1);
  await page.goto(`/n/${orders[0]!.split("/").at(-2)}`);
  await expect(clip).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Sound" })).toBeVisible();
  expect(orders).toHaveLength(1);
});
