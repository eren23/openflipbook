import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { copyFirstDepth, copyFirstWarp, copyFirstWarpSmooth, copyFirstWarpV2, COPY_FIRST_WARP_SMOOTH_VERSION, COPY_FIRST_WARP_VERSION, COPY_FIRST_WARP_V2_VERSION, type CopyFirstStep } from "./image-led-copy-first";

const run = promisify(execFile);

export const COPY_FIRST_WARP_MOTION_DERIVATIVE = "copy_first_warp_interp_v1" as const;
export const COPY_FIRST_WARP_V2_MOTION_DERIVATIVE = "copy_first_warp_interp_v2" as const;
export const COPY_FIRST_WARP_SMOOTH_MOTION_DERIVATIVE = "copy_first_warp_smooth_v1" as const;

export interface WarpMotionOptions {
  /** Number of rendered frames including both endpoints (default 25 = ~1s at 24fps). */
  frames?: number;
  /** Output frame rate (default 24). */
  fps?: number;
  /** Warp kernel version ("v1" legacy, "v2" background-only ring fill, or "smooth" continuous depth-field parallax). */
  warpVersion?: "v1" | "v2" | "smooth";
}

export interface WarpFrameSample {
  index: number;
  t: number;
  holes: number;
  bgFilled: number;
  rgb: Uint8Array;
}

export interface WarpMotionSequence {
  derivative: typeof COPY_FIRST_WARP_MOTION_DERIVATIVE | typeof COPY_FIRST_WARP_V2_MOTION_DERIVATIVE | typeof COPY_FIRST_WARP_SMOOTH_MOTION_DERIVATIVE;
  warp_version: typeof COPY_FIRST_WARP_VERSION | typeof COPY_FIRST_WARP_V2_VERSION | typeof COPY_FIRST_WARP_SMOOTH_VERSION;
  width: number;
  height: number;
  fps: number;
  frames: WarpFrameSample[];
  maxHoles: number;
  maxBgFilled: number;
}

/**
 * Deterministic local warp interpolation between a reviewed prior (t=0) and its
 * copy-first target step (t=1). Zero video-model calls; refuses if any intermediate
 * frame exposes uncovered pixels. Output remains a labelled diagnostic derivative
 * and still requires temporal review (AGENTS.md / Research 41-42).
 */
export function renderCopyFirstWarpFrames(
  priorRgb: Uint8Array,
  depthGray: Uint8Array,
  width: number,
  height: number,
  targetStep: CopyFirstStep,
  options: WarpMotionOptions = {},
): WarpMotionSequence {
  const frameCount = Math.max(2, Math.min(120, Math.round(options.frames ?? 25)));
  const fps = Math.max(1, Math.min(60, Math.round(options.fps ?? 24)));
  const mode = options.warpVersion ?? "v1";
  const warpFn = mode === "smooth" ? copyFirstWarpSmooth : mode === "v2" ? copyFirstWarpV2 : copyFirstWarp;
  const z = copyFirstDepth(depthGray, targetStep.offset);
  const frames: WarpFrameSample[] = [];
  let maxHoles = 0;
  let maxBgFilled = 0;

  for (let i = 0; i < frameCount; i++) {
    const t = i / (frameCount - 1);
    if (i === 0) {
      frames.push({ index: 0, t: 0, holes: 0, bgFilled: 0, rgb: Uint8Array.from(priorRgb) });
      continue;
    }
    const stepped: CopyFirstStep = {
      ...targetStep,
      tz: targetStep.tz * t,
      yaw_degrees: targetStep.yaw_degrees * t,
      pitch_degrees: targetStep.pitch_degrees * t,
    };
    const out = warpFn(priorRgb, z, width, height, stepped);
    if (out.holes > maxHoles) maxHoles = out.holes;
    if (out.bgFilled > maxBgFilled) maxBgFilled = out.bgFilled;
    if (out.holes > 0) {
      throw new Error(`Warp motion refused at frame ${i}/${frameCount - 1}: ${out.holes} uncovered pixels`);
    }
    frames.push({ index: i, t, holes: out.holes, bgFilled: out.bgFilled, rgb: out.rgb });
  }

  return {
    derivative: mode === "smooth" ? COPY_FIRST_WARP_SMOOTH_MOTION_DERIVATIVE : mode === "v2" ? COPY_FIRST_WARP_V2_MOTION_DERIVATIVE : COPY_FIRST_WARP_MOTION_DERIVATIVE,
    warp_version: mode === "smooth" ? COPY_FIRST_WARP_SMOOTH_VERSION : mode === "v2" ? COPY_FIRST_WARP_V2_VERSION : COPY_FIRST_WARP_VERSION,
    width,
    height,
    fps,
    frames,
    maxHoles,
    maxBgFilled,
  };
}

/**
 * Encode a deterministic silent H.264 MP4 from a verified copy-first prior PNG and
 * its cached depth PNG. Zero provider calls; even dimensions are enforced for yuv420p.
 */
export async function encodeCopyFirstWarpMp4(
  priorPng: Buffer,
  depthPng: Buffer,
  targetStep: CopyFirstStep,
  options: WarpMotionOptions = {},
): Promise<{
  mp4: Buffer;
  derivative: typeof COPY_FIRST_WARP_MOTION_DERIVATIVE | typeof COPY_FIRST_WARP_V2_MOTION_DERIVATIVE | typeof COPY_FIRST_WARP_SMOOTH_MOTION_DERIVATIVE;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  maxBgFilled: number;
}> {
  const [p, d] = await Promise.all([
    sharp(priorPng).removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true }),
    sharp(depthPng).extractChannel(0).raw().toBuffer({ resolveWithObject: true }),
  ]);
  const { width, height } = p.info;
  if (d.info.width !== width || d.info.height !== height) {
    throw new Error("Depth map dimensions differ from prior image");
  }
  if (width % 2 !== 0 || height % 2 !== 0) {
    throw new Error("Warp MP4 encoding requires even pixel dimensions");
  }
  const seq = renderCopyFirstWarpFrames(new Uint8Array(p.data), new Uint8Array(d.data), width, height, targetStep, options);
  const dir = await mkdtemp(join(tmpdir(), "ofb-warp-motion-"));
  try {
    for (const f of seq.frames) {
      const png = await sharp(Buffer.from(f.rgb), { raw: { width, height, channels: 3 } }).png().toBuffer();
      await writeFile(join(dir, `frame-${String(f.index).padStart(4, "0")}.png`), png);
    }
    const outPath = join(dir, "leg.mp4");
    await run("ffmpeg", [
      "-y", "-v", "error",
      "-framerate", String(seq.fps),
      "-i", join(dir, "frame-%04d.png"),
      "-an",
      "-c:v", "libx264",
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      "-threads", "1",
      outPath,
    ]);
    const mp4 = await readFile(outPath);
    return {
      mp4,
      derivative: seq.derivative,
      width,
      height,
      fps: seq.fps,
      frameCount: seq.frames.length,
      maxBgFilled: seq.maxBgFilled,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
