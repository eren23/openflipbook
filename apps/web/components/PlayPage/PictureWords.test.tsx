import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import type { LessonSpot } from "@openflipbook/config";

import { PictureWords, WordKey } from "./PictureWords";

const spots: LessonSpot[] = [
  { label: "Boiler", word: [0.1, 0.1, 0.3, 0.2], thing: [0.2, 0.4, 0.6, 0.9], point: [0.25, 0.5] },
  { label: "Old word", word: [0.7, 0.1, 0.9, 0.2], thing: [0.7, 0.4, 0.9, 0.9] },
  { label: "Night <sky>", word: [0.5, 0.8, 0.7, 0.9], thing: [0.7, 0.4, 0.9, 0.9], point: [0.8, 0.6], light: true },
];

it("writes the names on the painting, each with a line from its nearest edge to the thing", () => {
  const { container } = render(<PictureWords spots={spots} />);
  const names = [...container.querySelectorAll("b")];
  expect(names.map((name) => [name.textContent, name.dataset.light])).toEqual([["Boiler", undefined], ["Night <sky>", "true"]]);
  expect(names[0]!.style.cssText).toMatch(/left: 10%.*top: 10%.*width: 20%.*height: 10%/);
  const line = (i: number) => ["x1", "y1", "x2", "y2"].map((end) => Number(container.querySelectorAll("g")[i]!.querySelector("line")!.getAttribute(end)));
  expect(line(0)).toEqual([400, 180, 400, 450]); // straight down
  expect(line(1)).toEqual([1120, 720, 1280, 540]); // from its upper right corner
  // The same words stand below the picture.
  expect(container.firstElementChild!.getAttribute("aria-hidden")).toBe("true");
});

it("has a number for each thing, and says what it means", () => {
  const { container } = render(<><PictureWords spots={spots} /><WordKey spots={spots} /></>);
  const [first, second] = container.querySelectorAll<HTMLElement>(".picture-words .picture-number");
  expect([first!.dataset.n, first!.style.left, second!.dataset.n, second!.style.top]).toEqual(["1", "25%", "2", "60%"]);
  expect([...container.querySelectorAll("li")].map((row) => [row.querySelector("i")!.dataset.n, row.textContent])).toEqual([["1", "Boiler"], ["2", "Night <sky>"]]);
});

it("leaves an older picture alone: the painter has written the names on it", () => {
  const { container, rerender } = render(<><PictureWords spots={[spots[1]!]} /><WordKey spots={[spots[1]!]} /></>);
  expect(container.innerHTML).toBe("");
  rerender(<><PictureWords spots={undefined} /><WordKey spots={undefined} /></>);
  expect(container.innerHTML).toBe("");
});
