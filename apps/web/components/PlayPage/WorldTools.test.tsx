import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type { Page } from "@/lib/session-pages";

vi.hoisted(() => vi.stubEnv("NEXT_PUBLIC_WORLD_ROUTE_DRAW", "1"));

import { WorldTools } from "./WorldTools";

const page: Page = { nodeId: "n1", sessionId: "s", query: "harbor", title: "Harbor", imageDataUrl: "data:image/png;base64,AA" };

function props(change: Partial<ComponentProps<typeof WorldTools>> = {}): ComponentProps<typeof WorldTools> {
  return {
    wanderNote: null, setWanderNote: vi.fn(), wandering: false, setWandering: vi.fn(), page,
    triggerExpand: vi.fn(), phase: "ready", bloom: null, worldEnabled: true,
    routeDrawOn: false, setRouteDrawOn: vi.fn(), geoOverlayOn: false, setGeoOverlayOn: vi.fn(),
    codexOpen: false, setCodexOpen: vi.fn(), worldState: { entities: [] } as never,
    inspectMode: false, inspectorOpen: false, closeInspector: vi.fn(() => true),
    setInspectMode: vi.fn(), setInspectorOpen: vi.fn(),
    ...change,
  };
}

/** What the last update of a switch does with the value before it. */
const flipped = (setter: unknown, before: boolean) => (vi.mocked(setter as (f: (v: boolean) => boolean) => void).mock.lastCall![0])(before);
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });

beforeEach(() => vi.clearAllMocks());

it("starts to wander and clears the note of the last run", () => {
  const p = props({ wanderNote: "Wander stopped: nothing tappable here" });
  render(<WorldTools {...p} />);
  expect(screen.getByText("Wander stopped: nothing tappable here")).toBeTruthy();
  fireEvent.click(button(/Wander$/));
  expect(p.setWanderNote).toHaveBeenCalledWith(null);
  expect(flipped(p.setWandering, false)).toBe(true);
});

it("says that it wanders and offers the stop", () => {
  render(<WorldTools {...props({ wandering: true })} />);
  expect(button(/Wandering…/).getAttribute("aria-pressed")).toBe("true");
});

it("looks around, but not while a page or the last look is under way", () => {
  const p = props();
  const { rerender } = render(<WorldTools {...p} />);
  fireEvent.click(button("Around"));
  expect(p.triggerExpand).toHaveBeenCalledTimes(1);
  rerender(<WorldTools {...p} phase="generating" />);
  expect(button("Around").disabled).toBe(true);
  rerender(<WorldTools {...p} bloom={{ items: [], total: 0, done: false }} />);
  expect(button("Around").disabled).toBe(true);
  rerender(<WorldTools {...p} bloom={{ items: [], total: 0, done: true }} />);
  expect(button("Around").disabled).toBe(false);
});

it("draws a route on a map only", () => {
  const p = props();
  const { rerender } = render(<WorldTools {...p} />);
  fireEvent.click(button("✎ Route"));
  expect(flipped(p.setRouteDrawOn, false)).toBe(true);
  rerender(<WorldTools {...p} page={{ ...page, sceneView: { level: "street" } as never }} />);
  expect(screen.queryByRole("button", { name: "✎ Route" })).toBeNull();
  rerender(<WorldTools {...p} worldEnabled={false} />);
  expect(screen.queryByRole("button", { name: "✎ Route" })).toBeNull();
});

it("switches the geometry layer and the codex, and counts what the codex knows", () => {
  const p = props({ worldState: { entities: [{}, {}] } as never });
  const { rerender } = render(<WorldTools {...p} />);
  fireEvent.click(button("⊞ geo"));
  expect(flipped(p.setGeoOverlayOn, false)).toBe(true);
  fireEvent.click(button(/Codex/));
  expect(flipped(p.setCodexOpen, true)).toBe(false);
  expect(button(/Codex/).textContent).toBe("Codex2");
  rerender(<WorldTools {...p} geoOverlayOn codexOpen page={{ ...page, nodeId: null }} />);
  expect(button("⊞ geo").disabled).toBe(true);
  expect(button(/Codex/).getAttribute("aria-pressed")).toBe("true");
});

it("opens the place inspector in place of the codex, and closes it again", () => {
  const p = props();
  const { rerender } = render(<WorldTools {...p} />);
  fireEvent.click(button("Inspect places"));
  expect(p.setInspectMode).toHaveBeenCalledWith(true);
  expect(p.setInspectorOpen).toHaveBeenCalledWith(true);
  expect(p.setCodexOpen).toHaveBeenCalledWith(false);
  rerender(<WorldTools {...p} inspectorOpen />);
  fireEvent.click(button("Inspect places"));
  expect(p.closeInspector).toHaveBeenCalledTimes(1);
  expect(p.setInspectorOpen).toHaveBeenCalledTimes(1);
});

it("has no place inspector outside World Mode", () => {
  render(<WorldTools {...props({ worldEnabled: false })} />);
  expect(screen.queryByRole("button", { name: "Inspect places" })).toBeNull();
});
