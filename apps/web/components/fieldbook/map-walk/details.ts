import type { Book, Source } from "./route";

type Raster = Pick<ImageData, "data" | "width" | "height">;
type Region = { x: number; y: number; score: number };
function score({ width, data }: Raster, x: number, y: number, side: number) {
  let sum = 0,
    squares = 0,
    count = 0;
  for (let row = 0; row < side; row += 2) {
    for (let col = 0; col < side; col += 2) {
      const offset = 4 * ((row + y) * width + x + col);
      if (data[offset + 3]! < 128) continue;
      const luminance = 0.3 * data[offset]! + 0.6 * data[offset + 1]! + 0.1 * data[offset + 2]!;
      sum += luminance;
      squares += luminance * luminance;
      count++;
    }
  }
  return count < (side * side) / 5 ? 0 : Math.sqrt(Math.max(0, squares / count - (sum / count) ** 2));
}

// Suggest separate patches with local contrast when a street painting has no clear roof outlines.
export function details(source: Source, map: Raster): Book["landmarks"] {
  const side = Math.max(8, Math.floor(Math.min(map.width, map.height) / 5));
  const stride = Math.floor(side / 3),
    patches: Region[] = [],
    picked: Region[] = [];
  for (let y = 0; y + side <= map.height; y += stride) {
    for (let x = 0; x + side <= map.width; x += stride) {
      const contrast = score(map, x, y, side);
      if (contrast > 24) patches.push({ x, y, score: contrast });
    }
  }
  for (const p of patches.sort((a, b) => b.score - a.score)) {
    if (picked.some((q) => Math.abs(p.x - q.x) < side && Math.abs(p.y - q.y) < side)) continue;
    picked.push(p);
    if (picked.length === 6) break;
  }
  const scaleX = source.width / map.width,
    scaleY = source.height / map.height;
  return picked.map(({ x, y }, i) => ({
    id: "detail-" + (i + 1),
    label: "Detail " + (i + 1),
    source_rectangle: {
      left: Math.floor(x * scaleX),
      top: Math.floor(y * scaleY),
      width: Math.floor(side * scaleX),
      height: Math.floor(side * scaleY),
    },
  }));
}
