import { describe, expect, it } from "vitest";
import { MAX_BUILDINGS, outline, validBuildings } from "./plan";
import { detectRoofs, matchRoofs, roofColor } from "./roofs";

function plan(width = 240, height = 160) {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  function paint(x: number, y: number, w: number, h: number, color: number[]) {
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) data.set(color, (j * width + i) * 4);
    }
  }
  return { data, width, height, paint };
}

const tile = [175, 75, 45];
const slate = [55, 88, 111];

describe("Map roof suggestions", () => {
  it("finds separate footprints with ridge lines, shading and a chimney", () => {
    const map = plan();
    map.paint(24, 16, 48, 16, tile);
    map.paint(24, 32, 48, 16, [132, 52, 34]);
    map.paint(24, 31, 48, 2, [229, 177, 128]);
    map.paint(54, 22, 6, 6, [240, 240, 240]);
    map.paint(78, 16, 36, 32, slate);
    const roofs = detectRoofs(map, []);
    expect(roofs).toHaveLength(2);
    expect(validBuildings(roofs)).toBe(true);
    expect(roofs).toContainEqual(expect.objectContaining({ x: 100, y: 100, w: 200, h: 200 }));
    expect(roofs).toContainEqual(
      expect.objectContaining({ x: 325, y: 100, w: 150, h: 200, roof: "#37586f" }),
    );
  });
  it("normalizes portrait maps, supports gray ink and pale shapes on dark maps", () => {
    const map = plan(120, 320);
    map.paint(0, 0, 120, 320, [65, 65, 65]);
    map.paint(12, 48, 36, 48, [221, 221, 221]);
    map.paint(60, 160, 24, 40, [9, 9, 9]);
    const roofs = detectRoofs(map, []);
    expect(roofs).toHaveLength(2);
    expect(roofs).toContainEqual(expect.objectContaining({ x: 100, y: 150, w: 300, h: 150 }));
    expect(roofs).toContainEqual(expect.objectContaining({ x: 500, y: 500, w: 200, h: 125 }));
  });
  it("can sample a roof color and keep roofs with similar tones", () => {
    const map = plan();
    map.paint(10, 40, 30, 18, tile);
    map.paint(60, 60, 30, 18, [190, 88, 53]);
    map.paint(150, 80, 40, 29, slate);
    const color = roofColor(map, { x: 85, y: 301 });
    expect(color).toEqual(tile);
    expect(roofColor(map, { x: 1000, y: 1000 })).toEqual([255, 255, 255]);
    expect(detectRoofs(map, [], color)).toHaveLength(2);
    expect(detectRoofs(map, [], slate)).toHaveLength(1);
  });
  it("ignores a flat image, long roads, scattered marks, vegetation and transparent ink", () => {
    const map = plan();
    expect(detectRoofs(map, [])).toEqual([]);
    map.paint(30, 0, 12, 160, slate);
    map.paint(100, 50, 90, 4, tile);
    map.paint(130, 100, 36, 25, [63, 147, 66]);
    map.paint(110, 66, 23, 20, [0, 0, 0, 0]);
    for (let x = 0; x < 240; x += 7) map.paint(x, 10, 2, 3, [4, 5, 6]);
    expect(detectRoofs(map, [])).toEqual([]);
    expect(detectRoofs(map, [], [63, 147, 66])).toHaveLength(1);
  });
  it("skips a waterway between bridges unless the user samples its color", () => {
    const map = plan();
    const water = [82, 161, 187];
    map.paint(88, 0, 31, 160, water);
    map.paint(78, 36, 51, 10, [255, 255, 255]);
    map.paint(78, 92, 51, 10, [255, 255, 255]);
    expect(detectRoofs(map, [])).toEqual([]);
    expect(detectRoofs(map, [], water)).toHaveLength(1);
  });
  it("matches the pattern of a traced roof and copies its edited shape and height", () => {
    const map = plan();
    const original = {
      ...outline({ x: 100, y: 100 }, { x: 250, y: 300 })!,
      height: 6,
      shape: "flat" as const,
    };
    expect(matchRoofs(map, [original], original)).toEqual([]);
    for (const x of [24, 96, 168]) {
      map.paint(x, 16, 36, 32, tile);
      map.paint(x, 32, 36, 16, slate);
    }
    const matches = matchRoofs(map, [original], original);
    expect(matches).toHaveLength(2);
    expect(matches).toContainEqual({ ...original, x: 400 });
    expect(matches).toContainEqual({ ...original, x: 700 });
    expect(matchRoofs(map, [original, ...matches], original)).toEqual([]);
  });
  it("clamps rounding at the lower right edge before sampling a pattern", () => {
    const map = plan(100, 100);
    const edge = outline({ x: 805, y: 805 }, { x: 1000, y: 1000 })!;
    expect(matchRoofs(map, [edge], edge)).toEqual([]);
  });
  it("skips overlaps with existing buildings, leaves the input alone and stops at capacity", () => {
    const map = plan(400, 400);
    for (let i = 0; i < 100; i++) map.paint((i % 10) * 40 + 5, Math.floor(i / 10) * 40 + 5, 20, 19, tile);
    const original = outline({ x: 0, y: 0 }, { x: 40, y: 40 })!;
    const roofs = detectRoofs(map, [original]);
    expect(roofs).toHaveLength(MAX_BUILDINGS - 1);
    expect(roofs.every((b) => b.x > 40 || b.y > 40)).toBe(true);
    expect(validBuildings([original, ...roofs])).toBe(true);
    expect(detectRoofs(map, [original, ...roofs])).toEqual([]);
    expect(new Set(roofs.map((b) => b.x + "," + b.y)).size).toBe(roofs.length);
  });
});
