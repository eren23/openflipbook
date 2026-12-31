import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type { Page } from "@/lib/session-pages";

vi.mock("@/components/PlayPage/WalkablePlace", () => ({
  WalkablePlace: (p: { sessionId: string; nodeId: string; onBuilt: (v: null) => void }) => (
    <button type="button" onClick={() => p.onBuilt(null)}>walk {p.sessionId} {p.nodeId}</button>
  ),
}));

import { HistoryBar } from "./HistoryBar";

const root: Page = { nodeId: "n1", parentId: null, sessionId: "w", query: "harbor", title: "Harbor", imageDataUrl: "data:image/png;base64,AA" };
const child: Page = { ...root, nodeId: "n2", parentId: "n1", title: "Crane" };

function props(change: Partial<ComponentProps<typeof HistoryBar>> = {}): ComponentProps<typeof HistoryBar> {
  return {
    page: child, history: { items: [root, child], trail: ["n1", "n2"], trailIdx: 1 }, selectFromMap: vi.fn(), worldEnabled: false,
    ascendPending: false, ascendError: null, canAscend: true, handleAscend: vi.fn(async () => {}), sessionId: "s 1",
    setBuiltPlace: vi.fn(), goBack: vi.fn(), goForward: vi.fn(), canGoBack: true, canGoForward: true,
    coming: 0, viewMode: "page", setViewMode: vi.fn(), creatorOwned: false, shared: { viewers: null, incoming: null, clearIncoming: vi.fn() }, ...change,
  };
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

it("goes back and on, and says which step this is", () => {
  const p = props();
  const { rerender } = render(<HistoryBar {...p} />);
  fireEvent.click(button("← back"));
  fireEvent.click(button("forward →"));
  expect(p.goBack).toHaveBeenCalledTimes(1);
  expect(p.goForward).toHaveBeenCalledTimes(1);
  expect(screen.getByText("step 2 of 2")).toBeTruthy();
  rerender(<HistoryBar {...p} canGoBack={false} canGoForward={false} history={{ items: [root, child], trail: ["n2"], trailIdx: 0 }} />);
  expect(button("← back").disabled).toBe(true);
  expect(button("forward →").disabled).toBe(true);
  expect(screen.getByText("step 1 of 1 · 1 more in this book")).toBeTruthy();
});

it("counts the page that is made now", () => {
  const { rerender } = render(<HistoryBar {...props({ coming: 1 })} />);
  expect(screen.getByText("step 3 of 3")).toBeTruthy();
  // From the first page of two to a new one: the old second page stays in the book.
  rerender(<HistoryBar {...props({ coming: 1, page: root, history: { items: [root, child], trail: ["n1", "n2"], trailIdx: 0 } })} />);
  expect(screen.getByText("step 2 of 2 · 1 more in this book")).toBeTruthy();
});

it("jumps to an ancestor from the trail", () => {
  const p = props();
  render(<HistoryBar {...p} />);
  fireEvent.click(button("Harbor"));
  expect(p.selectFromMap).toHaveBeenCalledWith("n1");
  expect(screen.queryByTestId("spatial-path")).toBeNull();
});

it("switches between the page and the map, and links to the atlas of the session", () => {
  const p = props();
  const { rerender } = render(<HistoryBar {...p} />);
  fireEvent.click(button("🗺 map"));
  const update = vi.mocked(p.setViewMode).mock.lastCall![0] as (m: "page" | "map") => string;
  expect([update("page"), update("map")]).toEqual(["map", "page"]);
  expect(screen.getByRole("link", { name: "↗ atlas" }).getAttribute("href")).toBe("/atlas/s%201");
  rerender(<HistoryBar {...p} viewMode="map" />);
  expect(button("📄 page")).toBeTruthy();
});

it("links the owner to the city explorer when it is on", () => {
  vi.stubEnv("NEXT_PUBLIC_CITY_EXPLORER", "1");
  const { rerender } = render(<HistoryBar {...props({ creatorOwned: true })} />);
  expect(screen.getByRole("link", { name: "Explore" }).getAttribute("href")).toBe("/explore/s%201?node=n2");
  rerender(<HistoryBar {...props({ creatorOwned: false })} />);
  expect(screen.queryByRole("link", { name: "Explore" })).toBeNull();
});

it("zooms out from the first map of a world, and says when that did not work", () => {
  const p = props({ page: root, worldEnabled: true });
  const { rerender } = render(<HistoryBar {...p} />);
  fireEvent.click(button("⤡ zoom out / step back"));
  expect(p.handleAscend).toHaveBeenCalledTimes(1);
  rerender(<HistoryBar {...p} ascendPending canAscend={false} ascendError="No room" />);
  expect(button("⤡ zooming out…").disabled).toBe(true);
  expect(screen.getByText("couldn’t zoom out").title).toBe("No room");
  rerender(<HistoryBar {...p} page={child} />);
  expect(screen.queryByRole("button", { name: /zoom/ })).toBeNull();
  expect(screen.getByTestId("spatial-path")).toBeTruthy();
});

it("offers the walk on a saved map that passed its check", () => {
  const p = props();
  const { rerender } = render(<HistoryBar {...p} />);
  fireEvent.click(button("walk w n2"));
  expect(p.setBuiltPlace).toHaveBeenCalledWith(null);
  rerender(<HistoryBar {...p} page={{ ...child, sessionId: undefined as never }} />);
  expect(button("walk s 1 n2")).toBeTruthy();
  for (const page of [{ ...child, nodeId: null }, { ...child, lesson: { text: "", labels: [], style: "" } }, { ...child, viewVerdict: { accepted: false } as never }, { ...child, sceneView: { level: "street" } as never }]) {
    rerender(<HistoryBar {...p} page={page} />);
    expect(screen.queryByRole("button", { name: /^walk/ })).toBeNull();
  }
});

it("counts the people who read along, and opens the page that one of them added", () => {
  const clearIncoming = vi.fn();
  const p = props({ shared: { viewers: 3, incoming: { id: "n9", parent_id: null, title: "Lighthouse" }, clearIncoming } });
  render(<HistoryBar {...p} />);
  expect(screen.getByTitle("people viewing this session right now").textContent).toContain("👁 3");
  fireEvent.click(button(/new: Lighthouse/));
  expect(clearIncoming).toHaveBeenCalledTimes(1);
  expect(p.selectFromMap).toHaveBeenCalledWith("n9");
});

it("does not count a reader who is alone", () => {
  render(<HistoryBar {...props({ shared: { viewers: 1, incoming: null, clearIncoming: vi.fn() } })} />);
  expect(screen.queryByTitle("people viewing this session right now")).toBeNull();
});
