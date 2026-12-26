import type { SceneView, WorldEntityGeo } from "@openflipbook/config";
import { describe, expect, it } from "vitest";

import { cityCropSource, pinnedReferenceSource } from "./place-refs";
import type { Page } from "./session-pages";

const geo = (id: string, extra: Partial<WorldEntityGeo> = {}): WorldEntityGeo => ({
  id, entity_id: id, kind: "place", label: id, pos: { x: 50, y: 30 }, height: 4, footprint: { w: 8, d: 8 },
  visual: "", state: {}, confidence: 1, source: "derived", updated_at: "t", ...extra,
});
const page = (nodeId: string, extra: Partial<Page> = {}): Page => ({
  nodeId, sessionId: "s", query: nodeId, title: nodeId, imageDataUrl: `data:${nodeId}`, parentId: null, sceneView: null, ...extra,
});
const map = (w: number, h: number): SceneView => ({
  node_id: "", level: "map", observer: null, map_crop: { x: 50 - w / 2, y: 30 - h / 2, w, h },
});
const street: SceneView = { node_id: "", level: "eye", observer: null, map_crop: null };

describe("cityCropSource", () => {
  const tower = geo("tower");

  it("takes the city map of a normal session", () => {
    const city = page("city");
    const inside = page("inside", { parentId: "city", sceneView: street });
    expect(cityCropSource(inside, "tower", [tower], [city, inside])?.nodeId).toBe("city");
  });

  it("takes the old city after going outward, not the wider container", () => {
    const wide = page("wide", { relation: "ascend", sceneView: map(300, 180) });
    const city = page("city", { parentId: "wide" });
    const inside = page("inside", { parentId: "city", sceneView: street });
    const geos = [geo("geo_wide", { footprint: { w: 300, d: 180 } }), geo("tower", { parent_id: "geo_wide", pos: { x: 0, y: 0 } })];
    expect(cityCropSource(inside, "tower", geos, [city, inside, wide])?.nodeId).toBe("city");
  });

  it("sends no crop from an uploaded eye-level root", () => {
    const root = page("root", { sceneView: street });
    const inside = page("inside", { parentId: "root", sceneView: street });
    expect(cityCropSource(inside, "tower", [tower], [root, inside])).toBeNull();
  });

  it("sends no crop when no page fits", () => {
    const inside = page("inside", { parentId: "gone", sceneView: street });
    const other = page("other", { parentId: "inside" });
    expect(cityCropSource(inside, "tower", [tower], [inside, other])).toBeNull();
  });

  it("sends no crop for a place in the room of another place", () => {
    const city = page("city");
    const inside = page("inside", { parentId: "city", sceneView: street });
    const geos = [tower, geo("desk", { parent_id: "tower", pos: { x: 0, y: 0 } })];
    expect(cityCropSource(inside, "desk", geos, [city, inside])).toBeNull();
  });
});

describe("pinnedReferenceSource", () => {
  const bbox = { x_pct: 0.1, y_pct: 0.2, w_pct: 0.3, h_pct: 0.4 };
  const pinned = geo("tower", { identity_anchor: { node_id: "city", image_key: "k", bbox } });

  it("gives the page picture and the saved box", () => {
    expect(pinnedReferenceSource("tower", [pinned], [page("city")])).toEqual({
      imageDataUrl: "data:city", nodeId: "city", box: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
    });
  });

  it("gives nothing without a saved reference or its page", () => {
    expect(pinnedReferenceSource("tower", [geo("tower")], [page("city")])).toBeNull();
    expect(pinnedReferenceSource("tower", [pinned], [])).toBeNull();
  });
});
