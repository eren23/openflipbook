import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import { STYLE_PRESETS } from "@/lib/styles";

import { StartScreen } from "./StartScreen";

function props(change: Partial<ComponentProps<typeof StartScreen>> = {}): ComponentProps<typeof StartScreen> {
  return {
    phase: "idle", history: { items: [] }, styleAnchor: null, styleGalleryDismissed: false, setFromPreset: vi.fn(),
    dismissStyleGallery: vi.fn(), statusMsg: null, fileInputRef: { current: null }, ...change,
  };
}

beforeEach(() => vi.clearAllMocks());

it("offers the styles to a new reader, who picks one or skips", () => {
  const p = props();
  render(<StartScreen {...p} />);
  const first = STYLE_PRESETS[0]!;
  fireEvent.click(screen.getByRole("button", { name: first.name }));
  expect(p.setFromPreset).toHaveBeenCalledWith(first.id);
  fireEvent.click(screen.getByRole("button", { name: /Skip/ }));
  expect(p.dismissStyleGallery).toHaveBeenCalledTimes(2);
});

it("shows the finished pages and the upload once the styles are done with", () => {
  const input = document.createElement("input");
  const click = vi.spyOn(input, "click").mockImplementation(() => {});
  render(<StartScreen {...props({ styleGalleryDismissed: true, fileInputRef: { current: input } })} />);
  expect(screen.getByRole("list", { name: "Finished pages" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "upload an image" }));
  expect(click).toHaveBeenCalledTimes(1);
});

it("says that the first page is made", () => {
  const { rerender } = render(<StartScreen {...props({ phase: "generating" })} />);
  expect(screen.getByText("Generating first page...")).toBeTruthy();
  rerender(<StartScreen {...props({ phase: "generating", statusMsg: "Painting the harbor" })} />);
  expect(screen.getByText("Painting the harbor")).toBeTruthy();
});
