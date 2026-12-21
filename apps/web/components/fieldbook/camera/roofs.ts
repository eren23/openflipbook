import { canvas, decode } from "../images";
import { mapCoords, MAX_BUILDINGS, outline, unit, type Building, type Point } from "./plan";

type Raster = Pick<ImageData, "data" | "width" | "height">;
type Color = readonly number[];
type Candidate = { box: Building; score: number };
type Region = { x: number; y: number; w: number; h: number; count: number };
type Grid = { width: number; mask: Uint8Array; queue: Int32Array };

export async function roofMap(image: string): Promise<Raster> {
  const art = await decode(image);
  const scale = Math.min(1, 640 / Math.max(art.width, art.height));
  const w = Math.max(1, Math.round(art.width * scale));
  const h = Math.max(1, Math.round(art.height * scale));
  const context = canvas(w, h);
  context.drawImage(art, 0, 0, w, h);
  return context.getImageData(0, 0, w, h);
}

export function roofColor({ data, width, height }: Raster, p: Point) {
  const pixel = (n: number, size: number) => Math.min(size - 1, Math.floor((n * size) / unit));
  const offset = (pixel(p.x, width) + pixel(p.y, height) * width) * 4;
  return Array.from(data.subarray(offset, offset + 3));
}

function tones({ data, width, height }: Raster, sample?: Color) {
  const field = new Uint8Array(width * height);
  for (let i = 0; i < field.length; i++) {
    if (data[4 * i + 3]! < 128) {
      field[i] = 255;
      continue;
    }
    const r = data[4 * i]!,
      g = data[4 * i + 1]!,
      b = data[4 * i + 2]!;
    field[i] = sample
      ? Math.max(Math.abs(r - sample[0]!), Math.abs(g - sample[1]!), Math.abs(b - sample[2]!))
      : (3 * r + 6 * g + b) / 10;
  }
  return field;
}

// Smooth thin lines so ink on a roof cannot split it or join it to the next roof.
function smooth(field: Uint8Array, width: number) {
  function pass(src: Uint8Array, span: number, step: number) {
    const out = new Uint8Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const col = Math.floor(i / step) % span;
      if (col < 2 || col >= span - 2) out[i] = src[i]!;
      else out[i] = (src[i - 2 * step]! + src[i - step]! + src[i]! + src[i + step]! + src[i + 2 * step]!) / 5;
    }
    return out;
  }
  return pass(pass(field, width, 1), field.length / width, width);
}

// Each pass groups adjacent pixels within one range of tones.
function flood({ width, mask, queue }: Grid, start: number): Region {
  const top = Math.floor(start / width);
  let left = width,
    right = 0,
    bottom = top,
    count = 0;
  function visit(i: number) {
    if (!mask[i]) return;
    mask[i] = 0;
    queue[count++] = i;
  }
  visit(start);
  for (let j = 0; j < count; j++) {
    const i = queue[j]!,
      x = i % width;
    left = Math.min(x, left);
    right = Math.max(x, right);
    bottom = Math.max(bottom, Math.floor(i / width));
    if (x > 0) visit(i - 1);
    if (x + 1 < width) visit(i + 1);
    visit(i - width);
    visit(i + width);
  }
  return { x: left, y: top, w: right - left + 1, h: bottom - top + 1, count };
}

function plausible({ x, y, w, h, count }: Region, { width, height }: Raster) {
  if (!x || !y || x + w === width || y + h === height) return false;
  const area = (w * h) / (width * height);
  return (
    Math.min(w, h) >= 5 &&
    area >= 0.0016 &&
    area <= 0.16 &&
    Math.max(w / h, h / w) <= 4.6 &&
    count / (w * h) >= 0.79
  );
}

function meanColor(data: Raster["data"], queue: Int32Array, count: number) {
  let r = 0,
    g = 0,
    b = 0;
  for (let i = 0; i < count; i++) {
    const offset = 4 * queue[i]!;
    r += data[offset]!;
    g += data[offset + 1]!;
    b += data[offset + 2]!;
  }
  return [r / count, g / count, b / count].map(Math.round);
}

function distance(data: Raster["data"], i: number, color: Color) {
  return Math.max(
    Math.abs(data[4 * i]! - color[0]!),
    Math.abs(data[4 * i + 1]! - color[1]!),
    Math.abs(data[4 * i + 2]! - color[2]!),
  );
}

// Skip colors common along the map edges, such as water between two bridges.
function background({ data, width, height }: Raster, color: Color, region: Region) {
  const x = Math.floor(region.x + region.w / 2),
    row = Math.floor(region.y + region.h / 2) * width;
  const similar = (i: number) => data[4 * i + 3]! >= 128 && distance(data, i, color) < 12;
  if (similar(x) && similar((height - 1) * width + x)) return true;
  if (similar(row) && similar(row + width - 1)) return true;
  let matches = 0;
  for (let i = 0; i < 16; i++) {
    const x = Math.floor((i * width) / 16),
      y = Math.floor((i * height) / 16);
    for (const j of [x, (height - 1) * width + x, y * width, y * width + width - 1]) {
      if (similar(j)) matches++;
    }
  }
  return matches >= 12;
}

// Penalize rectangles that include cast shadows or neighboring pavement.
function edgeFit({ data, width }: Raster, { x, y, w, h }: Region, color: Color) {
  const offset = (x: number, y: number) => distance(data, y * width + x, color);
  let error = 0;
  for (let i = 0; i < 10; i++) {
    const cx = x + Math.floor(((i + 0.5) * w) / 10),
      cy = y + Math.floor(((i + 0.5) * h) / 10);
    error += offset(cx, y + 1) + offset(cx, y + h - 2) + offset(x + 1, cy) + offset(x + w - 2, cy);
  }
  return 1 / (1 + error / 4400);
}

function propose(raster: Raster, grid: Grid, region: Region, sampled: boolean): Candidate | null {
  const { x, y, w, h, count } = region;
  const { width, height } = raster;
  const box = outline(mapCoords(x / width, y / height), mapCoords((x + w) / width, (y + h) / height));
  if (!box) return null;
  const color = meanColor(raster.data, grid.queue, count);
  if (!sampled && (color[1]! > Math.max(color[0]!, color[2]!) + 8 || background(raster, color, region)))
    return null;
  box.roof = "#" + color.map((n) => n.toString(16).padStart(2, "0")).join("");
  box.shape = Math.max(w / h, h / w) > 1.55 ? "gable" : "hip";
  const fill = count / (w * h);
  return { box, score: Math.sqrt(count) * fill ** 3 * edgeFit(raster, region, color) };
}

function collect(raster: Raster, grid: Grid, sampled: boolean, found: Candidate[], smoothed: boolean) {
  for (let i = 0; i < grid.mask.length; i++) {
    if (!grid.mask[i]) continue;
    const region = flood(grid, i);
    if (!plausible(region, raster)) continue;
    if (smoothed && Math.min(region.w, region.h) < Math.min(raster.width, raster.height) * 0.045) continue;
    const candidate = propose(raster, grid, region, sampled);
    if (candidate) found.push(smoothed ? { ...candidate, score: candidate.score * 0.7 } : candidate);
  }
}

function overlaps(a: Building, b: Building) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

// A roof can appear in several passes. Prefer large, filled rectangles and protect existing edits.
function choose(found: Candidate[], buildings: Building[]) {
  const result = buildings.slice();
  for (const { box } of found.sort((a, b) => b.score - a.score)) {
    if (result.length >= MAX_BUILDINGS) break;
    if (!result.some((other) => overlaps(box, other))) result.push(box);
  }
  return result.slice(buildings.length);
}

export function detectRoofs(raster: Raster, existing: Building[], sample?: Color) {
  if (existing.length >= MAX_BUILDINGS) return [];
  const field = tones(raster, sample);
  const grid = {
    mask: new Uint8Array(field.length),
    queue: new Int32Array(field.length),
    width: raster.width,
  };
  const found: Candidate[] = [];
  // Negative thresholds select pale ink on a darker background.
  const cuts = sample
    ? [12, 25, 42]
    : [32, 56, 76, 94, 111, 130, 148, 168, 190, 211, 235, -230, -203, -172, -140, -105];
  function scan(values: Uint8Array, levels: number[]) {
    for (const cut of levels) {
      for (let i = 0; i < field.length; i++) {
        const match = cut < 0 ? values[i]! >= -cut : values[i]! <= cut;
        grid.mask[i] = Number(match && raster.data[4 * i + 3]! >= 128);
      }
      collect(raster, grid, !!sample, found, values !== field);
    }
  }
  scan(field, cuts);
  if (!sample) {
    const alt = smooth(field, raster.width);
    const levels = Array.from({ length: 12 }, (_, i) => 55 + 10 * i);
    scan(alt, levels);
    const chroma = field.map((_, i) => Math.abs(raster.data[4 * i]! - raster.data[4 * i + 2]!));
    scan(
      smooth(chroma, raster.width),
      Array.from({ length: 21 }, (_, i) => 8 + i * 2),
    );
  }
  return choose(found, existing);
}

// Compare samples on the roof and just outside its edges. A uniform patch has no usable pattern.
function similarity(field: Uint8Array, offsets: number[], start: number) {
  const pattern = offsets.map((i) => field[i + start]!);
  const mean = pattern.reduce((a, b) => a + b, 0) / pattern.length;
  const centered = pattern.map((v) => v - mean);
  const energy = centered.reduce((n, v) => n + v * v, 0);
  return (position: number) => {
    let sum = 0,
      squares = 0,
      dot = 0;
    for (let i = 0; i < offsets.length; i++) {
      const value = field[position + offsets[i]!]!;
      sum += value;
      squares += value * value;
      dot += centered[i]! * value;
    }
    const variance = squares - (sum * sum) / offsets.length;
    if (Math.min(variance, energy) < 64 * offsets.length) return 0;
    const similarity = dot / Math.sqrt(energy * variance);
    return similarity - Math.abs(mean - sum / offsets.length) / 160;
  };
}

export function matchRoofs(map: Raster, existing: Building[], source: Building) {
  const { width, height } = map;
  const w = Math.round((source.w * width) / unit),
    h = Math.round((source.h * height) / unit);
  if (Math.min(w, h) < 5 || existing.length >= MAX_BUILDINGS) return [];
  const x = Math.min(width - w, Math.round((source.x * width) / unit)),
    y = Math.min(height - h, Math.round((source.y * height) / unit));
  const padX = Math.min(Math.round(w / 8), x, width - w - x);
  const padY = Math.min(Math.round(h / 8), y, height - h - y);
  const steps = (size: number, pad: number) => [
    -pad,
    1,
    Math.floor(size / 3),
    Math.floor((2 * size) / 3),
    size - 2,
    size + pad - 1,
  ];
  const offsets = steps(h, padY).flatMap((dy) => steps(w, padX).map((dx) => dy * width + dx));
  const scoreAt = similarity(smooth(tones(map), width), offsets, y * width + x);
  const stride = Math.max(1, Math.floor(Math.min(w, h) / 24));
  const found: Candidate[] = [];
  for (let j = padY; j <= height - h - padY; j += stride) {
    for (let i = padX; i <= width - w - padX; i += stride) {
      const score = scoreAt(j * width + i);
      if (score < 0.78) continue;
      const box = { ...source, ...mapCoords(i / width, j / height) };
      if (box.x + box.w <= unit && box.y + box.h <= unit) found.push({ box, score });
    }
  }
  return choose(found, existing);
}
