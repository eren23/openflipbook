import { describe, expect, it } from "vitest";
import type { SceneView } from "@openflipbook/config";
import { withEstimatedView, type Page } from "@/lib/session-pages";
import { unframedQuery } from "./usePlayUploadsAndEdits";

const page: Page = { nodeId: "n1", parentId: null, sessionId: "s1", query: "city", title: "City", imageDataUrl: "a.png" };
const map: SceneView = { node_id: "n2", level: "map", observer: null, map_crop: { x: 200, y: 0, w: 100, h: 60 } };

describe("a typed prompt on a later page", () => {
  it("is marked, and gets no level", () => {
    expect(unframedQuery(page)).toEqual({ unframed: true });
    expect(unframedQuery(null)).toEqual({});
  });

  it("takes the frame of the estimator only if it has none", () => {
    expect(withEstimatedView({ ...page, nodeId: "n2" }, "n2", map).sceneView).toEqual(map);
    expect(withEstimatedView(page, "n2", map).sceneView).toBeUndefined();
    const framed = { ...page, nodeId: "n2", sceneView: { ...map, level: "street" as const } };
    expect(withEstimatedView(framed, "n2", map).sceneView?.level).toBe("street");
  });
});
