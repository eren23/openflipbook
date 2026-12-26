import { expect, test, type Page } from "@playwright/test";
import { waitForStableImage } from "./helpers";

test.skip(process.env.E2E_CREATE !== "1", "Needs a mocked test stack that was built with NEXT_PUBLIC_CREATE_STUDIO=1.");
// The 3D scene needs WebGL 2. Chromium uses its software renderer on a machine without a graphics card.
test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader"] } });

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const title = (page: Page, name: string) => expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();

test("keeps a generated page on screen until a person decides, then opens it in Play", async ({ page }) => {
  let requests = 0;
  page.on("request", (r) => { if (r.url().includes("/api/generate-page")) requests++; });
  await page.goto("/");
  await page.getByLabel("Describe an idea").fill("How does a tide mill work?");
  await page.getByRole("button", { name: "Review idea" }).click();
  await expect(page.getByText(/One attempt · Estimated \$0\.\d\d/)).toBeVisible();
  await button(page, "Generate a page").click();
  const result = page.getByRole("dialog", { name: "Keep this page?" });
  await expect(result).toBeVisible();
  // Chromium closes a dialog on the second Escape, even if the page prevents the first.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(result.getByRole("img")).toBeVisible();
  await button(page, "Keep in My Worlds").click();
  await expect(result).toBeHidden();
  await button(page, "Open in editor").click();
  await page.getByRole("link", { name: /Explore in Play/ }).click();
  await waitForStableImage(page);
  expect(requests).toBe(1);
});

test("films the glasshouse on a phone and keeps the project after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/create");
  await title(page, "Port of Tides");
  await button(page, "Enter glasshouse").click();
  await expect(page.locator(".fb-camera[data-ready=true]")).toBeVisible();
  await button(page, "Move forward").click();
  await button(page, "Snapshot").click();
  await title(page, "Glasshouse");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByText(/^Saved on this device(?: and server)?$/)).toBeVisible();
  await page.reload();
  await title(page, "Port of Tides");
  await button(page, "Projects").click();
  await page.getByRole("button", { name: /^Port of Tides\s*2 pages/ }).click();
  await title(page, "Glasshouse");
});
