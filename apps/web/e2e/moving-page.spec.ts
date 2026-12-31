import { expect, test, type Locator, type Page } from "@playwright/test";

import { clickAtImageFraction, waitForStableImage } from "./helpers";

// "Make it move": the drawing of a page becomes a short loop. It is ordered once and stays with the page.
// The browser of these tests has no codec for the clip, so they look at its address and not at its frames.

/** The two buttons of the clip hide no word: not the ones in the drawing, and not the text below it. */
async function buttonsHideNothing(page: Page, text: Locator) {
  const box = async (thing: Locator) => (await thing.boundingBox())!;
  for (const size of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1024, height: 768 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size);
    const drawing = await box(page.locator("video")), words = await box(text);
    for (const name of [/^(Pause|Play)$/, "Sound"]) {
      const button = await box(page.getByRole("button", { name, exact: true }));
      expect(button.y, `${size.width}: below the drawing`).toBeGreaterThanOrEqual(drawing.y + drawing.height);
      const beside = button.x >= words.x + words.width, above = button.y + button.height <= words.y;
      expect(beside || above, `${size.width}: clear of the text`).toBe(true);
    }
  }
}

test("a page starts to move, once, and every reader sees it", async ({ page }) => {
  const orders: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && /\/loop(\?again=1)?$/.test(req.url())) orders.push(req.url());
  });
  await page.goto("/play?q=" + encodeURIComponent("how does a steam engine work"));
  await waitForStableImage(page);
  const move = page.getByRole("button", { name: "Make it move · $0.20", exact: true });
  const again = page.getByRole("button", { name: "↻ Make it move · $0.20" });
  const clip = page.locator("video");
  const words = page.getByRole("list", { name: "Open one of these" }).getByRole("button");
  await expect(clip).toHaveCount(0);

  await move.click();
  await expect(clip).toHaveAttribute("src", /^\/api\/nodes\/[^/]+\/loop$/);
  await expect(move).toHaveCount(0);
  await buttonsHideNothing(page, page.getByText("Mock text of page 1."));
  const file = await page.request.get((await clip.getAttribute("src"))!);
  expect([file.status(), file.headers()["content-type"]]).toEqual([200, "video/mp4"]);

  // A bad clip: the reader orders another one. The page keeps its address.
  const answer = page.waitForResponse((res) => res.url().endsWith("/loop?again=1"));
  await again.click();
  expect((await answer).status()).toBe(200);
  await expect(again).toBeEnabled();
  await expect(clip).toHaveCount(1);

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
  await buttonsHideNothing(page, page.getByText("Mock text of page 1."));
  expect(orders).toHaveLength(2);
});
