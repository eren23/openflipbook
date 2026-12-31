import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Lesson } from "@openflipbook/config";

import { BookPage, EmptyPicture } from "./BookPage";

const lesson: Lesson = { text: "Fire turns water into steam.", labels: ["Boiler", "Piston"], style: "Ink" };

it("shows title, text and page number, and each word opens the next page", () => {
  const onWord = vi.fn();
  render(<BookPage title="Steam Engines" lesson={lesson} number={3} onWord={onWord}><i>picture</i></BookPage>);
  expect(screen.getByRole("heading", { name: "Steam Engines" })).toBeTruthy();
  expect(screen.getByText(lesson.text)).toBeTruthy();
  expect(screen.getByText("3")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Piston" }));
  expect(onWord).toHaveBeenCalledWith("Piston");
});

it("shows which words have their page already", () => {
  render(<BookPage title="Steam Engines" lesson={lesson} number={1} isReady={(word) => word === "Piston"} onWord={vi.fn()}><i /></BookPage>);
  expect(screen.getByRole("button", { name: "Piston" }).title).toBe("This page is ready");
  expect(screen.getByRole("button", { name: "Boiler" }).title).toBe("");
});

it("shows which pages are painted now, until they are ready", () => {
  render(<BookPage title="Steam Engines" lesson={lesson} number={1} isReady={(word) => word === "Piston"} isPainting={() => true} onWord={vi.fn()}><i /></BookPage>);
  expect(screen.getByRole("button", { name: "Piston" }).title).toBe("This page is ready");
  expect(screen.getByRole("button", { name: "Boiler" }).title).toBe("This page is being painted");
});

it("says on the first page how to go on", () => {
  const page = (number: number) => <BookPage title="Steam Engines" lesson={lesson} number={number} hint="Tap anywhere on the image to explore." onWord={vi.fn()}><i /></BookPage>;
  const { rerender } = render(page(1));
  expect(screen.getByText("Tap anywhere on the image to explore.")).toBeTruthy();
  rerender(page(2));
  expect(screen.queryByText("Tap anywhere on the image to explore.")).toBeNull();
});

it("has no words to tap while the next page is made", () => {
  render(<BookPage title="Steam Engines" lesson={lesson} number={1} busy onWord={vi.fn()}><i /></BookPage>);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Boiler" }).disabled).toBe(true);
});

it("turns with a finger: to the right is back, to the left is on", () => {
  const onBack = vi.fn(), onForward = vi.fn();
  const { container } = render(<BookPage title="Steam Engines" lesson={lesson} number={2} onWord={vi.fn()} onBack={onBack} onForward={onForward}><i>picture</i></BookPage>);
  const sheet = container.querySelector("article")!;
  const swipe = (dx: number, dy: number) => {
    fireEvent.touchStart(sheet, { touches: [{ clientX: 200, clientY: 200 }] });
    fireEvent.touchEnd(sheet, { changedTouches: [{ clientX: 200 + dx, clientY: 200 + dy }] });
  };
  swipe(90, 10);
  expect([onBack.mock.calls.length, onForward.mock.calls.length]).toEqual([1, 0]);
  swipe(-90, 10);
  expect([onBack.mock.calls.length, onForward.mock.calls.length]).toEqual([1, 1]);
  swipe(20, 0); // a tap that moved a little
  swipe(90, 80); // the reader scrolls
  fireEvent.touchStart(sheet, { touches: [{ clientX: 200, clientY: 200 }, { clientX: 300, clientY: 200 }] }); // two fingers zoom
  fireEvent.touchEnd(sheet, { changedTouches: [{ clientX: 320, clientY: 200 }] });
  expect([onBack.mock.calls.length, onForward.mock.calls.length]).toEqual([1, 1]);
});

it("leaves the picture alone when the page is a place", () => {
  render(<BookPage title="Harbor Town" lesson={null} number={1} onWord={vi.fn()}><i>picture</i></BookPage>);
  expect(screen.getByText("picture")).toBeTruthy();
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("comes closer to the tapped thing while the picture is painted", () => {
  const { container, rerender } = render(<EmptyPicture near={null} />);
  const last = () => container.querySelector("img");
  expect(last()).toBeNull();
  expect(screen.getByRole("status").textContent).toContain("The picture is being painted");
  const move = (box: [number, number, number, number]) => {
    rerender(<EmptyPicture near={{ image: "last.jpg", box }} />);
    return last()!.style.getPropertyValue("--near");
  };
  expect(move([0.4, 0.3, 0.6, 0.7])).toBe("translate(-37.5%, -37.5%) scale(1.75)"); // the middle of the thing is the middle of the sheet
  expect(last()!.getAttribute("src")).toBe("last.jpg");
  expect(last()!.alt).toBe(""); // the words below say what comes
  expect(move([0, 0.9, 0.1, 1])).toBe("translate(0%, -250%) scale(3.5)"); // a corner: the sheet stays full
  expect(move([0, 0, 1, 1])).toBe("translate(-25%, -25%) scale(1.5)");
});

it("gives each name on the picture its number, for a small window", () => {
  const spots: Lesson["spots"] = [{ label: "Piston", word: [0, 0, 0.2, 0.1], thing: [0.4, 0.4, 0.6, 0.6], point: [0.5, 0.5] }];
  render(<BookPage title="Steam Engines" lesson={{ ...lesson, spots }} number={1} onWord={vi.fn()}><i /></BookPage>);
  expect(screen.getAllByRole("button").map((word) => [word.querySelector("i")?.dataset.n, word.textContent])).toEqual([[undefined, "Boiler"], ["1", "Piston"]]);
});

it("goes on from the new page for a reader with a keyboard", () => {
  render(<BookPage title="Steam Engines" lesson={lesson} number={1} onWord={vi.fn()}><i /></BookPage>);
  const word = screen.getByRole("button", { name: "Piston" }), title = screen.getByRole("heading", { name: "Steam Engines" });
  word.focus();
  fireEvent.click(word, { detail: 1 }); // a mouse or a finger
  expect(document.activeElement).toBe(word);
  fireEvent.click(word, { detail: 0 }); // Enter
  expect(document.activeElement).toBe(title);
});
