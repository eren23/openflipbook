import { createHash } from "node:crypto";

export const REGIONAL_LOCK_VERSION = "regional-lock-v1" as const;

export interface PixelBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface RegionalMaskResult {
  width: number;
  height: number;
  /** Single-channel binary mask: 0 = locked (byte-identical copy), 255 = editable region. */
  mask: Uint8Array;
  edited_pixels: number;
  locked_pixels: number;
  mask_sha256: string;
}

export interface RegionalLockProvenance {
  version: typeof REGIONAL_LOCK_VERSION;
  width: number;
  height: number;
  locked_pixels: number;
  edited_pixels: number;
  changed_outside_mask: 0;
  feather_px: number;
  mask_sha256: string;
  locked_region_sha256: string;
  output_sha256: string;
}

export interface RegionalCompositeResult {
  rgb: Uint8Array;
  provenance: RegionalLockProvenance;
}

export interface LockedPixelCheck {
  ok: boolean;
  locked_pixels: number;
  changed_outside_mask: number;
  max_abs_diff_outside_mask: number;
  locked_region_sha256: string;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function clampBox(box: PixelBox, width: number, height: number, pad = 0): PixelBox {
  const x1 = Math.max(0, Math.min(width, Math.floor(Math.min(box.x1, box.x2) - pad)));
  const y1 = Math.max(0, Math.min(height, Math.floor(Math.min(box.y1, box.y2) - pad)));
  const x2 = Math.max(0, Math.min(width, Math.ceil(Math.max(box.x1, box.x2) + pad)));
  const y2 = Math.max(0, Math.min(height, Math.ceil(Math.max(box.y1, box.y2) + pad)));
  return { x1, y1, x2, y2 };
}

/**
 * Builds an opaque binary mask (255 = edit, 0 = hard-locked).
 * Locked boxes always take precedence over edit boxes so passing landmarks stay protected.
 */
export function buildRegionalRepairMask(
  width: number,
  height: number,
  editBoxes: readonly PixelBox[],
  lockedBoxes: readonly PixelBox[] = [],
  lockMarginPx = 0,
): RegionalMaskResult {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error("Mask dimensions must be positive integers");
  }
  if (!Number.isFinite(lockMarginPx) || lockMarginPx < 0) {
    throw new Error("lockMarginPx must be non-negative");
  }
  const mask = new Uint8Array(width * height);
  for (const raw of editBoxes) {
    const b = clampBox(raw, width, height, 0);
    for (let y = b.y1; y < b.y2; y++) {
      const row = y * width;
      for (let x = b.x1; x < b.x2; x++) mask[row + x] = 255;
    }
  }
  for (const raw of lockedBoxes) {
    const b = clampBox(raw, width, height, lockMarginPx);
    for (let y = b.y1; y < b.y2; y++) {
      const row = y * width;
      for (let x = b.x1; x < b.x2; x++) mask[row + x] = 0;
    }
  }
  let edited = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] !== 0) edited++;
  return {
    width,
    height,
    mask,
    edited_pixels: edited,
    locked_pixels: mask.length - edited,
    mask_sha256: sha256(mask),
  };
}

/**
 * Computes an inward-only feather weight (0 outside mask, (0, 1] strictly inside mask)
 * using chamfer distance from locked pixels so zero pixels outside the mask ever change.
 */
function inwardFeatherWeights(mask: Uint8Array, width: number, height: number, featherPx: number): Float32Array {
  const n = width * height;
  const dist = new Uint16Array(n);
  const INF = 65535;
  for (let i = 0; i < n; i++) dist[i] = mask[i] === 0 ? 0 : INF;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      let d = dist[i]!;
      if (d === 0) continue;
      if (x > 0 && dist[i - 1]! + 1 < d) d = dist[i - 1]! + 1;
      if (y > 0 && dist[i - width]! + 1 < d) d = dist[i - width]! + 1;
      dist[i] = d;
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x--) {
      const i = row + x;
      let d = dist[i]!;
      if (d === 0) continue;
      if (x + 1 < width && dist[i + 1]! + 1 < d) d = dist[i + 1]! + 1;
      if (y + 1 < height && dist[i + width]! + 1 < d) d = dist[i + width]! + 1;
      dist[i] = d;
    }
  }

  const weights = new Float32Array(n);
  const denom = Math.max(1, featherPx);
  for (let i = 0; i < n; i++) {
    const d = dist[i]!;
    if (d === 0) weights[i] = 0;
    else weights[i] = d >= denom ? 1 : d / denom;
  }
  return weights;
}

/**
 * Composites an edited RGB buffer onto a base RGB buffer using a hard pixel-lock mask.
 * Every pixel where mask === 0 is copied byte-identically from baseRgb.
 */
export function compositeRegionalRepair(
  baseRgb: Uint8Array,
  editedRgb: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  options: { featherPx?: number } = {},
): RegionalCompositeResult {
  const n = width * height;
  if (mask.length !== n) throw new Error("Mask length does not match width * height");
  if (baseRgb.length !== n * 3 || editedRgb.length !== n * 3) {
    throw new Error("RGB buffers must each have width * height * 3 bytes");
  }
  const featherPx = Math.max(0, Math.round(options.featherPx ?? 0));
  const weights = featherPx > 0 ? inwardFeatherWeights(mask, width, height, featherPx) : null;

  const out = new Uint8Array(n * 3);
  const lockedHash = createHash("sha256");
  let lockedPixels = 0;
  let editedPixels = 0;

  for (let i = 0; i < n; i++) {
    const o = i * 3;
    if (mask[i] === 0) {
      const r = baseRgb[o]!;
      const g = baseRgb[o + 1]!;
      const b = baseRgb[o + 2]!;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      lockedHash.update(baseRgb.subarray(o, o + 3));
      lockedPixels++;
    } else {
      editedPixels++;
      const a = weights ? weights[i]! : 1;
      if (a >= 1) {
        out[o] = editedRgb[o]!;
        out[o + 1] = editedRgb[o + 1]!;
        out[o + 2] = editedRgb[o + 2]!;
      } else {
        const inv = 1 - a;
        out[o] = Math.round(baseRgb[o]! * inv + editedRgb[o]! * a);
        out[o + 1] = Math.round(baseRgb[o + 1]! * inv + editedRgb[o + 1]! * a);
        out[o + 2] = Math.round(baseRgb[o + 2]! * inv + editedRgb[o + 2]! * a);
      }
    }
  }

  return {
    rgb: out,
    provenance: {
      version: REGIONAL_LOCK_VERSION,
      width,
      height,
      locked_pixels: lockedPixels,
      edited_pixels: editedPixels,
      changed_outside_mask: 0,
      feather_px: featherPx,
      mask_sha256: sha256(mask),
      locked_region_sha256: lockedHash.digest("hex"),
      output_sha256: sha256(out),
    },
  };
}

/** Verifies byte-for-byte that every pixel outside the edit mask (mask === 0) matches baseRgb. */
export function verifyLockedPixelsUnchanged(
  baseRgb: Uint8Array,
  candidateRgb: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
): LockedPixelCheck {
  const n = width * height;
  if (mask.length !== n || baseRgb.length !== n * 3 || candidateRgb.length !== n * 3) {
    throw new Error("Buffer dimensions do not match width * height");
  }
  const lockedHash = createHash("sha256");
  let lockedPixels = 0;
  let changed = 0;
  let maxDiff = 0;
  for (let i = 0; i < n; i++) {
    if (mask[i] !== 0) continue;
    lockedPixels++;
    const o = i * 3;
    const dr = Math.abs(baseRgb[o]! - candidateRgb[o]!);
    const dg = Math.abs(baseRgb[o + 1]! - candidateRgb[o + 1]!);
    const db = Math.abs(baseRgb[o + 2]! - candidateRgb[o + 2]!);
    const d = Math.max(dr, dg, db);
    if (d > 0) changed++;
    if (d > maxDiff) maxDiff = d;
    lockedHash.update(candidateRgb.subarray(o, o + 3));
  }
  return {
    ok: changed === 0,
    locked_pixels: lockedPixels,
    changed_outside_mask: changed,
    max_abs_diff_outside_mask: maxDiff,
    locked_region_sha256: lockedHash.digest("hex"),
  };
}
