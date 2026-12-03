/**
 * Copy-first walk still (research 41-43): move the approved prior one small step forward using only its
 * own pixels and a relative depth map. Port of the research warp.py ("copy-first-warp-v1"): fixed 60° FOV,
 * forward step tz in median-depth units, then an image-plane turn; a gap revealed behind a near object takes
 * the prior's pixels at the farthest depth within 15 px. Any pixel still uncovered refuses the step.
 * ponytail: monocular relative depth and an image-plane turn, never a calibrated camera or ground yaw;
 * add a model strip fill for uncovered pixels if sharp turns matter.
 */
export const COPY_FIRST_WARP_VERSION = "copy-first-warp-v1";
export const COPY_FIRST_WARP_V2_VERSION = "copy-first-warp-v2";
export const COPY_FIRST_WARP_SMOOTH_VERSION = "copy-first-warp-smooth-v1";
export interface CopyFirstStep { tz: number; yaw_degrees: number; pitch_degrees: number; offset: number; fov_degrees: number }

/** Depth PNG gray (near = bright) -> depth z, divided by its median: 2-98 percentile stretch, z = 1 / (offset + d). */
export function copyFirstDepth(gray: Uint8Array, offset: number): Float64Array {
  const n = gray.length, hist = new Float64Array(256); for (const g of gray) hist[g]!++;
  const nth = (k: number) => { let c = 0; for (let i = 0; i < 256; i++) { c += hist[i]!; if (k < c) return i; } return 255; };
  const pct = (p: number) => { const x = (n - 1) * p / 100, a = nth(Math.floor(x)); return (a + (nth(Math.ceil(x)) - a) * (x - Math.floor(x))) / 255; };
  const lo = pct(2), hi = pct(98), z = new Float64Array(n);
  for (let i = 0; i < n; i++) z[i] = 1 / (offset + Math.min(1, Math.max(0, (gray[i]! / 255 - lo) / (hi - lo + 1e-6))));
  const s = Float64Array.from(z).sort(), median = n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2;
  for (let i = 0; i < n; i++) z[i]! /= median;
  return z;
}

function rotation(yaw: number, pitch: number) { // +yaw = turn right, +pitch = tilt up; R = Rx(pitch) Ry(yaw)
  const [cy, sy, cx, sx] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  return [cy, 0, -sy, sx * sy, cx, sx * cy, cx * sy, -sx, cx * cy];
}

/** Separable max filter of radius r over in-frame values. */
function maxFilter(a: Float64Array, w: number, h: number, r: number) {
  const t = new Float64Array(a.length), out = new Float64Array(a.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = -Infinity; for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.max(m, a[y * w + k]!); t[y * w + x] = m; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = -Infinity; for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.max(m, t[k * w + x]!); out[y * w + x] = m; }
  return out;
}

/** rgb: 3 bytes per pixel. Returns the warped picture, uncovered pixel count, and honest background-fill provenance. */
export function copyFirstWarp(rgb: Uint8Array, z: Float64Array, w: number, h: number, step: CopyFirstStep): { rgb: Uint8Array; holes: number; bgFilled: number; bgFillMask: Uint8Array } {
  const n = w * h, f = 0.5 * w / Math.tan(step.fov_degrees * Math.PI / 360), cx = w / 2, cy = h / 2, tz = step.tz;
  if (rgb.length !== n * 3 || z.length !== n) throw new Error("Copy-first picture and depth sizes differ");
  const R = rotation(step.yaw_degrees * Math.PI / 180, step.pitch_degrees * Math.PI / 180);
  let zt = new Float64Array(n).fill(Infinity);
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) { // forward splat, nearest surface wins
    const d = z[v * w + u]!, X = (u - cx) / f * d, Y = (v - cy) / f * d, Z = d - tz;
    const xn = R[0]! * X + R[1]! * Y + R[2]! * Z, yn = R[3]! * X + R[4]! * Y + R[5]! * Z, zn = R[6]! * X + R[7]! * Y + R[8]! * Z;
    if (!(zn > 0.05)) continue;
    const un = Math.round(f * xn / zn + cx), vn = Math.round(f * yn / zn + cy);
    if (un >= 0 && un < w && vn >= 0 && vn < h && zn < zt[vn * w + un]!) zt[vn * w + un] = zn;
  }
  for (let pass = 0; pass < 4; pass++) { // close splat cracks from magnification; large gaps stay gaps
    const prev = zt; zt = Float64Array.from(prev);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (Number.isFinite(prev[y * w + x])) continue; let m = Infinity;
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) if (Number.isFinite(prev[j * w + i])) m = Math.min(m, prev[j * w + i]!);
      if (m < 1e8) zt[y * w + x] = m;
    }
  }
  const hole = new Uint8Array(n); for (let i = 0; i < n; i++) hole[i] = !Number.isFinite(zt[i]) || zt[i]! > 1e8 ? 1 : 0;
  const far = maxFilter(zt.map((v, i) => hole[i] ? 0 : v), w, h, 15); // revealed background: the farthest depth within 15 px
  const bgFillMask = new Uint8Array(n); let bgFilled = 0;
  for (let i = 0; i < n; i++) {
    if (hole[i] && far[i]! > 0) { zt[i] = far[i]!; hole[i] = 0; bgFillMask[i] = 255; bgFilled++; }
    if (hole[i]) zt[i] = 1;
  }
  const out = new Uint8Array(n * 3); let holes = 0;
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) { // back to the prior camera, bilinear sample of its pixels
    const t = v * w + u, d = zt[t]!, X = (u - cx) / f * d, Y = (v - cy) / f * d;
    const xs = R[0]! * X + R[3]! * Y + R[6]! * d, ys = R[1]! * X + R[4]! * Y + R[7]! * d, zs = R[2]! * X + R[5]! * Y + R[8]! * d + tz;
    const mx = f * xs / zs + cx, my = f * ys / zs + cy;
    if (hole[t] || !(mx >= 0 && mx <= w - 1 && my >= 0 && my <= h - 1)) {
      if (bgFillMask[t]) { bgFillMask[t] = 0; bgFilled--; }
      holes++; continue;
    }
    const x0 = Math.floor(mx), y0 = Math.floor(my), ax = mx - x0, ay = my - y0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    for (let c = 0; c < 3; c++) out[t * 3 + c] = Math.round((rgb[(y0 * w + x0) * 3 + c]! * (1 - ax) + rgb[(y0 * w + x1) * 3 + c]! * ax) * (1 - ay) + (rgb[(y1 * w + x0) * 3 + c]! * (1 - ax) + rgb[(y1 * w + x1) * 3 + c]! * ax) * ay);
  }
  return { rgb: out, holes, bgFilled, bgFillMask };
}

/**
 * Copy-first warp v2 (Research 44): eliminates the 4-pass nearest-depth silhouette dilation
 * of v1 that smeared water onto foreground bollards and shredded thin masts.
 * 1) Continuous-surface forward splat (bridges 1-px magnification cracks only when adjacent
 *    source depths agree within 6%).
 * 2) 1-pass depth-aware crack close across opposite pairs agreeing within 8%.
 * 3) Occlusion-checked backward sample (switches from bilinear to depth-matched nearest at
 *    silhouettes and rejects foreground-occluded background samples).
 * 4) Progressive background-only target-space ring fill restricted to local farthest-depth
 *    neighbors so foreground silhouettes never ghost into revealed disocclusions.
 */
export function copyFirstWarpV2(
  rgb: Uint8Array,
  z: Float64Array,
  w: number,
  h: number,
  step: CopyFirstStep,
): { rgb: Uint8Array; holes: number; bgFilled: number; bgFillMask: Uint8Array } {
  const n = w * h, f = 0.5 * w / Math.tan(step.fov_degrees * Math.PI / 360), cx = w / 2, cy = h / 2, tz = step.tz;
  if (rgb.length !== n * 3 || z.length !== n) throw new Error("Copy-first picture and depth sizes differ");
  const R = rotation(step.yaw_degrees * Math.PI / 180, step.pitch_degrees * Math.PI / 180);

  // Stage 1: forward splat with continuous-surface 1-px crack bridging (zero silhouette dilation)
  const projU = new Int32Array(n).fill(-1);
  const projV = new Int32Array(n).fill(-1);
  const projZ = new Float64Array(n).fill(Infinity);
  const zt = new Float64Array(n).fill(Infinity);
  const splat = (u: number, v: number, zn: number) => {
    if (u >= 0 && u < w && v >= 0 && v < h && zn < zt[v * w + u]!) zt[v * w + u] = zn;
  };
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const idx = v * w + u, d = z[idx]!;
    const X = (u - cx) / f * d, Y = (v - cy) / f * d, Z = d - tz;
    const xn = R[0]! * X + R[1]! * Y + R[2]! * Z, yn = R[3]! * X + R[4]! * Y + R[5]! * Z, zn = R[6]! * X + R[7]! * Y + R[8]! * Z;
    if (!(zn > 0.05)) continue;
    const un = Math.round(f * xn / zn + cx), vn = Math.round(f * yn / zn + cy);
    projU[idx] = un; projV[idx] = vn; projZ[idx] = zn;
    splat(un, vn, zn);
  }
  const sameSurface = (a: number, b: number, tol: number) => Math.abs(a - b) <= Math.min(a, b) * tol;
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const idx = v * w + u, d = z[idx]!, un = projU[idx]!, vn = projV[idx]!, zn = projZ[idx]!;
    if (!Number.isFinite(zn)) continue;
    if (u + 1 < w && Number.isFinite(projZ[idx + 1]) && sameSurface(d, z[idx + 1]!, 0.06)) {
      const du = projU[idx + 1]! - un, dv = projV[idx + 1]! - vn;
      if (Math.abs(du) <= 2 && Math.abs(dv) <= 2 && (Math.abs(du) > 1 || Math.abs(dv) > 1)) {
        splat(un + Math.trunc(du / 2), vn + Math.trunc(dv / 2), 0.5 * (zn + projZ[idx + 1]!));
      }
    }
    if (v + 1 < h && Number.isFinite(projZ[idx + w]) && sameSurface(d, z[idx + w]!, 0.06)) {
      const du = projU[idx + w]! - un, dv = projV[idx + w]! - vn;
      if (Math.abs(du) <= 2 && Math.abs(dv) <= 2 && (Math.abs(du) > 1 || Math.abs(dv) > 1)) {
        splat(un + Math.trunc(du / 2), vn + Math.trunc(dv / 2), 0.5 * (zn + projZ[idx + w]!));
      }
    }
    if (u + 1 < w && v + 1 < h && Number.isFinite(projZ[idx + w + 1]) && sameSurface(d, z[idx + w + 1]!, 0.06)) {
      const du = projU[idx + w + 1]! - un, dv = projV[idx + w + 1]! - vn;
      if (Math.abs(du) <= 2 && Math.abs(dv) <= 2 && (Math.abs(du) > 1 || Math.abs(dv) > 1)) {
        splat(un + Math.trunc(du / 2), vn + Math.trunc(dv / 2), 0.5 * (zn + projZ[idx + w + 1]!));
      }
    }
  }

  // Stage 2: 1-pass depth-aware crack close across opposite neighbors on the same surface
  const ztClosed = Float64Array.from(zt);
  const pairs: readonly [number, number][] = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const t = y * w + x;
    if (Number.isFinite(zt[t])) continue;
    for (const [dx, dy] of pairs) {
      const a = zt[(y - dy) * w + (x - dx)]!, b = zt[(y + dy) * w + (x + dx)]!;
      if (Number.isFinite(a) && Number.isFinite(b) && sameSurface(a, b, 0.08)) {
        ztClosed[t] = 0.5 * (a + b);
        break;
      }
    }
  }

  // Stage 3: occlusion-checked backward sample for all valid direct-surface pixels
  const out = new Uint8Array(n * 3);
  const valid = new Uint8Array(n);
  const outOfBounds = new Uint8Array(n);
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const t = v * w + u, d = ztClosed[t]!;
    if (!Number.isFinite(d) || d > 1e8) continue;
    const X = (u - cx) / f * d, Y = (v - cy) / f * d;
    const xs = R[0]! * X + R[3]! * Y + R[6]! * d, ys = R[1]! * X + R[4]! * Y + R[7]! * d, zs = R[2]! * X + R[5]! * Y + R[8]! * d + tz;
    const mx = f * xs / zs + cx, my = f * ys / zs + cy;
    if (!(mx >= 0 && mx <= w - 1 && my >= 0 && my <= h - 1)) {
      outOfBounds[t] = 1;
      continue;
    }
    const x0 = Math.floor(mx), y0 = Math.floor(my), ax = mx - x0, ay = my - y0;
    const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const i00 = y0 * w + x0, i10 = y0 * w + x1, i01 = y1 * w + x0, i11 = y1 * w + x1;
    const z00 = z[i00]!, z10 = z[i10]!, z01 = z[i01]!, z11 = z[i11]!;
    const minZ = Math.min(z00, z10, z01, z11), maxZ = Math.max(z00, z10, z01, z11);
    if (maxZ <= minZ * 1.25 && sameSurface(0.5 * (minZ + maxZ), zs, 0.2)) {
      for (let c = 0; c < 3; c++) {
        out[t * 3 + c] = Math.round(
          (rgb[i00 * 3 + c]! * (1 - ax) + rgb[i10 * 3 + c]! * ax) * (1 - ay) +
          (rgb[i01 * 3 + c]! * (1 - ax) + rgb[i11 * 3 + c]! * ax) * ay,
        );
      }
      valid[t] = 1;
    } else {
      // Depth silhouette: pick only the corner matching zs (never blend foreground with background)
      const corners: readonly [number, number][] = [[i00, z00], [i10, z10], [i01, z01], [i11, z11]];
      let bestIdx = i00, bestErr = Infinity;
      for (const [ci, cz] of corners) {
        const err = Math.abs(cz - zs) / Math.min(cz, zs);
        if (err < bestErr) { bestErr = err; bestIdx = ci; }
      }
      if (bestErr <= 0.18) {
        out[t * 3] = rgb[bestIdx * 3]!;
        out[t * 3 + 1] = rgb[bestIdx * 3 + 1]!;
        out[t * 3 + 2] = rgb[bestIdx * 3 + 2]!;
        valid[t] = 1;
      }
    }
  }

  // Verify whether remaining empty pixels back-project out-of-frame at local background depth
  const validDepth = new Float64Array(n);
  for (let i = 0; i < n; i++) validDepth[i] = valid[i] ? ztClosed[i]! : 0;
  const localFar = maxFilter(validDepth, w, h, 24);
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const t = v * w + u;
    if (valid[t] || outOfBounds[t]) continue;
    const dFar = localFar[t]!;
    if (!(dFar > 0)) { outOfBounds[t] = 1; continue; }
    const X = (u - cx) / f * dFar, Y = (v - cy) / f * dFar;
    const xs = R[0]! * X + R[3]! * Y + R[6]! * dFar, ys = R[1]! * X + R[4]! * Y + R[7]! * dFar, zs = R[2]! * X + R[5]! * Y + R[8]! * dFar + tz;
    const mx = f * xs / zs + cx, my = f * ys / zs + cy;
    if (!(mx >= 0 && mx <= w - 1 && my >= 0 && my <= h - 1)) outOfBounds[t] = 1;
  }

  // Stage 4: progressive background-only target-space ring fill (strictly from farthest side)
  const bgFillMask = new Uint8Array(n);
  let bgFilled = 0;
  const curDepth = Float64Array.from(validDepth);
  for (let pass = 0; pass < 36; pass++) {
    const filledIdx: number[] = [];
    const filledRgb: number[] = [];
    const filledD: number[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = y * w + x;
      if (valid[t] || outOfBounds[t]) continue;
      const farFloor = localFar[t]! * 0.85;
      let rSum = 0, gSum = 0, bSum = 0, dSum = 0, count = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) {
        for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) {
          const ni = j * w + i;
          if (!valid[ni]) continue;
          const nd = curDepth[ni]!;
          if (nd < farFloor) continue;
          rSum += out[ni * 3]!; gSum += out[ni * 3 + 1]!; bSum += out[ni * 3 + 2]!; dSum += nd; count++;
        }
      }
      if (count > 0) {
        filledIdx.push(t);
        filledRgb.push(Math.round(rSum / count), Math.round(gSum / count), Math.round(bSum / count));
        filledD.push(dSum / count);
      }
    }
    if (filledIdx.length === 0) break;
    for (let k = 0; k < filledIdx.length; k++) {
      const t = filledIdx[k]!;
      out[t * 3] = filledRgb[k * 3]!;
      out[t * 3 + 1] = filledRgb[k * 3 + 1]!;
      out[t * 3 + 2] = filledRgb[k * 3 + 2]!;
      curDepth[t] = filledD[k]!;
      valid[t] = 1;
      bgFillMask[t] = 255;
      bgFilled++;
    }
  }

  // Fallback ring for narrow internal pockets whose localFar was slightly higher than immediate neighbors
  for (let pass = 0; pass < 8; pass++) {
    const filledIdx: number[] = [];
    const filledRgb: number[] = [];
    const filledD: number[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = y * w + x;
      if (valid[t] || outOfBounds[t]) continue;
      let maxD = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) {
        for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) {
          const ni = j * w + i;
          if (valid[ni] && curDepth[ni]! > maxD) maxD = curDepth[ni]!;
        }
      }
      if (!(maxD > 0)) continue;
      let rSum = 0, gSum = 0, bSum = 0, dSum = 0, count = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) {
        for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) {
          const ni = j * w + i;
          if (valid[ni] && curDepth[ni]! >= maxD * 0.88) {
            rSum += out[ni * 3]!; gSum += out[ni * 3 + 1]!; bSum += out[ni * 3 + 2]!; dSum += curDepth[ni]!; count++;
          }
        }
      }
      if (count > 0) {
        filledIdx.push(t);
        filledRgb.push(Math.round(rSum / count), Math.round(gSum / count), Math.round(bSum / count));
        filledD.push(dSum / count);
      }
    }
    if (filledIdx.length === 0) break;
    for (let k = 0; k < filledIdx.length; k++) {
      const t = filledIdx[k]!;
      out[t * 3] = filledRgb[k * 3]!;
      out[t * 3 + 1] = filledRgb[k * 3 + 1]!;
      out[t * 3 + 2] = filledRgb[k * 3 + 2]!;
      curDepth[t] = filledD[k]!;
      valid[t] = 1;
      bgFillMask[t] = 255;
      bgFilled++;
    }
  }

  let holes = 0;
  for (let i = 0; i < n; i++) if (!valid[i]) holes++;
  return { rgb: out, holes, bgFilled, bgFillMask };
}

/** Separable 2-pass anisotropic box blur (approximates Gaussian) on a Float64Array depth field. */
function smoothDepthField(z: Float64Array, w: number, h: number, radiusX: number, radiusY: number): Float64Array {
  let src = Float64Array.from(z);
  const tmp = new Float64Array(z.length);
  const dst = new Float64Array(z.length);
  const rx = Math.max(1, Math.round(radiusX));
  const ry = Math.max(1, Math.round(radiusY));
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) {
      let sum = 0, count = 0;
      for (let x = 0; x <= Math.min(w - 1, rx); x++) { sum += src[y * w + x]!; count++; }
      for (let x = 0; x < w; x++) {
        tmp[y * w + x] = sum / count;
        if (x + rx + 1 < w) { sum += src[y * w + (x + rx + 1)]!; count++; }
        if (x - rx >= 0) { sum -= src[y * w + (x - rx)]!; count--; }
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0, count = 0;
      for (let y = 0; y <= Math.min(h - 1, ry); y++) { sum += tmp[y * w + x]!; count++; }
      for (let y = 0; y < h; y++) {
        dst[y * w + x] = sum / count;
        if (y + ry + 1 < h) { sum += tmp[(y + ry + 1) * w + x]!; count++; }
        if (y - ry >= 0) { sum -= tmp[(y - ry) * w + x]!; count--; }
      }
    }
    src = Float64Array.from(dst);
  }
  return src;
}

/**
 * Smooth continuous depth-field backward warp (Research 44): smooths monocular depth
 * discontinuities with vertical-coherent anisotropic filtering (ry > rx) so vertical
 * posts, door jambs, chimneys, and masts stay rigid and straight while preserving
 * horizontal parallax. Zero painted pixels and zero disocclusion holes.
 */
export function copyFirstWarpSmooth(
  rgb: Uint8Array,
  z: Float64Array,
  w: number,
  h: number,
  step: CopyFirstStep,
  smoothRadiusX = Math.max(8, Math.round(Math.min(w, h) * 0.025)),
  smoothRadiusY = Math.max(24, Math.round(h * 0.16)),
): { rgb: Uint8Array; holes: number; bgFilled: number; bgFillMask: Uint8Array } {
  const n = w * h, f = 0.5 * w / Math.tan(step.fov_degrees * Math.PI / 360), cx = w / 2, cy = h / 2, tz = step.tz;
  if (rgb.length !== n * 3 || z.length !== n) throw new Error("Copy-first picture and depth sizes differ");
  const R = rotation(step.yaw_degrees * Math.PI / 180, step.pitch_degrees * Math.PI / 180);
  const zsField = smoothDepthField(z, w, h, smoothRadiusX, smoothRadiusY);
  const out = new Uint8Array(n * 3);
  const bgFillMask = new Uint8Array(n);
  let holes = 0;
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const t = v * w + u;
    // Target-space depth estimate from smoothed field (fixed-point 2-step refinement for accurate parallax)
    let d = Math.max(0.08, zsField[t]! - tz);
    let mx = u, my = v;
    let validSample = false;
    for (let iter = 0; iter < 2; iter++) {
      const X = (u - cx) / f * d, Y = (v - cy) / f * d;
      const xs = R[0]! * X + R[3]! * Y + R[6]! * d;
      const ys = R[1]! * X + R[4]! * Y + R[7]! * d;
      const zs = R[2]! * X + R[5]! * Y + R[8]! * d + tz;
      if (!(zs > 0.05)) { validSample = false; break; }
      mx = f * xs / zs + cx;
      my = f * ys / zs + cy;
      if (!(mx >= 0 && mx <= w - 1 && my >= 0 && my <= h - 1)) { validSample = false; break; }
      validSample = true;
      const sx = Math.min(w - 1, Math.max(0, Math.round(mx)));
      const sy = Math.min(h - 1, Math.max(0, Math.round(my)));
      d = Math.max(0.08, zsField[sy * w + sx]! - tz);
    }
    if (!validSample) { holes++; continue; }
    const x0 = Math.floor(mx), y0 = Math.floor(my), ax = mx - x0, ay = my - y0;
    const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    for (let c = 0; c < 3; c++) {
      out[t * 3 + c] = Math.round(
        (rgb[(y0 * w + x0) * 3 + c]! * (1 - ax) + rgb[(y0 * w + x1) * 3 + c]! * ax) * (1 - ay) +
        (rgb[(y1 * w + x0) * 3 + c]! * (1 - ax) + rgb[(y1 * w + x1) * 3 + c]! * ax) * ay,
      );
    }
  }
  return { rgb: out, holes, bgFilled: 0, bgFillMask };
}

export const IMAGE_LED_DEPTH_MODEL = "fal-ai/image-preprocessors/depth-anything/v2";
export interface CopyFirstParameters { tz: number; max_turn_degrees: number; pitch_degrees: 0; offset: 0.4; fov_degrees: 60; bg_fill: true; warp_version: typeof COPY_FIRST_WARP_VERSION }
/** The backend's closed copy-first profile; anything else means a changed or unknown warp. */
export function copyFirstParameters(value: unknown): CopyFirstParameters {
  const v = value as Record<string, unknown>, keys = ["tz", "max_turn_degrees", "pitch_degrees", "offset", "fov_degrees", "bg_fill", "warp_version"];
  if (!v || typeof v !== "object" || Object.keys(v).length !== keys.length || keys.some(k => !(k in v)) || typeof v.tz !== "number" || !(v.tz > 0 && v.tz <= 0.3) || typeof v.max_turn_degrees !== "number" || !(v.max_turn_degrees >= 0 && v.max_turn_degrees <= 10)
    || v.pitch_degrees !== 0 || v.offset !== 0.4 || v.fov_degrees !== 60 || v.bg_fill !== true || v.warp_version !== COPY_FIRST_WARP_VERSION) throw new Error("Unknown copy-first profile");
  return v as unknown as CopyFirstParameters;
}
