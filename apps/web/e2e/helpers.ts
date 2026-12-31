import { type Page, expect } from "@playwright/test";

/**
 * Wait until the rendered illustration's `src` has been stable for `stableMs`.
 * The progressive-draft pipeline updates `src` mid-stream (draft → final), so
 * we can't assert on a single mount — we wait for the final stable frame.
 */
export async function waitForStableImage(
  page: Page,
  { timeoutMs = 180_000, stableMs = 2000 }: { timeoutMs?: number; stableMs?: number } = {},
): Promise<string> {
  const img = page.locator('img[alt^="Generated illustration"]');
  await img.waitFor({ state: "visible", timeout: timeoutMs });
  let last = "";
  let stableSince = 0;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const src = (await img.getAttribute("src")) ?? "";
    if (src && src === last) {
      if (Date.now() - stableSince >= stableMs) return src;
    } else {
      last = src;
      stableSince = Date.now();
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`image src never stabilised within ${timeoutMs}ms`);
}

/** The painter takes its time: the last event of each order comes a second later. So a test can see the page before its picture. */
export async function holdThePainter(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const real = window.fetch;
    window.fetch = async (...args) => {
      const answer = await real(...args);
      if (!String(args[0]).endsWith("/api/generate-page") || !answer.body) return answer;
      const slow = new TransformStream<Uint8Array, Uint8Array>({
        async transform(chunk, out) {
          const text = new TextDecoder("latin1").decode(chunk);
          const last = /data: \{"type": ?"final"/.exec(text)?.index;
          if (last !== undefined) {
            out.enqueue(chunk.slice(0, last));
            await new Promise((done) => setTimeout(done, 1000));
          }
          out.enqueue(chunk.slice(last ?? 0));
        },
      });
      return new Response(answer.body.pipeThrough(slow), { status: answer.status, headers: answer.headers });
    };
  });
}

export async function clickAtImageFraction(
  page: Page,
  xFrac: number,
  yFrac: number,
  button: "left" | "right" = "left",
): Promise<void> {
  const img = page.locator('img[alt^="Generated illustration"]').first();
  const box = await img.boundingBox();
  expect(box, "image must have a bounding box before clicking").not.toBeNull();
  await page.mouse.click(box!.x + box!.width * xFrac, box!.y + box!.height * yFrac, { button });
}

/** Switches "plan ahead" off: no page is written before somebody opens it, and each tap has its own writer. */
export const writeAtTheTap = (page: Page) =>
  page.addInitScript(() => window.localStorage.setItem("openflipbook.plan-ahead", "off"));
