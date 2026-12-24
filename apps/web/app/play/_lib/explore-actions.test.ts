import { afterEach, expect, it, vi } from "vitest";
import { generateView, placeRequest } from "./explore-actions";
import type { Page } from "@/lib/session-pages";
import { markPlace } from "@/lib/exploration";
import { MAP_IMAGE_FRAME } from "@/lib/geo-tap";

const page: Page = { nodeId: "a", sessionId: "h", query: "harbor", title: "Port", imageDataUrl: "private" };
const box = { x_pct: .1, y_pct: .25, w_pct: .08, h_pct: .12 };
const item = { geo: markPlace("Lighthouse", box, MAP_IMAGE_FRAME, "a", "ref"), box };
const exterior = { ...page, sceneView: { node_id: "a", focus_id: item.geo.id, level: "eye" as const, map_crop: null, observer: null } };
const event = {
  type: "final", session_id: "h", page_title: "Inside", image_data_url: "data:image/png;base64,abc",
  scene_view: { ...exterior.sceneView, place_form: "interior" },
  view_verdict: { accepted: true, medium: 8, conformance: 9, detail: 7, interior: 8, attempts: 1 },
};
afterEach(() => vi.unstubAllGlobals());

it("requires a saved, current source and the selected building exterior", () => {
  expect(placeRequest(page, item, "map")).toMatchObject({ target_geo_id: item.geo.id, strict_world: true, render_mode: "place_submap" });
  expect(placeRequest(page, item, "scene")).toMatchObject({ arrival_intent: "exterior", click: { x_pct: .14, y_pct: .31 } });
  expect(() => placeRequest(page, item, "interior")).toThrow();
  expect(() => placeRequest({ ...page, sceneOutdated: true }, item, "scene")).toThrow();
});

function stream(data: object) {
  return new Response("data: " + JSON.stringify(data) + "\n\n");
}
it.each([{ type: "error", message: "Failed" }, { ...event, render_unjudged: true }, { ...event, session_id: "another" },
  { ...event, scene_view: exterior.sceneView }, { ...event, view_verdict: { accepted: true } }, { type: "progress" }])(
  "leaves the graph intact on failure or mismatched output %#", async data => {
    const mock = vi.fn(async () => stream(data));
    vi.stubGlobal("fetch", mock);
    await expect(generateView(exterior, item, "interior", new AbortController().signal)).rejects.toThrow();
    expect(mock).toHaveBeenCalledTimes(1);
  });

it("saves a verified interior once without inventing door coordinates", async () => {
  const mock = vi.fn().mockResolvedValueOnce(stream(event)).mockResolvedValueOnce(Response.json({ id: "room", image_url: "stored" }));
  vi.stubGlobal("fetch", mock);
  const result = await generateView(exterior, item, "interior", new AbortController().signal);
  expect(result).toMatchObject({ nodeId: "room", parentId: "a", imageDataUrl: "stored", sceneView: { focus_id: item.geo.id, place_form: "interior" } });
  const [gen, save] = mock.mock.calls;
  expect(save![0]).toBe("/api/nodes");
  expect(save![1].headers["Idempotency-Key"]).toBe(gen![1].headers["Idempotency-Key"]);
  expect(JSON.parse(save![1].body).click_in_parent).toBeNull();
});
