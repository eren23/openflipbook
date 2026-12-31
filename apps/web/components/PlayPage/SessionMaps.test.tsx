import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type SessionMinimap from "@/components/session-minimap";
import type WorldMap from "@/components/world-map";

import type { Page } from "@/lib/session-pages";

type WorldMapProps = ComponentProps<typeof WorldMap>;
type MinimapProps = ComponentProps<typeof SessionMinimap>;

const seen = vi.hoisted(() => ({ full: null as unknown as WorldMapProps, corner: null as unknown as MinimapProps }));
vi.mock("@/components/world-map", () => ({ default: (p: WorldMapProps) => { seen.full = p; return <button type="button" onClick={p.onClose}>close map</button>; } }));
vi.mock("@/components/session-minimap", () => ({ default: (p: MinimapProps) => { seen.corner = p; return <button type="button" onClick={p.onExpand}>open map</button>; } }));

import { SessionCornerMap, SessionWorldMap } from "./SessionMaps";

const root: Page = { nodeId: "n1", sessionId: "s", query: "harbor", title: "Harbor", imageDataUrl: "a" };
const child: Page = { ...root, nodeId: "n2", parentId: "n1", title: "Crane", imageDataUrl: "b", clickInParent: { xPct: 0.1, yPct: 0.2 }, relation: "expand", sceneView: { level: "street" } as never };
const draft: Page = { ...root, nodeId: null };
const wanted = [
  { nodeId: "n1", parentId: null, imageDataUrl: "a", title: "Harbor" },
  { nodeId: "n2", parentId: "n1", imageDataUrl: "b", title: "Crane", clickInParent: { xPct: 0.1, yPct: 0.2 }, relation: "expand" },
];
const props = { history: { items: [root, child, draft] }, page: child, selectFromMap: vi.fn(), setViewMode: vi.fn() };

beforeEach(() => vi.clearAllMocks());

it("maps the saved pages of the session and goes back to the page", () => {
  render(<SessionWorldMap {...props} />);
  expect(seen.full.pages).toEqual(wanted);
  expect(seen.full.activeNodeId).toBe("n2");
  expect(seen.full.sceneViews).toEqual({ n1: null, n2: { level: "street" } });
  seen.full.onSelect("n1");
  expect(props.selectFromMap).toHaveBeenCalledWith("n1");
  fireEvent.click(screen.getByRole("button", { name: "close map" }));
  expect(props.setViewMode).toHaveBeenCalledWith("page");
});

it("shows the small map, which opens the full one and jumps to a page", () => {
  render(<SessionCornerMap {...props} />);
  expect(seen.corner.pages).toEqual(wanted);
  seen.corner.onJump("n2");
  expect(props.selectFromMap).toHaveBeenCalledWith("n2");
  fireEvent.click(screen.getByRole("button", { name: "open map" }));
  expect(props.setViewMode).toHaveBeenCalledWith("map");
});

it("marks no page on the maps before one is open", () => {
  render(<><SessionWorldMap {...props} page={null} /><SessionCornerMap {...props} page={null} /></>);
  expect([seen.full.activeNodeId, seen.corner.activeNodeId]).toEqual([null, null]);
});
