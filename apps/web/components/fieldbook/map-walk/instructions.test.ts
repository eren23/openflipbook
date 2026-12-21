import { expect, it } from "vitest";
import { direct, estimate, subjects } from "./instructions";
import { camera, plan, restore, importedTargets, bearing } from "./route";
import { timeline } from "./timeline";

const source = { width: 1600, height: 900, sha256: "f".repeat(64), image: "", name: "Test" };
const cameras = [camera({ x: 0.25, y: 0.75 }), camera({ x: 0.25, y: 0.5 }), camera({ x: 0.5, y: 0.5 })];
const targets = ["Brass Bridge", "Sator Square and statue"].map((label, i) => ({
  label,
  id: i ? "square" : "bridge",
  source_rectangle: { left: 300 + 400 * i, top: 200, width: 200, height: 100 },
}));
const draft = { source, cameras, active: 0, targets };
const book = {
  source,
  points: cameras.map((c) => c.point),
  landmarks: targets,
  title: "Test",
  frames: cameras.map((_, i) => ({ name: String(i), image: "", sha256: "" })),
};
it("keeps all turns when adding extra stops and allows a return", () => {
  const more = direct(draft, "Take 6 views along the path");
  expect(more.cameras).toHaveLength(6);
  expect(more.cameras).toEqual(expect.arrayContaining(cameras));
  expect(direct(draft, "return to the start").cameras.at(-1)).toEqual({
    ...cameras[0],
    aim: cameras[1]!.point,
  });
  expect(() => direct(draft, "Take 13 views")).toThrow();
  expect(() => direct(draft, "Take 2 views")).toThrow();
});
it("slides across the drawing without changing the lens, then turns back", () => {
  const slide = direct(draft, "step right 16 pixels");
  expect(slide.cameras[1]!.point.x).toBeCloseTo(0.26);
  expect(slide.cameras[1]!.point.y).toBeCloseTo(0.75);
  expect(bearing(source, slide.cameras[0]!, 90)).toBeCloseTo(0);
  expect(bearing(source, slide.cameras[1]!, 90)).toBeCloseTo(0);
  const backward = direct({ ...draft, ...slide }, "look back");
  expect(bearing(source, backward.cameras[1]!, 90)).toBeCloseTo(180);
  expect(() => direct(draft, "Step right 5000 pixels")).toThrow();
});
it("turns in image pixels and handles free aim separately", () => {
  const next = direct(draft, "Turn camera 2 left 25 degrees");
  expect(next.active).toBe(1);
  expect(bearing(source, next.cameras[1]!, 0)).toBeCloseTo(65);
  expect(subjects(draft)[0]?.relative).toBe("ahead");
  const aimed = direct(draft, "Look at the statue");
  expect(aimed.cameras[0]?.aim).toEqual({ x: 0.5, y: 250 / 900 });
  expect(cameras[0]?.aim).toBeNull();
  expect(() => direct(draft, "turn camera 5 right")).toThrow();
  expect(() => direct(draft, "look at the inn")).toThrow();
});
it("grounds new routes in named crops", () => {
  const next = direct(draft, "Walk from Brass Bridge to Sator Square in 5 views");
  expect(next.cameras).toHaveLength(5);
  expect(next.cameras.at(-1)?.point.x).toBe(0.5);
  expect(() => direct(draft, "walk from square to square")).toThrow();
});
it("checks imported outlines and discards file-supplied approvals and headings", () => {
  const value = plan(source, cameras, []);
  value.shots[0]!.look_degrees = 42;
  const imported = restore(source, { ...value, approved: true, landmarks: targets });
  expect(plan(source, imported, []).shots[0]!.look_degrees).toBe(0);
  expect(imported[0]).not.toHaveProperty("approved");
  expect(() => restore({ ...source, width: 32 }, value)).toThrow();
  expect(() => importedTargets(source, targets, cameras)).toThrow();
  const roof = { ...targets[0], id: "roof-1" };
  expect(importedTargets(source, [roof], cameras)[0]?.label).toBe("Roof 1");
  expect(() => importedTargets(source, [{ ...roof, source_rectangle: { left: -1 } }], cameras)).toThrow();
});
it("distinguishes local estimates and unsupported film lengths", () => {
  expect(estimate(4)).toMatchObject({ art: 0.6, motion: 0.785 });
  expect(estimate(12, 1)).toMatchObject({ pictures: 13, motion: null });
});
it("syncs storyboard cuts, scrubbing and the end stop", () => {
  expect(timeline(book, 0).intro).toBe(true);
  expect(timeline(book, 3)).toMatchObject({ index: 0, intro: false });
  expect(timeline(book, 5.25).index).toBe(1);
  expect(timeline(book, 100).index).toBe(2);
});
it("suggests detailed regions on an oblique picture without labeling a building", async () => {
  const { details } = await import("./details");
  const data = new Uint8ClampedArray(128 * 128 * 4).fill(255);
  const raster = { data, width: 128, height: 128 };
  expect(details(source, raster)).toEqual([]);
  for (let i = 0; i < 32 * 128; i++) data.fill(i % 5 < 2 ? 0 : 255, i * 4, i * 4 + 3);
  const areas = details(source, raster);
  expect(areas[0]?.label).toBe("Detail 1");
  expect(importedTargets(source, areas, cameras)).toEqual(areas);
});
