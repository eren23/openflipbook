// Landmarks from data. A landmark is a list of parts. A kind is a recipe that writes this list from a size, colors and a number.
// A world file names only the kind, or gives its own list: "parts": [{ "shape": "body", "sides": 8, "r": 20, "h": 18 }, { "shape": "dome", "r": 19, "h": 16 }]
import { dice, hall, local, mix } from "./rules.mjs";
import { OWN, barrel, crate, IRON, L, lamp, mat, MEAN, mesher, PALE, sack, SIZE, STONE, tree, WOOD } from "./mesh.mjs";
import { GLOW, leaf, tube, vane } from "./shapes.mjs";

// ---- colors are words or #rrggbb. Each surface picture has its own mean color, so that a word looks the same on each of them
const WORDS = {
  white: "#f0ede2",
  cream: "#ecdfbd",
  ivory: "#e9dcc0",
  sand: "#d9c08c",
  gold: "#e8b54a",
  golden: "#e0b050",
  ochre: "#d8a557",
  yellow: "#efc348",
  saffron: "#eba93a",
  amber: "#dd9640",
  orange: "#dd7f35",
  terracotta: "#b9603a",
  red: "#a8402e",
  coral: "#d06a55",
  pink: "#dba79a",
  brown: "#80583a",
  wooden: "#80583a",
  green: "#3f7d5a",
  emerald: "#2f7f5c",
  olive: "#7f8250",
  teal: "#3c8f86",
  turquoise: "#4fb0a8",
  blue: "#3a62a8",
  cobalt: "#2746a0",
  navy: "#243a68",
  violet: "#7a5a9a",
  purple: "#6f4a8c",
  grey: "#8f9290",
  gray: "#8f9290",
  silver: "#b8bec0",
  black: "#35332f",
  copper: "#5c9c8a",
  bronze: "#8d7445",
};
export const COLORS = Object.keys(WORDS);
const linear = (h) =>
  [1, 3, 5].map((i) => {
    const a = parseInt(h.slice(i, i + 2), 16) / 255;
    return a <= 0.04045 ? a / 12.92 : ((a + 0.055) / 1.055) ** 2.4;
  });
export const tint = (color) => linear(WORDS[color] ?? color);
export const paint = (layer, color, k = 1, mean = MEAN[layer]) =>
  mat(
    L[layer],
    linear(WORDS[color] ?? color).map((v, i) => (v / mean[i]) * k),
  );
const soft = (m, k = 0.3) => {
  const g = m.c[0] * 0.3 + m.c[1] * 0.59 + m.c[2] * 0.11;
  return { ...m, c: m.c.map((c) => mix(c, g, k)) };
}; // paint that has stood in the sun
const darker = (m, k) => ({ ...m, c: m.c.map((c) => c * k) });

// ---- shapes. Each one is drawn around the middle of its own frame, from height y on, and gives back its top. k: colors, dice, and what the walls and lights of the building report
const corners = (p) =>
  p.r
    ? Array.from({ length: p.sides ?? 8 }, (_, i, a = ((i - 0.5) / (p.sides ?? 8)) * 6.283185) => [Math.sin(a) * p.r, Math.cos(a) * p.r])
    : [
        [-1, 1],
        [1, 1],
        [1, -1],
        [-1, -1],
      ].map(([a, b]) => [(a * p.w) / 2, (b * p.d) / 2]); // side 0 runs from corner 0 to corner 1 and looks to the front
function opening(M, q, w, h, m, frame, round, uv = 1, wall = null) {
  // window or door. q(a, b, e): a to the side, b up, e out of the wall. wall: this is a door, and the wall has a hole here
  const face = (g, e, s, pic) => {
    const a = w / 2 + g,
      t = round ? h - w / 2 : h + g;
    M.quad(
      q(-a, -g, e),
      q(a, -g, e),
      q(a, t, e),
      q(-a, t, e),
      s,
      pic ? [0, 0, uv, 0, uv, Math.max(1, Math.round(h / 2.2)), 0, Math.max(1, Math.round(h / 2.2))] : null,
    );
    if (round)
      for (let i = 0; i < 7; i++) {
        const p = [i, i + 1].map((j) => (j / 7) * Math.PI);
        M.tri(
          q(0, t, e),
          ...p.map((f) => q(Math.cos(f) * a, t + Math.sin(f) * a, e)),
          s,
          pic ? [0.5, 0.5, 0.5 + Math.cos(p[0]) / 2, 0.5 + Math.sin(p[0]) / 2, 0.5 + Math.cos(p[1]) / 2, 0.5 + Math.sin(p[1]) / 2] : null,
        );
      }
  };
  if (wall) {
    const a = w / 2,
      g = 0.22,
      t = round ? h - a : h,
      on = (r, f, e) => q(Math.cos(f) * r, t + Math.sin(f) * r, e);
    for (const s of [-1, 1]) {
      const [x, y] = s < 0 ? [-a - g, -a] : [a, a + g];
      M.quad(q(x, 0, 0.05), q(y, 0, 0.05), q(y, t, 0.05), q(x, t, 0.05), frame);
    }
    if (!round) M.quad(q(-a - g, h, 0.05), q(a + g, h, 0.05), q(a + g, h + g, 0.05), q(-a - g, h + g, 0.05), frame);
    else
      for (let i = 0; i < 7; i++) {
        const [b, c] = [i, i + 1].map((j) => (j / 7) * Math.PI),
          B = on(a, b, -0.08),
          C = on(a, c, -0.08);
        M.quad(on(a, b, 0.05), on(a + g, b, 0.05), on(a + g, c, 0.05), on(a, c, 0.05), frame);
        M.quad(C, B, q(Math.cos(b) * a, h, -0.08), q(Math.cos(c) * a, h, -0.08), wall);
      }
    return leaf(M, q, w, h, m, round, face);
  }
  face(0.22, 0.05, frame);
  face(0, 0.09, m, m.l === L.window);
  if (!m.bars) return;
  const bar = (a0, a1, b0, b1) => M.quad(q(a0, b0, 0.12), q(a1, b0, 0.12), q(a1, b1, 0.12), q(a0, b1, 0.12), frame),
    top = round ? h - w / 2 : h;
  if (w > 0.8) bar(-0.04, 0.04, 0, top + (round ? w / 2 : 0));
  for (let b = 1.1; b < top + 0.1; b += 1.1) bar(-w / 2, w / 2, b - 0.035, b + 0.035); // colored glass in a frame
}
function beam(M, q, [a, b], [c, d], w, m, e = 0.07) {
  // a bar on a wall, from one point of it to another. q(a, b, e): a to the side, b up, e out of the wall
  const l = Math.hypot(c - a, d - b),
    x = (((b - d) / l) * w) / 2,
    y = (((c - a) / l) * w) / 2,
    k = SIZE[m.l],
    o = Math.abs(a * 1.9 + b * 2.7) % 1,
    p = [
      [a - x, b - y],
      [c - x, d - y],
      [c + x, d + y],
      [a + x, b + y],
    ];
  M.quad(...p.map((v) => q(...v, e)), m, [o, 0, o, l / k, o + w / k, l / k, o + w / k, 0]);
  p.forEach((v, i) => M.quad(q(...v, 0), q(...p[(i + 1) % 4], 0), q(...p[(i + 1) % 4], e), q(...v, e), m, null, 0.65));
}
function timber(M, q, l, h, m) {
  // the beams of a wall between 0 and l, h high: posts, one more beam for each floor, and a brace at each corner
  const rows = Math.max(1, Math.round(h / 3)),
    n = Math.max(1, Math.round(l / 1.7)),
    side = (i) => mix(0.11, l - 0.11, i / n),
    up = (f) => mix(0.1, h - 0.1, f / rows);
  for (let f = 0; f <= rows; f++) beam(M, q, [0, up(f)], [l, up(f)], 0.2, m, 0.08);
  for (let i = 0; i <= n; i++) beam(M, q, [side(i), 0], [side(i), h], i % n ? 0.15 : 0.22, m);
  if (n > 2)
    for (let f = 0; f < rows; f++)
      for (const [a, b] of [
        [0, 1],
        [n, n - 1],
      ])
        beam(M, q, [side(a), up(f)], [side(b), up(f + 1)], 0.13, m, 0.05);
}
export const SHAPE = {
  body(M, p, k, y) {
    // a prism on any ground plan, with rows of openings. top: how much of its width is left at the top
    const c = corners(p),
      n = c.length,
      t = p.door ? 1 : (p.top ?? 1),
      h = p.h,
      m = p.wall ? k.stuff(p.wall) : k.wall,
      low = y < 1.5 ? y - 3 : y,
      trim = p.trim === false ? null : k.trim,
      rows = p.rows ?? (h > 3.4 ? Math.max(1, Math.round(h / 4.4)) : 0),
      tall = h / Math.max(1, rows),
      round = p.round ?? k.round;
    c.forEach((A, i) => {
      const B = c[(i + 1) % n],
        l = Math.hypot(B[0] - A[0], B[1] - A[1]),
        at = (s, b) => {
          const q = mix(1, t, Math.max(0, b - y) / h);
          return [mix(A[0], B[0], s) * q, b, mix(A[1], B[1], s) * q];
        },
        ou = -(B[1] - A[1]) / l,
        ov = (B[0] - A[0]) / l,
        door = p.door && i === 0,
        gate = p.gate ?? 1.9,
        tallDoor = Math.min(gate * 1.65, h - 0.6),
        way = k.way,
        off = k.at,
        holes = door ? [[0.5 - gate / 2 / l, 0.5 + gate / 2 / l, y, y + tallDoor]] : [];
      if (way && !door && !off[2] && Math.abs(ov) > 0.99 && A[1] + off[1] > way.v0 && A[1] + off[1] < way.v1 && y < way.y1) {
        const s = [way.u0, way.u1].map((u) => (u - off[0] - A[0]) / (B[0] - A[0])).sort((a, b) => a - b);
        if (s[0] > 0 && s[1] < 1) holes.push([...s, way.y0, way.y1]);
      }
      const mid = y + h * 0.28,
        light = (b) => (b < mid ? mix(0.5, 0.86, (b - low) / (mid - low)) : mix(0.86, 1, (b - mid) / (y + h - mid))),
        cuts = (a, b, more) => [a, ...more.filter((q) => q > a + 0.001 && q < b - 0.001).sort((q, w) => q - w), b],
        S = cuts(
          0,
          1,
          holes.flatMap((q) => [q[0], q[1]]),
        ),
        Y = cuts(low, y + h, [mid, ...holes.flatMap((q) => [q[2], q[3]])]),
        size = SIZE[m.l];
      for (let a = 1; a < S.length; a++)
        for (let b = 1; b < Y.length; b++) {
          const [s0, s1, b0, b1] = [S[a - 1], S[a], Y[b - 1], Y[b]];
          if (holes.some((q) => s0 > q[0] - 0.001 && s1 < q[1] + 0.001 && b0 > q[2] - 0.001 && b1 < q[3] + 0.001)) continue;
          M.quad(
            at(s0, b0),
            at(s1, b0),
            at(s1, b1),
            at(s0, b1),
            m,
            holes.length ? [s0 * l, b0, s1 * l, b0, s1 * l, b1, s0 * l, b1].map((q) => q / size) : null,
            [light(b0), light(b0), light(b1), light(b1)],
          );
        }
      if (p.wall?.on === "timber" && l > 0.8 && n < 9)
        timber(
          M,
          (a, b, e) => {
            const o = at(a / l, y + b);
            return [o[0] + ou * e, o[1], o[2] + ov * e];
          },
          l,
          h,
          k.beams,
        );
      if (p.ribs) {
        const s = Math.min(0.55, l * 0.09);
        for (const [a, b] of [
          [0, s / l],
          [1 - s / l, 1],
        ]) {
          const q = (g, b_, e) => {
            const o = at(g, b_);
            return [o[0] + ou * e, o[1], o[2] + ov * e];
          };
          M.quad(q(a, low, 0.16), q(b, low, 0.16), q(b, y + h, 0.16), q(a, y + h, 0.16), k.trim, null, [0.55, 0.55, 1, 1]);
          const g = a ? a : b;
          a
            ? M.quad(q(g, low, 0), q(g, low, 0.16), q(g, y + h, 0.16), q(g, y + h, 0), k.trim, null, 0.7)
            : M.quad(q(g, low, 0.16), q(g, low, 0), q(g, y + h, 0), q(g, y + h, 0.16), k.trim, null, 0.7);
        }
      }
      const bay = p.bay ?? 3.6,
        per = p.per ?? (l * mix(1, t, 0.5) < 2.2 ? 0 : Math.max(1, Math.round((l - 1.2) / bay))),
        w = Math.min(p.win?.[0] ?? 1.3, (l * mix(1, t, 0.5) - 0.8) / Math.max(1, per) - 0.5),
        H = Math.min(p.win?.[1] ?? 2.1, tall - 1.5);
      for (let f = 0; f < rows && H > 0.5; f++)
        for (let g = 0; g < per; g++) {
          const s = (g + 0.5) / per,
            b0 = y + tall * f + Math.max(1.1, (tall - H) * 0.5);
          if (door && f === 0 && Math.abs(s - 0.5) * l < gate / 2 + w / 2 + 0.7) continue;
          if (holes.some((q) => !door && b0 < q[3] + 0.3 && s * l + w / 2 > q[0] * l - 0.3 && s * l - w / 2 < q[1] * l + 0.3)) continue;
          if (p.blind && k.r.is(p.blind)) continue;
          opening(
            M,
            (a, b, e) => {
              const o = at(s + a / l / mix(1, t, 0.5), b0 + b);
              return [o[0] + ou * e, o[1], o[2] + ov * e];
            },
            w,
            H,
            k.pane(),
            k.trim,
            round,
          );
        }
      if (door) {
        const w = gate,
          H = tallDoor,
          o = at(0.5, y);
        M.mark("door", o[0], y, o[2], { w, high: H, body: p, round, leaf: k.door });
        opening(
          M,
          (a, b, e) => {
            const o = at(0.5 + a / l, y + b);
            return [o[0] + ou * (e + 0.08), o[1], o[2] + ov * (e + 0.08)];
          },
          w,
          H,
          k.door,
          k.trim,
          round,
          1,
          m,
        );
        for (const s of [-1, 1]) {
          const o = at(0.5 + (s * (w / 2 + 0.9)) / l, y + 2.5);
          k.light(o[0] + ou * 0.5, y + 2.4, o[2] + ov * 0.5);
          lamp(M, o[0], y + 2.6, o[2] + ov * 0.5, 1.5);
        }
      }
      if (trim)
        for (const [b, o, s] of [
          [y + h, 0.32, 0.5],
          [y + 0.9, 0.16, y < 1.5 ? 0.9 : 0],
        ])
          if (s) {
            const q = (g, e, b_) => {
              const v = at(g, Math.min(b_, y + h)),
                x = (e / Math.hypot(ou, ov)) * 1.02,
                g2 = g ? 1 : -1,
                tu = (B[0] - A[0]) / l,
                tv = (B[1] - A[1]) / l,
                z = Math.tan(Math.PI / n) * e;
              return [v[0] + ou * x + tu * g2 * z, b_, v[2] + ov * x + tv * g2 * z];
            };
            const cut = holes
                .filter((q) => q[2] < b && q[3] > b - s)
                .map((q) => [q[0] - (door ? 0.17 / l : 0), q[1] + (door ? 0.17 / l : 0)]),
              runs = cut.length
                ? [
                    [0, cut[0][0]],
                    [cut[0][1], 1],
                  ]
                : [[0, 1]],
              qq = (g, e, b_) =>
                g === 0 || g === 1 ? q(g, e, b_) : ((v) => [v[0] + ou * o, b_, v[2] + ov * o])(at(g, Math.min(b_, y + h)));
            for (const [g, f] of runs) {
              M.quad(qq(g, o, b - s), qq(f, o, b - s), qq(f, o, b), qq(g, o, b), trim, null, [0.75, 0.75, 1, 1]);
              M.quad(qq(g, o, b), qq(f, o, b), at(f, b), at(g, b), trim);
            }
            M.quad(at(0, b - s), at(1, b - s), q(1, o, b - s), q(0, o, b - s), trim, null, 0.55);
          }
    });
    if (p.lid) {
      const e = c.map(([a, b]) => [a * t, y + h, b * t]);
      for (let i = 1; i < n - 1; i++) M.tri(e[0], e[i], e[i + 1], p.lid === true ? STONE : k.stuff(p.lid));
    }
    if (p.room) M.mark("room", 0, y, 0, { body: p });
    if (y < 1.5 && !p.climb) {
      const R = p.r * Math.cos(Math.PI / n) + 0.2;
      if (!p.r) k.solid(p.w, p.d);
      else if (n > 13) k.solid(p.r);
      else
        for (let i = 0; i < n; i++) {
          const t = (i / n) * 2 * Math.PI;
          k.solid(2 * R * Math.tan(Math.PI / n), R, (-Math.sin(t) * R) / 2, (Math.cos(t) * R) / 2, t);
        }
    }
    return y + h;
  },
  roof(M, p, k, y) {
    // over any ground plan to a point, or to a ridge. along: "u" from left to right, "v" from front to back
    const o = p.over ?? 0.5,
      m = p.color ? k.stuff({ on: p.on ?? "slate", color: p.color }) : k.roof;
    if (p.r) {
      const c = corners({ ...p, r: p.r + o }),
        n = c.length,
        bend = p.bend ?? 0;
      c.forEach((A, i) => {
        const B = c[(i + 1) % n],
          a = [A[0], y - 0.15, A[1]],
          b = [B[0], y - 0.15, B[1]];
        if (!bend) return M.tri(a, b, [0, y + p.h, 0], m);
        const q = (s) => [s[0] * (0.5 - bend), y + p.h * 0.42, s[2] * (0.5 - bend)];
        M.quad(a, b, q(b), q(a), m);
        M.tri(q(a), q(b), [0, y + p.h, 0], m);
      });
      return y + p.h;
    }
    const v = p.along === "v",
      w = (v ? p.d : p.w) / 2 + o * (p.hip ? 1 : 0.7),
      d = (v ? p.w : p.d) / 2 + o,
      e = y - (o * p.h) / d,
      r = w - Math.min(w - 0.01, p.hip ?? 0),
      q = (a, b, c) => (v ? [-c, b, a] : [a, b, c]),
      quad = (a, b, c, s, g) => M.quad(a, b, c, s, m, null, g ?? [0.86, 0.86, 1, 1]);
    quad(q(-w, e, d), q(w, e, d), q(r, y + p.h, 0), q(-r, y + p.h, 0));
    quad(q(w, e, -d), q(-w, e, -d), q(-r, y + p.h, 0), q(r, y + p.h, 0));
    M.quad(q(-w, e - 0.05, -d), q(w, e - 0.05, -d), q(w, e - 0.05, d), q(-w, e - 0.05, d), WOOD, null, 0.4);
    if (p.hip) {
      M.tri(q(w, e, d), q(w, e, -d), q(r, y + p.h, 0), m);
      M.tri(q(-w, e, -d), q(-w, e, d), q(-r, y + p.h, 0), m);
    } else {
      const a = w - o * 0.7,
        b = d - o,
        h = p.h * (1 - (o / d) * 0.5),
        g = p.wall ? k.stuff(p.wall) : k.wall;
      for (const s of [1, -1]) {
        const c = (f, up, e) => q(s * (a + e), y + up, -s * f); // the wall below the roof, seen from outside
        M.tri(c(-b, 0, 0), c(b, 0, 0), c(0, h, 0), g);
        if (p.wall?.on !== "timber") continue;
        const n = Math.max(2, Math.round((2 * b) / 1.7));
        for (let i = 1; i < n; i++) {
          const f = mix(-b, b, i / n);
          beam(M, c, [f, 0], [f, h * (1 - Math.abs(f) / b)], 0.15, k.beams);
        }
        if (h > 2.4) beam(M, c, [-b / 2, h / 2], [b / 2, h / 2], 0.18, k.beams, 0.08);
      }
      for (const s of [1, -1])
        for (const g of [1, -1]) {
          const A = q(s * (w + 0.02), e - 0.28, g * d),
            B = q(s * (w + 0.02), y + p.h - 0.3, 0),
            C = q(s * (w + 0.02), y + p.h + 0.06, 0),
            D = q(s * (w + 0.02), e + 0.06, g * d);
          s * g > 0 ? M.quad(A, B, C, D, k.trim) : M.quad(B, A, D, C, k.trim);
        }
    }
    return y + p.h;
  },
  slope(M, p, k, y) {
    // a roof with one slope, as on a shed: low at its front, high at its back, with walls below its ends
    const { h } = p,
      o = p.over ?? 0.3,
      [a, b, A, F] = [p.w / 2, p.d / 2, p.w / 2 + o * 0.7, p.d / 2 + o],
      e = y - (o * h) / p.d,
      m = k.stuff(p),
      g = p.wall ? k.stuff(p.wall) : k.wall;
    M.quad([-A, e, F], [A, e, F], [A, y + h, -b], [-A, y + h, -b], m, null, [0.86, 0.86, 1, 1]);
    M.quad([A, e - 0.12, F], [-A, e - 0.12, F], [-A, y + h - 0.12, -b], [A, y + h - 0.12, -b], WOOD, null, 0.45);
    M.quad([-A, e - 0.12, F], [A, e - 0.12, F], [A, e, F], [-A, e, F], k.trim);
    M.quad([A, e - 0.12, F], [A, y + h - 0.12, -b], [A, y + h, -b], [A, e, F], k.trim);
    M.quad([-A, y + h - 0.12, -b], [-A, e - 0.12, F], [-A, e, F], [-A, y + h, -b], k.trim);
    M.tri([a, y, b], [a, y, -b], [a, y + h, -b], g);
    M.tri([-a, y, -b], [-a, y, b], [-a, y + h, -b], g);
    M.quad([a, y, -b], [-a, y, -b], [-a, y + h, -b], [a, y + h, -b], g);
    return y + h;
  },
  openings(M, p, k, y) {
    // a row of equal windows, or doors, on the wall behind them
    const n = p.n ?? 1,
      s = p.w / n,
      w = n > 1 ? Math.max(0.3, Math.min(s * 0.6, s - 0.5)) : s;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) * s - p.w / 2;
      opening(
        M,
        (a, b, e) => [u + a, y + b, e + 0.06],
        w,
        p.h,
        p.door ? k.stuff(p.door) : k.pane(),
        p.door ? k.beams : k.trim,
        p.round ?? false,
      );
    }
    return y + p.h;
  },
  dome(M, p, k, y) {
    const n = 9,
      line = Array.from({ length: n + 1 }, (_, i, a = ((i / n) * Math.PI) / 2) => [
        Math.max(0.02, Math.cos(a) ** (p.bulb ? 0.8 : 1) * p.r * (p.bulb ? 1 + 0.16 * Math.sin(a * 2) : 1)),
        y + Math.sin(a) * p.h,
      ]),
      m = p.color ? k.stuff({ on: p.on ?? "plaster", color: p.color }) : k.metal;
    M.turn(0, 0, line, p.sides ?? 32, m, (b) => 0.72 + 0.28 * Math.min(1, (b - y) / (p.h * 0.4)), 0, 6.283185, !!p.sides);
    for (let i = 0; i < (p.ribs ?? 0); i++) {
      const a = ((i + (p.sides ? 0.5 : 0)) / p.ribs) * 6.283185;
      tube(
        M,
        line.map(([r, b]) => [Math.sin(a) * (r + 0.06), b, Math.cos(a) * (r + 0.06)]),
        Math.max(0.09, p.r * 0.013),
        darker(m, 0.8),
        5,
        [Math.cos(a), 0, -Math.sin(a)],
      );
    }
    return y + p.h;
  },
  ledge(M, p, k, y) {
    // a gallery around a body, with teeth or without
    const c = corners(p),
      n = c.length,
      o = p.out ?? 0.6,
      g = (e) =>
        c.map(([a, b]) => {
          const f = p.r ? 1 + e / p.r : 0;
          return p.r ? [a * f, b * f] : [a + Math.sign(a) * e, b + Math.sign(b) * e];
        }),
      a0 = g(0),
      a1 = g(o);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n,
        P = (q, b) => [q[0], b, q[1]];
      M.quad(P(a0[i], y - 0.5), P(a0[j], y - 0.5), P(a1[j], y), P(a1[i], y), k.trim, null, 0.6);
      M.quad(P(a1[i], y), P(a1[j], y), P(a1[j], y + 0.45), P(a1[i], y + 0.45), k.trim);
      M.quad(P(a1[i], y + 0.45), P(a1[j], y + 0.45), P(a0[j], y + 0.45), P(a0[i], y + 0.45), k.trim);
      if (p.teeth) {
        const A = a1[i],
          B = a1[j],
          l = Math.hypot(B[0] - A[0], B[1] - A[1]),
          z = Math.max(1, Math.round(l / 1.7)),
          ou = -(B[1] - A[1]) / l,
          ov = (B[0] - A[0]) / l;
        for (let s = 0; s < z; s++) {
          const e = (f, d, b) => [mix(A[0], B[0], (s + f) / z) - ou * d, b, mix(A[1], B[1], (s + f) / z) - ov * d],
            b0 = y + 0.45,
            b1 = y + 1.45;
          M.quad(e(0.2, 0, b0), e(0.8, 0, b0), e(0.8, 0, b1), e(0.2, 0, b1), k.wall);
          M.quad(e(0.8, 0.4, b0), e(0.2, 0.4, b0), e(0.2, 0.4, b1), e(0.8, 0.4, b1), k.wall);
          M.quad(e(0.8, 0, b0), e(0.8, 0.4, b0), e(0.8, 0.4, b1), e(0.8, 0, b1), k.wall);
          M.quad(e(0.2, 0.4, b0), e(0.2, 0, b0), e(0.2, 0, b1), e(0.2, 0.4, b1), k.wall);
          M.quad(e(0.2, 0, b1), e(0.8, 0, b1), e(0.8, 0.4, b1), e(0.2, 0.4, b1), k.trim);
        }
      }
    }
    return y + 0.45;
  },
  columns(M, p, k, y) {
    // in a row (w), around a rectangle (w, d) or around a circle (r)
    const l = [],
      h = p.h,
      r = p.thick ?? Math.max(0.22, h * 0.055);
    if (p.r)
      for (let i = 0; i < p.n; i++) {
        const a = ((i + 0.5) / p.n) * 6.283185;
        l.push([Math.sin(a) * p.r, Math.cos(a) * p.r]);
      }
    else {
      const n = p.n,
        m = p.d ? Math.max(2, Math.round((p.d / p.w) * (n - 1)) + 1) : 0;
      for (let i = 0; i < n; i++) {
        const u = mix(-p.w / 2, p.w / 2, n > 1 ? i / (n - 1) : 0.5);
        if (!p.d) l.push([u, 0]);
        else l.push([u, p.d / 2], [u, -p.d / 2]);
      }
      for (let i = 1; i < m - 1; i++) for (const s of [-1, 1]) l.push([(s * p.w) / 2, mix(-p.d / 2, p.d / 2, i / (m - 1))]);
    }
    for (const [u, v] of l) {
      const low = y < 1.5 ? y - 1.6 : y;
      M.box(u - r * 1.4, u + r * 1.4, low, y + r * 0.9, v - r * 1.4, v + r * 1.4, k.trim, "d");
      M.turn(
        u,
        v,
        [
          [r * 1.12, y + r * 0.9],
          [r, y + h * 0.5],
          [r * 0.84, y + h - r * 1.6],
          [r * 1.35, y + h - r],
        ],
        9,
        k.trim,
        (b) => 0.62 + 0.38 * Math.min(1, (b - y) / 2.5),
      );
      M.box(u - r * 1.45, u + r * 1.45, y + h - r, y + h, v - r * 1.45, v + r * 1.45, k.trim);
      if (y < 1.5) k.solid(r * 1.5, 0, u, v);
    }
    return y + h;
  },
  arches(M, p, k, y) {
    // a wall of arches from left to right. One can walk through
    const n = p.n ?? Math.max(1, Math.round(p.w / (p.span ?? 4.4))),
      s = p.w / n,
      t = p.d ?? 0.8,
      pier = p.open ? s - p.open : Math.min(s * 0.24, p.pier ?? 1.1), // open: how wide each arch is
      r = (s - pier) / 2,
      h = p.h,
      spring = Math.max(0.5, h - r - 0.5),
      low = y < 1.5 ? y - 3 : y,
      m = p.wall ? k.stuff(p.wall) : k.wall,
      N = 8;
    for (let i = 0; i <= n; i++) {
      const u = -p.w / 2 + i * s,
        a = i ? pier / 2 : 0,
        b = i < n ? pier / 2 : 0;
      M.box(u - a, u + b, low, y + h, -t / 2, t / 2, m, "td", "y", [0.55, 1]);
      if (y < 1.5) k.solid(a + b, t, u + (b - a) / 2, 0);
      if (i === n) break;
      const c = u + s / 2,
        q = (e, z) => [c - Math.cos(e) * r, y + spring + Math.sin(e) * r, z];
      for (let j = 0; j < N; j++) {
        const e = (j / N) * Math.PI,
          f = ((j + 1) / N) * Math.PI,
          A = q(e, 0),
          B = q(f, 0),
          T = y + h;
        M.quad([A[0], A[1], t / 2], [B[0], B[1], t / 2], [B[0], T, t / 2], [A[0], T, t / 2], m);
        M.quad([B[0], B[1], -t / 2], [A[0], A[1], -t / 2], [A[0], T, -t / 2], [B[0], T, -t / 2], m);
        M.quad(q(e, t / 2), q(e, -t / 2), q(f, -t / 2), q(f, t / 2), k.trim, null, 0.7);
      }
    }
    M.box(-p.w / 2 - 0.15, p.w / 2 + 0.15, y + h, y + h + 0.4, -t / 2 - 0.15, t / 2 + 0.15, k.trim, "", "u");
    return y + h + 0.4;
  },
  steps(M, p, k, y) {
    const n = p.n ?? 4;
    for (let i = 0; i < n; i++) {
      const o = (n - i) * (p.deep ?? 0.42);
      p.r
        ? M.turn(
            0,
            0,
            [
              [p.r + o, y - 2],
              [p.r + o, y + (i + 1) * 0.16],
              [0, y + (i + 1) * 0.16],
            ],
            32,
            k.trim,
            0.9,
          )
        : p.d
          ? M.box(-p.w / 2 - o, p.w / 2 + o, y - 2, y + (i + 1) * 0.16, -p.d / 2 - o, p.d / 2 + o, k.trim, "d", "u", [0.6, 1])
          : M.box(-p.w / 2 - o * 0.5, p.w / 2 + o * 0.5, y - 2, y + (i + 1) * 0.16, 0, o, k.trim, "bd", "u", [0.6, 1]);
    }
    return y + n * 0.16;
  },
  flight(M, p, k, y) {
    // one straight stair: from its place, h above the ground, down to the front. Low walls on both sides
    const { w, l, h } = p,
      n = Math.max(3, Math.round(h / 0.24)),
      m = k.stuff({ on: p.on ?? "stone", color: p.color ?? "sand" }),
      c = Math.min(0.35, w * 0.12);
    for (let i = 0; i < n; i++)
      M.box(-w / 2 + c, w / 2 - c, y - 1.5, y + h * (1 - i / n), (l * i) / n, (l * (i + 1)) / n, m, "db", "u", [0.6, 1]);
    for (const s of [-1, 1]) {
      const a = (s * w) / 2,
        b = s * (w / 2 - c),
        q = (u, e, v) => [u, y + e, v],
        up = h + 0.55,
        f = (...v) => (s > 0 ? v : v.reverse());
      M.quad(...f(q(a, -1.5, l), q(a, -1.5, 0), q(a, up, 0), q(a, 0.55, l)), m);
      M.quad(...f(q(b, -1.5, 0), q(b, -1.5, l), q(b, 0.55, l), q(b, up, 0)), m);
      M.quad(...f(q(b, 0.55, l), q(a, 0.55, l), q(a, up, 0), q(b, up, 0)), m);
      M.quad(...f(q(b, -1.5, l), q(a, -1.5, l), q(a, 0.55, l), q(b, 0.55, l)), m);
    }
    if (y < 1.5 && !p.climb) k.solid(w, l, 0, l / 2);
    return y + h;
  },
  rock(M, p, k, y) {
    // a boulder, or a heap of earth or rubble: half a ball with dents
    const n = 13,
      rows = 4,
      a = p.r ?? p.w / 2,
      b = p.r ?? p.d / 2,
      R = k.r,
      m = k.stuff({ on: "earth", color: p.color ?? "sand" }),
      at = (e, f, q) => [Math.cos(f) * Math.cos(e) * a * q, y + Math.sin(e) * p.h * q, -Math.sin(f) * Math.cos(e) * b * q];
    const rings = Array.from({ length: rows }, (_, j) =>
        Array.from({ length: n }, (_, i) => at((j / rows) * 1.5 - (j ? 0 : 0.25), ((i + R.in(-0.3, 0.3)) / n) * 6.283185, R.in(0.8, 1.08))),
      ),
      top = [a * R.in(-0.15, 0.15), y + p.h, b * R.in(-0.15, 0.15)];
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < n; i++) {
        const g = (i + 1) % n,
          A = rings[j][i],
          B = rings[j][g],
          l = 0.55 + j * 0.15;
        if (j === rows - 1) M.tri(A, B, top, m, null, l);
        else {
          M.tri(A, B, rings[j + 1][g], m, null, l);
          M.tri(A, rings[j + 1][g], rings[j + 1][i], m, null, l);
        }
      }
    if (y < 1.5) k.solid(Math.min(a, b) * 0.85);
    return y + p.h;
  },
  floor(M, p, k, y) {
    const m = k.stuff({ on: p.on ?? "stone", color: p.color ?? "ivory" });
    if (p.r)
      M.turn(
        0,
        0,
        [
          [p.r, y - 0.8],
          [p.r, y + 0.07],
          [0.01, y + 0.07],
        ],
        40,
        m,
      );
    else M.box(-p.w / 2, p.w / 2, y - 0.8, y + 0.07, -p.d / 2, p.d / 2, m, "d", "u");
    return y;
  }, // paving in its own color
  ball(M, p, k, y) {
    const m = k.stuff({ on: "plaster", color: p.color ?? "gold" });
    M.turn(
      0,
      0,
      [
        [p.r * 0.25, y - 0.2],
        [p.r * 0.2, y + p.r * 0.3],
        ...Array.from({ length: 11 }, (_, i, a = -1.3 + (i / 10) * 2.87) => [
          Math.max(0.01, Math.cos(a) * p.r),
          y + p.r * 1.25 + Math.sin(a) * p.r,
        ]),
      ],
      18,
      m,
    );
    return y + p.r * 2.25;
  },
  vane(M, p, k, y) {
    vane(M, 0, y - 0.3, 0);
    return y + 3.4;
  },
  flag(M, p, k, y) {
    const m = k.stuff({ on: "cloth", color: p.color ?? k.r.pick(["red", "cobalt", "saffron", "teal"]) }),
      l = p.l ?? 2.6;
    M.turn(
      0,
      0,
      [
        [0.08, y - 0.4],
        [0.05, y + 4.2],
      ],
      5,
      WOOD,
    );
    for (const s of [0, 1]) {
      const q = [
          [0.04, y + 2.6, 0],
          [l * 0.55, y + 2.75, 0.25],
          [l * 0.55, y + 3.95, 0.25],
          [0.04, y + 4.1, 0],
        ],
        e = [
          [l * 0.55, y + 2.75, 0.25],
          [l, y + 3.35, -0.05],
          [l * 0.55, y + 3.95, 0.25],
        ];
      s ? (M.quad(q[1], q[0], q[3], q[2], m), M.tri(e[1], e[0], e[2], m)) : (M.quad(...q, m), M.tri(...e, m));
    }
    return y + 4.2;
  },
  clock(M, p, k, y) {
    const n = p.r ? (p.sides ?? 4) : 4,
      q = p.r ? p.r * Math.cos(Math.PI / n) : p.w / 2,
      R = p.size ?? 1.5;
    for (let i = 0; i < n; i += p.each ?? 1) {
      const a = (i / n) * 6.283185,
        c = Math.sin(a),
        s = Math.cos(a),
        at = (u, b, e) => [c * (q + e) + s * u, y + b, s * (q + e) - c * u],
        disc = (r, e, m) => {
          for (let j = 0; j < 20; j++) {
            const f = (j / 20) * 6.283185,
              g = ((j + 1) / 20) * 6.283185;
            M.tri(at(0, 0, e), at(Math.cos(f) * r, Math.sin(f) * r, e), at(Math.cos(g) * r, Math.sin(g) * r, e), m);
          }
        },
        hand = (l, w, f, e) => {
          const x = Math.cos(f),
            z = Math.sin(f);
          M.quad(
            at(z * w, -x * w, e),
            at(x * l + z * w, z * l - x * w, e),
            at(x * l - z * w, z * l + x * w, e),
            at(-z * w, x * w, e),
            IRON,
          );
        };
      disc(R * 1.16, 0.12, k.stuff({ on: "plaster", color: "gold" }));
      disc(R, 0.16, k.stuff({ on: "plaster", color: "white" }));
      for (let j = 0; j < 12; j++) {
        const f = (j / 12) * 6.283185,
          x = Math.cos(f),
          z = Math.sin(f),
          w = R * 0.035;
        M.quad(
          at(x * R * 0.76 + z * w, z * R * 0.76 - x * w, 0.18),
          at(x * R * 0.94 + z * w, z * R * 0.94 - x * w, 0.18),
          at(x * R * 0.94 - z * w, z * R * 0.94 + x * w, 0.18),
          at(x * R * 0.76 - z * w, z * R * 0.76 + x * w, 0.18),
          IRON,
        );
      }
      hand(R * 0.58, R * 0.05, 2.36, 0.2);
      hand(R * 0.84, R * 0.035, 0.52, 0.22);
    }
    return y;
  },
  light(M, p, k, y) {
    const n = p.sides ?? 8;
    M.turn(
      0,
      0,
      [
        [p.r * 0.8, y],
        [p.r * 0.8, y + p.h],
      ],
      n,
      GLOW,
      1,
      0,
      6.283185,
      true,
    );
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283185;
      tube(
        M,
        [
          [Math.sin(a) * p.r, y, Math.cos(a) * p.r],
          [Math.sin(a) * p.r, y + p.h, Math.cos(a) * p.r],
        ],
        0.1,
        IRON,
        4,
      );
    }
    k.light(0, y + p.h / 2, 0);
    if (p.beam) k.beam(0, y + p.h / 2, 0);
    return y + p.h;
  },
  cloth(M, p, k, y) {
    // a cloth roof on posts, over a table of goods
    const { w, d, h = 2.5 } = p,
      a = k.stuff({ on: "cloth", color: p.color ?? k.r.pick(k.awnings) }),
      b = k.stuff({ on: "cloth", color: p.second ?? "cream" }),
      plain = p.second && !p.striped,
      n = Math.max(2, Math.round(w / 0.7)),
      z = p.drop ?? Math.max(0.7, d * 0.24);
    for (const s of p.posts === false ? [] : [-1, 1])
      for (const g of [-1, 1])
        M.turn(
          (s * (w - 0.2)) / 2,
          (g * (d - 0.2)) / 2,
          [
            [0.06, y - 0.5],
            [0.05, y + h + (g < 0 ? z : 0)],
          ],
          5,
          PALE,
        );
    for (let i = 0; i < n; i++) {
      const u0 = mix(-w / 2, w / 2, i / n),
        u1 = mix(-w / 2, w / 2, (i + 1) / n),
        m = (plain ? i > n * 0.66 : i % 2) ? b : a,
        f = d / 2 + 0.25;
      M.quad([u0, y + h, f], [u1, y + h, f], [u1, y + h + z, -d / 2], [u0, y + h + z, -d / 2], m);
      M.quad([u1, y + h, f], [u0, y + h, f], [u0, y + h + z, -d / 2], [u1, y + h + z, -d / 2], m, null, 0.55);
      M.quad([u0, y + h - 0.3, f + 0.02], [u1, y + h - 0.3, f + 0.02], [u1, y + h, f], [u0, y + h, f], plain ? b : m);
    }
    const deep = d > 3.4,
      rows = deep
        ? [
            [d / 2 - 1.7, d / 2 - 0.5],
            [0.3 - d / 2, 1.5 - d / 2],
          ]
        : [[0.3 - d / 2, d / 2 - 0.5]]; // a large one has a table in front and one at the back
    if (p.goods !== false)
      for (const [v0, v1] of rows) {
        M.box(-w / 2 + 0.15, w / 2 - 0.15, y - 0.3, y + 0.85, v0, v1, PALE, "d", "u", [0.6, 1]);
        for (let i = 0; i < w * 1.3; i++) {
          const u = k.r.in(-w / 2 + 0.4, w / 2 - 0.4),
            v = k.r.in(v0 + 0.2, v1 - 0.3),
            c = k.r.pick([
              [1.6, 0.5, 0.3],
              [1.5, 1.1, 0.3],
              [0.6, 1.1, 0.4],
              [1.5, 0.8, 0.3],
              [0.9, 0.6, 1.1],
              [1.4, 1.3, 1],
            ]),
            s = k.r.in(0.12, 0.24);
          M.turn(
            u,
            v,
            [
              [s * 0.7, y + 0.85],
              [s, y + 0.85 + s * 0.7],
              [s * 0.6, y + 0.85 + s * 1.5],
              [0, y + 0.85 + s * 1.6],
            ],
            7,
            mat(L.plaster, c),
          );
        }
      }
    if (y < 1.5) for (const [v0, v1] of rows) deep ? k.solid(w - 0.1, v1 - v0 + 0.3, 0, (v0 + v1) / 2) : k.solid(w - 0.1, d - 0.3);
    return y + h + z;
  },
  hull(M, p, k, y) {
    // a ship on the slip: ribs, planks as far as they go, and props
    const l = p.w,
      b = l * 0.15,
      h = l * 0.17,
      line = (t) => Math.sin(Math.min(1, Math.max(0, t)) * Math.PI) ** 0.55,
      at = (t, f) => {
        const a = (f * Math.PI) / 2,
          s = line(t);
        return [mix(-l / 2, l / 2, t), y + 1 + h * (1 - Math.cos(a)) * (0.8 + 0.5 * (2 * t - 1) ** 2), Math.sin(a) * b * s];
      };
    const n = 17;
    for (let i = 0; i <= n; i++)
      for (const s of [-1, 1])
        tube(
          M,
          Array.from({ length: 6 }, (_, j) => {
            const q = at((i + 0.3) / (n + 0.6), j / 5);
            return [q[0], q[1], q[2] * s];
          }),
          0.13,
          PALE,
          4,
          [1, 0, 0],
        );
    for (let j = 0; j < 4; j++)
      for (let i = 0; i < 24; i++)
        for (const s of [-1, 1]) {
          const f = j / 5.2,
            g = (j + 0.94) / 5.2,
            q = [at(i / 24, f), at((i + 1) / 24, f), at((i + 1) / 24, g), at(i / 24, g)].map(([u, c, v]) => [u, c, v * s]);
          s > 0
            ? (M.quad(q[0], q[1], q[2], q[3], WOOD), M.quad(q[1], q[0], q[3], q[2], WOOD, null, 0.5))
            : (M.quad(q[1], q[0], q[3], q[2], WOOD), M.quad(q[0], q[1], q[2], q[3], WOOD, null, 0.5));
        }
    M.box(-l / 2 - 1, l / 2 + 1, y - 0.5, y + 1.05, -0.3, 0.3, WOOD, "d", "u");
    tube(
      M,
      [
        [l / 2, y + 1, 0],
        [l * 0.54, y + h * 1.1, 0],
        [l * 0.56, y + h * 1.7, 0],
      ],
      0.22,
      WOOD,
      6,
    );
    for (let i = 1; i < 7; i++)
      for (const s of [-1, 1]) {
        const q = at(i / 7, 0.8);
        tube(
          M,
          [
            [q[0], q[1], q[2] * s],
            [q[0], y - 0.5, q[2] * s + s * 2.4],
          ],
          0.11,
          PALE,
          4,
          [1, 0, 0],
        );
      }
    if (y < 1.5) k.solid(l, b * 2 + 1);
    return y + h * 1.6;
  },
  basin(M, p, k, y) {
    const R = p.r,
      w = k.stuff({ on: "plaster", color: "#54786f" });
    M.turn(
      0,
      0,
      [
        [R, y - 0.8],
        [R, y + 0.7],
        [R - 0.45, y + 0.7],
        [R - 0.45, y + 0.1],
      ],
      p.sides ?? 24,
      k.trim,
      1,
      0,
      6.283185,
      !!p.sides,
    );
    M.turn(
      0,
      0,
      [
        [R - 0.45, y + 0.48],
        [0, y + 0.48],
      ],
      24,
      w,
    );
    if (R > 2)
      M.turn(
        0,
        0,
        [
          [R * 0.16, y + 0.2],
          [R * 0.1, y + R * 0.32],
          [R * 0.11, y + R * 0.4],
          [R * 0.4, y + R * 0.5],
          [R * 0.4, y + R * 0.54],
          [R * 0.07, y + R * 0.5],
          [R * 0.05, y + R * 0.72],
          [R * 0.18, y + R * 0.78],
          [0, y + R * 0.9],
        ],
        14,
        k.trim,
      );
    if (y < 1.5) k.solid(R + 0.1);
    return y + R * 0.9;
  },
  hedge(M, p, k, y) {
    const m = mat(L.leaves, [0.8, 0.95, 0.7], { s: 0.5 }),
      { w, d = 0.9, h = 1 } = p,
      r = k.r;
    M.box(-w / 2 + 0.12, w / 2 - 0.12, y - 0.4, y + h * 0.86, -d / 2 + 0.12, d / 2 - 0.12, mat(L.grass, [0.5, 0.62, 0.45]), "d");
    for (let i = 0; i < w * 3.4; i++) {
      const u = r.in(-w / 2, w / 2),
        s = r.int(0, 2),
        v = s === 2 ? r.in(-d / 2, d / 2) : (s ? 1 : -1) * d * 0.46;
      M.leaves(u, s === 2 ? y + h : y + r.in(0.15, h), v, r.in(0.4, 0.65), r, [1, 1, 1], [u * 0.98, y + h * 0.3, 0], m);
    }
    if (y < 1.5) k.solid(w, d);
    return y + h;
  },
  tree(M, p, k, y, at) {
    k.later(() => tree(M, at[0], at[1] + y, at[2], p.s ?? k.r.in(0.7, 1), p.slim ? 1 : 0, 1));
    k.solid(0.3);
    return y;
  },
  sails(M, p, k, y) {
    const z = p.v ?? 0,
      m = k.stuff({ on: "cloth", color: "cream" });
    tube(
      M,
      [
        [0, y, z - 1.5],
        [0, y, z + 1],
      ],
      0.3,
      WOOD,
      6,
      [1, 0, 0],
    );
    for (let i = 0; i < 4; i++) {
      const a = 0.4 + (i * Math.PI) / 2,
        c = Math.cos(a),
        s = Math.sin(a),
        q = (l, w, e = 0.8) => [c * l - s * w, y + s * l + c * w, z + e];
      for (const w of [0, 1.7])
        (M.quad(q(0.4, w - 0.08), q(p.r, w - 0.08), q(p.r, w + 0.08), q(0.4, w + 0.08), WOOD),
          M.quad(q(p.r, w - 0.08), q(0.4, w - 0.08), q(0.4, w + 0.08), q(p.r, w + 0.08), WOOD));
      M.quad(q(1.6, 0.05, 0.76), q(p.r, 0.05, 0.76), q(p.r, 1.65, 0.76), q(1.6, 1.65, 0.76), m);
      M.quad(q(p.r, 0.05, 0.74), q(1.6, 0.05, 0.74), q(1.6, 1.65, 0.74), q(p.r, 1.65, 0.74), m);
    }
    return y;
  },
  chimney(M, p, k, y) {
    const r = p.r ?? 0.6;
    M.turn(
      0,
      0,
      [
        [r, y - 0.35],
        [r * 0.8, y + p.h],
        [r, y + p.h + 0.1],
        [r, y + p.h + 0.5],
      ],
      10,
      k.stuff({ on: "brick", color: "terracotta" }),
    );
    k.smoke(0, y + p.h + 1, 0);
    return y + p.h;
  },
  crane(M, p, k, y) {
    const h = p.h,
      s = p.w ?? 5;
    for (const [a, b] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ])
      tube(
        M,
        [
          [(a * s) / 2, y - 1, (b * s) / 2],
          [a * 0.5, y + h, b * 0.5],
        ],
        0.2,
        WOOD,
        4,
        [1, 0, 0],
      );
    for (let b = 2.5; b < h; b += 3) {
      const e = mix(s / 2, 0.5, b / h);
      for (const g of [-1, 1]) {
        M.box(-e, e, y + b - 0.1, y + b + 0.1, g * e - 0.1, g * e + 0.1, WOOD, "", "u");
        M.box(g * e - 0.1, g * e + 0.1, y + b - 0.1, y + b + 0.1, -e, e, WOOD, "", "v");
      }
    }
    tube(
      M,
      [
        [-h * 0.18, y + h * 0.92, 0],
        [h * 0.52, y + h * 1.22, 0],
      ],
      0.22,
      WOOD,
      5,
    );
    tube(
      M,
      [
        [h * 0.5, y + h * 1.2, 0],
        [h * 0.5, y + 2.2, 0],
      ],
      0.04,
      IRON,
      4,
      [1, 0, 0],
    );
    M.box(h * 0.5 - 0.6, h * 0.5 + 0.6, y + 1.2, y + 2.2, -0.6, 0.6, PALE);
    if (y < 1.5) k.solid(s, s);
    return y + h;
  },
  goods(M, p, k, y) {
    const r = k.r;
    for (let i = 0; i < (p.n ?? 6); i++) {
      const u = r.in(-p.w / 2, p.w / 2),
        v = r.in(-p.d / 2, p.d / 2),
        t = r();
      t < 0.4 ? barrel(M, u, v, y - 0.2) : t < 0.75 ? crate(M, u, v, y - 0.2, r.in(0.6, 1)) : sack(M, u, v, y - 0.2, r);
      k.solid(0.45, 0, u, v);
    }
    return y;
  },
};
export const SHAPES = Object.keys(SHAPE);

// ---- recipes. w: width, d: depth, h: height, r: dice, n: sides (when the world file asks for a number)
const f1 = (v) => +v.toFixed(2);
export const KINDS = {
  tower({ w, h, r, n, words }) {
    const s = n ?? r.pick([4, 8, 8, 12]),
      R = w / 2 / Math.cos(Math.PI / s),
      clock = /clock|hour|time/.test(words),
      top = h * 0.2;
    return [
      { shape: "body", sides: s, r: R * 1.06, h: h * 0.1, rows: 1, door: true, win: [0.9, 1.6] },
      {
        shape: "body",
        sides: s,
        r: R,
        h: h * (clock ? 0.44 : 0.5),
        top: 0.9,
        per: 1,
        rows: Math.max(2, Math.round(h / 11)),
        win: [1.1, 2.3],
        ribs: true,
      },
      { shape: "ledge", sides: s, r: R * 0.9, out: 1, teeth: r.is(0.5) },
      ...(clock
        ? [
            { shape: "body", sides: s, r: R * 0.9, h: h * 0.12, rows: 0 },
            {
              shape: "clock",
              sides: s,
              r: R * 0.9,
              y: h * 0.1 + h * 0.44 + 0.45 + h * 0.06,
              size: Math.min(h * 0.052, R * 0.58),
              each: s > 4 ? 2 : 1,
            },
          ]
        : []),
      { shape: "body", sides: s, r: R * 0.8, h: h * 0.11, per: 1, rows: 1, win: [R * 0.5, h * 0.08], round: true },
      { shape: "roof", sides: s, r: R * 0.84, h: top, over: 0.7, bend: r.is(0.4) ? 0.12 : 0 },
      { shape: "ball", r: R * 0.11 },
      { shape: "vane" },
    ];
  },
  "wall tower"({ w, h }) {
    const r = w * 0.707;
    return [
      { shape: "body", sides: 4, r: r * 1.04, h: 5, y: -4, rows: 0 },
      { shape: "body", sides: 4, r, h: h * 0.66, top: 0.93, rows: 2, per: 1, win: [0.5, 1.4], blind: 0.5 },
      { shape: "ledge", sides: 4, r: r * 0.94, out: 0.5, teeth: true },
      { shape: "body", sides: 4, r: r * 0.78, h: h * 0.13, rows: 1, per: 2, win: [0.7, 1.2], round: true },
      { shape: "roof", sides: 4, r: r * 0.82, h: h * 0.21, over: 0.6 },
      { shape: "ball", r: 0.3 },
    ];
  },
  lighthouse({ w, h }) {
    const R = w / 2;
    return [
      { shape: "body", sides: 12, r: R * 1.15, h: h * 0.08, rows: 0, door: true },
      { shape: "body", sides: 12, r: R, h: h * 0.7, top: 0.62, per: 1, rows: Math.round(h / 8), win: [0.7, 1.2], blind: 0.75 },
      { shape: "ledge", sides: 12, r: R * 0.62, out: 0.9 },
      { shape: "light", sides: 8, r: R * 0.46, h: h * 0.09, beam: true },
      { shape: "dome", r: R * 0.55, h: h * 0.06 },
      { shape: "ball", r: 0.4 },
      { shape: "vane" },
    ];
  },
  windmill({ w, h, r }) {
    const R = w / 2;
    return [
      { shape: "body", sides: 8, r: R, h: Math.max(4, h * 0.3), per: 1, rows: 1, win: [0.8, 1.1], door: true },
      { shape: "body", sides: 8, r: R * 0.96, h: h * 0.72 - Math.max(4, h * 0.3), top: 0.66, per: 1, rows: 2, win: [0.8, 1.1] },
      { shape: "ledge", sides: 8, r: R * 0.62, out: 0.3 },
      { shape: "roof", sides: 8, r: R * 0.66, h: h * 0.22, bend: 0.08 },
      { shape: "sails", y: h * 0.74, r: h * 0.5, v: R * 0.72 },
      { shape: "goods", y: 0, at: [R + 1.6, R * 0.4], w: 2, d: 2, n: 4 },
    ];
  },
  "dome hall"({ w, h, n }) {
    const s = n ?? 8,
      R = w / 2 / Math.cos(Math.PI / s),
      b = h * 0.43;
    return [
      { shape: "steps", w: w * 0.3, n: 6, deep: 0.6, y: 0, at: [0, (w / 2) * 1.0] },
      {
        shape: "body",
        sides: s,
        r: R,
        h: b,
        rows: 1,
        per: s > 9 ? 1 : 2,
        win: [w * 0.032 + 0.6, b * 0.5],
        round: true,
        door: true,
        gate: Math.min(3.6, Math.max(1.9, w * 0.07)),
        ribs: true,
      },
      { shape: "body", sides: s, r: R * 0.96, h: h * 0.05, rows: 0 },
      { shape: "dome", r: R * 0.9, h: h * 0.36, ribs: s * 4 },
      { shape: "body", sides: 8, r: w * 0.05, h: h * 0.035, rows: 0 },
      { shape: "ball", r: w * 0.034 },
      { shape: "vane" },
    ];
  },
  "town hall"({ w, d, h, r }) {
    const b = h * 0.48,
      t = Math.min(w * 0.2, 7, d * 0.36),
      D = d - t + 0.2,
      c = 0.1 - t / 2;
    return [
      { shape: "body", w, d: D, h: b, rows: b > 9 ? 3 : 2, at: [0, c], ribs: true, room: true, y: 0 },
      { shape: "roof", w, d: D, h: h * 0.22, hip: D * 0.44, at: [0, c], y: b },
      { shape: "body", w: t, d: t, h: h * 0.72, rows: 4, per: 1, door: true, gate: 2.4, at: [0, d / 2 - t / 2], y: 0 },
      { shape: "clock", w: t, size: t * 0.3, y: h * 0.62, at: [0, d / 2 - t / 2] },
      { shape: "ledge", w: t, d: t, out: 0.5, teeth: r.is(0.5), y: h * 0.72, at: [0, d / 2 - t / 2] },
      { shape: "roof", sides: 4, r: t * 0.62, h: h * 0.28, y: h * 0.72 + 0.45, at: [0, d / 2 - t / 2] },
      { shape: "vane", y: h, at: [0, d / 2 - t / 2] },
      ...[-1, 1].map((s) => ({ shape: "flag", y: b - 0.2, at: [s * w * 0.42, d / 2 - t] })),
    ];
  },
  temple({ w, d, h, r }) {
    const c = h * 0.36,
      n = Math.max(4, Math.round(w / 3.8));
    return [
      { shape: "steps", w: w * 0.96, d: d * 0.92, n: 5, y: 0 },
      { shape: "columns", w: w * 0.9, d: d * 0.86, n, h: c, y: 0.8 },
      { shape: "body", w: w * 0.66, d: d * 0.66, h: c, rows: 1, blind: 0.5, door: true, gate: 2.8, y: 0.8, trim: false },
      { shape: "body", w: w * 0.97, d: d * 0.93, h: 1.5, rows: 0, y: 0.8 + c },
      { shape: "roof", w: w * 0.97, d: d * 0.93, h: h * 0.17, along: "v", over: 0.6, y: 2.3 + c },
      ...(r.is(0.5)
        ? [
            { shape: "body", sides: 12, r: w * 0.2, h: h * 0.16, per: 1, rows: 1, y: 2.3 + c + h * 0.05 },
            { shape: "dome", r: w * 0.19, h: h * 0.16, y: 2.3 + c + h * 0.21 },
            { shape: "ball", r: 0.6, y: 2.3 + c + h * 0.37 },
          ]
        : []),
    ];
  },
  church({ w, d, h }) {
    const t = w * 0.42,
      b = h * 0.36,
      nave = d - t + 0.2,
      c = 0.1 - t / 2;
    return [
      { shape: "body", w: w * 0.86, d: nave, h: b, rows: 1, bay: 4.4, win: [1.3, b * 0.55], round: true, room: true, at: [0, c], y: 0 },
      { shape: "roof", w: w * 0.86, d: nave, h: h * 0.26, along: "v", at: [0, c], y: b },
      {
        shape: "body",
        w: t,
        d: t,
        h: h * 0.62,
        rows: 3,
        per: 1,
        win: [1.2, 2.6],
        round: true,
        door: true,
        gate: 2.2,
        at: [0, d / 2 - t / 2],
        y: 0,
        ribs: true,
      },
      { shape: "roof", sides: 4, r: t * 0.72, h: h * 0.4, over: 0.3, bend: 0.16, at: [0, d / 2 - t / 2], y: h * 0.62 },
      { shape: "vane", at: [0, d / 2 - t / 2], y: h * 1.02 },
    ];
  },
  "market hall"({ w, d, h, r }) {
    const a = h * 0.5,
      n = Math.max(3, Math.round(w / 4.6)),
      m = Math.max(2, Math.round(d / 4.8));
    return [
      {
        shape: "arches",
        w,
        n,
        h: a,
        y: 0,
        copies: [
          [0, d / 2 - 0.4],
          [0, -d / 2 + 0.4],
        ],
      },
      {
        shape: "arches",
        w: d - 1.6,
        n: m,
        h: a,
        y: 0,
        copies: [
          [-w / 2 + 0.4, 0, 90],
          [w / 2 - 0.4, 0, 90],
        ],
      },
      { shape: "roof", w, d, h: h * 0.46, hip: d * 0.3, over: 0.9, y: a + 0.4 },
      ...Array.from({ length: Math.max(1, Math.floor(w / 8)) }, (_, i, c = Math.max(1, Math.floor(w / 8))) => ({
        shape: "cloth",
        w: 3.4,
        d: 1.9,
        h: 2.2,
        y: 0,
        at: [f1(-w / 2 + ((i + 0.5) * w) / c), r.in(-0.12, 0.12) * d],
        turn: r.pick([0, 180]),
      })),
      { shape: "flag", y: a + h * 0.46, at: [-w * 0.3, 0] },
      { shape: "flag", y: a + h * 0.46, at: [w * 0.3, 0] },
    ];
  },
  market({ w, d, r }) {
    const n = Math.max(1, Math.floor(w / 5.6)),
      m = Math.max(1, Math.floor(d / 6));
    return Array.from({ length: n * m }, (_, i) => ({
      shape: "cloth",
      w: r.in(2.8, 3.8),
      d: 2,
      y: 0,
      at: [f1(-w / 2 + ((i % n) + 0.5) * (w / n) + r.in(-0.4, 0.4)), f1(-d / 2 + (Math.floor(i / n) + 0.5) * (d / m) + r.in(-0.4, 0.4))],
      turn: r.pick([0, 180]) + r.in(-6, 6),
    })).concat([{ shape: "goods", w: w * 0.8, d: d * 0.8, n: Math.round((w * d) / 60), y: 0 }]);
  },
  theater({ w, h, n }) {
    const s = n ?? 16,
      R = w / 2 / Math.cos(Math.PI / s);
    return [
      { shape: "steps", w: 6, n: 4, y: 0, at: [0, w / 2] },
      { shape: "body", sides: s, r: R, h: h * 0.5, rows: 2, per: 1, win: [1.4, 2.2], round: true, door: true, gate: 2.8, ribs: true },
      { shape: "ledge", sides: s, r: R, out: 0.9 },
      { shape: "roof", sides: s, r: R * 0.97, h: h * 0.38, bend: 0.06 },
      { shape: "body", sides: 8, r: R * 0.14, h: h * 0.08, rows: 0, y: h * 0.84 },
      { shape: "dome", r: R * 0.16, h: h * 0.08, y: h * 0.92 },
      { shape: "flag", y: h * 1 },
      ...[-1, 1].map((q) => ({ shape: "flag", y: h * 0.5, at: [q * w * 0.36, w * 0.3] })),
    ];
  },
  library({ w, d, h, r }) {
    const b = h * 0.56,
      p = Math.min(w * 0.34, 11);
    return [
      { shape: "steps", w: p, d: d * 0.16, n: 5, y: 0, at: [0, d * 0.4] },
      {
        shape: "body",
        w,
        d: d * 0.82,
        h: b - 0.8,
        rows: 2,
        win: [1.5, b * 0.3],
        round: true,
        at: [0, -d * 0.09],
        y: 0.8,
        ribs: true,
        door: true,
        gate: 2.4,
      },
      { shape: "columns", w: p * 0.92, n: 4, h: b * 0.8, at: [0, d * 0.45], y: 0.8 },
      { shape: "body", w: p * 1.06, d: d * 0.2, h: 1.3, rows: 0, at: [0, d * 0.4], y: b * 0.8 + 0.8 },
      { shape: "roof", w: p * 1.06, d: d * 0.2, h: h * 0.14, along: "v", at: [0, d * 0.4], y: b * 0.8 + 2.1 },
      { shape: "roof", w, d: d * 0.82, h: h * 0.2, hip: d * 0.3, at: [0, -d * 0.09], y: b },
      { shape: "body", sides: 8, r: d * 0.17, h: h * 0.14, per: 1, rows: 1, at: [0, -d * 0.09], y: b + h * 0.13 },
      { shape: "dome", r: d * 0.18, h: h * 0.15, ribs: 8, at: [0, -d * 0.09], y: b + h * 0.27 },
      { shape: "ball", r: 0.5, at: [0, -d * 0.09], y: b + h * 0.42 },
    ];
  },
  hall({ w, d, h, r }) {
    const b = h * 0.62;
    return [
      { shape: "body", w, d, h: b, door: true, gate: 2.3, ribs: r.is(0.5) },
      { shape: "roof", w, d, h: h * 0.36, hip: r.is(0.5) ? d * 0.3 : 0, along: d > w * 1.2 ? "v" : "u" },
      ...(r.is(0.6)
        ? [
            { shape: "body", sides: 8, r: Math.min(w, d) * 0.1, h: h * 0.1, per: 1, rows: 1, y: b + h * 0.28 },
            { shape: "roof", sides: 8, r: Math.min(w, d) * 0.11, h: h * 0.18 },
            { shape: "vane" },
          ]
        : []),
    ];
  },
  glasshouse({ w, d, h }) {
    const b = h * 0.42,
      n = Math.round(w / 2.4);
    return [
      {
        shape: "body",
        w: w * 0.985,
        d: d * 0.97,
        h: b + 1.1,
        rows: 1,
        bay: 2.3,
        win: [1.8, b - 1.2],
        round: false,
        door: true,
        gate: 2.2,
        wall: { on: "plaster", color: "white" },
      },
      { shape: "pane", w: w * 0.985, d: d * 0.97, h: h * 0.34, n },
      { shape: "body", w: w * 0.6, d: d * 0.24, h: h * 0.08, rows: 0, y: 1 + b + h * 0.3, wall: { on: "plaster", color: "white" } },
      { shape: "pane", w: w * 0.6, d: d * 0.26, h: h * 0.1, n: Math.round(n * 0.6) },
      { shape: "vane" },
    ];
  },
  castle({ w, d, h, r }) {
    h = Math.max(h, w * 0.24);
    const t = Math.min(6.5, w * 0.12),
      H = h * 0.42,
      g = 5.4,
      side = (w - t - g) / 2;
    return [
      ...[-1, 1].map((s) => ({ shape: "body", w: side, d: 2, h: H, rows: 0, lid: true, at: [s * (g / 2 + side / 2), d / 2 - 1], y: 0 })),
      { shape: "arches", w: g + 1, n: 1, h: H + 1.2, d: 3, at: [0, d / 2 - 1], y: 0 },
      { shape: "body", w: w - t, d: 2, h: H, rows: 0, lid: true, at: [0, -d / 2 + 1], y: 0 },
      {
        shape: "body",
        w: 2,
        d: d - t,
        h: H,
        rows: 0,
        lid: true,
        y: 0,
        copies: [
          [-w / 2 + 1, 0],
          [w / 2 - 1, 0],
        ],
      },
      { shape: "ledge", w: w - 1, d: d - 1, out: 0.7, teeth: true, y: H },
      ...[
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].flatMap(([a, b]) => [
        {
          shape: "body",
          sides: 10,
          r: t * 0.62,
          h: h * 0.66,
          rows: 2,
          per: 1,
          win: [0.6, 1.4],
          blind: 0.5,
          y: 0,
          at: [a * (w / 2 - t * 0.3), b * (d / 2 - t * 0.3)],
        },
        { shape: "ledge", sides: 10, r: t * 0.62, out: 0.5, teeth: true, y: h * 0.66, at: [a * (w / 2 - t * 0.3), b * (d / 2 - t * 0.3)] },
        { shape: "roof", sides: 10, r: t * 0.56, h: h * 0.28, y: h * 0.66 + 0.45, at: [a * (w / 2 - t * 0.3), b * (d / 2 - t * 0.3)] },
      ]),
      { shape: "body", w: w * 0.38, d: d * 0.34, h: h * 0.8, rows: 4, door: true, gate: 2.4, at: [0, -d * 0.14], y: 0 },
      { shape: "ledge", w: w * 0.38, d: d * 0.34, out: 0.6, teeth: true, y: h * 0.8, at: [0, -d * 0.14] },
      { shape: "roof", w: w * 0.34, d: d * 0.3, h: h * 0.2, hip: d * 0.13, over: 0.1, y: h * 0.8 + 0.4, at: [0, -d * 0.14] },
      { shape: "flag", l: 4, y: h, at: [0, -d * 0.14] },
      { shape: "goods", w: w * 0.5, d: 4, n: 7, y: 0, at: [0, d * 0.24] },
    ];
  },
  "bath house"({ w, d, h, r }) {
    const b = h * 0.56;
    return [
      { shape: "body", w, d, h: b, door: true, gate: 2.2, lid: true, rows: 1, round: true, win: [1.2, b * 0.45] },
      { shape: "ledge", w, d, out: 0.4 },
      { shape: "dome", r: Math.min(w, d) * 0.3, h: h * 0.4, y: b, ribs: 12 },
      { shape: "ball", r: 0.5, y: b + h * 0.4 },
      {
        shape: "dome",
        r: Math.min(w, d) * 0.13,
        h: h * 0.18,
        y: b,
        copies: [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([a, c]) => [a * w * 0.38, c * d * 0.34]),
      },
      { shape: "chimney", h: h * 0.5, y: b, at: [w * 0.4, 0] },
    ];
  },
  aqueduct({ w, d, h }) {
    const t = Math.min(d, 5),
      a = h * 0.56;
    return [
      { shape: "arches", w, d: t, h: a, span: a * 0.62, pier: 2.4, y: 0 },
      { shape: "arches", w, d: t * 0.8, h: h * 0.34, span: a * 0.31, pier: 1.2, y: a + 0.4 },
      { shape: "body", w, d: t * 0.8, h: 1.6, rows: 0, lid: true, y: a + h * 0.34 + 0.8 },
    ];
  },
  warehouse({ w, d, h, r }) {
    const n = Math.max(1, Math.round(w / 11)),
      s = w / n;
    return Array.from({ length: n }, (_, i) => {
      const c = r.pick(["terracotta", "ochre", "brown", "cream", "red"]),
        t = r.in(0.85, 1),
        u = f1(-w / 2 + (i + 0.5) * s),
        b = h * 0.62 * t;
      return [
        {
          shape: "body",
          w: s - 0.4,
          d,
          h: b,
          rows: Math.max(2, Math.round(b / 3.6)),
          bay: 2.8,
          win: [0.9, 1.3],
          door: true,
          gate: 2.6,
          y: 0,
          at: [u, 0],
          wall: { on: r.pick(["brick", "plaster", "wood"]), color: c },
          trim: false,
        },
        { shape: "roof", w: s - 0.4, d, h: h * 0.38 * t, along: "v", y: b, at: [u, 0] },
      ];
    })
      .flat()
      .concat([{ shape: "goods", w: w * 0.9, d: 1.6, n: Math.round(w / 3), y: 0, at: [0, d / 2 + 1.6] }]);
  },
  garden({ w, d, r }) {
    const R = Math.min(w, d) * 0.11,
      side = (a) => (a - 4) / 2,
      row = [],
      n = Math.round(w / 8),
      m = Math.round(d / 8);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        const u = -w / 2 + ((i + 0.5) * w) / n,
          v = -d / 2 + ((j + 0.5) * d) / m;
        if (Math.hypot(u, v + d * 0.12) > R + 4 && Math.hypot(u, v - d * 0.27) > 5.5 && Math.abs(u) > 3)
          row.push({ shape: "tree", at: [f1(u), f1(v)], y: 0, slim: r.is(0.35) });
      }
    return [
      { shape: "steps", r: R, n: 4, y: 0, at: [0, -d * 0.12] },
      { shape: "columns", r: R * 0.86, n: 8, h: R * 1.1, y: 0.64, at: [0, -d * 0.12] },
      { shape: "body", sides: 16, r: R, h: 0.7, rows: 0, y: 0.64 + R * 1.1, at: [0, -d * 0.12] },
      { shape: "dome", r: R * 0.96, h: R * 0.8, y: 1.34 + R * 1.1, at: [0, -d * 0.12], ribs: 8 },
      { shape: "ball", r: 0.35, y: 1.34 + R * 1.9, at: [0, -d * 0.12] },
      { shape: "basin", r: 3, y: 0, at: [0, d * 0.27] },
      ...[-1, 1].flatMap((s) => [
        {
          shape: "hedge",
          w: side(w),
          y: 0,
          copies: [
            [s * (side(w) / 2 + 2), d / 2 - 0.6],
            [s * (side(w) / 2 + 2), -d / 2 + 0.6],
          ],
        },
        { shape: "hedge", w: d - 1.4, y: 0, at: [s * (w / 2 - 0.6), 0], turn: 90 },
      ]),
      ...row,
    ];
  },
  shipyard({ w, d, h, r }) {
    const l = Math.min(w * 0.62, 34);
    return [
      { shape: "hull", w: l, y: 0, at: [w * 0.14, d * 0.08] },
      {
        shape: "body",
        w: w * 0.26,
        d: d * 0.6,
        h: h * 0.5,
        rows: 1,
        door: true,
        gate: 3.4,
        y: 0,
        at: [-w * 0.36, 0],
        wall: { on: "wood", color: "brown" },
        trim: false,
      },
      { shape: "roof", w: w * 0.26, d: d * 0.6, h: h * 0.32, along: "v", y: h * 0.5, at: [-w * 0.36, 0] },
      { shape: "crane", h: h * 0.9, w: 4.4, y: 0, at: [-w * 0.14, -d * 0.34] },
      { shape: "goods", w: w * 0.5, d: 3, n: 9, y: 0, at: [w * 0.1, d * 0.42] },
    ];
  },
  crane: ({ w, h }) => [{ shape: "crane", w: Math.min(w, 8), h: h * 0.8, y: 0 }],
  fountain: ({ w }) => [{ shape: "basin", r: w / 2 }],
  well: () => [
    { shape: "basin", r: 1.2, sides: 8 },
    { shape: "columns", w: 2.6, n: 2, h: 2.4, thick: 0.1, y: 0 },
    { shape: "roof", w: 2.6, d: 2, h: 1, y: 2.4 },
  ],
  gatehouse({ w, d, h }) {
    const t = w * 0.24;
    return [
      { shape: "arches", w: w - t * 1.4, n: 1, d, h: h * 0.6, y: 0 },
      { shape: "ledge", w: w - t * 1.4, d, out: 0.4, teeth: true, y: h * 0.6 + 0.4 },
      {
        shape: "body",
        sides: 10,
        r: t,
        h: h * 0.72,
        rows: 3,
        per: 1,
        win: [0.6, 1.4],
        y: 0,
        copies: [
          [-w / 2 + t * 0.8, 0],
          [w / 2 - t * 0.8, 0],
        ],
      },
      {
        shape: "roof",
        sides: 10,
        r: t,
        h: h * 0.28,
        y: h * 0.72,
        copies: [
          [-w / 2 + t * 0.8, 0],
          [w / 2 - t * 0.8, 0],
        ],
      },
    ];
  },
};
SHAPE.pane = (M, p, k, y) => {
  const N = 10,
    a = p.d / 2,
    n = p.n ?? 8,
    at = (i, u) => {
      const t = (i / N) * Math.PI;
      return [u, y + Math.sin(t) * p.h, Math.cos(t) * a];
    },
    g = paint("plaster", "#8fbdb6"),
    f = k.stuff({ on: "plaster", color: "white" });
  for (let i = 0; i < N; i++)
    for (let j = 0; j < n; j++) {
      const u0 = -p.w / 2 + (j * p.w) / n,
        u1 = u0 + p.w / n;
      M.quad(at(i, u0), at(i, u1), at(i + 1, u1), at(i + 1, u0), g, [0, 0, 1, 0, 1, 1, 0, 1]);
    }
  for (let j = 0; j <= n; j += 2)
    tube(
      M,
      Array.from({ length: N + 1 }, (_, i) => at(i, -p.w / 2 + (j * p.w) / n)),
      0.09,
      f,
      4,
      [1, 0, 0],
    );
  for (const s of [-1, 1])
    for (let i = 0; i < N; i++) {
      const c = [(s * p.w) / 2, y, 0],
        A = at(i, (s * p.w) / 2),
        B = at(i + 1, (s * p.w) / 2);
      s > 0 ? M.tri(c, A, B, g) : M.tri(c, B, A, g);
    }
  return y + p.h;
};

// ---- which recipe fits: the kind of the place, else words in its name, else its size
const SAY = [
  [/lighthouse|beacon/, "lighthouse"],
  [/windmill|\bmill\b/, "windmill"],
  [/observator|planetar|rotunda|basilica|dome/, "dome hall"],
  [/aqueduct|viaduct/, "aqueduct"],
  [/shipyard|dockyard|slipway|boatyard/, "shipyard"],
  [/castle|citadel|fort|keep\b|stronghold/, "castle"],
  [/clock|tower|spire|minaret|belfry|campanile/, "tower"],
  [/glasshouse|greenhouse|conservator|orangery|palm house/, "glasshouse"],
  [/garden|park\b|grove|cemetery/, "garden"],
  [/market hall|market(?=.*\b(arcade|canopy)\b)|arcade|exchange|bazaar/, "market hall"],
  [/market|stalls|fair/, "market"],
  [/temple|shrine|pantheon/, "temple"],
  [/church|cathedral|chapel|abbey|minster/, "church"],
  [/theat|opera|playhouse|circus|arena/, "theater"],
  [/librar|archive|museum|university|college|school|academy/, "library"],
  [/bath|spa\b/, "bath house"],
  [/warehouse|granary|storehouse|depot/, "warehouse"],
  [/town hall|city hall|palace|parliament|court|guildhall/, "town hall"],
  [/gate/, "gatehouse"],
  [/fountain/, "fountain"],
  [/well\b/, "well"],
  [/crane|hoist/, "crane"],
];
export const kindOf = (text, size = [20, 20, 12]) => {
  const t = text.toLowerCase(),
    hit = SAY.map(([q, k]) => [t.search(q), k])
      .filter(([i]) => i >= 0)
      .sort((a, b) => a[0] - b[0])[0];
  return hit ? hit[1] : size[2] > 1.8 * Math.max(size[0], size[1]) ? "tower" : "hall";
};
const OF = { stone: "stone", marble: "stone", brick: "brick", stucco: "plaster", plaster: "plaster", timber: "wood" }; // what the description says about the walls
const LOOKS = [
  { walls: "cream", roof: "teal", trim: "white", door: "red" },
  { walls: "sand", roof: "terracotta", trim: "cream", door: "teal" },
  { walls: "terracotta", roof: "navy", trim: "cream", door: "olive" },
  { walls: "pink", roof: "grey", trim: "white", door: "cobalt" },
  { walls: "ochre", roof: "red", trim: "ivory", door: "green" },
  { walls: "white", roof: "copper", trim: "sand", door: "brown" },
  { walls: "grey", roof: "violet", trim: "ivory", door: "saffron" },
];

export function landmark(p, x, y, z, a, base = {}) {
  // plans one landmark. Gives its drawing function, where nobody can walk, its lamps and its smoke. base: colors that all landmarks of this world share
  const [w, d, h] = p.size,
    words = (p.name + " " + p.kind + " " + (p.words ?? "")).toLowerCase(),
    kind = KINDS[p.kind] ? p.kind : kindOf(words, p.size),
    own = { ...dice(x, z, 51).pick(LOOKS), ...base, ...p.colors },
    on =
      p.walls ??
      OF[
        /\b(stone|marble|brick|stucco|plaster|timber)( \w+)? (tower|walls?|hall|building|house|aqueduct|arches|church|temple)\b/.exec(
          words,
        )?.[1]
      ] ??
      base.on ??
      (["castle", "aqueduct", "gatehouse"].includes(kind) ? "stone" : dice(x, z, 52).pick(["stone", "stone", "stone", "brick", "plaster"]));
  const LIGHT = p.painted ? { stone: 0.8, tiles: 1.35, slate: 1.35, straw: 1.35 } : {}, // the colors of a painting: the page corrects the city wall and the roofs of the houses, which have this light (tune.mjs)
    dye = (name, color, k = LIGHT[name] ?? 1) => {
      const on = { timber: "plaster", planks: "wood", leaves: "grass", metal: "cloth" }[name] ?? name,
        o = { stone: OWN.walls, tiles: OWN.roofs, slate: OWN.roofs, straw: OWN.roofs }[on] ?? OWN.house;
      return { ...paint(on, color, k, MEAN[on === "wood" ? "boards" : on]), o }; // of painted wood only the grain is left (glsl.mjs)
    };
  const parts = p.parts ?? KINDS[kind]({ w, d, h, n: p.sides, words, r: dice(x, z, 53) }),
    stuff = (s) => dye(typeof s === "string" ? "plaster" : s.on, typeof s === "string" ? s : s.color),
    out = { kind, solids: [], lamps: [], smoke: [], beams: [], halls: [] };
  let way = null;
  const run = (M, note) => {
    const r = dice(x, z, 54);
    let top = 0,
      frame = null;
    const late = [],
      place = (u, v) => [frame.x + Math.sin(frame.a) * u + Math.cos(frame.a) * v, frame.z - Math.cos(frame.a) * u + Math.sin(frame.a) * v];
    const k = {
      r,
      stuff,
      wall: soft(dye(on, own.walls)),
      roof: soft(dye(own.cover ?? "slate", own.roof, 0.62), 0.15),
      metal: dye("cloth", own.dome ?? own.roof, 0.8),
      trim: dye(on === "stone" ? "stone" : "cloth", own.trim),
      door: dye("cloth", own.door, 0.8),
      beams: dye("wood", own.beams ?? "#54402e"),
      round: own.round ?? dice(x, z, 55).is(0.6),
      awnings: own.cloth ? [own.cloth, "cream"] : ["red", "saffron", "teal", "cobalt", "olive", "coral"],
      pane: () =>
        own.windows
          ? { ...soft(dye("cloth", own.windows, r.in(0.35, 0.55)), 0.2), g: r.is(0.5) ? r.in(0.3, 0.6) : 0, bars: true }
          : r.is(0.5)
            ? mat(L.window, [1.12, 1.08, 1.02], { g: r.in(0.55, 1) })
            : mat(L.window, [0.36, 0.42, 0.5]),
      later: (f) => late.push(f),
      solid: (e, f = 0, u = 0, v = 0, t = 0) => {
        if (!note) return;
        const [X, Z] = place(u, v);
        note.solids.push(f ? { x: X, z: Z, a: frame.a + t, w: e / 2, d: f / 2 } : { x: X, z: Z, r: e });
      },
      light: (u, b, v) => note?.lamps.push(M.world(u, b, v)),
      smoke: (u, b, v) => note?.smoke.push(M.world(u, b, v)),
      beam: (u, b, v) => note?.beams.push(M.world(u, b, v)),
    };
    for (const q of parts)
      for (const [u = 0, v = 0, t = 0] of q.copies ?? [[...(q.at ?? [0, 0]), q.turn ?? 0]]) {
        frame = { x: x + Math.sin(a) * u + Math.cos(a) * v, z: z - Math.cos(a) * u + Math.sin(a) * v, a: a + (t * Math.PI) / 180 };
        M.frame(frame.x, y, frame.z, frame.a);
        k.at = [u, v, t];
        k.way = way;
        const e = SHAPE[q.shape](M, q, k, q.y ?? top, [frame.x, y, frame.z]);
        if (q.y === undefined) top = e;
      }
    late.forEach((f) => f());
  };
  const M = mesher(20000);
  run(M, out);
  M.take();
  const rooms = M.marks.filter((q) => q.kind === "room"),
    doors = M.marks.filter((q) => q.kind === "door");
  for (const e of doors) {
    const o = hall(e, rooms[0] ?? null, { name: p.name, hall: p.hall ?? kind, clock: /clock|hour|time/.test(words), colors: own });
    if (!o) continue;
    out.halls.push(o);
    if (rooms[0]) {
      const m = local({ x, z, a }, e.x, e.z),
        n = o.holes[0].w / 2;
      way = { u0: m[0] - n, u1: m[0] + n, y0: e.y - y, y1: e.y - y + e.high, v0: m[1] - o.thick - 0.3, v1: m[1] - 0.02 };
    }
  }
  return { ...out, draw: (M) => run(M) };
}
