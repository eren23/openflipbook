import { expect, test, type Page } from "@playwright/test";

import { waitForStableImage } from "./helpers";

function orders(page: Page): { mode: string; query?: string; image_tier?: string; prefetched_subject?: string }[] {
  const sent: ReturnType<typeof orders> = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith("/api/generate-page")) sent.push(req.postDataJSON());
  });
  return sent;
}

test("a finished page opens with nothing ordered, the tools wait behind Settings, and the book goes on", async ({ page }) => {
  const sent = orders(page);
  const title = page.getByRole("heading", { level: 1 });
  await page.goto("/");
  await expect(title).toHaveText("What do you want to know?");
  const finished = page.getByRole("list", { name: "Finished pages" }).getByRole("link");
  await expect(finished).toHaveCount(6);
  await finished.filter({ hasText: "How does a steam engine work?" }).click();
  await expect(title).toHaveText("How a Steam Engine Works");
  await waitForStableImage(page);

  const wander = page.getByRole("button", { name: "Wander" });
  const settings = page.getByRole("button", { name: /Settings/ });
  await expect(wander).toHaveCount(0);
  await settings.click();
  await expect(wander).toBeVisible();
  // The address holds the saved page now, and Settings stay open until the reader closes them.
  await page.reload();
  await expect(wander).toBeVisible();
  await settings.click();
  await expect(wander).toHaveCount(0);
  expect(sent).toEqual([]);

  // The mock planner counts the pages that it got: the finished page is page 1 of this book.
  await page.getByRole("button", { name: "Piston", exact: true }).click();
  await expect(page.getByText("Mock text of page 2.")).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ mode: "tap", prefetched_subject: "Piston" });
});

test("a question from the start page goes to the painter that the reader chose", async ({ page }) => {
  const sent = orders(page);
  await page.addInitScript(() => localStorage.setItem("openflipbook.tier", "fast"));
  await page.goto("/");
  await page.locator('textarea[name="q"]').fill("how does a steam engine work");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Mock text of page 1.")).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ mode: "query", query: "how does a steam engine work", image_tier: "fast" });
});
