import { expect, test } from "@playwright/test";

import { clickAtImageFraction, waitForStableImage } from "./helpers";

// A question opens a page of a book: a title, a picture, a text, and words that open the next page.
// The labels of the mock planner carry the number of the page that it was asked to write. It counts
// the pages that the web server reads from the store, so "Part 2.1" proves that the next page knows
// what was read.
test("ask, read, tap a word, tap the picture, turn back, reload", async ({ page }) => {
  const asked: { mode: string; click?: unknown; prefetched_subject?: string }[] = [];
  const looked: string[] = [];
  page.on("request", (req) => {
    if (req.method() !== "POST") return;
    if (req.url().endsWith("/api/generate-page")) asked.push(req.postDataJSON());
    if (req.url().includes("/api/world-map") || req.url().includes("/extract")) looked.push(req.url());
  });
  const title = page.getByRole("heading", { level: 1 });
  const words = page.getByRole("list", { name: "Open one of these" }).getByRole("button");

  await page.goto("/play?q=" + encodeURIComponent("how does a steam engine work"));
  await waitForStableImage(page);
  await expect(words).toHaveText(["Part 1.1", "Part 1.2", "Part 1.3"]);
  await expect(page.getByText("Mock text of page 1.")).toBeVisible();
  const first = await title.textContent();
  await expect(page.getByRole("button", { name: "Walk in this place" })).toHaveCount(0);

  await words.nth(1).click();
  await expect(words).toHaveText(["Part 2.1", "Part 2.2", "Part 2.3"]);
  await waitForStableImage(page);
  await expect(title).not.toHaveText(first!);
  expect(asked.at(-1)).toMatchObject({ mode: "tap", prefetched_subject: "Part 1.2" });

  await clickAtImageFraction(page, 0.5, 0.55);
  await expect(words.first()).toHaveText("Part 3.1");
  await waitForStableImage(page);
  expect(asked.at(-1)!.click).toBeTruthy();
  // It is a page of a book: nobody looks for places in it.
  expect(looked).toEqual([]);

  await page.getByRole("button", { name: "← back" }).click();
  await expect(words.first()).toHaveText("Part 2.1");
  await page.getByRole("button", { name: "← back" }).click();
  await expect(words.first()).toHaveText("Part 1.1");
  await expect(title).toHaveText(first!);

  await page.reload();
  await expect(words.first()).toHaveText("Part 1.1");
  await expect(title).toHaveText(first!);
  expect(asked).toHaveLength(3);
});
