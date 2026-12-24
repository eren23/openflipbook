import { describe, it, expect } from "vitest";
import { canEnhance, pixelRatio } from "./panorama";
import { widePanorama } from "../images";

describe("Panorama resolution", () => {
  it("keeps the original when the model would exceed the texture or pixel budget", () => {
    expect(canEnhance(1774, 887, 8192)).toBe(true);
    expect(canEnhance(1774, 887, 4096)).toBe(false);
    expect(canEnhance(2048, 1024, 8192)).toBe(true);
    expect(canEnhance(4096, 2048, 16384)).toBe(false);
  });
  it("retains HiDPI detail and bounds the frame size", () => {
    expect(pixelRatio(1000, 700, 2)).toBe(2);
    expect(pixelRatio(360, 780, 3)).toBe(2.5);
    expect(pixelRatio(4096, 2160, 2) ** 2 * 4096 * 2160).toBeLessThanOrEqual(6_000_001);
  });
  it("admits native 8K only for wide, 2:1 panoramas", () => {
    expect(widePanorama(8192, 4096)).toBe(true);
    expect(widePanorama(7680, 3840)).toBe(true);
    expect(widePanorama(5000, 3500)).toBe(false);
    expect(widePanorama(8200, 4100)).toBe(false);
  });
});
