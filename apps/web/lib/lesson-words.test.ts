import { expect, it } from "vitest";
import type { Lesson } from "@openflipbook/config";
import type { Page } from "@/lib/session-pages";
import { wordAt, wordPage } from "./lesson-words";

const lesson: Lesson = {
  text: "Fire heats the water.", labels: ["Boiler", "Fire box"], style: "Ink",
  spots: [
    { label: "Boiler", word: [0.1, 0.05, 0.3, 0.1], thing: [0.1, 0.2, 0.6, 0.9] },
    { label: "Fire box", word: [0.4, 0.05, 0.6, 0.1], thing: [0.2, 0.6, 0.4, 0.8] },
  ],
};
const at = (x_pct: number, y_pct: number, ready: string[] = []) => wordAt(lesson, { x_pct, y_pct }, (word) => ready.includes(word));

it("knows a printed word always, and its thing only when the page of the word is there", () => {
  expect(at(0.2, 0.07)).toBe("Boiler");
  expect(at(0.5, 0.4)).toBeUndefined();
  expect(at(0.5, 0.4, ["Boiler"])).toBe("Boiler");
  expect(at(0.9, 0.9, ["Boiler", "Fire box"])).toBeUndefined();
});

it("takes the smallest thing at the spot, and asks when its page is not there", () => {
  expect(at(0.3, 0.7, ["Boiler", "Fire box"])).toBe("Fire box");
  expect(at(0.3, 0.7, ["Boiler"])).toBeUndefined();
});

it("knows nothing on a page where nobody has looked", () => {
  const { spots: _none, ...unseen } = lesson;
  expect(wordAt(unseen, { x_pct: 0.2, y_pct: 0.07 }, () => true)).toBeUndefined();
});

it("finds the page that a word opened, the newest one", () => {
  const page = (nodeId: string | null, parentId: string, word?: string) => ({ nodeId, parentId, lesson: { ...lesson, word } }) as Page;
  const pages = [page("a", "root", "Boiler"), page("b", "other", "Boiler"), page("c", "root"), page("d", "root", "Boiler"), page(null, "root", "Boiler")];
  expect(wordPage(pages, "root", "Boiler")?.nodeId).toBe("d");
  expect(wordPage(pages, "root", "Fire box")).toBeUndefined();
  expect(wordPage(pages, null, "Boiler")).toBeUndefined();
});
