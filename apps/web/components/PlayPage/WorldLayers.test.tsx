import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type { EnterableMarkers } from "@/components/PlayPage/EnterableMarkers";
import type { EntityHoverOverlay } from "@/components/PlayPage/EntityHoverOverlay";
import type GeometryOverlay from "@/components/PlayPage/GeometryOverlay";
import type { MapLabelOverlay } from "@/components/PlayPage/MapLabelOverlay";
import type { RouteDrawLayer } from "@/components/PlayPage/RouteDrawLayer";
import type WorldMiniMap from "@/components/PlayPage/WorldMiniMap";
import type { Page } from "@/lib/session-pages";

interface Seen {
  chips: ComponentProps<typeof EntityHoverOverlay>;
  enter: ComponentProps<typeof EnterableMarkers>;
  route: ComponentProps<typeof RouteDrawLayer>;
  labels: ComponentProps<typeof MapLabelOverlay>;
  boxes: ComponentProps<typeof GeometryOverlay>;
  mini: ComponentProps<typeof WorldMiniMap>;
}

const seen = vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_WORLD_ROUTE_DRAW", "1");
  return {} as Seen;
});
vi.mock("@/components/PlayPage/EntityHoverOverlay", () => ({ EntityHoverOverlay: (p: Seen["chips"]) => { seen.chips = p; return null; } }));
vi.mock("@/components/PlayPage/EnterableMarkers", () => ({ EnterableMarkers: (p: Seen["enter"]) => { seen.enter = p; return <span>enter rings</span>; } }));
vi.mock("@/components/PlayPage/RouteDrawLayer", () => ({ RouteDrawLayer: (p: Seen["route"]) => { seen.route = p; return <span>route layer</span>; } }));
vi.mock("@/components/PlayPage/MapLabelOverlay", () => ({ MapLabelOverlay: (p: Seen["labels"]) => { seen.labels = p; return <span>place labels</span>; } }));
vi.mock("@/components/PlayPage/GeometryOverlay", () => ({ default: (p: Seen["boxes"]) => { seen.boxes = p; return <span>geometry boxes</span>; } }));
vi.mock("@/components/PlayPage/WorldMiniMap", () => ({ default: (p: Seen["mini"]) => { seen.mini = p; return <span>mini map</span>; } }));

import { WorldLayers } from "./WorldLayers";

const page: Page = { nodeId: "n1", sessionId: "s", query: "harbor", title: "Harbor", imageDataUrl: "data:image/png;base64,AA" };
const crop = { x: 0, y: 0, w: 50, h: 30 };
const entities = [
  { id: "g1", entity_id: "e1", parent_id: "quay", kind: "place", label: "Crane", pos: { x: 1, y: 1 }, footprint: { w: 2, d: 2 } },
  { id: "g2", entity_id: null, parent_id: "quay", kind: "place", label: "Shed", pos: { x: 3, y: 3 }, footprint: { w: 2, d: 2 } },
];

function props(change: Partial<ComponentProps<typeof WorldLayers>> = {}): ComponentProps<typeof WorldLayers> {
  return {
    page, phase: "ready", clipStatus: "off", worldEnabled: true, worldState: { entities: [] } as never,
    geoMap: { entities: entities as never }, imgRef: { current: null }, entityChipsEnabled: true, setCodexOpen: vi.fn(),
    routeDrawOn: false, setRouteDrawOn: vi.fn(), sessionId: "s", worldDomLabels: true, geoOverlayOn: false,
    localizeCurrentNode: vi.fn(async () => {}), localizeStatus: null, ...change,
  };
}

beforeEach(() => vi.clearAllMocks());

it("opens the codex from a chip, and shows chips only on a still page", () => {
  const p = props();
  const { rerender } = render(<WorldLayers {...p} />);
  expect(seen.chips.enabled).toBe(true);
  seen.chips.onSelect!("e1");
  expect(p.setCodexOpen).toHaveBeenCalledWith(true);
  rerender(<WorldLayers {...p} phase="generating" />);
  expect(seen.chips.enabled).toBe(false);
});

it("marks and names the places of a ready map in World Mode", () => {
  const { rerender } = render(<WorldLayers {...props()} />);
  expect(screen.getByText("enter rings")).toBeTruthy();
  expect(screen.getByText("place labels")).toBeTruthy();
  expect(seen.labels.geoEntities).toBe(entities);
  for (const off of [{ worldEnabled: false }, { phase: "generating" as const }, { clipStatus: "playing" as const }, { page: { ...page, sceneView: { level: "street" } as never } }]) {
    rerender(<WorldLayers {...props(off)} />);
    expect(screen.queryByText("enter rings")).toBeNull();
    expect(screen.queryByText("place labels")).toBeNull();
  }
});

it("leaves the names out when the reader turned them off or the geometry layer names them", () => {
  const { rerender } = render(<WorldLayers {...props({ worldDomLabels: false })} />);
  expect(screen.queryByText("place labels")).toBeNull();
  rerender(<WorldLayers {...props({ geoOverlayOn: true })} />);
  expect(screen.queryByText("place labels")).toBeNull();
});

it("draws a route over the map of this page and can be closed", () => {
  const p = props({ routeDrawOn: true, page: { ...page, sceneView: { level: "map", map_crop: crop } as never } });
  const { rerender } = render(<WorldLayers {...p} />);
  expect(seen.route).toMatchObject({ frame: crop, sessionId: "s", nodeId: "n1", styleRefUrl: page.imageDataUrl, savedWalk: null });
  seen.route.onClose();
  expect(p.setRouteDrawOn).toHaveBeenCalledWith(false);
  rerender(<WorldLayers {...p} page={{ ...page, nodeId: null }} />);
  expect(seen.route.nodeId).toBeNull();
  rerender(<WorldLayers {...p} worldEnabled={false} />);
  expect(screen.queryByText("route layer")).toBeNull();
});

it("shows the boxes of all places on a map, and maps the page again on demand", () => {
  const p = props({ geoOverlayOn: true, localizeStatus: { nodeId: "n1", status: "failed" } });
  const { rerender } = render(<WorldLayers {...p} />);
  expect(seen.boxes).toMatchObject({ nodeId: "n1", localizeStatus: "failed", allowedEntityIds: null });
  seen.boxes.onLocalize!();
  expect(p.localizeCurrentNode).toHaveBeenCalledTimes(1);
  rerender(<WorldLayers {...p} localizeStatus={{ nodeId: "other", status: "failed" }} />);
  expect(seen.boxes.localizeStatus).toBeUndefined();
  rerender(<WorldLayers {...p} page={{ ...page, nodeId: null }} />);
  expect(screen.queryByText("geometry boxes")).toBeNull();
});

it("keeps the boxes and the mini map inside the place that the reader is in", () => {
  render(<WorldLayers {...props({ geoOverlayOn: true, page: { ...page, sceneView: { level: "street", focus_id: "quay", place_form: "interior" } as never } })} />);
  expect([...seen.boxes.allowedEntityIds!]).toEqual(["e1"]);
  expect(seen.mini).toMatchObject({ focusId: "quay", crop: null, interiorHere: true });
});

it("gives the mini map the window of a map", () => {
  render(<WorldLayers {...props({ geoOverlayOn: true, page: { ...page, sceneView: { level: "map", map_crop: crop } as never } })} />);
  expect(seen.mini).toMatchObject({ focusId: null, crop, interiorHere: false });
});

it("shows no mini map with the geometry layer off", () => {
  render(<WorldLayers {...props()} />);
  expect(screen.queryByText("mini map")).toBeNull();
});
