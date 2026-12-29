// Light and weather. Both follow only from the hour, so the same hour always looks the same. No drawing here.
import { clamp, dice, ease, mix } from "./rules.mjs";

// hour; sun or moon; top of the sky; horizon; light from below; light from above; smog, lamps, brightness of the picture
const NIGHT = [
    [0.2, 0.26, 0.42],
    [0.007, 0.012, 0.032],
    [0.03, 0.042, 0.08],
    [0.026, 0.023, 0.03],
    [0.066, 0.088, 0.155],
    0.00064,
    1.3,
    1.45,
  ],
  DARK = [[0, 0, 0], [0.03, 0.048, 0.125], [0.2, 0.145, 0.19], [0.06, 0.048, 0.055], [0.125, 0.135, 0.225], 0.00084, 1.28, 1.36];
const DAY = [
  [0, ...NIGHT],
  [4.4, ...NIGHT],
  [5.4, ...DARK],
  [6, [0, 0, 0], [0.07, 0.12, 0.29], [0.52, 0.36, 0.33], [0.13, 0.1, 0.09], [0.21, 0.22, 0.33], 0.0012, 1.15, 1.2],
  [6.7, [2.1, 1.12, 0.52], [0.11, 0.2, 0.45], [0.82, 0.6, 0.47], [0.22, 0.17, 0.12], [0.33, 0.37, 0.5], 0.00112, 0.9, 1.08],
  [8.2, [3.0, 2.2, 1.42], [0.09, 0.24, 0.56], [0.62, 0.62, 0.62], [0.28, 0.23, 0.17], [0.42, 0.5, 0.66], 0.00072, 0.45, 1.03],
  [10.5, [3.4, 2.85, 2.15], [0.06, 0.23, 0.6], [0.44, 0.57, 0.7], [0.33, 0.28, 0.21], [0.47, 0.57, 0.73], 0.0004, 0.25, 1],
  [12.5, [3.5, 3.05, 2.4], [0.05, 0.22, 0.6], [0.4, 0.55, 0.72], [0.35, 0.3, 0.23], [0.48, 0.58, 0.74], 0.00032, 0.2, 1],
  [15, [3.45, 2.8, 2.0], [0.06, 0.22, 0.58], [0.45, 0.56, 0.68], [0.33, 0.27, 0.2], [0.46, 0.56, 0.72], 0.0004, 0.4, 1],
  [17, [3.3, 2.38, 1.46], [0.08, 0.21, 0.52], [0.56, 0.56, 0.57], [0.3, 0.24, 0.17], [0.44, 0.53, 0.68], 0.00048, 1, 1.02],
  [18.2, [2.7, 1.42, 0.62], [0.12, 0.19, 0.41], [0.84, 0.57, 0.42], [0.25, 0.17, 0.12], [0.34, 0.36, 0.5], 0.00064, 1.1, 1.06],
  [18.9, [0.9, 0.32, 0.1], [0.075, 0.1, 0.25], [0.66, 0.34, 0.28], [0.15, 0.1, 0.085], [0.22, 0.21, 0.32], 0.0008, 1.2, 1.2],
  [19.3, [0, 0, 0], [0.05, 0.07, 0.18], [0.42, 0.23, 0.24], [0.1, 0.072, 0.072], [0.165, 0.165, 0.27], 0.00084, 1.25, 1.3],
  [20.2, ...DARK],
  [21.2, ...NIGHT],
  [24, ...NIGHT],
];
const blend = (a, b, t) => a.map((x, i) => (Array.isArray(x) ? x.map((v, j) => mix(v, b[i][j], t)) : mix(x, b[i], t)));
export const SKIES = { clear: [0, 0, 0], clouds: [0.6, 0, 0.1], rain: [1, 1, 0.22], smog: [0.35, 0, 1] }; // clouds, rain, smog

export function weather(T) {
  // changes every four hours. The first evening is clear
  const at = (i) => {
      const r = dice(i * 3.1, i * 1.7, 77)();
      return SKIES[i < 6 ? "clear" : r < 0.46 ? "clear" : r < 0.64 ? "clouds" : r < 0.86 ? "rain" : "smog"];
    },
    i = Math.floor(T / 4),
    k = ease(3.5, 4, T - i * 4);
  return at(i).map((v, j) => mix(v, at(i + 1)[j], k));
}
export function light(T, [cloud, rain, smog] = [0, 0, 0], turn = 0) {
  // T: hours since the first midnight. turn: see turned()
  const h = ((T % 24) + 24) % 24,
    i = DAY.findIndex((d) => d[0] > h),
    a = DAY[i - 1],
    b = DAY[i],
    [, sunC, top, hor, low, amb, haze, lit, bright] = blend(a, b, (h - a[0]) / (b[0] - a[0])),
    moon = h < 5.7 || h > 19.7,
    n = moon ? (((h + 12) % 24) - 12.7) / 5.2 + 0.1 : 0,
    s = moon ? n : (h - 12.5) / 6.5,
    side = s * (moon ? 0.95 : 1.047) + turn,
    up = moon ? 0.24 + 0.62 * Math.cos(clamp(s, -1, 1) * 1.5) : 0.89 * Math.cos((clamp(s, -1, 1) * Math.PI) / 2);
  const grey = (c, k, d) => {
      const g = (c[0] * 0.3 + c[1] * 0.55 + c[2] * 0.15) * d;
      return c.map((v) => mix(v, g, k));
    },
    k = Math.max(cloud * 0.85, rain),
    day = ease(5.5, 7, h) * (1 - ease(18.4, 19.8, h));
  const glow = mix(1, 0.06, k) * mix(1, 0.3, smog),
    murk = [0.52, 0.45, 0.33].map((v) => v * (0.1 + 0.9 * day));
  return {
    hour: h,
    sun: [-Math.sin(side) * Math.cos(up), Math.sin(up), Math.cos(side) * Math.cos(up)],
    sunC: sunC.map((v) => v * glow),
    top: grey(top, k * 0.85, 0.95).map((v, j) => mix(v, murk[j], smog * 0.85)),
    hor: grey(hor, k * 0.8, 0.72).map((v, j) => mix(v, murk[j], smog * 0.8)),
    low: grey(low, k * 0.5, 0.85),
    amb: grey(amb, k * 0.6, 1.02 + 0.1 * k),
    haze: haze * (1 + 1.6 * rain + 9 * smog) + 0.0007 * k,
    lit: Math.min(1.35, lit + 0.55 * Math.max(rain, smog) * day),
    bright,
    cloud: mix(-0.07, 0.16, cloud),
    night: 1 - ease(4.9, 5.9, h) + ease(19.2, 20.4, h),
    late:
      h > 21.5
        ? mix(0, 0.93, (h - 21.5) / 3.6)
        : h < 5
          ? h > 1.1
            ? 0.93
            : mix(0, 0.93, (h + 2.5) / 3.6)
          : h < 6.5
            ? mix(0.93, 0, (h - 5) / 1.5)
            : 0,
  };
}
export function turned(hour, [x, , z]) {
  // how far the path of the sun turns, so that at the hour of the painting it shines from where the painter has it
  const q = light(hour).sun;
  return Math.atan2(q[0], q[2]) - Math.atan2(x, z);
}
export function descent(k, y) {
  // from the painter's place (k = 0) down into the street (k = 1), y meters high: how much is left of the painting, and how much of the haze in its colors.
  // The haze goes on where the painting ends, so it is never weaker than the painting. Without a painting it hides from high above where the land ends
  const left = 1 - ease(0.6, 1, k);
  return { left, mist: Math.max(left, ease(25, 200, y)) };
}
const NUMBER = ["twelve", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven"];
export function clock(T) {
  const h = ((T % 24) + 24) % 24,
    q = Math.floor(h * 4) % 4,
    i = Math.floor(h),
    n = NUMBER[i % 12],
    m = NUMBER[(i + 1) % 12],
    part =
      h < 5
        ? "at night"
        : h < 9
          ? "in the morning"
          : h < 12
            ? "before noon"
            : h < 17
              ? "in the afternoon"
              : h < 21
                ? "in the evening"
                : "at night";
  return [`${n} o'clock`, `a quarter past ${n}`, `half past ${n}`, `a quarter to ${m}`][q] + " " + part;
}
