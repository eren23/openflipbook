import { expect, test, type Page } from "@playwright/test";

import { clickAtImageFraction, holdThePainter, waitForStableImage, writeAtTheTap } from "./helpers";

// A question opens a page of a book: a title, a picture, a text, and words that open the next page.
// The labels of the mock planner carry the number of the page that it was asked to write. It counts
// the pages that the web server reads from the store, so "Part 2.1" proves that the next page knows
// what was read.
test("ask, read, tap a word, tap the picture, turn back, reload", async ({ page }) => {
  const asked: { mode: string; click?: unknown; prefetched_subject?: string }[] = [];
  const looked: string[] = [];
  page.on("request", (req) => {
    if (req.method() !== "POST") return;
    if (req.url().endsWith("/api/generate-page") && !req.postDataJSON().plan_words) asked.push(req.postDataJSON());
    if (/world-map|extract|resolve-click|precompute-candidates/.test(req.url())) looked.push(req.url());
  });
  const title = page.getByRole("heading", { level: 1 });
  const words = page.getByRole("list", { name: "Open one of these" }).getByRole("button");

  await writeAtTheTap(page);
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

  // The mouse rests on the drawing first, as a hand does. On a map this asks what is there.
  await page.locator('img[alt^="Generated illustration"]').first().hover();
  await page.waitForTimeout(800);
  await clickAtImageFraction(page, 0.42, 0.85);
  await expect(words.first()).toHaveText("Part 3.1");
  await waitForStableImage(page);
  expect(asked.at(-1)!.click).toBeTruthy();
  // It is a page of a book: nobody looks for places in it, and the writer gets the ring on the
  // drawing, not a guess that was made for a map.
  expect(looked).toEqual([]);
  expect(asked.at(-1)!.prefetched_subject).toBeUndefined();

  await page.getByRole("button", { name: "← back" }).click();
  await expect(words.first()).toHaveText("Part 2.1");
  await page.getByRole("button", { name: "← back" }).click();
  await expect(words.first()).toHaveText("Part 1.1");
  await expect(title).toHaveText(first!);

  await page.reload();
  await expect(words.first()).toHaveText("Part 1.1");
  await expect(title).toHaveText(first!);
  // The way of the reader is still there: forward and back go on.
  await page.getByRole("button", { name: "forward →" }).click();
  await expect(words.first()).toHaveText("Part 2.1");
  await page.getByRole("button", { name: "← back" }).click();
  await expect(words.first()).toHaveText("Part 1.1");
  expect(asked).toHaveLength(3);

  // A shared link reads like the book: the next page is one link away.
  await page.goto(`/n/${new URL(page.url()).searchParams.get("node")}`);
  await expect(title).toHaveText(first!);
  await page.getByRole("navigation", { name: "Pages" }).getByRole("link").first().click();
  await expect(page.getByText("Mock text of page 2.")).toBeVisible();
});

const names = (page: Page) => page.locator(".picture-words b");
const numbers = (page: Page) => page.locator(".picture-words .picture-number");

test("the app writes the names on the painting: in the book, after a reload and behind a shared link", async ({ page }) => {
  await page.goto("/play?q=" + encodeURIComponent("how does a steam engine work"));
  const picture = page.locator('img[alt^="Generated illustration"]');
  await waitForStableImage(page);
  await expect(names(page)).toHaveText(["Part 1.1", "Part 1.2", "Part 1.3"]);
  await expect(numbers(page).first()).toBeHidden();
  // The mock finder puts the three things side by side. Each line ends on its thing.
  const paper = (await picture.boundingBox())!, dot = (await page.locator(".picture-words circle").nth(1).boundingBox())!;
  expect((dot.x + dot.width / 2 - paper.x) / paper.width).toBeCloseTo(0.5, 1);
  expect((dot.y + dot.height / 2 - paper.y) / paper.height).toBeCloseTo(0.55, 1);
  // A name opens its page. The next page brings its own names.
  const name = (await names(page).nth(2).boundingBox())!;
  await page.mouse.click(name.x + name.width / 2, name.y + name.height / 2);
  await expect(page.getByRole("button", { name: "Part 2.1" })).toBeVisible();
  await expect(names(page)).toHaveText(["Part 2.1", "Part 2.2", "Part 2.3"]);
  await page.reload();
  await expect(names(page)).toHaveText(["Part 2.1", "Part 2.2", "Part 2.3"]);

  await page.goto(`/n/${new URL(page.url()).searchParams.get("node")}`);
  await expect(names(page)).toHaveText(["Part 2.1", "Part 2.2", "Part 2.3"]);
  await expect(page.locator(".word-key")).toBeHidden();
  // In a small window the letters are too small: each thing has a number, and the list below says what it means.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(names(page).first()).toBeHidden();
  expect(await numbers(page).evaluateAll((all) => all.map((number) => getComputedStyle(number, "::before").content))).toEqual(['"1"', '"2"', '"3"']);
  await expect(numbers(page).first()).toBeVisible();
  await expect(page.locator(".word-key li")).toHaveText(["Part 2.1", "Part 2.2", "Part 2.3"]);
});

const titleIsAt = async (page: Page) => (await page.getByRole("heading", { level: 1 }).boundingBox())!.y;

test("on a phone a new page comes up to its title", async ({ browser, baseURL }) => {
  const phone = await browser.newContext({ ...(baseURL ? { baseURL } : {}), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await phone.newPage();
  await page.goto("/play?q=" + encodeURIComponent("how does a steam engine work"));
  await waitForStableImage(page);
  await expect(page.getByRole("button", { name: "← back" })).toBeVisible();
  expect(await titleIsAt(page)).toBeLessThan(80);
  await page.evaluate(() => scrollTo(0, 0)); // to the buttons, which fill half of the screen
  expect(await titleIsAt(page)).toBeGreaterThan(300);
  await page.getByRole("button", { name: "Part 1.1" }).tap();
  await expect(page.getByRole("button", { name: "Part 2.1" })).toBeVisible();
  await expect.poll(() => titleIsAt(page)).toBeLessThan(80);
  await phone.close();
});

test("the reader has the words while the painter works, and the painting takes its place", async ({ page }) => {
  await holdThePainter(page);
  const painting = page.getByText("The picture is being painted");
  await page.goto("/play?q=" + encodeURIComponent("how does a steam engine work"));
  await expect(page.getByText("Mock text of page 1.")).toBeVisible();
  await expect(painting).toBeVisible();
  await expect(page.locator('img[alt^="Generated illustration"]')).toHaveCount(0);
  const place = await titleIsAt(page);
  await waitForStableImage(page);
  await expect(painting).toHaveCount(0);
  // The row with "back" comes in above the page. The page stays where somebody reads it.
  await expect(page.getByRole("button", { name: "← back" })).toBeVisible();
  expect(Math.abs(await titleIsAt(page) - place)).toBeLessThan(2);

  // After a tap, the reader comes closer to the tapped thing until its painting is there.
  await clickAtImageFraction(page, 0.5, 0.5);
  await expect(page.locator(".come-closer")).toBeVisible();
  await expect(painting).toBeVisible();
  await expect(page.locator(".come-closer")).toHaveCount(0);
  await expect(page.getByText("Mock text of page 2.")).toBeVisible();
});

/** The browser itself says which way the paper goes. */
async function turnsOf(page: Page): Promise<string[]> {
  const turns: string[] = [];
  await page.exposeFunction("turned", (way: string) => turns.push(way));
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const way = document.documentElement?.dataset.turn;
      if (way) (window as unknown as { turned: (way: string) => void }).turned(way);
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-turn"] });
  });
  return turns;
}

test("the next question opens the next page of the book", async ({ page }) => {
  await holdThePainter(page);
  const turns = await turnsOf(page);
  await page.goto("/play?q=" + encodeURIComponent("how does a steam engine work"));
  await waitForStableImage(page);
  await expect(page.getByText("step 1 of 1")).toBeVisible();
  turns.length = 0;
  await page.getByPlaceholder("Ask anything, or describe a place…").fill("how does a key open a lock");
  await page.getByPlaceholder("Ask anything, or describe a place…").press("Enter");
  await expect(page.getByText("The picture is being painted")).toBeVisible();
  await expect(page.getByText("step 2 of 2")).toBeVisible(); // it is not painted yet
  await waitForStableImage(page);
  await expect(page.getByText("step 2 of 2")).toBeVisible();
  expect([...new Set(turns)]).toEqual(["next", "ink"]);
});

test("the sheet turns, the way back is open while the next page is made, and a failed page turns back", async ({ page }) => {
  const turns = await turnsOf(page);
  const title = page.getByRole("heading", { level: 1 });
  const words = page.getByRole("list", { name: "Open one of these" }).getByRole("button");
  const painting = page.getByText("The picture is being painted");

  await writeAtTheTap(page);
  await page.goto("/play?q=" + encodeURIComponent("how does a steam engine work"));
  await waitForStableImage(page);
  const first = await title.textContent();
  let fail = () => {};
  await page.route("**/api/generate-page", (route) => {
    const broken = { type: "error", message: "The painter is not at home." };
    fail = () => void route.fulfill({ contentType: "text/event-stream", body: `data: ${JSON.stringify(broken)}\n\n` });
  });

  turns.length = 0;
  await words.first().click();
  await expect(painting).toBeVisible();
  await expect(title).toHaveText("Part 1.1");
  await page.getByRole("button", { name: "← back" }).click();
  await expect(painting).toHaveCount(0);
  await expect(title).toHaveText(first!);
  await expect(words.first()).toBeEnabled();
  expect(turns).toEqual(["next", "back"]);

  await words.first().click();
  await expect(painting).toBeVisible();
  fail();
  // The reader is at the foot of the page, and sees why the sheet turned back.
  await expect(page.getByText("The painter is not at home.")).toBeInViewport();
  await expect(page.getByRole("button", { name: /Try again/ })).toBeInViewport();
  await expect(painting).toHaveCount(0);
  await expect(title).toHaveText(first!);
  await expect(words.first()).toBeEnabled();
  expect(turns).toEqual(["next", "back", "next", "back"]);

  // A page that cannot be saved stays open, and says so. There is nothing to try again.
  await page.unroute("**/api/generate-page");
  await page.route("**/api/nodes", (route) => route.fulfill({ status: 503, json: { error: "The store is closed." } }));
  await words.first().click();
  await expect(page.getByText("This page is not saved.")).toBeInViewport();
  await expect(page.getByText("Mock text of page 2.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Try again/ })).toHaveCount(0);
});
