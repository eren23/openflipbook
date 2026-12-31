import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { holdPaper, turnPage } from "./turn-page";

const root = document.documentElement;

/** A browser that can turn pages. It asks for the change a little later, as the real one does. */
function modernBrowser() {
  const turns: { mark: string | undefined; end: () => void }[] = [];
  const start = vi.fn((change: () => void) => {
    const mark = root.dataset.turn;
    let end = () => {};
    const finished = new Promise<void>((done) => { end = done; });
    turns.push({ mark, end });
    return { finished, ready: Promise.reject(new Error("skipped")), updateCallbackDone: Promise.resolve().then(change) };
  });
  Object.assign(document, { startViewTransition: start });
  return { turns, start };
}

beforeEach(() => { vi.spyOn(window, "matchMedia").mockReturnValue({ matches: false } as MediaQueryList); });
afterEach(() => {
  delete (document as { startViewTransition?: unknown }).startViewTransition;
  delete root.dataset.turn;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("changes at once in a browser that cannot turn pages", async () => {
  const change = vi.fn();
  const turned = turnPage("next", change);
  expect(change).toHaveBeenCalledTimes(1);
  await turned;
  expect(root.dataset.turn).toBeUndefined();
});

it("changes at once for a reader who wants no motion", () => {
  const { start } = modernBrowser();
  vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
  const change = vi.fn();
  void turnPage("back", change);
  expect(change).toHaveBeenCalledTimes(1);
  expect(start).not.toHaveBeenCalled();
});

it("tells the styles which way the paper goes, and takes the mark away at the end", async () => {
  const { turns } = modernBrowser();
  const change = vi.fn();
  const changed = turnPage("back", change);
  expect(turns[0]!.mark).toBe("back");
  expect(change).not.toHaveBeenCalled();
  await changed;
  expect(change).toHaveBeenCalledTimes(1);
  expect(root.dataset.turn).toBe("back"); // the paper still moves
  turns[0]!.end();
  await vi.waitFor(() => expect(root.dataset.turn).toBeUndefined());
});

const aMoment = () => new Promise((done) => { setTimeout(done, 5); });

it("keeps the mark of the newer turn when an older one ends", async () => {
  const { turns } = modernBrowser();
  void turnPage("next", vi.fn());
  void turnPage("back", vi.fn());
  turns[0]!.end();
  await aMoment();
  expect(root.dataset.turn).toBe("back");
  turns[1]!.end();
  await aMoment();
});

it("brings words onto the sheet only when no paper moves", async () => {
  const { turns, start } = modernBrowser();
  const words = vi.fn();
  void turnPage("next", vi.fn());
  void turnPage("ink", words);
  void turnPage("back", vi.fn()); // the reader changes their mind
  turns[0]!.end();
  await aMoment();
  expect(start).toHaveBeenCalledTimes(2);
  expect(words).not.toHaveBeenCalled();
  turns[1]!.end();
  await aMoment();
  expect(turns[2]!.mark).toBe("ink");
  expect(words).toHaveBeenCalledTimes(1);
  turns[2]!.end();
  await aMoment();
});

it("shows the top of the new page when the reader was at its foot, and stays where words appear", () => {
  const sheet = document.createElement("article");
  sheet.className = "book-sheet";
  document.body.append(sheet);
  sheet.scrollIntoView = vi.fn();
  const top = vi.spyOn(sheet, "getBoundingClientRect").mockReturnValue({ top: -400 } as DOMRect);
  void turnPage("ink", vi.fn());
  expect(sheet.scrollIntoView).not.toHaveBeenCalled();
  void turnPage("next", vi.fn());
  expect(sheet.scrollIntoView).toHaveBeenCalledTimes(1);
  top.mockReturnValue({ top: 200 } as DOMRect);
  void turnPage("back", vi.fn());
  expect(sheet.scrollIntoView).toHaveBeenCalledTimes(1);
});

it("brings a page that opens up to its title when buttons fill the screen above it", () => {
  const sheet = document.createElement("article");
  sheet.className = "book-sheet";
  document.body.append(sheet);
  sheet.scrollIntoView = vi.fn();
  const top = vi.spyOn(sheet, "getBoundingClientRect").mockReturnValue({ top: innerHeight * 0.45 } as DOMRect);
  void turnPage("back", vi.fn()); // the reader uses these buttons
  expect(sheet.scrollIntoView).not.toHaveBeenCalled();
  void turnPage("next", vi.fn(), true);
  void turnPage("ink", vi.fn(), true);
  expect(sheet.scrollIntoView).toHaveBeenCalledTimes(2);
  top.mockReturnValue({ top: innerHeight * 0.2 } as DOMRect); // a large window
  void turnPage("next", vi.fn(), true);
  expect(sheet.scrollIntoView).toHaveBeenCalledTimes(2);
  vi.stubGlobal("innerWidth", 390); // on a phone each line counts
  void turnPage("next", vi.fn(), true);
  expect(sheet.scrollIntoView).toHaveBeenCalledTimes(3);
});

it("holds the paper in its place when a row of buttons comes in above it", () => {
  const sheet = document.createElement("article");
  sheet.className = "book-sheet";
  const row = vi.spyOn(sheet, "getBoundingClientRect").mockReturnValue({ top: 124 } as DOMRect);
  const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
  const saved = () => { row.mockReturnValue({ top: 166 } as DOMRect); };
  holdPaper(saved); // no page is open yet
  expect(scroll).not.toHaveBeenCalled();
  document.body.append(sheet);
  row.mockReturnValue({ top: 124 } as DOMRect);
  holdPaper(saved);
  expect(scroll).toHaveBeenLastCalledWith(0, 42);
  row.mockReturnValue({ top: 124 } as DOMRect);
  void turnPage("ink", saved); // the painting comes
  expect(scroll).toHaveBeenCalledTimes(2);
  row.mockReturnValue({ top: 124 } as DOMRect);
  void turnPage("next", saved); // another sheet
  expect(scroll).toHaveBeenCalledTimes(2);
});
