import { imageLedRouteIntent } from "../../../lib/image-led-route-intent";
import type { ImageLedPoint as Point } from "../../../lib/image-led-walk";

type Input = Parameters<typeof imageLedRouteIntent>[0];
export type { Point };
export type Source = Input["source"] & { name: string; image: string };
export type Frame = {
  name: string;
  image: string;
  sha256: string;
  observations?: Record<string, string>;
};
export type Book = {
  title: string;
  source: Source;
  landmarks: Input["landmarks"];
  points: Point[];
  frames: Frame[];
  paths?: { title: string; points: Point[] }[];
  otherExit?: { point: Point; frame: Frame };
};

export function switchExit(book: Book): Book {
  const { otherExit, frames, points } = book;
  if (!otherExit || !frames.length || points.length !== frames.length) return book;
  return {
    ...book,
    frames: [...frames.slice(0, -1), otherExit.frame],
    points: [...points.slice(0, -1), otherExit.point],
    otherExit: { frame: frames.at(-1)!, point: points.at(-1)! },
  };
}
export type Camera = {
  point: Point;
  aim: Point | null;
  angle: number;
  height: "Street" | "Low" | "Rooftop";
};
export type Action = "add" | "move" | "aim";
export const camera = (point: Point): Camera => ({ point, aim: null, height: "Street", angle: 70 });
export const limit = 12;

function same(a: Point, b: Point) {
  return a.x === b.x && a.y === b.y;
}

export function change(cameras: Camera[], index: number, action: Action, point: Point) {
  if (action === "add" && cameras.length === limit) return cameras;
  const target = cameras[index];
  if (action !== "add" && !target) return cameras;
  const next = cameras.slice();
  if (action === "add") next.push(camera(point));
  if (action === "move") next[index] = { ...target!, point };
  if (action === "aim") next[index] = { ...target!, aim: point };
  return valid(next) ? next : cameras;
}

export function valid(cameras: Camera[]) {
  return (
    cameras.length <= limit &&
    cameras.every(({ point, aim }, i) => {
      const previous = cameras[i - 1];
      if (previous && same(point, previous.point)) return false;
      return !aim || !same(point, aim);
    })
  );
}

export function directions(source: Source, cameras: Camera[], landmarks: Book["landmarks"]) {
  const points = cameras.map((c) => c.point);
  if (points.length < 2) return null;
  return imageLedRouteIntent({ source, points, landmarks, checkpointIndex: 0 });
}

export function bearing(source: Source, c: Camera, routeAngle: number) {
  if (!c.aim) return routeAngle;
  const dx = (c.aim.x - c.point.x) * source.width,
    dy = (c.point.y - c.aim.y) * source.height;
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

export function plan(source: Source, cameras: Camera[], landmarks: Book["landmarks"]) {
  const route = directions(source, cameras, landmarks);
  if (!route || !valid(cameras)) throw Error("Choose at least two different positions.");
  const shots = cameras.map((c, i) => ({
    ...c,
    position: i + 1,
    look_degrees: bearing(source, c, route.checkpoints[i]!.heading_degrees),
    predecessor_position: i || null,
  }));
  return {
    kind: "map-camera-plan-v1",
    source: { name: source.name, sha256: source.sha256, width: source.width, height: source.height },
    basis: "Use image coordinates. Treat height and angle as creative directions.",
    landmarks,
    route,
    shots,
  };
}

export function region(source: Source, points: Point[], zoom: number, center: Point) {
  const width = source.width / zoom,
    height = source.height / zoom;
  const left = Math.max(0, Math.min(source.width - width, center.x * source.width - width / 2));
  const top = Math.max(0, Math.min(source.height - height, center.y * source.height - height / 2));
  const positions = points.map((p) => ({
    x: (p.x * source.width - left) / width,
    y: (p.y * source.height - top) / height,
  }));
  return { left, top, width, height, positions };
}

export function labelSide(points: Point[], index: number, overview = false) {
  if (overview) return "center";
  const point = points[index]!;
  const crowded = (other: Point) =>
    Math.abs(other.x - point.x) < 0.075 && Math.abs(other.y - point.y) < 0.19;
  if (!points.some((p, i) => i !== index && crowded(p))) return "center";
  if (point.x < 0.19) return "right";
  if (point.x > 0.81) return "left";
  return index % 2 ? "right" : "left";
}
export function normalize(source: Source, box: ReturnType<typeof region>, at: Point): Point {
  return {
    x: (box.left + at.x * box.width) / source.width,
    y: (box.top + at.y * box.height) / source.height,
  };
}

export function focus(source: Source, points: Point[]) {
  if (!points.length) return { zoom: 1, center: { x: 0.5, y: 0.5 } };
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const x1 = Math.min(...xs),
    x2 = Math.max(...xs),
    y1 = Math.min(...ys),
    y2 = Math.max(...ys);
  const span = Math.max(x2 - x1, y2 - y1);
  const zoom = Math.max(1, Math.min(16, 0.56 / span, source.width / 70, source.height / 70));
  // Leave room for labels on the right of a narrow vertical path.
  const space = zoom > 1 && (x2 - x1) * zoom < 0.18 ? 0.18 / zoom : 0;
  return { zoom, center: { x: Math.min(1, (x1 + x2) / 2 + space), y: (y1 + y2) / 2 } };
}

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const unit = (v: unknown) => typeof v === "number" && v >= 0 && v <= 1;
function position(value: unknown) {
  if (!object(value) || !unit(value.x) || !unit(value.y))
    throw Error("Keep the camera and its target inside the map.");
  return { x: value.x as number, y: value.y as number };
}
function restoreCamera(value: unknown): Camera {
  if (!object(value)) throw Error("Check the camera record.");
  const { point, aim, height, angle } = value;
  if (height !== "Street" && height !== "Low" && height !== "Rooftop") throw Error("Check the viewpoint.");
  if (typeof angle !== "number" || angle < 35 || angle > 105 || angle % 5 !== 0)
    throw Error("Check the view angle.");
  return { point: position(point), aim: aim === null ? null : position(aim), height, angle };
}
function matchingMap(expected: unknown, source: Source) {
  return (
    object(expected) &&
    expected.sha256 === source.sha256 &&
    expected.width === source.width &&
    expected.height === source.height
  );
}
export function restore(source: Source, data: unknown): Camera[] {
  if (!object(data) || data.kind !== "map-camera-plan-v1")
    throw Error("Choose a camera plan from this editor.");
  if (!matchingMap(data.source, source)) throw Error("Open the matching map first.");
  if (!Array.isArray(data.shots) || data.shots.length < 2 || data.shots.length > limit)
    throw Error("Use a plan with 2 to 12 cameras.");
  const cameras = data.shots.map(restoreCamera);
  if (!valid(cameras)) throw Error("Check the camera positions in this file.");
  return cameras;
}

export function importedTargets(source: Source, values: unknown, cameras: Camera[]): Book["landmarks"] {
  if (values === undefined) return [];
  if (!Array.isArray(values) || values.length > 8) throw Error("Choose up to eight roof outlines.");
  const targets = values.map((entry, i) => {
    const detail = entry?.id === "detail-" + (i + 1);
    if ((!detail && entry?.id !== "roof-" + (i + 1)) || !object(entry.source_rectangle))
      throw Error("Choose the original map and camera plan.");
    const { left, top, width, height } = entry.source_rectangle;
    return {
      id: (detail ? "detail-" : "roof-") + (i + 1),
      label: (detail ? "Detail " : "Roof ") + (i + 1),
      source_rectangle: { left, top, width, height },
    };
  });
  directions(source, cameras, targets);
  return targets;
}
