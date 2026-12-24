import { canvas, decode } from "./images";

import { runModel } from "./local-model";

type Result = { width: number; height: number; depth: Float32Array };

export function prepareDepth(width: number, height: number) {
  const scale = 518 / Math.max(width, height);
  const dimension = (n: number) => 14 * Math.max(2, Math.round((n * scale) / 14));
  return { width: dimension(width), height: dimension(height) };
}

async function tensor(src: string) {
  const image = await decode(src);
  const { width, height } = prepareDepth(image.width, image.height);
  const ctx = canvas(width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const rgb = ctx.getImageData(0, 0, width, height).data;
  const size = width * height;
  const pixels = new Float32Array(3 * size);
  const means = [0.485, 0.456, 0.406],
    std = [0.229, 0.224, 0.225];
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < size; i++) pixels[c * size + i] = (rgb[i * 4 + c]! / 255 - means[c]!) / std[c]!;
  return { pixels, width, height };
}

export function depthRange(depth: Float32Array) {
  if (depth.length < 2 || !depth.every(Number.isFinite)) throw new Error("Cannot read the depth values.");
  const range = depth.slice().sort();
  const low = range[Math.floor(range.length * 0.01)]!;
  const high = range[Math.floor(range.length * 0.99)]!;
  if (high <= low) throw new Error("The picture has too little depth. Try another view.");
  return { low, high };
}

function paint({ width, height, depth }: Result) {
  if (width * height !== depth.length) throw new Error("Check the depth dimensions.");
  const { low, high } = depthRange(depth);
  const ctx = canvas(width, height);
  const out = ctx.createImageData(width, height);
  for (let i = 0; i < depth.length; i++) {
    out.data.fill((255 * (depth[i]! - low)) / (high - low), i * 4, i * 4 + 3);
    out.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return ctx.canvas.toDataURL();
}

export async function estimateDepth(src: string, signal: AbortSignal) {
  const result = await runModel("depth", await tensor(src), signal);
  if (result.kind !== "depth") throw new Error("Cannot read the depth map.");
  return paint(result);
}
