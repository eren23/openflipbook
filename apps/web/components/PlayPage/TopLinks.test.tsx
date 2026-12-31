import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type { Page } from "@/lib/session-pages";

import { TopLinks } from "./TopLinks";

const page: Page = { nodeId: "n 1", sessionId: "s", query: "harbor", title: "Harbor", imageDataUrl: null };

function props(change: Partial<ComponentProps<typeof TopLinks>> = {}): ComponentProps<typeof TopLinks> {
  return {
    page: null, creatorOwned: false, closeInspector: vi.fn(() => true), setNotebookOpen: vi.fn(), worldEnabled: false,
    planWorld: vi.fn(async () => {}), input: "", phase: "ready", beforeFirstPage: false, ...change,
  };
}
const href = (name: RegExp | string) => screen.getByRole("link", { name }).getAttribute("href");

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_CREATE_STUDIO", "1");
  vi.stubEnv("NEXT_PUBLIC_SKETCH_ENABLED", "1");
});
afterEach(() => vi.unstubAllEnvs());

it("links to my worlds, sketch and the gallery before there is a page", () => {
  render(<TopLinks {...props({ beforeFirstPage: true })} />);
  expect(href("My Worlds")).toBe("/");
  expect(href("Sketch")).toBe("/sketch");
  expect(href(/Gallery/)).toBe("/gallery");
  expect(screen.queryByRole("link", { name: /Create/ })).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("takes the open page to the studio and to draw to edit", () => {
  render(<TopLinks {...props({ page: { ...page, sceneOutdated: true } })} />);
  expect(href(/Create & film/)).toBe("/create?node=n%201");
  expect(href("Draw to Edit")).toBe("/sketch?source=n%201");
  expect(screen.getByText("Saved illustration: world geometry has changed")).toBeTruthy();
});

it("leaves out the sketch and the studio when they are off", () => {
  vi.stubEnv("NEXT_PUBLIC_CREATE_STUDIO", "");
  vi.stubEnv("NEXT_PUBLIC_SKETCH_ENABLED", "0");
  render(<TopLinks {...props({ page })} />);
  expect(screen.queryByRole("link", { name: /Create|Draw to Edit|Sketch/ })).toBeNull();
});

it("opens the notebook for the owner when the inspector lets go", () => {
  const p = props({ creatorOwned: true });
  const { rerender } = render(<TopLinks {...p} />);
  fireEvent.click(screen.getByRole("button", { name: "Notebook" }));
  expect(p.setNotebookOpen).toHaveBeenCalledWith(true);
  rerender(<TopLinks {...p} closeInspector={() => false} />);
  fireEvent.click(screen.getByRole("button", { name: "Notebook" }));
  expect(p.setNotebookOpen).toHaveBeenCalledTimes(1);
});

it("plans a described place once there is a text, and not while a page is made", () => {
  const p = props({ worldEnabled: true, input: "a harbor with two cranes" });
  const { rerender } = render(<TopLinks {...p} />);
  const describe = () => screen.getByRole<HTMLButtonElement>("button", { name: "✍ Describe a place" });
  fireEvent.click(describe());
  expect(p.planWorld).toHaveBeenCalledTimes(1);
  rerender(<TopLinks {...p} input="  " />);
  expect(describe().disabled).toBe(true);
  rerender(<TopLinks {...p} phase="generating" />);
  expect(describe().disabled).toBe(true);
});
