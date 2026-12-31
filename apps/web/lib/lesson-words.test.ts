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

it("takes the small thing in a big one, and asks when its page is not there", () => {
  expect(at(0.3, 0.7, ["Boiler", "Fire box"])).toBe("Fire box");
  expect(at(0.3, 0.7, ["Boiler"])).toBeUndefined();
});

it("takes the thing that the reader aims at when two boxes lie over each other", () => {
  // The cables hang over the wheel. Their box is a little smaller, and it holds the middle of the wheel.
  const lift: Lesson = { ...lesson, spots: [
    { label: "Wheel", word: [0.738, 0.107, 0.95, 0.193], thing: [0.403, 0.049, 0.655, 0.378] },
    { label: "Cables", word: [0.753, 0.347, 0.908, 0.428], thing: [0.392, 0.187, 0.597, 0.559] },
  ] };
  const tap = (x_pct: number, y_pct: number) => wordAt(lift, { x_pct, y_pct }, () => true);
  expect(tap(0.529, 0.2135)).toBe("Wheel");
  expect(tap(0.4945, 0.373)).toBe("Cables");
});

it("opens the page that is there when two words name the same place", () => {
  // The volcano: "Central pipe" and "Rising magma" have nearly the same box. Only the second one was painted ahead.
  const volcano: Lesson = { ...lesson, spots: [
    { label: "Rising magma", word: [0.59, 0.64, 0.79, 0.71], thing: [0.46, 0.298, 0.542, 0.828] },
    { label: "Central pipe", word: [0.28, 0.49, 0.46, 0.56], thing: [0.463, 0.295, 0.531, 0.799] },
  ] };
  const tap = (...ready: string[]) => wordAt(volcano, { x_pct: 0.5, y_pct: 0.6 }, (word) => ready.includes(word));
  expect(tap("Rising magma")).toBe("Rising magma");
  expect(tap("Rising magma", "Central pipe")).toBe("Central pipe");
  expect(tap()).toBeUndefined();
});

it("knows the end of a name's line, as well as the name", () => {
  const named: Lesson = { ...lesson, spots: lesson.spots!.map((spot, i) => ({ ...spot, point: [0.3 + i * 0.04, 0.7] })) };
  const tap = (x_pct: number, y_pct: number) => wordAt(named, { x_pct, y_pct }, () => false);
  expect(tap(0.29, 0.69)).toBe("Boiler");
  expect(tap(0.325, 0.7)).toBe("Fire box"); // two ends side by side: the nearer one
  expect(tap(0.3, 0.8)).toBeUndefined();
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
