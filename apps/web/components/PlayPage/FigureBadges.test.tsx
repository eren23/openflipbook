import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type { Page } from "@/lib/session-pages";

import { FigureBadges } from "./FigureBadges";

const page: Page = { nodeId: "n1", sessionId: "s", query: "steam engine", title: "Steam Engines", imageDataUrl: "data:image/png;base64,AA" };

function props(change: Partial<ComponentProps<typeof FigureBadges>> = {}): ComponentProps<typeof FigureBadges> {
  return { page, togglePinStyle: vi.fn(), styleAnchorPending: false, styleAnchor: null, worldEnabled: false, setWorldEnabled: vi.fn(), ...change };
}

beforeEach(() => vi.clearAllMocks());

it("shows the sources of a page only when it has them", () => {
  const { rerender } = render(<FigureBadges {...props()} />);
  expect(screen.queryByRole("button", { name: "1 source" })).toBeNull();
  rerender(<FigureBadges {...props({ page: { ...page, sources: [{ url: "https://example.org", title: "Boilers" }] } })} />);
  expect(screen.getByRole("button", { name: "1 source" })).toBeTruthy();
});

it("pins the style of this page without a tap on the picture", () => {
  const p = props();
  const tap = vi.fn();
  render(<div onClick={tap}><FigureBadges {...p} /></div>);
  fireEvent.click(screen.getByRole("button", { name: /Pin style/ }));
  expect(p.togglePinStyle).toHaveBeenCalledTimes(1);
  expect(tap).not.toHaveBeenCalled();
});

it("says whether the style is locked to this page or to another one", () => {
  const { rerender } = render(<FigureBadges {...props({ styleAnchor: { nodeId: "n1" } as never })} />);
  expect(screen.getByRole("button", { name: /Style locked/ }).getAttribute("aria-pressed")).toBe("true");
  rerender(<FigureBadges {...props({ styleAnchor: { nodeId: "other" } as never })} />);
  expect(screen.getByRole("button", { name: /Pin style/ }).title).toBe("Pin this page's style for the rest of the session");
  rerender(<FigureBadges {...props({ styleAnchorPending: true })} />);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: /Pinning…/ }).disabled).toBe(true);
});

it("has no style pin on a page of a book", () => {
  render(<FigureBadges {...props({ page: { ...page, lesson: { text: "Steam.", labels: [], style: "Ink" } } })} />);
  expect(screen.queryByRole("button")).toBeNull();
});

it("leaves World Mode with a press on its mark", () => {
  const p = props({ worldEnabled: true });
  render(<FigureBadges {...p} />);
  fireEvent.click(screen.getByRole("button", { name: /World Mode is on/ }));
  expect(p.setWorldEnabled).toHaveBeenCalledWith(false);
});
