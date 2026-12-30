import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { BookPage } from "./BookPage";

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
