import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import { getStrings } from "@/lib/i18n";
import type { Page } from "@/lib/session-pages";

import { FigureFooter } from "./FigureFooter";

const t = getStrings("en");
const page: Page = { nodeId: "n1", sessionId: "s", query: "harbor", title: "Harbor", imageDataUrl: "data:image/png;base64,AA" };
const child: Page = { ...page, nodeId: "n2", parentId: "n1", title: "Crane", clickInParent: { xPct: 0.25, yPct: 0.5 } };

function props(change: Partial<ComponentProps<typeof FigureFooter>> = {}): ComponentProps<typeof FigureFooter> {
  return {
    page, beaconsHidden: false, clipStatus: "off", history: { items: [page, child] }, selectFromMap: vi.fn(), pending: null, phase: "ready",
    statusMsg: null, localizeStatus: null, localizeCurrentNode: vi.fn(async () => {}), setLocalizeStatus: vi.fn(),
    clipState: { status: "off", cachedUrl: null }, editMode: false, editInstruction: "", setEditInstruction: vi.fn(),
    submitEdit: vi.fn(async () => {}), t, editFormStyle: undefined, ...change,
  };
}

beforeEach(() => vi.clearAllMocks());

it("opens a page that was made from a point of this one", () => {
  const p = props();
  const { rerender } = render(<FigureFooter {...p} />);
  const beacon = screen.getByRole("button", { name: "Open branch: Crane" });
  expect(beacon.style.left).toBe("25%");
  fireEvent.click(beacon);
  expect(p.selectFromMap).toHaveBeenCalledWith("n2");
  for (const off of [{ beaconsHidden: true }, { clipStatus: "playing" as const }, { page: { ...page, nodeId: null } }]) {
    rerender(<FigureFooter {...p} {...off} />);
    expect(screen.queryByRole("button", { name: "Open branch: Crane" })).toBeNull();
  }
});

it("says what happens while a page is made, and hides the tap hint", () => {
  const { rerender } = render(<FigureFooter {...props()} />);
  expect(screen.getByText(t.tapHint)).toBeTruthy();
  rerender(<FigureFooter {...props({ phase: "generating", statusMsg: "Painting the quay" })} />);
  expect(screen.getByTestId("generating-banner").textContent).toContain("Painting the quay");
  expect(screen.queryByText(t.tapHint)).toBeNull();
  rerender(<FigureFooter {...props({ phase: "generating", pending: { title: null, lesson: null, near: null } })} />);
  expect(screen.queryByTestId("generating-banner")).toBeNull();
  expect(screen.getByText("The picture is being painted")).toBeTruthy();
});

it("gives no tap hint on a page of a book", () => {
  render(<FigureFooter {...props({ page: { ...page, lesson: { text: "Ships.", labels: [], style: "Ink" } } })} />);
  expect(screen.queryByText(t.tapHint)).toBeNull();
});

it("offers to map a page again when that failed", () => {
  const p = props({ localizeStatus: { nodeId: "n1", status: "failed" } });
  const { rerender } = render(<FigureFooter {...p} />);
  fireEvent.click(screen.getByRole("button", { name: "Map it" }));
  expect(p.localizeCurrentNode).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(p.setLocalizeStatus).toHaveBeenCalledWith(null);
  rerender(<FigureFooter {...p} localizeStatus={{ nodeId: "other", status: "failed" }} />);
  expect(screen.queryByRole("button", { name: "Map it" })).toBeNull();
});

it("says that the clip takes a while, but not for a clip that is there already", () => {
  const { rerender } = render(<FigureFooter {...props({ clipState: { status: "loading", cachedUrl: null }, clipStatus: "loading" })} />);
  expect(screen.getByText(/Animating image/)).toBeTruthy();
  rerender(<FigureFooter {...props({ clipState: { status: "loading", cachedUrl: "clip.mp4" }, clipStatus: "loading" })} />);
  expect(screen.queryByText(/Animating image/)).toBeNull();
});

it("takes the change that the reader writes in edit mode", () => {
  const p = props({ editMode: true, editInstruction: "add a crane" });
  render(<FigureFooter {...p} />);
  expect(screen.queryByText(t.tapHint)).toBeNull();
  fireEvent.change(screen.getByPlaceholderText(t.editPlaceholder), { target: { value: "add a ship" } });
  expect(p.setEditInstruction).toHaveBeenCalledWith("add a ship");
  fireEvent.submit(screen.getByRole("button", { name: t.apply }).closest("form")!);
  expect(p.submitEdit).toHaveBeenCalledTimes(1);
});
