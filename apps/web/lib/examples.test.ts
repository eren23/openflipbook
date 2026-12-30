import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

import { EXAMPLES, examplePicture, exampleTile } from "./examples";
import { STYLE_PRESETS, stylePicture } from "./styles";

const file = (address: string) => resolve(__dirname, "../public" + address);

it("has six finished pages with words and small files", () => {
  expect(EXAMPLES).toHaveLength(6);
  for (const page of EXAMPLES) {
    expect(page.title.length, page.id).toBeGreaterThan(5);
    expect(page.lesson.text.length, page.id).toBeGreaterThan(80);
    expect(page.lesson.style.length, page.id).toBeGreaterThan(20);
    expect(page.lesson.labels.length, page.id).toBeGreaterThanOrEqual(3);
    // The next page is drawn from this plan, so the plan has the words of the page.
    for (const label of page.lesson.drawing ? page.lesson.labels : []) expect(page.lesson.drawing, page.id).toContain(label);
    expect(statSync(file(examplePicture(page))).size, page.id).toBeLessThan(400_000);
    expect(statSync(file(exampleTile(page))).size, page.id).toBeLessThan(60_000);
  }
});

it("has a real picture for each style", () => {
  for (const style of STYLE_PRESETS) expect(existsSync(file(stylePicture(style))), style.id).toBe(true);
});
