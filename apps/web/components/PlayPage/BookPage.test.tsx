import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { BookPage, EmptyPicture } from "./BookPage";

const lesson = { text: "Fire turns water into steam.", labels: ["Boiler", "Piston"], style: "Ink" };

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

it("draws the plan of the page while the picture is painted: lines, areas and the words of the labels", () => {
  const { container, rerender } = render(<EmptyPicture strokes={[]} />);
  expect(container.querySelector("svg")).toBeNull();
  rerender(<EmptyPicture strokes={[
    { d: "M0 0L9 0L9 9Z", color: "#222222", width: 4, fill: "#ffcc00" },
    { d: "M0 0L9 9", color: "#cc3300", width: 6, dash: true, after: 90 },
    { words: "Boiler <b>", x: 300, y: 200, after: 180 },
  ]} />);
  const [area, line] = container.querySelectorAll("path");
  expect([area!.getAttribute("fill"), area!.getAttribute("stroke")]).toEqual(["#ffcc00", "#222222"]);
  expect(line!.getAttribute("fill")).toBe("none");
  expect(container.querySelector("text")!.textContent).toBe("Boiler <b>");
  // Lines that come together are drawn one after the other.
  expect([area!, line!, container.querySelector("text")!].map((el) => (el as SVGElement).style.animationDelay)).toEqual(["", "90ms", "180ms"]);
  expect(screen.getByRole("status").textContent).toContain("The picture is being painted");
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
