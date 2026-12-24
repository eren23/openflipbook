import { canStand, clamp, pots, sample, type Frame, type Pose, type SceneKind } from "./track";

type Point = Pick<Pose, "x" | "z">;
const center = { x: 0, z: 0 };
const radius = (p: Point) => Math.hypot(p.x, p.z);
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

function closest(a: Point, b: Point, p: Point) {
  const x = b.x - a.x, z = b.z - a.z;
  const lengthSquared = x*x + z*z;
  if (!lengthSquared) return distance(a,p);
  const t = clamp(((p.x - a.x)*x + (p.z - a.z)*z) / lengthSquared, 0, 1);
  return Math.hypot(a.x + x*t - p.x, a.z + z*t - p.z);
}

// Clip the segment to one side of the doorways before testing the curved wall.
function hitsWall(a: Point, b: Point, side: number) {
  if (side * a.x > side * b.x) [a,b] = [b,a];
  if (side * b.x <= 1.32) return false;
  if (side * a.x < 1.32) {
    const x = 1.32 * side;
    a = { x, z: a.z + (b.z - a.z)*(x - a.x)/(b.x - a.x) };
  }
  return Math.max(radius(a),radius(b)) > 5.7 && closest(a,b,center) < 6.3;
}

function clear(a: Point, b: Point, citrus: boolean) {
  if (closest(a,b,center) < 1.24 || hitsWall(a,b,1) || hitsWall(a,b,-1)) return false;
  return !citrus || pots.every(p => closest(a,b,p) > 0.72);
}

function ring(radius: number, count: number) {
  return Array.from({ length:count }, (_,i) => ({
    x: radius * Math.sin(i*2*Math.PI/count),
    z: radius * Math.cos(i*2*Math.PI/count),
  }));
}

const waypoints = [...ring(1.6,12), ...ring(3.8,12), ...ring(7.5,12), {x:0,z:5.35}, {x:0,z:-5.35}];

function detour(from: Point, to: Point, citrus: boolean) {
  const next = new Map<Point,Point[]>();
  next.set(from,[]);
  for (const [a,via] of next) {
    if (clear(a,to,citrus)) return via;
    const available = waypoints.filter(p => !next.has(p) && clear(a,p,citrus));
    available.sort((p,q) => distance(p,to) - distance(q,to));
    for (const point of available) next.set(point, [...via,point]);
  }
  return null;
}

function insertDetour(result: Frame[], start: Frame, end: Frame, via: Point[]) {
  const points = [start.pose, ...via, end.pose];
  const lengths = points.slice(1).map((p,i) => distance(points[i]!,p));
  const total = lengths.reduce((a,b) => a+b,0);
  let progress = 0;
  for (const [i,point] of via.entries()) {
    progress += lengths[i]!;
    const at = start.at + (end.at - start.at) * progress / total;
    if (at <= result.at(-1)!.at || at >= end.at) return false;
    const pose = sample([{ ...start, at:0 },{ ...end, at:end.at - start.at }],at - start.at);
    result.push({ at, pose:{ ...pose,...point } });
  }
  return true;
}

export function playbackPath(path: Frame[], scene: SceneKind, citrus: boolean): Frame[] | null {
  if (scene !== "garden") return path;
  const result: Frame[] = [];
  for (const frame of path) {
    if (!canStand(frame.pose.x,frame.pose.z,citrus)) return null;
    const start = result.at(-1);
    if (start && !clear(start.pose,frame.pose,citrus)) {
      const via = detour(start.pose,frame.pose,citrus);
      if (!via || !insertDetour(result,start,frame,via)) return null;
    }
    result.push(frame);
  }
  return result;
}
