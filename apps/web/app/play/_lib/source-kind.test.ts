import { describe, expect, it } from "vitest";
import type { Page } from "@/lib/session-pages";
import { sourceKindForPage } from "./play-tap-body";

function makePage(over: Partial<Page> = {}): Page {
  return {
    nodeId: "n1",
    sessionId: "s1",
    query: "city",
    title: "City",
    imageDataUrl: "data:image/jpeg;base64,abc",
    parentId: null,
    sceneView: null,
    ...over,
  };
}

describe("sourceKindForPage", () => {
  it("reports map for root and map-level pages", () => {
    expect(sourceKindForPage(makePage({ parentId: null, sceneView: null }))).toBe("map");
    expect(
      sourceKindForPage(
        makePage({
          parentId: "n0",
          sceneView: { node_id: "n1", level: "map", observer: null, map_crop: null },
        }),
      ),
    ).toBe("map");
  });

  it("reports ground for street/building/eye exterior pages and viewless child pages", () => {
    expect(
      sourceKindForPage(
        makePage({
          parentId: "n0",
          sceneView: { node_id: "n1", level: "street", observer: null, map_crop: null },
        }),
      ),
    ).toBe("ground");
    expect(sourceKindForPage(makePage({ parentId: "n0", sceneView: null }))).toBe("ground");
  });

  it("reports interior for pages stamped with place_form=interior", () => {
    expect(
      sourceKindForPage(
        makePage({
          parentId: "n0",
          sceneView: {
            node_id: "n1",
            level: "eye",
            observer: null,
            map_crop: null,
            place_form: "interior",
          },
        }),
      ),
    ).toBe("interior");
  });
});
