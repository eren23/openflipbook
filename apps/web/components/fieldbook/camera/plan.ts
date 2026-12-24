export type Building = {
  x: number; y: number; w: number; h: number;
  height: number; wall: string; roof: string;
  shape: "gable" | "hip" | "flat";
};
export type Point = { x: number; y: number };
export const MAX_BUILDINGS = 80;
export const SIDE = 48;
export const unit = 1000;
const minSpan = 10;
const limit = (n: number, max: number) => Math.min(max, Math.max(0, Math.round(n)));

export function mapSize(aspect: number) {
  return { width: SIDE * Math.min(aspect, 1), depth: SIDE / Math.max(aspect, 1) };
}

export function mapPoint({ x,y }: Point, aspect: number) {
  const { width, depth } = mapSize(aspect);
  return { x:(x / unit - 0.5) * width, z:(y / unit - 0.5) * depth };
}

export function heading(a: {x:number; z:number}, b: {x:number; z:number}) {
  return Math.atan2(b.x - a.x, a.z - b.z) * 180 / Math.PI;
}

export function mapCoords(x: number, y: number): Point {
  return { x:limit(x*unit,unit), y:limit(y*unit,unit) };
}

export function outline(a: Point, b: Point): Building | null {
  const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  if (w < minSpan || h < minSpan) return null;
  return { x:Math.min(a.x,b.x), y:Math.min(a.y,b.y), w, h,
    height:4, wall:"#f0c797", roof:"#b75333", shape:"gable" };
}

export function shift(box: Building, a: Point, b: Point) {
  return { ...box, x:limit(box.x + b.x - a.x, unit-box.w), y:limit(box.y + b.y - a.y, unit-box.h) };
}

export function resizeBuilding(box: Building, dx: number, dy: number): Building {
  const w = Math.max(minSpan, limit(box.w + dx, unit - box.x));
  const h = Math.max(minSpan, limit(box.h + dy, unit - box.y));
  return { ...box, w, h };
}

function validExtent(start: unknown, span: unknown) {
  return typeof start === "number" && Number.isInteger(start) && start >= 0
    && typeof span === "number" && Number.isInteger(span) && span >= minSpan && start + span <= unit;
}

function validColor(color: unknown) {
  return typeof color === "string" && /^#[\da-f]{6}$/i.test(color);
}

function validBuilding(box: unknown) {
  if (!box || typeof box !== "object" || Array.isArray(box)) return false;
  const b = box as Record<string,unknown>;
  return Object.keys(box).length === 8 && validExtent(b.x,b.w) && validExtent(b.y,b.h)
    && validColor(b.wall) && validColor(b.roof) && validStyle(b);
}

function validStyle(b: Record<string,unknown>) {
  return typeof b.height === "number" && b.height >= 1 && b.height <= 18
    && (b.shape === "gable" || b.shape === "hip" || b.shape === "flat");
}

export function validBuildings(list: unknown) {
  return Array.isArray(list) && list.length <= MAX_BUILDINGS && Array.from(list).every(validBuilding);
}
