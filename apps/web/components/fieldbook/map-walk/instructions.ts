import { detectRoofs, roofMap } from "../camera/roofs";
import { unit } from "../camera/plan";
import { details } from "./details";
import {
  camera,
  bearing,
  directions,
  limit,
  valid,
  type Camera,
  type Book,
  type Source,
  type Point,
} from "./route";

type Targets = Book["landmarks"];
type Draft = { source: Source; cameras: Camera[]; targets: Targets; active: number };
const wrap = (angle: number) => ((angle + 540) % 360) - 180;

export async function scan(source: Source): Promise<Targets> {
  const raster = await roofMap(source.image);
  const boxes = detectRoofs(raster, []).slice(0, 8);
  if (!boxes.length) return details(source, raster);
  return boxes.map(({ x, y, w, h }, i) => {
    const left = Math.floor((x * source.width) / unit),
      top = Math.floor((y * source.height) / unit);
    const width = Math.min(source.width - left, Math.ceil((w * source.width) / unit));
    const height = Math.min(source.height - top, Math.ceil((h * source.height) / unit));
    return {
      id: "roof-" + (i + 1),
      label: "Roof " + (i + 1),
      source_rectangle: { left, top, width, height },
    };
  });
}
function anchor(source: Source, target: Targets[number]) {
  const r = target.source_rectangle;
  return { x: (r.left + r.width / 2) / source.width, y: (r.top + r.height / 2) / source.height };
}
function match(d: Draft, name: string) {
  const search = name.trim().toLowerCase().replace(/^the /, "");
  const hits = d.targets.filter((t) => t.id === search || t.label.toLowerCase().includes(search));
  if (!search || hits.length !== 1) throw Error("Choose one landmark by name from the list.");
  return anchor(d.source, hits[0]!);
}
function lens(d: Draft, i: number) {
  const c = d.cameras[i];
  if (!c) throw Error("Choose a camera on the path.");
  const step = directions(d.source, d.cameras, d.targets)?.checkpoints[i];
  return { c, step, heading: bearing(d.source, c, step?.heading_degrees ?? 0) };
}
export function subjects(d: Draft) {
  const { step, heading } = lens(d, d.active);
  return d.targets.map((target) => {
    const point = anchor(d.source, target);
    const p = d.cameras[d.active]!.point;
    const degrees = wrap(bearing(d.source, { ...camera(p), aim: point }, 0) - heading);
    const here = point.x === p.x && point.y === p.y;
    const relative = here
      ? "here"
      : Math.abs(degrees) < 3
        ? "ahead"
        : Math.round(Math.abs(degrees)) + "° " + (degrees > 0 ? "right" : "left");
    return { ...target, relative: step ? relative : "", point };
  });
}
// Measure the gap to the full rectangle in the original map pixels.
function outlineGap(source: Source, a: Point, b: Point, rect: Targets[number]["source_rectangle"]) {
  const left = rect.left - a.x * source.width;
  const top = rect.top - a.y * source.height;
  const right = left + rect.width;
  const bottom = top + rect.height;
  const dx = (b.x - a.x) * source.width;
  const dy = (b.y - a.y) * source.height;
  const lengthSquared = dx * dx + dy * dy;

  // A minimum occurs at an endpoint, an edge crossing or the projection of a corner.
  const times = [0, 1];
  if (dx) times.push(left / dx, right / dx);
  if (dy) times.push(top / dy, bottom / dy);
  for (const x of [left, right]) {
    for (const y of [top, bottom]) times.push((x * dx + y * dy) / lengthSquared);
  }
  const gap = (t: number) =>
    Math.hypot(Math.max(0, left - t * dx, t * dx - right), Math.max(0, top - t * dy, t * dy - bottom));
  return Math.min(...times.filter((t) => t >= 0 && t <= 1).map(gap));
}

export function nearestOutlines({ source, cameras, active, targets }: Draft) {
  const index = Math.min(active, cameras.length - 2);
  const a = cameras[index]?.point;
  const b = cameras[index + 1]?.point;
  if (!a || !b || !targets.length || (a.x === b.x && a.y === b.y)) return null;
  const matches = targets
    .map(({ label, source_rectangle }) => ({ label, gap: outlineGap(source, a, b, source_rectangle) }))
    .sort((x, y) => x.gap - y.gap)
    .slice(0, 3);
  return { from: index + 1, to: index + 2, matches };
}

function along(a: Point, b: Point, t: number) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
function countOf(n: string) {
  const count = Number(n);
  if (!Number.isInteger(count) || count < 2 || count > limit) throw Error("Choose 2 to 12 views.");
  return count;
}
function walk(d: Draft, parts: RegExpMatchArray) {
  const [, start, end, n] = parts;
  const from = match(d, start!),
    to = match(d, end!);
  const count = countOf(n ?? "4");
  return Array.from({ length: count }, (_, i) => camera(along(from, to, i / (count - 1))));
}
function divide(d: Draft, n: string) {
  const count = countOf(n),
    next = d.cameras.slice();
  if (next.length < 2 || count <= next.length)
    throw Error("Use at least two cameras. Choose more views than you have.");
  while (next.length < count) {
    const distances = next.map(({ point: p }, i) => {
      const q = next[i - 1]?.point ?? p;
      return Math.hypot((q.x - p.x) * d.source.width, (q.y - p.y) * d.source.height);
    });
    const index = distances.indexOf(Math.max(...distances));
    next.splice(index, 0, camera(along(next[index - 1]!.point, next[index]!.point, 0.5)));
  }
  return next;
}
function rotate(d: Draft, i: number, sign: number, angle: number) {
  if (angle < 1 || angle > 180) throw Error("Turn by 1 to 180 degrees.");
  const { c, heading } = lens(d, i);
  return sight(d, c, heading + sign * angle);
}
function sight(d: Draft, c: Camera, heading: number) {
  const rad = (heading * Math.PI) / 180;
  const dx = Math.sin(rad) / d.source.width,
    dy = -Math.cos(rad) / d.source.height;
  const bound = (pos: number, delta: number) =>
    Math.abs(delta) < 1e-12 ? Infinity : (delta > 0 ? 1 - pos : -pos) / delta;
  const dist = Math.min(80, bound(c.point.x, dx), bound(c.point.y, dy)) * 0.99;
  if (dist < 0.01) throw Error("Move away from the map edge before you turn.");
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  return { x: clamp(c.point.x + dist * dx), y: clamp(c.point.y + dist * dy) };
}
function step(d: Draft, side: string, amount: number) {
  if (!(amount > 0)) throw Error("Choose a positive step in map pixels.");
  const { c, heading } = lens(d, d.active);
  const angle = ((heading + (side === "right" ? 90 : -90)) * Math.PI) / 180;
  const point = {
    x: c.point.x + (amount * Math.sin(angle)) / d.source.width,
    y: c.point.y - (amount * Math.cos(angle)) / d.source.height,
  };
  if (Math.min(point.x, point.y) < 0 || Math.max(point.x, point.y) > 1)
    throw Error("Use a smaller step inside the map.");
  const next = { ...c, point };
  const cameras = d.cameras.slice();
  cameras.splice(
    d.active,
    1,
    { ...c, aim: c.aim ?? sight(d, c, heading) },
    { ...next, aim: sight(d, next, heading) },
  );
  return { cameras, active: d.active + 1 };
}
function movement(d: Draft, text: string) {
  const slide = text.match(/^step (left|right) (\d+) (?:pixels|px)$/);
  if (slide) return step(d, slide[1]!, Number(slide[2]));
  if (text === "look back" || text === "turn around") return aim(d, d.active, rotate(d, d.active, 1, 180));
  if (/^(?:return|go back) to (?:the )?start$/.test(text) && d.cameras.length > 1) {
    const first = d.cameras[0]!;
    const home = { ...first, aim: first.aim ?? d.cameras[1]!.point };
    return { cameras: [...d.cameras, home], active: d.cameras.length };
  }
  throw Error("Try “Turn camera 2 left 25 degrees” or “Take 6 views”.");
}
function aim(d: Draft, i: number, point: Point) {
  lens(d, i);
  return { cameras: d.cameras.map((c, index) => (index === i ? { ...c, aim: point } : c)), active: i };
}
function turnCamera(d: Draft, turn: RegExpMatchArray) {
  const i = turn[1] ? Number(turn[1]) - 1 : d.active;
  return aim(d, i, rotate(d, i, turn[2] === "left" ? -1 : 1, Number(turn[3] ?? 30)));
}
function interpret(d: Draft, text: string) {
  const route = text.match(
    /^(?:walk|go) from (.+?) to (.+?)(?: (?:in|with) (\d+) (?:views|stops|cameras))?$/,
  );
  if (route) return { cameras: walk(d, route), active: 0 };
  const add = text.match(/^(?:use|take|make|plan) (\d+) (?:views|stops|cameras)(?: along the path)?$/);
  if (add) return { cameras: divide(d, add[1]!), active: 0 };
  const face = text.match(/^(?:aim|point|turn|look)(?: camera (\d+))? (?:at|toward|towards) (.+)$/);
  if (face) return aim(d, face[1] ? Number(face[1]) - 1 : d.active, match(d, face[2]!));
  const turn = text.match(/^turn(?: camera (\d+))? (left|right)(?: (\d+)(?: degrees|°)?)?$/);
  if (turn) return turnCamera(d, turn);
  return movement(d, text);
}
export function direct(d: Draft, text: string) {
  const next = interpret(d, text.trim().toLowerCase().replace(/[.!]$/, "").replace(/\s+/g, " "));
  if (!valid(next.cameras)) throw Error("Keep separate stops and targets. Use up to 12 views.");
  return next;
}

export function estimate(count: number, repairs = 0) {
  return {
    pictures: count + repairs,
    art: (count + repairs) * 0.15,
    motion: count >= 3 && count <= 10 ? 0.785 : null,
  };
}
