import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

test.skip(process.env.E2E_CITY !== "1", "Needs a test stack that was built with NEXT_PUBLIC_CITY_EXPLORER=1.");

async function assertView(page: Page, title: string) {
  await expect(page.locator(".city-panel h2")).toHaveText(title);
  await expect.poll(() => page.locator(".city-image img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
}

test.beforeEach(async ({ baseURL, page }) => {
  expect(new URL(baseURL!).hostname).toMatch(/^(localhost|127\.0\.0\.1)$/);
  await page.route(/\/api\/(generate-page|resolve-click|.*\/extract|.*\/precompute)/, route => route.abort());
});

for (const width of [1360, 390]) {
  test("opens the starter city at " + width + "px and resumes it without generation", async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const paid: string[] = [];
    page.on("request", r => { if (/generate-page|resolve-click|\/extract|\/precompute/.test(r.url())) paid.push(r.url()); });
    await page.goto("/");
    await page.getByRole("button", { name: "Explore Meridian" }).click();
    await assertView(page, "Meridian");
    await expect(page.locator(".city-list button")).toHaveCount(9);
    await page.getByRole("button", { name: "Hide pins" }).click();
    await expect(page.locator(".city-pin")).toHaveCount(0);
    await page.getByRole("button", { name: "Show pins" }).click();
    await page.getByRole("button", { name: "Locate Blue Clock Tower" }).click();
    await expect(page.getByRole("region", { name: "Selected place" })).toContainText("Blue pyramid spire");
    const position = await page.locator(".city-image").getAttribute("style");
    const address = page.url();
    await page.reload();
    await assertView(page, "Meridian");
    await expect(page.locator(".city-image")).toHaveAttribute("style", position!);
    await page.getByRole("link", { name: "My Worlds" }).click();
    await page.getByRole("link", { name: "Resume Meridian" }).click();
    await assertView(page, "Meridian");
    expect(page.url()).toBe(address);
    await expect(page.locator(".city-image")).toHaveAttribute("style", position!);
    expect(paid).toEqual([]);
  });
}

test("marks the harbor lighthouse, generates once with a mock and reopens it after reload", async ({ page }) => {
  const img = await readFile("../modal-backend/tests/click_bench/fixtures/images/real/harbor_aethelgard.jpg");
  const url = "data:image/jpeg;base64," + img.toString("base64");
  const sid = "harbor_" + randomUUID();
  const saved = await page.request.post("/api/nodes", { data: {
    session_id: sid, page_title: "Aethelgard", query: "Harbor", image_data_url: url, image_model: "fixture",
    prompt_author_model: "fixture", scene_view: { level: "map", observer: null, map_crop: null, node_id: "" },
  } });
  expect(saved.ok()).toBe(true);
  const { id } = await saved.json();
  let requests = 0;
  await page.route("**/api/generate-page", async route => {
    requests++;
    const req = route.request().postDataJSON();
    expect(req).toMatchObject({ strict_world: true, session_id: sid, current_node_id: id, arrival_intent: "exterior", max_attempts: 1 });
    expect(req.target_geo_id).toMatch(/^geo_/);
    const final = {
      type: "final", session_id: sid, page_title: "Lighthouse test", image_model: "fixture",
      prompt_author_model: "fixture", final_prompt: "test", image_data_url: url,
      scene_view: { node_id: id, focus_id: req.target_geo_id, level: "eye", observer: null, map_crop: null },
      view_verdict: { accepted: true, attempts: 1, same_place: 9, medium: 9, conformance: 9, detail: 9,
        arrival: { status: "pass", checks: { exterior: "pass", scene_not_map: "pass", single_target: "pass", near_target: "pass" } } },
    };
    await route.fulfill({ contentType: "text/event-stream", body: "data: " + JSON.stringify(final) + "\n\n" });
  });
  // The mocked stack runs without strict world identity. The generation in this test is a fixture.
  await page.route("**/api/creator/worlds/*/explore", async route => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), canGenerate: true } });
  });
  await page.goto("/explore/" + sid + "?node=" + id);
  await assertView(page, "Aethelgard");
  await page.getByRole("button", { name: "Mark a place" }).click();
  const r = (await page.locator(".city-image img").boundingBox())!;
  await page.mouse.move(r.x + .1 * r.width, r.y + .22 * r.height);
  await page.mouse.down();
  await page.mouse.move(r.x + .18 * r.width, r.y + .4 * r.height, { steps: 4 });
  await page.mouse.up();
  await page.getByLabel("Place name").fill("Lighthouse");
  await page.getByRole("button", { name: "Save landmark" }).click();
  await page.getByRole("button", { name: /Create street view/ }).click();
  await assertView(page, "Lighthouse test");
  await page.reload();
  await assertView(page, "Lighthouse test");
  await page.getByRole("button", { name: "Back to parent" }).click();
  await page.getByRole("button", { name: /Open street view/ }).click();
  await assertView(page, "Lighthouse test");
  expect(requests).toBe(1);
});
