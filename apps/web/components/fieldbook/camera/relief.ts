import * as T from "three";
import { DEG } from "./track";

export function reliefPoint(u: number, v: number, light: number, aspect: number) {
  const distance = 1 / (0.36 + 0.64 * light);
  const half = distance * Math.tan(25 * DEG);
  return [(2 * u - 1) * half * aspect, (1 - 2 * v) * half, -distance];
}

export function reliefGeometry(cols: number, rows: number, pixels: Uint8ClampedArray, aspect: number) {
  const geometry = new T.BufferGeometry();
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const light = (i: number) => pixels[i * 4]! / 255;
  function triangle(a: number, b: number, c: number) {
    const values = [light(a), light(b), light(c)];
    if (Math.max(...values) - Math.min(...values) < 0.16) indices.push(a, b, c);
  }
  for (let i = 0; i < cols * rows; i++) {
    const u = (i % cols) / (cols - 1), v = Math.floor(i / cols) / (rows - 1);
    positions.push(...reliefPoint(u, v, light(i), aspect));
    uv.push(u, 1 - v);
    if (i % cols && i >= cols) {
      triangle(i - cols - 1, i - 1, i - cols);
      triangle(i - cols, i - 1, i);
    }
  }
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  return geometry;
}

export async function decode(url: string) {
  if (!/^data:image\/(png|jpe?g|webp|avif);base64,/i.test(url)) throw new Error("Use a local raster image.");
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

export async function makeRelief(scene: T.Scene, image: string, depth: string) {
  const [art, map] = await Promise.all([decode(image), decode(depth)]);
  const aspect = art.naturalWidth / art.naturalHeight;
  const sampler = document.createElement("canvas");
  const cols = sampler.width = Math.max(2, Math.round(320 * Math.min(aspect, 1)));
  const rows = sampler.height = Math.max(2, Math.round(320 / Math.max(aspect, 1)));
  const ctx = sampler.getContext("2d")!;
  ctx.drawImage(map, 0, 0, cols, rows);
  const geometry = reliefGeometry(cols, rows, ctx.getImageData(0, 0, cols, rows).data, aspect);
  const texture = new T.Texture(art);
  texture.colorSpace = T.SRGBColorSpace;
  texture.needsUpdate = true;
  const material = new T.MeshBasicMaterial({ map: texture });
  // A distant copy fills gaps where adjacent samples have different depths.
  const h = 6 * Math.tan(25 * DEG);
  const backdrop = new T.Mesh(new T.PlaneGeometry(h * aspect, h), material);
  backdrop.position.z = -3;
  scene.add(backdrop, new T.Mesh(geometry, material));
  return aspect;
}
