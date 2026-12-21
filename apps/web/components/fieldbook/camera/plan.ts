export type Building = {
  x: number; y: number; w: number; h: number;
  height: number; wall: string; roof: string;
  shape: "gable" | "hip" | "flat";
};
export type Point = { x: number; y: number };
export const MAX_BUILDINGS = 80;
export const unit = 1000;
const minSpan = 10;
const limit = (n: number, max: number) => Math.min(max, Math.max(0, Math.round(n)));

export function mapCoords(x: number, y: number): Point {
  return { x:limit(x*unit,unit), y:limit(y*unit,unit) };
}

export function outline(a: Point, b: Point): Building | null {
  const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  if (w < minSpan || h < minSpan) return null;
  return { x:Math.min(a.x,b.x), y:Math.min(a.y,b.y), w, h,
    height:4, wall:"#f0c797", roof:"#b75333", shape:"gable" };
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
