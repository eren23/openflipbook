import type { SceneView } from "@openflipbook/config";
import { describe, expect, it } from "vitest";

import {
  REVISIT_RADIUS,
  type RevisitCandidate,
  enterAsToRenderMode,
  findRevisitTarget,
  zoomModeForLevel,
} from "./world-mode";

describe("enterAsToRenderMode", () => {
  it("maps scene/submap and defaults to explainer", () => {
    expect(enterAsToRenderMode("scene")).toBe("place_scene");
    expect(enterAsToRenderMode("submap")).toBe("place_submap");
    expect(enterAsToRenderMode("explainer")).toBe("explainer");
    expect(enterAsToRenderMode(undefined)).toBe("explainer");
    expect(enterAsToRenderMode("bogus")).toBe("explainer");
  });
});

describe("zoomModeForLevel (context menu's 🔍 Zoom in here)", () => {
  it("a map frame zooms as an aligned submap cut", () => {
    expect(zoomModeForLevel("map")).toBe("place_submap");
  });

  it("a frameless ROOT page (classic/session-start map) counts as a map frame", () => {
    expect(zoomModeForLevel(undefined, true)).toBe("place_submap");
    expect(zoomModeForLevel(null, true)).toBe("place_submap");
  });

  it("a frameless ENTERED page is a place you're AT — closeup (video-caught: the Astronomer's Study Desk read as a map and its zoom came back a cartographic redraw)", () => {
    expect(zoomModeForLevel(undefined, false)).toBe("place_closeup");
    expect(zoomModeForLevel(null)).toBe("place_closeup");
  });

  it("observer levels zoom as a closeup", () => {
    expect(zoomModeForLevel("eye")).toBe("place_closeup");
    expect(zoomModeForLevel("street")).toBe("place_closeup");
    expect(zoomModeForLevel("building")).toBe("place_closeup");
  });
});

describe("findRevisitTarget", () => {
  const items = [
    { nodeId: "a", parentId: "P", clickInParent: { xPct: 0.2, yPct: 0.2 } },
    { nodeId: "b", parentId: "P", clickInParent: { xPct: 0.8, yPct: 0.8 } },
    { nodeId: "c", parentId: "Q", clickInParent: { xPct: 0.21, yPct: 0.21 } },
    { nodeId: "d", parentId: "P" }, // a tap child with no recorded origin
  ];

  it("reopens the nearest child of the current node within radius", () => {
    expect(findRevisitTarget(items, "P", { x_pct: 0.22, y_pct: 0.22 })).toBe("a");
  });

  it("returns null when the tap is outside every child's radius", () => {
    expect(findRevisitTarget(items, "P", { x_pct: 0.5, y_pct: 0.5 })).toBeNull();
  });

  it("ignores children of other parents", () => {
    // (0.21,0.21) is right on c — but c belongs to Q, so under P we get a.
    expect(findRevisitTarget(items, "P", { x_pct: 0.21, y_pct: 0.21 })).toBe("a");
  });

  it("returns null without a current node", () => {
    expect(findRevisitTarget(items, null, { x_pct: 0.2, y_pct: 0.2 })).toBeNull();
  });

  it("respects a custom radius", () => {
    expect(
      findRevisitTarget(items, "P", { x_pct: 0.3, y_pct: 0.2 }, REVISIT_RADIUS),
    ).toBeNull();
    expect(findRevisitTarget(items, "P", { x_pct: 0.3, y_pct: 0.2 }, 0.2)).toBe("a");
  });

  it("skips an outdated child", () => {
    const outdated = [{ ...items[0]!, sceneOutdated: true }];
    expect(findRevisitTarget(outdated, "P", { x_pct: 0.2, y_pct: 0.2 })).toBeNull();
  });

  describe("on a known landmark", () => {
    const view = (level: SceneView["level"], closeup = false): SceneView =>
      ({ node_id: "", level, focus_id: "tower", observer: null, map_crop: null, ...(closeup ? { closeup } : {}) });
    const map: RevisitCandidate = { nodeId: "map", parentId: null };
    const street: RevisitCandidate = { nodeId: "street", parentId: "map", sceneView: view("eye") };
    const tap = (pages: RevisitCandidate[], from: string, kind = "scene") =>
      findRevisitTarget(pages, from, { x_pct: 0.5, y_pct: 0.5 }, REVISIT_RADIUS, { geoId: "tower", kind });

    it("reopens the view that belongs to this picture", () => {
      expect(tap([map, street], "map")).toBe("street");
    });

    it("draws a new view after an edit, because the saved view shows the old picture", () => {
      const pages: RevisitCandidate[] = [map, street, { nodeId: "edited", parentId: "map", relation: "edit" }];
      expect(tap(pages, "edited")).toBeNull();
      expect(tap(pages, "map")).toBe("street");
      const redrawn = { ...street, nodeId: "redrawn", parentId: "edited" };
      expect(tap([...pages, redrawn], "edited")).toBe("redrawn");
    });

    it("never reopens an outdated view or an edited copy", () => {
      expect(tap([map, { ...street, sceneOutdated: true }], "map")).toBeNull();
      expect(tap([map, { ...street, relation: "edit" }], "map")).toBeNull();
    });

    it("stays on the open view of this landmark, unless it is outdated", () => {
      expect(tap([map, street], "street")).toBe("street");
      expect(tap([map, { ...street, sceneOutdated: true }], "street")).toBeNull();
    });

    it("keeps a zoom on the map apart from a close-up in the street", () => {
      const pages = [map, { ...street, nodeId: "zoom", sceneView: view("map", true) }];
      expect(tap(pages, "map", "closeup")).toBeNull();
      expect(tap(pages, "map", "map")).toBe("zoom");
    });
  });
});
