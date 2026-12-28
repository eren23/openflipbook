import { describe, expect, it } from "vitest";
import type { SceneView } from "@openflipbook/config";
import { withEstimatedView, type Page } from "@/lib/session-pages";
import { typedQuery, unframedQuery } from "./usePlayUploadsAndEdits";

const page: Page = { nodeId: "n1", parentId: null, sessionId: "s1", query: "city", title: "City", imageDataUrl: "a.png" };
const map: SceneView = { node_id: "n2", level: "map", observer: null, map_crop: { x: 200, y: 0, w: 100, h: 60 } };

describe("a typed text", () => {
  const ask = { query: "a desert city", sessionId: "s1", page: null, imageTier: "balanced" as const, loopWire: {}, devModel: null, outputLocale: "auto" as const, styleAnchor: null, worldEnabled: true, worldDomLabels: false };

  it("can be a place to enter, when the world is on", () => {
    expect(typedQuery(ask)).toMatchObject({ query: "a desert city", mode: "query", aspect_ratio: "16:9", session_id: "s1", current_node_id: "", world_mode: true });
    expect(typedQuery(ask)).not.toHaveProperty("suppress_map_labels");
    expect(typedQuery({ ...ask, worldEnabled: false, worldDomLabels: true })).not.toHaveProperty("world_mode");
    expect(typedQuery({ ...ask, worldDomLabels: true, page, devModel: "m" })).toMatchObject({ suppress_map_labels: true, unframed: true, current_node_id: "n1", image_model: "m" });
  });
});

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
