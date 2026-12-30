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

it("has no words to tap while the next page is made", () => {
  render(<BookPage title="Steam Engines" lesson={lesson} number={1} busy onWord={vi.fn()}><i /></BookPage>);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Boiler" }).disabled).toBe(true);
});

it("leaves the picture alone when the page is a place", () => {
  render(<BookPage title="Harbor Town" lesson={null} number={1} onWord={vi.fn()}><i>picture</i></BookPage>);
  expect(screen.getByText("picture")).toBeTruthy();
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});
