import { expect, it } from "vitest";
import { nearestOutlines } from "./instructions";
import { camera } from "./route";

const source = { name: "Test", width: 1600, height: 500, sha256: "1".repeat(64), image: "" };
const point = (x: number, y: number) => camera({ x: x / source.width, y: y / source.height });
function box(label: string, left: number, top: number, width: number, height: number) {
  return { id: label, label, source_rectangle: { left, top, width, height } };
}

it("ranks long edges in source pixels in both directions and keeps tied entries in their original order", () => {
  const targets = [
    box("Far", 800, 100, 25, 30),
    box("East", 425, 240, 40, 20),
    box("Bridge", 100, 246, 305, 10),
    box("West", 320, 240, 55, 20),
  ];
  const draft = { source, targets, active: 0 };
  const path = [point(400, 150), point(400, 350)];
  for (const cameras of [path, [...path].reverse()]) {
    expect(nearestOutlines({ ...draft, cameras })?.matches).toEqual([
      { label: "Bridge", gap: 0 },
      { label: "East", gap: 25 },
      { label: "West", gap: 25 },
    ]);
  }
  expect(targets[0]?.id).toBe("Far");
  expect(nearestOutlines({ ...draft, cameras: path.slice(0, 1) })).toBeNull();
  expect(nearestOutlines({ ...draft, cameras: [path[0]!, path[0]!] })).toBeNull();
  expect(nearestOutlines({ ...draft, targets: [], cameras: path })).toBeNull();
});

it("measures the nearest diagonal corner and stops at the end of the segment", () => {
  const cameras = [point(100, 100), point(300, 300)];
  const targets = [box("Beyond", 330, 340, 20, 20), box("Pier", 200, 150, 20, 20)];
  const leg = nearestOutlines({ source, targets, cameras, active: 1 });
  expect(leg?.matches[0]?.gap).toBeCloseTo(30 / Math.SQRT2);
  expect(leg?.matches[1]?.gap).toBeCloseTo(50);
});
