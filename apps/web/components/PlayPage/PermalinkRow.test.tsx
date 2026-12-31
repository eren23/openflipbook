import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import type { Page } from "@/lib/session-pages";

import { PermalinkRow } from "./PermalinkRow";

const page: Page = { nodeId: "n1", sessionId: "s", query: "harbor", title: "Harbor", imageDataUrl: null };

it("shows the address of the page and copies it", () => {
  const copy = vi.fn(async () => {});
  render(<PermalinkRow page={page} copyPermalink={copy} shareNote={null} />);
  expect(screen.getByText("/n/n1")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "🔗 Share" }));
  expect(copy).toHaveBeenCalledWith("n1");
  expect(screen.queryByRole("status")).toBeNull();
});

it("says what happened to the copy", () => {
  render(<PermalinkRow page={page} copyPermalink={vi.fn()} shareNote="Link copied" />);
  expect(screen.getByRole("status").textContent).toBe("Link copied");
});

it("shows nothing for a page that is not saved", () => {
  const { container } = render(<PermalinkRow page={{ ...page, nodeId: null }} copyPermalink={vi.fn()} shareNote="x" />);
  expect(container.innerHTML).toBe("");
});

it("calls a page that explains a book, and a place a world", () => {
  const share = () => screen.getByRole("button", { name: "🔗 Share" }).title;
  const { rerender } = render(<PermalinkRow page={page} copyPermalink={vi.fn()} shareNote={null} />);
  expect(share()).toContain("explore this world");
  rerender(<PermalinkRow page={{ ...page, lesson: { text: "Fire.", labels: [], style: "Ink" } }} copyPermalink={vi.fn()} shareNote={null} />);
  expect(share()).toContain("read this book");
});
