import type { EntityBBox } from "@openflipbook/config";

export type Point = { x: number; y: number };
export type Camera = Point & { zoom: number; pin: string | null };
export type Size = { width: number; height: number };
export const fit: Camera = { x: 0.5, y: 0.5, zoom: 1, pin: null };
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function readCamera(key: string): Camera {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "null");
    if (!saved || ![saved.x, saved.y, saved.zoom].every(Number.isFinite)) return fit;
    const valid = (n: number) => n >= 0 && n <= 1;
    if (saved.zoom >= 1 && saved.zoom <= 10 && valid(saved.x) && valid(saved.y)) return saved;
  } catch { /* Storage can be unavailable in a local file. */ }
  return fit;
}

function bound(n: number, outer: number, size: number) {
  const edge = Math.min(0.5, outer / (2 * size));
  return clamp(n, edge, 1 - edge);
}

export function viewport(outer: Size, image: Size, camera: Camera) {
  const scale = Math.min(outer.width / image.width, outer.height / image.height) * camera.zoom;
  const width = image.width * scale, height = image.height * scale;
  const x = bound(camera.x, outer.width, width), y = bound(camera.y, outer.height, height);
  return { width, height, left: outer.width / 2 - x * width, top: outer.height / 2 - y * height, x, y };
}

export function imagePoint(rect: ReturnType<typeof viewport>, p: Point) {
  return { x: (p.x - rect.left) / rect.width, y: (p.y - rect.top) / rect.height };
}

// Keep the image point under the cursor or the midpoint of both fingers.
export function move(camera: Camera, outer: Size, image: Size, start: Point, end: Point, scale: number): Camera {
  const anchor = imagePoint(viewport(outer, image, camera), start);
  const zoom = clamp(camera.zoom * scale, 1, 10);
  const next = viewport(outer, image, { ...camera, zoom });
  const x = anchor.x - (end.x - outer.width / 2) / next.width;
  const y = anchor.y - (end.y - outer.height / 2) / next.height;
  return { ...camera, zoom, x: bound(x, outer.width, next.width), y: bound(y, outer.height, next.height) };
}

export function region(a: Point, b: Point): EntityBBox {
  const left = clamp(Math.min(a.x, b.x), 0, 1), top = clamp(Math.min(a.y, b.y), 0, 1);
  return { x_pct: left, y_pct: top, w_pct: clamp(Math.max(a.x, b.x), 0, 1) - left, h_pct: clamp(Math.max(a.y, b.y), 0, 1) - top };
}
