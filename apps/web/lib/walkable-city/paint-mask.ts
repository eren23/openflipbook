/**
 * Per-pixel painter strength mask matching city/painter/painter.py:
 *   0.0 -> keep crisp existing painted wall untouched
 *   0.6 -> refine coarse paint when the camera moved much closer
 *   0.8 -> paint unseen geometry
 */
export function computePaintStrengthMask(
  floatBuffer: Float32Array,
  pixelCount: number,
): Float32Array {
  const mask = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const base = i * 4;
    const bestDensity = floatBuffer[base + 1] ?? 0;
    const ownDensity = floatBuffer[base + 2] ?? 0;
    const solid = floatBuffer[base + 3] ?? 0;
    if (solid < 0.5) {
      mask[i] = 0;
    } else if (bestDensity <= 0) {
      mask[i] = 0.8;
    } else if (bestDensity >= ownDensity * 0.72) {
      mask[i] = 0.0;
    } else {
      mask[i] = 0.6;
    }
  }
  return mask;
}
