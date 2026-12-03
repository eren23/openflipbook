// @vitest-environment node
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { copyFirstDepth, copyFirstWarp, COPY_FIRST_WARP_SMOOTH_VERSION, COPY_FIRST_WARP_V2_VERSION } from "./image-led-copy-first";
import { COPY_FIRST_WARP_MOTION_DERIVATIVE, COPY_FIRST_WARP_SMOOTH_MOTION_DERIVATIVE, COPY_FIRST_WARP_V2_MOTION_DERIVATIVE, encodeCopyFirstWarpMp4, renderCopyFirstWarpFrames } from "./copy-first-warp-motion";

const step = (tz: number, yaw = 0) => ({ tz, yaw_degrees: yaw, pitch_degrees: 0, offset: 0.4, fov_degrees: 60 });

describe("copy-first warp-interpolated motion", { timeout: 20_000 }, () => {
  it("reproduces exact prior at t=0 and exact copyFirstWarp target at t=1 with zero uncovered pixels", () => {
    const w = 48, h = 32, n = w * h;
    const rgb = Uint8Array.from({ length: n * 3 }, (_, i) => (i * 29) % 256);
    const depth = new Uint8Array(n).fill(128);
    const target = step(0.10, 0);
    const seq = renderCopyFirstWarpFrames(rgb, depth, w, h, target, { frames: 6, fps: 12 });
    expect(seq.derivative).toBe(COPY_FIRST_WARP_MOTION_DERIVATIVE);
    expect(seq.frames).toHaveLength(6);
    expect(seq.maxHoles).toBe(0);
    expect([...seq.frames[0]!.rgb]).toEqual([...rgb]);
    const direct = copyFirstWarp(rgb, copyFirstDepth(depth, 0.4), w, h, target);
    expect([...seq.frames[5]!.rgb]).toEqual([...direct.rgb]);
  });

  it("refuses any intermediate frame that exposes uncovered pixels", () => {
    const w = 32, h = 24, n = w * h;
    const rgb = new Uint8Array(n * 3).fill(120);
    const depth = new Uint8Array(n).fill(128);
    expect(() => renderCopyFirstWarpFrames(rgb, depth, w, h, step(0.10, 25), { frames: 5 })).toThrow(/uncovered pixels/);
  });

  it("encodes a silent deterministic MP4 derivative with zero provider calls", async () => {
    const prior = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 70, g: 110, b: 95 } } }).png().toBuffer();
    const depth = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 128, g: 128, b: 128 } } }).png().toBuffer();
    const res = await encodeCopyFirstWarpMp4(prior, depth, step(0.08, 0), { frames: 6, fps: 12 });
    expect(res.derivative).toBe(COPY_FIRST_WARP_MOTION_DERIVATIVE);
    expect(res.width).toBe(64);
    expect(res.height).toBe(36);
    expect(res.frameCount).toBe(6);
    expect(res.mp4.length).toBeGreaterThan(500);
  });

  it("supports copy-first-warp-v2 motion derivative on both frame rendering and MP4 encoding", async () => {
    const prior = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 60, g: 120, b: 140 } } }).png().toBuffer();
    const depth = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 128, g: 128, b: 128 } } }).png().toBuffer();
    const res = await encodeCopyFirstWarpMp4(prior, depth, step(0.08, 0), { frames: 5, fps: 12, warpVersion: "v2" });
    expect(res.derivative).toBe(COPY_FIRST_WARP_V2_MOTION_DERIVATIVE);
    expect(res.frameCount).toBe(5);
    const seq = renderCopyFirstWarpFrames(new Uint8Array(32 * 24 * 3).fill(90), new Uint8Array(32 * 24).fill(128), 32, 24, step(0.08, 0), { frames: 4, warpVersion: "v2" });
    expect(seq.warp_version).toBe(COPY_FIRST_WARP_V2_VERSION);
    expect(seq.derivative).toBe(COPY_FIRST_WARP_V2_MOTION_DERIVATIVE);
    const smooth = renderCopyFirstWarpFrames(new Uint8Array(32 * 24 * 3).fill(90), new Uint8Array(32 * 24).fill(128), 32, 24, step(0.06, 0), { frames: 4, warpVersion: "smooth" });
    expect(smooth.warp_version).toBe(COPY_FIRST_WARP_SMOOTH_VERSION);
    expect(smooth.derivative).toBe(COPY_FIRST_WARP_SMOOTH_MOTION_DERIVATIVE);
  });
});
