import { describe, it, expect } from "vitest";
import {
  makeBook,
  current,
  branch,
  trail,
  update,
  selectMarker,
  area,
  center,
  readBook,
  portable,
  MAX_PAGES,
  BOOK_LIMIT,
  projectBytes,
  type Addition,
} from "./book";
import { initialTrack } from "./camera/track";
import { depthRange, prepareDepth } from "./depth";
import { examplePage, lesson, subjects, hasModel } from "./examples";
import { planInputs, pinhole } from "./models";
import { localPage } from "./workflow";

const image = "data:image/png;base64,AAAA";
const root: Addition = { ...localPage(image, "City"), origin: { session: "private", node: "node" } };
describe("a book of connected pages", () => {
  it("keeps branches, notes and the original after a second choice", () => {
    const original = makeBook(root);
    const second = branch(original, { ...root, title: "Diagram", intent: "explain" });
    const third = branch(second, { ...root, title: "A room", intent: "inside" }, original.active);
    const edited = update(third, { memo: "Remember this" }, second.active);
    expect(edited.pages).toHaveLength(3);
    expect(trail(edited).map((p) => p.title)).toEqual(["City", "A room"]);
    expect(current({ ...edited, active: second.active }).memo).toBe("Remember this");
    expect(current(edited).image).toBe(image);
    expect(original.pages).toHaveLength(1);
  });
  it("keeps camera pins on the source picture and rejects invalid positions", () => {
    const start = makeBook(root);
    const cameraPin = { x: 0.1, y: 0.95 };
    const cameraAim = { x: 0.63, y: 0.25 };
    const kept = branch(start, { ...root, intent: "view", cameraPin, cameraAim });
    const data = JSON.parse(portable(kept));
    const page = current(readBook(data));
    expect(page.parent).toBe(start.active);
    expect(page.cameraPin).toEqual(cameraPin);
    expect(page.cameraAim).toEqual(cameraAim);
    expect(() => readBook(update(kept, { cameraAim: { x: 1.2, y: 0.5 } }))).toThrow("valid OpenFlipbook");
    for (const x of [-0.01, 1.1, "0.5", null, NaN]) {
      data.pages[1].cameraPin.x = x;
      expect(() => readBook(data)).toThrow("valid OpenFlipbook");
    }
  });
  it("restores local camera edits and drops all hosted identifiers", () => {
    const book = makeBook({
      ...root,
      tracks: {
        depth: initialTrack("depth"),
        garden: initialTrack("garden"),
        layout: initialTrack("layout"),
      },
    });
    const text = portable(book);
    expect(text).not.toContain("private");
    const restored = readBook(JSON.parse(text));
    expect(restored.id).not.toBe(book.id);
    expect(current(restored).tracks).toEqual(current(book).tracks);
    expect(current(readBook(book)).origin).toBeUndefined();
  });
  it("requires a real parent and disallows cycles and duplicate ids", () => {
    const book = branch(makeBook(root), root);
    for (const parent of ["missing", book.active, null])
      expect(() => readBook(update(book, { parent }))).toThrow();
    expect(() => readBook(update(book, { id: book.pages[0]!.id }))).toThrow();
    expect(() => readBook({ ...book, active: "x" })).toThrow();
    expect(() => readBook({ ...book, pages: [] })).toThrow();
    expect(() => branch({ ...book, pages: Array(MAX_PAGES).fill(current(book)) }, root)).toThrow();
  });
  it.each([
    "https://example.com/image.jpg",
    "data:image/svg+xml;base64,aA==",
    "blob:bad",
    "data:text/html;base64,aaaa",
  ])("disallows a non-raster source %s", (src) => {
    expect(() => readBook(makeBook({ ...root, image: src }))).toThrow();
  });
  it("rejects fake poses and out-of-frame selections", () => {
    expect(() => readBook(makeBook({ ...root, tracks: { depth: initialTrack("garden") } }))).toThrow();
    expect(() => readBook(makeBook({ ...root, rect: { x: 0.8, w: 0.8, y: 0, h: 1 } }))).toThrow();
  });
});
describe("portable size limits", () => {
  it("counts UTF-8 metadata and image bytes without serializing every pixel", () => {
    const book = makeBook({ ...root, title: "City 🌊" });
    expect(projectBytes(book)).toBe(new TextEncoder().encode(portable(book)).length);
    const reopened = readBook(JSON.parse(portable(book)));
    expect(projectBytes(reopened)).toBe(projectBytes(book));
    expect(current(reopened)).not.toHaveProperty("marker");
    const rest = BOOK_LIMIT - projectBytes(book);
    const full = update(book, { image: image + "A".repeat(rest) });
    expect(projectBytes(full)).toBe(BOOK_LIMIT);
    expect(() => portable(update(full, { title: "City 🌊!" }))).toThrow("150 MiB");
  });
  it("reopens a large lossless crop", () => {
    const large = image + "A".repeat(24_000_000);
    const book = makeBook({ ...root, image: large });
    expect(current(readBook(JSON.parse(portable(book)))).image.length).toBe(large.length);
  });
});
describe("picture choices", () => {
  it("offers a model only at the corresponding landmark", () => {
    const start = current(makeBook(examplePage("harbor", image)));
    expect(hasModel(start)).toBe(true);
    const water = selectMarker(subjects.harbor, 0.255, 0.73);
    expect(hasModel({ ...start, subject: "Conservatory" })).toBe(true);
    expect(hasModel({ ...start, subject: "Glasshouse", marker: null })).toBe(false);
    const selected = { ...start, subject: "Wheel", marker: water.name };
    expect(lesson(selected)).toBe("wheel");
    expect(hasModel(selected)).toBe(false);
    expect(lesson({ ...start, example: "wheel" })).toBe("gears");
    expect(lesson({ ...start, example: "gears" })).toBe("orrery");
  });
  it("keeps the selected rectangle inside the artwork", () => {
    expect(area(0.8, 0.98, 2, 0.5)).toEqual({ x: 0, y: 0.5, w: 1, h: 0.5 });
    expect(center(selectMarker([], 0, 0).rect)).toEqual({ x: 0.125, y: 0.18 });
  });
  it.each([
    [1672, 941],
    [1024, 1024],
    [320, 1200],
  ])("keeps the depth grid aligned at %dx%d", (w, h) => {
    const size = prepareDepth(w, h);
    expect(size.width % 14).toBe(0);
    expect(size.height % 14).toBe(0);
    expect(Math.max(size.width, size.height)).toBe(518);
    expect(Math.abs(size.width / size.height - w / h)).toBeLessThan(0.06);
  });
  it("rejects invalid and flat depth instead of inventing relief", () => {
    expect(() => depthRange(new Float32Array([0, Infinity]))).toThrow();
    expect(() => depthRange(new Float32Array([0.3, 0.3]))).toThrow();
    expect(depthRange(new Float32Array([1, 4, 2]))).toEqual({ low: 1, high: 4 });
  });
});
describe("model preparation", () => {
  it("converts vertical field of view and rightward yaw to a pinhole camera", () => {
    const { intrinsics: k, extrinsics: t } = pinhole({
      x: 3,
      z: -2,
      height: 1.75,
      tilt: 0,
      yaw: 90,
      fov: 90,
    });
    expect(k.fx).toBeCloseTo(360);
    expect(k.fx).toBe(k.fy);
    expect(t.position).toEqual([3, 1.75, -2]);
    expect(t.quaternion[1]).toBeCloseTo(-Math.SQRT1_2);
    expect(Math.hypot(...t.quaternion)).toBeCloseTo(1);
  });
  it("keeps estimated positions out of the authored camera set", () => {
    const p = current(makeBook({ ...root, tracks: { depth: initialTrack("depth") } }));
    expect(JSON.stringify(planInputs(p, "scene", "harbor", 45))).not.toContain("targetFrames");
    const inputs = planInputs({ ...p, tracks: { garden: initialTrack("garden") } }, "scene", "harbor", 45);
    expect(inputs.at(-1)).toMatchObject({
      model: "atlasChisel",
      input: { prompt: "harbor", targetFrames: expect.any(Array) },
    });
    expect(planInputs(p, "motion", "harbor", 45).every((x) => !("input" in x))).toBe(true);
  });
  it("binds the selected crop and mask to different requests", () => {
    const p = current(makeBook({ ...root, rect: area(0.2, 0.3, 0.2, 0.2) }));
    expect(planInputs(p, "edit", "paint", 0)[0]).toMatchObject({
      input: { mask_url: "local:selection-mask" },
    });
    expect(planInputs(p, "object", "paint", 0)[0]).toMatchObject({ input: { image_url: "local:crop" } });
    expect(planInputs(p, "reframe", "", 90)[0]).toMatchObject({ input: { horizontal_angle: 90 } });
  });
});
