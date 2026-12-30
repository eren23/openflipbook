import { expect, test, type Page, type Route } from "@playwright/test";

import { clickAtImageFraction, waitForStableImage } from "./helpers";

// "Paint ahead": while a page is read, the pages of its first two words are painted. A tap opens such a
// page at once, and no page is ordered twice. The mock finder puts three words side by side: a tap in the
// left, the middle or the right part of the drawing is on the thing of word 1, 2 or 3.

const words = (page: Page) => page.getByRole("list", { name: "Open one of these" }).getByRole("button");
const ready = (page: Page) => page.locator(".book-word[data-ready]");
const opened = async (page: Page) => {
  const id = new URL(page.url()).searchParams.get("node");
  return (await (await page.request.get(`/api/nodes/${id}`)).json()) as { lesson: { word?: string } };
};

/** Ask a question and switch it on. The list holds every page that is ordered. */
async function read(page: Page) {
  const asked: { prefetched_subject?: string; click?: unknown }[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith("/api/generate-page")) asked.push(req.postDataJSON());
  });
  await page.goto("/play?q=" + encodeURIComponent("how does a steam engine work"));
  await waitForStableImage(page);
  await expect(words(page)).toHaveText(["Part 1.1", "Part 1.2", "Part 1.3"]);
  await page.waitForTimeout(3500);
  expect(asked).toHaveLength(1); // off at the start
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "paint ahead" }).click();
  return asked;
}

test("two pages are there before the tap, and nothing is ordered twice", async ({ page }) => {
  const looked = page.waitForResponse((res) => res.url().endsWith("/spots"));
  const asked = await read(page);
  await expect(ready(page)).toHaveText(["Part 1.1", "Part 1.2"]);
  expect(asked.map((order) => order.prefetched_subject)).toEqual([undefined, "Part 1.1", "Part 1.2"]);
  expect((await looked).ok()).toBe(true);

  // A tap on the thing in the drawing opens the page of its word.
  await clickAtImageFraction(page, 0.5, 0.5);
  await expect(words(page).first()).toHaveText("Part 2.1");
  expect(asked).toHaveLength(3);
  expect((await opened(page)).lesson.word).toBe("Part 1.2");
  await expect(ready(page)).toHaveText(["Part 2.1", "Part 2.2"]);
  expect(asked).toHaveLength(5);

  // Back, and on again: both pages are there.
  await page.getByRole("button", { name: "← back" }).click();
  await expect(words(page).first()).toHaveText("Part 1.1");
  await words(page).first().click();
  await expect(words(page).first()).toHaveText("Part 2.1");
  expect((await opened(page)).lesson.word).toBe("Part 1.1");
  await expect(ready(page)).toHaveCount(2);
  expect(asked).toHaveLength(7);
  await page.getByRole("button", { name: "← back" }).click();
  await expect(words(page).first()).toHaveText("Part 1.1");

  // The book remembers its pages and its words, also after a reload.
  await page.reload();
  await expect(ready(page)).toHaveText(["Part 1.1", "Part 1.2"]);
  await page.waitForTimeout(3500);
  expect(asked).toHaveLength(7);

  // Nobody painted the third one: the ring on the drawing goes to the writer.
  await clickAtImageFraction(page, 0.83, 0.5);
  await expect(words(page).first()).toHaveText("Part 2.1");
  await waitForStableImage(page);
  expect(asked[7]!.click).toBeTruthy();
  expect(asked[7]!.prefetched_subject).toBeUndefined();
});

test("a tap joins the painting that runs, and the spending limit switches it off", async ({ page }) => {
  let held: Route[] = [];
  let full = false;
  const painting = page.getByText("The picture is being painted");
  await page.route("**/api/generate-page", async (route) => {
    if (full) return route.fulfill({ status: 429, json: { error: "The limit of today is reached." } });
    if (!route.request().postDataJSON().prefetched_subject) return route.continue();
    held.push(route);
  });
  const asked = await read(page);
  await expect.poll(() => held.length).toBe(2);
  await words(page).first().click();
  await expect(painting).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Part 1.1");
  full = true;
  for (const route of held) await route.continue();
  held = [];
  await waitForStableImage(page);
  await expect(words(page).first()).toHaveText("Part 2.1");
  await expect(painting).toHaveCount(0);
  expect(asked.map((order) => order.prefetched_subject)).toEqual([undefined, "Part 1.1", "Part 1.2"]);

  await expect(page.getByText("The limit of today is reached.")).toBeInViewport();
  await expect(page.getByRole("button", { name: "paint ahead" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("Mock text of page 2.")).toBeVisible();
  // Both pages are in the book, once.
  await page.getByRole("button", { name: "← back" }).click();
  await expect(ready(page)).toHaveText(["Part 1.1", "Part 1.2"]);
});
