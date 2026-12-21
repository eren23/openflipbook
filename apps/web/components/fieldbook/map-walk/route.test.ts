import { expect, it } from "vitest";
import {
  camera,
  change,
  focus,
  normalize,
  region,
  plan,
  bearing,
  directions,
  valid,
  restore,
  labelSide,
  switchExit,
} from "./route";

it("keeps the path fixed while labels alternate on a narrow span", () => {
  const points = [0.2, 0.3, 0.4, 0.8].map((y) => ({ x: 0.5, y }));
  const original = structuredClone(points);
  expect(points.map((_, i) => labelSide(points, i))).toEqual(["left", "right", "left", "center"]);
  expect(points).toEqual(original);
});

const map = { name: "Map", width: 1672, height: 941, image: "private artwork", sha256: "f".repeat(64) };
const points = [
  [780, 462],
  [786, 444],
  [783, 425],
  [788, 408],
].map(([x, y]) => ({ x: x! / map.width, y: y! / map.height }));
const route = points.map(camera);

it("changes only the last point and painting when taking the other street", () => {
  const picture = (name: string) => ({ name, image: name, sha256: name });
  const otherExit = { point: { x: 0.6, y: 0.4 }, frame: picture("garden") };
  const book = {
    source: map,
    landmarks: [],
    title: "Test",
    points,
    frames: points.map((_, i) => picture(String(i))),
    otherExit,
  };
  const garden = switchExit(book);
  expect(garden.points.slice(0, -1)).toEqual(points.slice(0, -1));
  expect(garden.frames.at(-1)).toEqual(otherExit.frame);
  expect(garden.points.at(-1)).toEqual(otherExit.point);
  expect(switchExit(garden)).toEqual(book);
});

it("uses the pixel directions of both bends and carries the final direction forward", () => {
  const file = plan(map, route, []);
  expect(file.route.checkpoints.map((c) => c.turn)).toEqual(["start", "left", "right", "end"]);
  expect(file.shots.map((c) => c.look_degrees)).toEqual([18.434949, 351.027373, 16.38954, 16.38954]);
  expect(file.shots.map((c) => c.predecessor_position)).toEqual([null, 1, 2, 3]);
  expect(file.source).not.toHaveProperty("image");
});
it("keeps a camera target separate from the path direction", () => {
  const free = change(route, 0, "aim", { ...points[0]!, x: 1 });
  expect(plan(map, free, []).route).toEqual(directions(map, route, []));
  expect(bearing(map, free[0]!, 32)).toBe(90);
  expect(route[0]?.aim).toBeNull();
  expect(change(free, 0, "move", free[0]!.aim!)).toBe(free);
});
it("rejects degenerate steps and single-position plans", () => {
  expect(change(route, 1, "move", points[0]!)).toBe(route);
  expect(change(route, 3, "add", points[3]!)).toBe(route);
  expect(change(route, 9, "aim", points[2]!)).toBe(route);
  expect(change(route, 1, "aim", points[1]!)).toBe(route);
  expect(() => plan(map, route.slice(0, 1), [])).toThrow();
  expect(() => plan(map, [camera({ x: -2, y: 0 }), route[1]!], [])).toThrow();
});
it("allows loops and limits the path to twelve stops", () => {
  const full = [...route, ...route, ...route];
  expect(valid(full)).toBe(true);
  expect(change(full, 0, "add", { x: 1, y: 1 })).toBe(full);
  expect(valid([...full, route[1]!])).toBe(false);
});
it("restores only camera inputs and computes directions again", () => {
  const file = plan(map, route, []);
  const draft = JSON.parse(JSON.stringify(file));
  draft.route.checkpoints[0].heading_degrees = 99;
  draft.shots[0].look_degrees = 99;
  draft.shots[0].image = "discard";
  const next = restore(map, draft);
  expect(next).toEqual(route);
  expect(plan(map, next, [])).toEqual(file);
  expect(() => restore({ ...map, sha256: "a".repeat(64) }, file)).toThrow(/matching/);
});
it.each(["point", "aim", "angle", "height", "length", "duplicate"])(
  "keeps an invalid %s out of the editor",
  (key) => {
    const file = JSON.parse(JSON.stringify(plan(map, route, [])));
    if (key === "point") file.shots[0].point = { x: -1, y: 0 };
    if (key === "aim") file.shots[0].aim = file.shots[0].point;
    if (key === "angle") file.shots[0].angle = 1;
    if (key === "height") file.shots[0].height = "Sky";
    if (key === "length") file.shots = [];
    if (key === "duplicate") file.shots[1] = file.shots[0];
    expect(() => restore(map, file)).toThrow();
  },
);
it.each([map, { ...map, width: 900, height: 1800 }])(
  "round trips placement in a cropped map of width $width",
  (source) => {
    const { zoom, center } = focus(source, points);
    const box = region(source, points, zoom, center);
    for (const [i, p] of box.positions.entries()) {
      const actual = normalize(source, box, p);
      expect(actual.x).toBeCloseTo(points[i]!.x, 10);
      expect(actual.y).toBeCloseTo(points[i]!.y, 10);
      expect(Math.min(p.x, p.y, 1 - p.x, 1 - p.y)).toBeGreaterThan(0.1);
    }
    const edge = region(source, [], 5, { x: 1, y: 0 });
    expect(edge.top).toBe(0);
    expect(edge.left + edge.width).toBeCloseTo(source.width);
  },
);
