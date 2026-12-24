// @vitest-environment node
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import type { SceneView } from "@openflipbook/config";
import { center, hits, landmarks, markPlace, savedView } from "./exploration";
import { fit, imagePoint, move, region, viewport } from "./explore-camera";
import { MAP_IMAGE_FRAME } from "./geo-tap";
import type { Page } from "./session-pages";
import { STARTERS } from "./starters";
import { readWorldArchive, archiveHash } from "./world-import-archive";
import { prepareWorldImport } from "./world-import-content";

const root: Page = { nodeId: "root", parentId: null, title: "Harbor", sessionId: "world", query: "", imageDataUrl: null };
const box = { x_pct: 0.1, y_pct: 0.2, w_pct: 0.08, h_pct: 0.22 };
const marker = markPlace("Lighthouse", box, MAP_IMAGE_FRAME, "root", "ref");
const view: SceneView = { node_id: "street", observer: null, map_crop: null, level: "eye", focus_id: marker.id };
const street: Page = { ...root, nodeId: "street", parentId: "root", sceneView: view };

it("ships only the original Meridian map and anchors all nine landmarks to the private copy", async () => {
  const zip = await readFile("starters/meridian-v1.ofb");
  expect(archiveHash(zip)).toBe(STARTERS.meridian.digest);
  const plan = await prepareWorldImport(await readWorldArchive(zip), "meridian_private");
  expect(plan.uploads).toHaveLength(1);
  expect(plan.preview).toMatchObject({ pages: 1, places: 0, source_session_id: "meridian_v1" });
  expect(archiveHash(plan.uploads[0]!.bytes)).toBe("2293d2989e859354797788395da47ff5723d78db120e4547157049503109ecf8");
  const city = plan.records.nodes![0]!;
  expect(plan.records.creator_worlds![0]).toMatchObject({ visibility: "private", resume_node_id: city._id });
  const places = plan.records.world_map![0]!.entities;
  expect(places).toHaveLength(9);
  for (const geo of places) expect(geo.identity_anchor).toMatchObject({ node_id: city._id, image_key: city.image_key });
  expect(places.map((place: { label: string }) => place.label)).toEqual(expect.arrayContaining([
    "Meridian Observatory", "Saffron market", "Blue Clock Tower", "Quay bridge",
  ]));
});

it("uses the image rectangle for cursor zoom, panning, reverse selection and letterboxing", () => {
  const outer = { width: 390, height: 480 }, image = { width: 1672, height: 941 };
  const rect = viewport(outer, image, fit);
  expect(imagePoint(rect, { x: 0, y: 1 }).y).toBeLessThan(0);
  const p = { x: 114, y: 230 }, q = { x: 163, y: 262 };
  const next = viewport(outer, image, move(fit, outer, image, p, q, 4));
  const result = imagePoint(next, q), before = imagePoint(rect, p);
  expect(result.x).toBeCloseTo(before.x);
  expect(result.y).toBeCloseTo(before.y);
  expect(region({ x: 1, y: 2 }, { x: -.2, y: .5 })).toEqual({ x_pct: 0, y_pct: .5, w_pct: 1, h_pct: .5 });
});

it("resolves overlapping landmarks on any map and keeps image coordinates out of street views", () => {
  const area = markPlace("Headland", { ...box, w_pct: .4 }, MAP_IMAGE_FRAME, "root", "ref");
  const list = landmarks(root, [root], [area, marker]);
  expect(hits(list, center(box)).map(item => item.geo.label)).toEqual(["Lighthouse", "Headland"]);
  expect(landmarks(street, [root, street], [area, marker])).toEqual([]);
  const zoom = { ...street, sceneView: { ...view, focus_id: area.id, level: "map" as const, map_crop: { x: 8, y: 6, w: 40, h: 30 } } };
  expect(landmarks(zoom, [root, zoom], [area, marker])).toHaveLength(1);
  expect(landmarks(zoom, [root, zoom], [marker])[0]!.box.x_pct).toBeCloseTo(.05);
});

it("clips district markers to the crop and hides places whose centers fall outside it", () => {
  const district = { ...street, sceneView: { ...view, focus_id: "district", level: "map" as const,
    map_crop: { x: 12, y: 15, w: 40, h: 30 } } };
  const right = markPlace("Jetty", { ...box, x_pct: .5 }, MAP_IMAGE_FRAME, "root", "ref");
  const below = markPlace("Quay", { ...box, y_pct: .7 }, MAP_IMAGE_FRAME, "root", "ref");
  const visible = landmarks(district, [root, district], [marker, right, below]);
  expect(visible.map(m => m.geo.id)).toEqual([marker.id]);
  expect(visible[0]!.box).toMatchObject({ x_pct: 0, y_pct: 0 });
  expect(visible[0]!.box.w_pct).toBeCloseTo(.15);
  expect(visible[0]!.box.h_pct).toBeCloseTo(.34);
});

it("distinguishes interiors, maps, revisions, stale views and anonymous neighbors", () => {
  const inside = { ...street, nodeId: "room", parentId: "street", sceneView: { ...view, place_form: "interior" } };
  const district = { ...street, nodeId: "detail", sceneView: { ...view, closeup: true, level: "map" as const } };
  const edit = { ...root, nodeId: "edit", parentId: "root", relation: "edit" as const };
  const neighbor = { ...root, nodeId: "other", parentId: "root", clickInParent: { xPct: 0, yPct: 0 } };
  const pages = [root, neighbor, district, street, inside, edit];
  expect(savedView(pages, root, marker.id, "scene")).toBe("street");
  expect(savedView(pages, root, marker.id, "map")).toBe("detail");
  expect(savedView(pages, street, marker.id, "interior")).toBe("room");
  expect(savedView(pages, edit, marker.id, "scene")).toBeNull();
  expect(savedView(pages, root, "unrelated", "scene")).toBeNull();
  expect(savedView([root, { ...street, sceneOutdated: true }], root, marker.id, "scene")).toBeNull();
  expect(landmarks(edit, pages, [marker])).toEqual([]);
});
