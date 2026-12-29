// Gives each material the color that the painter used for it. The page draws the city from the painter's place, compares it with the painting material by material, and corrects its colors until both look the same.
// Only numbers here, no drawing. want: the usual color of each material in the painting. seen: which material each point of the 3D city shows from there. Both come from the builder.
import { MEAN } from "./rules.mjs";

export const NAMES = ["", "walls", "roofs", "paving", "green", "sand", "water"],
  LEAVES = 91,
  MEADOW = 92,
  FLAGS = 93,
  CRAG = 94,
  DARK = 250,
  BRIGHT = 251,
  SHADED = 248,
  SUNNY = 249,
  FIRST = 7; // numbers in the picture "seen". 7 and more: the 3D bodies. DARK and BRIGHT: roofs in the shade and in the sun. SHADED and SUNNY: ground in a shadow and beside it
const GROUND = ["walls", "roofs", "paving", "green", "sand", "water", "leaves", "meadow", "flags", "crag"],
  OTHER = { [LEAVES]: "leaves", [MEADOW]: "meadow", [FLAGS]: "flags", [CRAG]: "crag", [SHADED]: "dark", [SUNNY]: "bright" },
  clamp = (v, a, b) => Math.max(a, Math.min(b, v)),
  gmean = (a) => Math.exp(a.reduce((s, v) => s + Math.log(v), 0) / a.length),
  each = (f) => [0, 1, 2].map(f),
  median = (a) => {
    const s = [...a].sort((x, y) => x - y),
      n = s.length >> 1;
    return s.length % 2 ? s[n] : (s[n - 1] + s[n]) / 2;
  };
export const linear = (c) => c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
export const undo = (c) =>
  linear(c).map((v) => {
    const y = clamp(v, 0.002, 0.97),
      p = 1 - y * 0.983729,
      q = 0.0245786 - y * 0.432951,
      r = -0.000090537 - y * 0.238081;
    return (-q + Math.sqrt(Math.max(q * q - 4 * p * r, 0))) / (2 * p);
  }); // the light before the tone curve of the page, without its mix of the colors and without the brightness of the hour. Good enough to compare two colors, not to show one
export const BACK = [0.643038, 0.059269, 0.005962, 0.311187, 0.931436, 0.063929, 0.045775, 0.009295, 0.930118],
  AHEAD = [1.764741, -0.147028, -0.036337, -0.675778, 1.160252, -0.162436, -0.088963, -0.013224, 1.198773]; // the ways back through both mixes of the tone curve, column by column
/** The light that shows exactly this color on the screen: "untone" in glsl.mjs */
export function shows(c, bright) {
  const mix = (m, v) => each((i) => m[i] * v[0] + m[i + 3] * v[1] + m[i + 6] * v[2]),
    before = mix(BACK, linear(c)).map((v) => {
      const y = clamp(v, 0, 0.97),
        b = 0.0245786 - 0.432951 * y,
        a = 1 - 0.983729 * y;
      return (Math.sqrt(b * b + 4 * a * (0.000090537 + 0.238081 * y)) - b) / (2 * a);
    });
  return mix(AHEAD, before).map((v) => Math.max(0, (v * 0.6) / bright));
}

export function points(seen, width, height, most = 4e5) {
  // which material each point shows, the lowest row first. A quarter of the points of a large picture gives the same usual colors, and the page opens sooner
  const k = Math.max(1, Math.round(Math.sqrt((width * height) / most))),
    w = Math.floor(width / k),
    h = Math.floor(height / k),
    up = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) up[(h - 1 - y) * w + x] = seen[(y * k + (k >> 1)) * width + x * k + (k >> 1)];
  return { up, w, h, least: 60 / (k * k) }; // least: a material with fewer points does not count
}
export function groups(seen) {
  // the points of each material: {name or number of the body: [points]}
  const out = {},
    put = (n, i) => (out[n] ??= []).push(i);
  seen.forEach((k, i) => {
    if (!k) return;
    if (k === DARK || k === BRIGHT) {
      put(k === DARK ? "dark" : "bright", i);
      put("roofs", i);
    } else put(OTHER[k] ?? NAMES[k] ?? k - FIRST, i);
  });
  return out;
}
export function usual(rgba, points, part = 0.4) {
  // the usual color of some points. Takes the brighter part: shadows and lines are not the material
  const sums = new Uint32Array(766),
    of = (i) => rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2];
  for (const i of points) sums[of(i)]++;
  let from = 0,
    n = 0;
  while (n + sums[from] <= points.length * part) n += sums[from++];
  const h = each(() => new Uint32Array(256));
  let all = 0;
  for (const i of points)
    if (of(i) >= from) {
      all++;
      for (let k = 0; k < 3; k++) h[k][rgba[i * 4 + k]]++;
    }
  return h.map((c) => {
    let v = 0,
      s = c[0];
    while (s < all / 2) s += c[++v];
    return v;
  });
}
export function margin(rgba, w, h, { tilt, fov, width, height, distance }, [x0, z0], rim, bright) {
  // the light of the painting near its edge, in the 32 directions of the rim around [x0, z0]: what lies beside the painting takes these colors. A large spot, so that one field does not color a whole side
  const a = (tilt * Math.PI) / 180,
    half = Math.tan((fov * Math.PI) / 360);
  return rim.map((r, k) => {
    const z = z0 + r * Math.sin((k * Math.PI) / 16),
      deep = (distance - z * Math.cos(a)) * half,
      u = clamp((((x0 + r * Math.cos((k * Math.PI) / 16)) / deep) * height) / width, -0.86, 0.86),
      v = clamp((z * Math.sin(a)) / deep, -0.86, 0.86), // down
      sum = [0, 0, 0];
    let n = 0;
    for (let y = Math.floor((v * 0.5 + 0.43) * h); y < (v * 0.5 + 0.57) * h; y++)
      for (let x = Math.floor((u * 0.5 + 0.43) * w); x < (u * 0.5 + 0.57) * w; x++, n++) for (let i = 0; i < 3; i++) sum[i] += rgba[(y * w + x) * 4 + i];
    return shows(
      sum.map((s) => s / n),
      bright,
    );
  });
}
function first(city) {
  return {
    ...Object.fromEntries(GROUND.map((n) => [n, [1, 1, 1]])),
    plaster: [0.62, 0.62, 0.62],
    bodies: (city.models ?? []).map(() => [0.5, 0.5, 0.5]),
    light: 1,
    soft: [city.scene.soft ?? 1].flat(),
  };
}

function better(m, want, got, city) {
  // one step: m with corrected colors. The other light of the shade is measured where the painting shows the same ground, or the same roofs, in the sun and in the shade
  const ratio = Object.fromEntries(
      Object.keys(want)
        .filter((n) => got[n])
        .map((n) => {
          const a = undo(want[n]),
            b = undo(got[n]);
          return [n, each((i) => clamp(a[i] / b[i], 0.25, 4) ** 0.85)];
        }),
    ),
    out = structuredClone(m);
  let { soft } = m;
  if (soft.length < 3) soft = each(() => soft[0]);
  if (want.dark && got.dark && got.bright) {
    const part = (d, b) => {
        const x = linear(d),
          y = linear(b);
        return each((i) => x[i] / Math.max(y[i] - x[i], 1e-3));
      },
      a = part(want.dark, want.bright),
      b = part(got.dark, got.bright),
      next = each((i) => soft[i] * (a[i] / b[i]) ** 0.8),
      one = clamp(gmean(next), 0.6, 2.4);
    out.soft = next.map((v) => one * clamp(v / one, 0.85, 1.18));
  }
  const known = Object.keys(ratio).filter((n) => /^\d+$/.test(n) && m.bodies[n]); // each 3D body came with its own colors. So only its brightness is open, and one color of the light for all
  if (known.length) {
    const common = each((i) => Math.exp(known.reduce((s, n) => s + Math.log(ratio[n][i] / gmean(ratio[n])), 0) / known.length));
    out.bodies = m.bodies.map((old, n) =>
      old.map((v, i) =>
        clamp(v * (known.includes(String(n)) ? gmean(ratio[n]) : gmean(known.map((k) => gmean(ratio[k])))) * common[i], 0.01, 3),
      ),
    );
  }
  const measured = GROUND.filter((n) => ratio[n]);
  for (const n of measured) out[n] = m[n].map((v, i) => clamp(v * ratio[n][i], 0.02, 40));
  return daylight(out, want, city, measured);
}
export function painted(city) {
  // the usual painted color of the roofs, of the house walls and of the city wall
  const of = (k, other) => {
    const l = city.houses.map((h) => h[k]).filter(Boolean);
    return l.length ? each((i) => median(l.map((c) => c[i]))) : other;
  };
  return {
    roofs: of(11, [150, 100, 70]),
    house: of(12, [200, 185, 155]),
    wall: each((i) => parseInt((city.colors?.walls ?? "#968a78").slice(1 + i * 2, 3 + i * 2), 16)),
  };
}
function daylight(m, want, city, measured) {
  // a painted roof gets the color of a real roof, and the rest of the difference is the light. So all that nobody measured (wood, cloth, trees, people) looks right too
  const p = painted(city),
    on = measured.includes("walls") ? "walls" : "roofs";
  if (!measured.includes(on)) return m;
  {
    const own = linear(on === "walls" ? p.wall : p.roofs),
      share = on === "walls" ? 0.8 : 1.35,
      a = undo(want[on]),
      like = (c) => {
        const wall = linear(c),
          b = undo(c);
        return each(() => clamp(median(each((i) => (b[i] * own[i] * share * m[on][i]) / (wall[i] * a[i]))), 0.05, 9));
      };
    m.plaster = like(p.house);
    if (on === "roofs") m.walls = like(p.wall);
  } // house walls are too small to measure from far away. The light on them is the light on the city wall, or a bit less than on the roofs. A city wall that nobody could measure gets the same light
  const most = (color, mean, gain) => Math.max(...linear(color).map((v, i) => (v / mean[i]) * gain[i])),
    one = Math.max(
      gmean(m.roofs) / 0.9,
      Math.max(most(p.roofs, MEAN.tiles, m.roofs), measured.includes("walls") ? 0.8 * most(p.wall, MEAN.stone, m.walls) : 0) / 1.6,
    ); // pale roofs and walls, as on paper, need more light
  for (const n of new Set([...measured, "plaster", "walls"])) m[n] = m[n].map((v) => v / one);
  m.bodies = m.bodies.map((b) => b.map((v) => v / one));
  m.light *= one;
  return m;
}
const ROUNDS = 6;
export async function fit(city, want, show) {
  // until city and painting look the same. show(m): the colors that the page shows with the numbers m
  let m = first(city);
  const here = { ...want }; // without what the page does not show at its points: it never answers, and would pull the light along with it
  const drop = (a, b) => {
    for (const n of GROUND)
      if (here[n] && b.got[n] && lost(n, want, a, b)) {
        delete here[n];
        m = { ...m, [n]: [1, 1, 1] };
      }
  };
  if (want.water) {
    const c = linear(want.water),
      top = Math.max(...c);
    m.hold = c.map((v) => v / top);
  }
  const past = [{ m, got: await show(m) }];
  for (let r = 0; r < ROUNDS; r++) {
    if (r === ROUNDS / 2) drop(past[0], past[r]);
    m = better(m, here, past[r].got, city);
    past.push({ m, got: await show(m) });
  }
  drop(past[ROUNDS / 2], past[ROUNDS]);
  return { m, got: Object.fromEntries(Object.entries(past[ROUNDS].got).filter(([n]) => here[n] || !want[n])) };
}
function lost(n, want, a, b) {
  // still far away, and it does not follow its corrections: the page shows something else at its points, a palm for example, or people on a square
  const seen = undo(b.got[n]),
    before = undo(a.got[n]),
    far = Math.max(...undo(want[n]).map((v, i) => Math.abs(Math.log(v / seen[i])))),
    step = each((i) => Math.log((b.m[n][i] * b.m.light) / (a.m[n][i] * a.m.light))),
    dot = (f) => step.reduce((s, v, i) => s + v * f(i), 0);
  return far > 0.12 && dot((i) => Math.log(seen[i] / before[i])) < 0.3 * dot((i) => step[i]);
}
export const apart = (want, got) => {
  const l = Object.keys(want)
    .filter((n) => got[n])
    .map((n) => each((i) => Math.abs(want[n][i] - got[n][i])).reduce((a, b) => a + b) / 3);
  return l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
}; // how far away both still are, in steps of 255
