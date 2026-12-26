import { expect, test } from "@playwright/test";

test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

test("walks through the demo on desktop and a phone without an image request", async ({ page }) => {
  const calls: string[] = [];
  page.on("request", r => {
    if (r.method() === "POST" && /\/(generate-page|paint|paint-plates)$/.test(r.url())) calls.push(r.url());
  });
  await page.goto("/walk/demo");
  await page.getByText(/Click anywhere or press any key to start/).click();
  await page.keyboard.press("v");
  await expect(page.getByRole("button", { name: /Drop to/ })).toBeVisible();
  await page.getByRole("button", { name: /High Watch Spire/ }).click();
  await page.getByText("Rain: OFF").click();
  await page.getByLabel("Time of day").selectOption("night");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("navigation", { name: "Move" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  expect(calls).toEqual([]);
});
