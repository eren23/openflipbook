// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildRegionalRepairMask,
  compositeRegionalRepair,
  REGIONAL_LOCK_VERSION,
  verifyLockedPixelsUnchanged,
} from "./image-led-regional-lock";

function solidRgb(width: number, height: number, r: number, g: number, b: number): Uint8Array {
  const buf = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    buf[i * 3] = r;
    buf[i * 3 + 1] = g;
    buf[i * 3 + 2] = b;
  }
  return buf;
}

describe("image-led-regional-lock", () => {
  it("subtracts locked landmark boxes with margin from editable regions", () => {
    const res = buildRegionalRepairMask(
      20,
      20,
      [{ x1: 2, y1: 2, x2: 18, y2: 18 }],
      [{ x1: 10, y1: 10, x2: 14, y2: 14 }],
      1,
    );
    // Locked box expanded by 1px covers [9..15) x [9..15) = 36 px inside [2..18) x [2..18) = 256 px
    expect(res.edited_pixels).toBe(256 - 36);
    expect(res.locked_pixels).toBe(400 - (256 - 36));
    expect(res.mask[10 * 20 + 10]).toBe(0);
    expect(res.mask[9 * 20 + 9]).toBe(0);
    expect(res.mask[2 * 20 + 2]).toBe(255);
  });

  it("hard-copies every locked pixel byte-identically even with inward feathering", () => {
    const w = 16;
    const h = 16;
    const base = solidRgb(w, h, 20, 40, 60);
    const edited = solidRgb(w, h, 220, 200, 180);
    const { mask } = buildRegionalRepairMask(w, h, [{ x1: 4, y1: 4, x2: 12, y2: 12 }]);

    const comp = compositeRegionalRepair(base, edited, mask, w, h, { featherPx: 3 });
    expect(comp.provenance.version).toBe(REGIONAL_LOCK_VERSION);
    expect(comp.provenance.changed_outside_mask).toBe(0);
    expect(comp.provenance.edited_pixels).toBe(64);
    expect(comp.provenance.locked_pixels).toBe(192);

    const check = verifyLockedPixelsUnchanged(base, comp.rgb, mask, w, h);
    expect(check.ok).toBe(true);
    expect(check.changed_outside_mask).toBe(0);
    expect(check.max_abs_diff_outside_mask).toBe(0);
    expect(check.locked_region_sha256).toBe(comp.provenance.locked_region_sha256);

    // Interior center pixel is 100% edited; border inside mask is feathered; outside mask is exact base
    const center = (8 * w + 8) * 3;
    expect([comp.rgb[center], comp.rgb[center + 1], comp.rgb[center + 2]]).toEqual([220, 200, 180]);
    const borderInside = (4 * w + 8) * 3;
    expect(comp.rgb[borderInside]!).toBeGreaterThan(20);
    expect(comp.rgb[borderInside]!).toBeLessThan(220);
    const outside = (3 * w + 8) * 3;
    expect([comp.rgb[outside], comp.rgb[outside + 1], comp.rgb[outside + 2]]).toEqual([20, 40, 60]);
  });

  it("detects even a 1-level pixel drift outside the repair mask", () => {
    const w = 8;
    const h = 8;
    const base = solidRgb(w, h, 100, 100, 100);
    const candidate = new Uint8Array(base);
    const { mask } = buildRegionalRepairMask(w, h, [{ x1: 4, y1: 4, x2: 8, y2: 8 }]);
    // Perturb a locked pixel at (0, 0)
    candidate[0] = 101;
    const check = verifyLockedPixelsUnchanged(base, candidate, mask, w, h);
    expect(check.ok).toBe(false);
    expect(check.changed_outside_mask).toBe(1);
    expect(check.max_abs_diff_outside_mask).toBe(1);
  });
});
