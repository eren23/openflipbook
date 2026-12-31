// The single things of a room: how a table, a bed, a forge and all the others look. Each one stands in its own frame.
import { mix } from "./rules.mjs";
import { barrel, crate, IRON, L, mat, PALE, sack, STONE, WOOD } from "./mesh.mjs";
import { SHAPE } from "./kinds.mjs";
import { tube } from "./shapes.mjs";

export const OAK = mat(L.wood, [1.3, 1.12, 0.95]),
  DARK = mat(L.wood, [0.72, 0.64, 0.58]),
  SOOT = mat(L.stone, [0.22, 0.2, 0.19]),
  CLAY = mat(L.cloth, [1.05, 0.62, 0.42]),
  GLASS = mat(L.cloth, [0.5, 0.72, 0.62]),
  WAX = mat(L.cloth, [1.3, 1.2, 0.95]),
  cloth = (c, g = 0) => mat(L.cloth, c, { g }),
  FIRE = cloth([1.9, 1.25, 0.6], 1),
  COPPER = mat(L.plaster, [1.12, 0.5, 0.26]),
  TILE = mat(L.plaster, [0.28, 0.6, 0.56]),
  PAINT = mat(L.wood, [0.55, 1.35, 1.65]);
const SPARE = { trim: STONE, solid() {}, stuff: () => mat(L.plaster, [0.36, 0.8, 0.82]) }; // what a shape of kinds.mjs asks for when it stands in a room
const COLORS = [
  [0.62, 0.16, 0.13],
  [0.16, 0.3, 0.5],
  [0.2, 0.42, 0.24],
  [0.72, 0.5, 0.16],
  [0.45, 0.24, 0.42],
  [0.75, 0.66, 0.5],
  [0.3, 0.2, 0.14],
  [0.82, 0.78, 0.66],
];
const legs = (M, w, d, h, t = 0.07, m = OAK) => {
  for (const a of [-1, 1])
    for (const b of [-1, 1])
      M.box(a * (w / 2 - t) - t / 2, a * (w / 2 - t) + t / 2, 0, h, b * (d / 2 - t) - t / 2, b * (d / 2 - t) + t / 2, m, "td");
};
const top = (M, w, d, h, m = OAK, u = 0, v = 0) => M.box(u - w / 2, u + w / 2, h - 0.055, h, v - d / 2, v + d / 2, m, "", "u");
export const candle = (M, u, y, v, h = 0.16) => {
  M.turn(
    u,
    v,
    [
      [0.05, y],
      [0.05, y + 0.015],
      [0.018, y + 0.02],
      [0.016, y + h],
    ],
    6,
    WAX,
  );
  M.turn(
    u,
    v,
    [
      [0.004, y + h],
      [0.016, y + h + 0.025],
      [0, y + h + 0.075],
    ],
    5,
    FIRE,
  );
};
const mug = (M, u, y, v, m = PALE) =>
  M.turn(
    u,
    v,
    [
      [0.045, y],
      [0.05, y + 0.06],
      [0.043, y + 0.13],
      [0.03, y + 0.11],
    ],
    7,
    m,
  );
const jar = (M, r, u, y, v, s = 1, m = null) => {
  const w = r.in(0.055, 0.085) * s,
    h = r.in(0.14, 0.24) * s;
  M.turn(
    u,
    v,
    [
      [w * 0.7, y],
      [w, y + h * 0.35],
      [w * 0.9, y + h * 0.7],
      [w * 0.5, y + h * 0.88],
      [w * 0.6, y + h],
      [0, y + h * 0.97],
    ],
    7,
    m ?? r.pick([CLAY, GLASS, cloth([0.9, 0.82, 0.66]), cloth([0.42, 0.3, 0.22])]),
  );
};
const books = (M, r, a, b, y, v, deep = 0.2) => {
  let u = a;
  while (u < b - 0.05) {
    if (r.is(0.07)) {
      u += r.in(0.05, 0.16);
      continue;
    }
    const w = Math.min(r.in(0.025, 0.06), b - u),
      h = r.in(0.17, 0.27),
      c = r.pick(COLORS).map((q) => q * r.in(0.4, 0.85));
    M.box(u, u + w - 0.003, y, y + h, v - deep / 2, v + deep / 2 - r.in(0, 0.03), cloth(c), "db");
    u += w;
  }
};
const loaf = (M, r, u, y, v) =>
  r.is(0.5)
    ? M.turn(
        u,
        v,
        [
          [0.09, y],
          [0.115, y + 0.035],
          [0.08, y + 0.085],
          [0, y + 0.1],
        ],
        8,
        cloth([1.25, 0.78, 0.36]),
      )
    : M.box(u - 0.15, u + 0.15, y, y + 0.08, v - 0.05, v + 0.05, cloth([1.3, 0.82, 0.4]), "d");
const boot = (M, u, y, v, c = [0.4, 0.26, 0.17]) => {
  M.box(u - 0.045, u + 0.045, y, y + 0.08, v - 0.1, v + 0.15, cloth(c), "d");
  M.box(u - 0.045, u + 0.045, y + 0.08, y + 0.3, v - 0.1, v + 0.02, cloth(c), "d");
};
const clock = (M, r, u, y, v, s = 1) => {
  const w = r.in(0.1, 0.16) * s,
    h = r.in(0.24, 0.5) * s;
  M.box(
    u - w,
    u + w,
    y,
    y + h,
    v - 0.07,
    v + 0.07,
    mat(
      L.wood,
      r.pick([
        [1.1, 0.8, 0.6],
        [0.8, 0.6, 0.5],
        [1.5, 1.2, 0.9],
      ]),
    ),
    "b",
  );
  M.turn(
    u,
    v,
    [
      [w * 1.2, y + h],
      [0, y + h + w],
    ],
    4,
    DARK,
    1,
    0,
    6.2832,
    true,
  );
  M.box(u - w * 0.72, u + w * 0.72, y + h - w * 1.7, y + h - w * 0.26, v + 0.07, v + 0.078, cloth([1.7, 1.6, 1.3]), "b");
  M.box(u - 0.006, u + 0.006, y + h - w, y + h - w * 0.4, v + 0.078, v + 0.084, IRON, "b");
  M.box(u, u + w * 0.45, y + h - w - 0.006, y + h - w + 0.006, v + 0.078, v + 0.084, IRON, "b");
};
const roll = (M, r, u, y, v, l) => {
  const c = cloth(r.pick(COLORS).map((q) => q * r.in(1, 1.7))),
    k = r.in(0.05, 0.08);
  M.box(u - l / 2, u + l / 2, y, y + k * 1.8, v - k, v + k, c, "d", "u");
};
const bell = (M, u, y, v, R) =>
    M.turn(
      u,
      v,
      [
        [R, y],
        [R * 0.97, y + R * 0.16],
        [R * 0.66, y + R * 0.7],
        [R * 0.55, y + R * 1.35],
        [R * 0.3, y + R * 1.62],
        [0.0, y + R * 1.68],
      ],
      R > 0.2 ? 14 : 8,
      BRONZE,
    ),
  BRONZE = mat(L.plaster, [0.92, 0.62, 0.24]);
function goods(M, r, what, a, b, y, v, deep) {
  // a row of things on a board or a table
  if (what === "books") return r.is(0.85) ? books(M, r, a, b, y, v, Math.min(0.24, deep)) : void 0;
  const step =
    {
      bread: 0.27,
      pots: 0.2,
      jars: 0.17,
      mugs: 0.14,
      candles: 0.12,
      cloth: 0.5,
      boots: 0.24,
      clocks: 0.34,
      ham: 0.34,
      food: 0.2,
      bells: 0.32,
    }[what] ?? 0.25;
  for (let u = a + step * 0.6; u < b - step * 0.4; u += step * r.in(0.9, 1.25)) {
    if (r.is(0.13)) continue;
    const z = v + r.in(-0.1, 0.1) * deep;
    what === "bread"
      ? loaf(M, r, u, y, z)
      : what === "pots"
        ? jar(M, r, u, y, z, 1.25, r.is(0.75) ? CLAY : null)
        : what === "mugs"
          ? mug(M, u, y, z)
          : what === "candles"
            ? M.turn(
                u,
                z,
                [
                  [0.022, y],
                  [0.02, y + r.in(0.14, 0.26)],
                  [0, y + 0.27],
                ],
                5,
                WAX,
              )
            : what === "cloth"
              ? roll(M, r, u, y, v, 0.44)
              : what === "boots"
                ? (boot(M, u - 0.05, y, v), boot(M, u + 0.06, y, v))
                : what === "clocks"
                  ? clock(M, r, u, y, v, 0.8)
                  : what === "bells"
                    ? bell(M, u, y, z, r.in(0.09, 0.14))
                    : what === "ham"
                      ? M.turn(
                          u,
                          z,
                          [
                            [0.05, y],
                            [0.12, y + 0.06],
                            [0.08, y + 0.13],
                            [0, y + 0.15],
                          ],
                          7,
                          cloth([1.1, 0.5, 0.38]),
                        )
                      : jar(M, r, u, y, z);
  }
}
function board(M, r, w, y, v, what) {
  goods(M, r, what, -w / 2 + 0.06, w / 2 - 0.06, y, v, 0.4);
}
const flames = (M, r, u, y, v, s = 1) => {
  for (let i = 0; i < 5; i++) {
    const a = u + r.in(-0.22, 0.22) * s,
      h = r.in(0.18, 0.42) * s,
      w = r.in(0.05, 0.09) * s,
      z = v + r.in(-0.08, 0.08);
    M.turn(
      a,
      z,
      [
        [w, y],
        [w * 1.15, y + h * 0.25],
        [w * 0.5, y + h * 0.65],
        [0, y + h],
      ],
      5,
      cloth([1.9, r.in(0.75, 1.35), 0.4], 1),
    );
  }
  for (const e of [-0.12, 0.1]) M.box(u - 0.3 * s, u + 0.3 * s, y - 0.05, y + 0.04, v + e - 0.05, v + e + 0.05, DARK, "", "u");
};
const spines = (M, r, a, b, y, v, up = 1) => {
  for (let u = a; u < b - 0.03;) {
    if (r.is(0.05)) {
      u += r.in(0.05, 0.2);
      continue;
    }
    const w = Math.min(r.in(0.03, 0.075), b - u),
      h = r.in(0.2, 0.31),
      c = cloth(r.pick(COLORS).map((q) => q * r.in(0.4, 0.85)));
    up > 0
      ? M.quad([u, y, v], [u + w - 0.004, y, v], [u + w - 0.004, y + h, v], [u, y + h, v], c)
      : M.quad([u + w - 0.004, y, v], [u, y, v], [u, y + h, v], [u + w - 0.004, y + h, v], c);
    u += w;
  }
}; // the backs of books, seen from the front
const disc = (M, u, y, v, R, n, m, from = 0) => {
  for (let i = 0; i < n; i++) {
    const a = from + (i / n) * 6.2832,
      b = from + ((i + 1) / n) * 6.2832;
    M.tri([u, y, v], [u + Math.cos(a) * R, y + Math.sin(a) * R, v], [u + Math.cos(b) * R, y + Math.sin(b) * R, v], m);
  }
};
const cog = (M, u, y, v, R, n, m = COPPER) => {
  const t = 0.07;
  for (let i = 0; i < n * 2; i++) {
    const a = (i / n) * 3.1416,
      b = ((i + 1) / n) * 3.1416,
      o = i % 2 ? R : R * 1.13,
      p = (f, q, z) => [u + Math.cos(f) * q, y + Math.sin(f) * q, z];
    M.quad(p(a, R * 0.74, v + t), p(a, o, v + t), p(b, o, v + t), p(b, R * 0.74, v + t), m);
    M.quad(p(b, R * 0.74, v), p(b, o, v), p(a, o, v), p(a, R * 0.74, v), m);
    M.quad(p(a, o, v + t), p(a, o, v), p(b, o, v), p(b, o, v + t), m, null, 0.7);
    M.quad(p(b, R * 0.74, v + t), p(b, R * 0.74, v), p(a, R * 0.74, v), p(a, R * 0.74, v + t), m, null, 0.6);
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * 3.1416,
      x = Math.cos(a) * R * 0.78,
      z = Math.sin(a) * R * 0.78,
      w = R * 0.05,
      nx = -Math.sin(a) * w,
      nz = Math.cos(a) * w;
    for (const s of [1, -1])
      M.quad(
        ...((l) => (s > 0 ? l : l.reverse()))([
          [u - x - nx, y - z - nz, v + t * (s > 0 ? 0.8 : 0.2)],
          [u + x - nx, y + z - nz, v + t * (s > 0 ? 0.8 : 0.2)],
          [u + x + nx, y + z + nz, v + t * (s > 0 ? 0.8 : 0.2)],
          [u - x + nx, y - z + nz, v + t * (s > 0 ? 0.8 : 0.2)],
        ]),
        m,
      );
  }
  disc(M, u, y, v + t + 0.01, R * 0.16, 8, IRON);
};
const emblem = (M, u, y, v, R, n) => {
  const g = GOLDEN,
    box = (a, b, c, d) => M.box(u + a * R, u + b * R, y + c * R, y + d * R, v, v + 0.012, g, "b"),
    star = (k, r0) => {
      for (let i = 0; i < k; i++) {
        const p = (a, q) => [u + Math.sin(a) * q * R, y + Math.cos(a) * q * R, v + 0.012],
          a = (i / k) * 6.2832,
          h = 3.1416 / k;
        M.tri([u, y, v + 0.012], p(a, 1), p(a - h, r0), g);
        M.tri([u, y, v + 0.012], p(a + h, r0), p(a, 1), g);
      }
    };
  if (n === 0) {
    box(-0.5, 0.5, -0.9, 0.35);
    for (const a of [-0.62, -0.17, 0.28]) box(a, a + 0.34, 0.35, 0.75);
    box(-0.62, 0.62, 0.2, 0.38);
    M.box(u - R * 0.16, u + R * 0.16, y - R * 0.9, y - R * 0.35, v + 0.012, v + 0.016, DARK, "b");
  } else if (n === 1) star(5, 0.42);
  else if (n === 2) star(12, 0.62);
  else {
    box(-0.12, 0.12, -0.95, 0.4);
    box(-0.12, 0.45, -0.9, -0.72);
    box(-0.12, 0.35, -0.6, -0.45);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 6.2832,
        b = ((i + 1) / 12) * 6.2832,
        p = (f, q) => [u + Math.cos(f) * q * R, y + (0.62 + Math.sin(f) * q) * R, v + 0.012];
      M.quad(p(a, 0.2), p(a, 0.4), p(b, 0.4), p(b, 0.2), g);
    }
  }
}; // a tower, two stars and a key
const stick = (M, u, y, v, out, h = 0.5) => {
    M.turn(
      u,
      v,
      [
        [0.09, y],
        [0.03, y + 0.05],
        [0.022, y + h],
      ],
      7,
      COPPER,
    );
    candle(M, u, y + h, v, 0.16);
    out?.push([u, y + h + 0.25, v, 1]);
  },
  GOLDEN = mat(L.plaster, [1.7, 1.25, 0.45]),
  RED = cloth([0.42, 0.075, 0.06]),
  HANG = [
    [0.42, 0.075, 0.06],
    [0.09, 0.17, 0.36],
    [0.1, 0.27, 0.2],
    [0.5, 0.3, 0.07],
  ];
export const DRAW = {
  bell(M, e) {
    for (const s of [-1, 1]) {
      M.box(s * 0.74 - 0.07, s * 0.74 + 0.07, 0, 1.95, -0.07, 0.07, DARK, "d");
      M.box(s * 0.74 - 0.06, s * 0.74 + 0.06, 0, 0.1, -0.55, 0.55, DARK, "d");
    }
    M.box(-0.85, 0.85, 1.95, 2.1, -0.09, 0.09, DARK, "", "u");
    M.box(-0.04, 0.04, 1.62, 1.95, -0.04, 0.04, IRON, "td");
    bell(M, 0, 0.72, 0, 0.54);
  },
  altar(M, q, r, H, out) {
    const { w, o } = q,
      b = -o / 2,
      gold = GOLDEN;
    for (let i = 0; i < 2; i++)
      M.box(-w / 2 + i * 0.35, w / 2 - i * 0.35, i * 0.16, i * 0.16 + 0.16, b, o / 2 - i * 0.35, STONE, "db", "u");
    M.box(-1.15, 1.15, 0.32, 1.22, b + 0.62, b + 1.3, STONE, "d");
    M.box(-1.25, 1.25, 1.22, 1.29, b + 0.56, b + 1.36, cloth([1.5, 1.45, 1.3]), "d");
    M.box(-0.42, 0.42, 0.5, 1.3, b + 1.3, b + 1.375, RED, "db");
    disc(M, 0, 0.92, b + 1.385, 0.17, 12, gold);
    const y = Math.min(H - 1.6, 3.1),
      R = Math.min(1.05, (H - y) * 0.6);
    disc(M, 0, y, b + 0.12, R, 28, gold);
    for (const s of [-1, 1])
      M.box(s * R * 0.34 - R * 0.07, s * R * 0.34 + R * 0.07, y + R * 0.12, y + R * 0.2, b + 0.12, b + 0.13, DARK, "b");
    M.box(-R * 0.3, R * 0.3, y - R * 0.34, y - R * 0.28, b + 0.12, b + 0.13, DARK, "b");
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * 6.2832,
        c = Math.cos(a),
        s = Math.sin(a),
        e = R * 0.07;
      M.tri(
        [c * R * 1.05 + s * e, y + s * R * 1.05 - c * e, b + 0.12],
        [c * R * (i % 2 ? 1.3 : 1.5), y + s * R * (i % 2 ? 1.3 : 1.5), b + 0.12],
        [c * R * 1.05 - s * e, y + s * R * 1.05 + c * e, b + 0.12],
        gold,
      );
    }
    for (const u of [-0.9, 0.9]) stick(M, u, 1.29, b + 0.85, out, 0.42);
    for (const u of [-1.75, 1.75]) stick(M, u, 0.32, b + 0.9, out, 1.25);
    M.turn(
      0.35,
      b + 0.9,
      [
        [0.1, 1.29],
        [0.03, 1.33],
        [0.03, 1.42],
        [0.11, 1.5],
        [0.12, 1.62],
        [0.1, 1.6],
      ],
      10,
      gold,
    );
    out.push([0, 2.2, b + 1.6, 3]);
  },
  pew(M, q, r) {
    const w = q.w / 2,
      m = OAK,
      b = -q.o / 2 + 0.1;
    for (const u of [-w, w - 0.07]) {
      M.box(u, u + 0.07, 0, 0.62, b, b + 0.5, m, "d");
      M.box(u, u + 0.07, 0.62, 0.97, b, b + 0.13, m, "d");
    }
    M.box(-w + 0.07, w - 0.07, 0.41, 0.46, b + 0.06, b + 0.5, m, "", "u");
    M.box(-w + 0.07, w - 0.07, 0.5, 0.93, b + 0.03, b + 0.08, m, "d", "u");
    M.box(-w + 0.07, w - 0.07, 0, 0.41, b + 0.1, b + 0.13, DARK, "dt", "u");
    if (r.is(0.5)) M.box(-w * 0.3, w * 0.25, 0.46, 0.5, b + 0.1, b + 0.46, cloth(r.pick(HANG)), "d");
    if (r.is(0.4)) spines(M, r, w * 0.3, w * 0.3 + 0.12, 0.46, b + 0.3);
  },
  stage(M, q, r, H, out) {
    const { w, o } = q,
      b = -o / 2,
      f = o / 2 - 0.3,
      h = 0.8,
      top_ = Math.min(H - 0.3, 5.6),
      fold = (u0, u1, v, y0, y1, m) => {
        const n = Math.max(2, Math.round((u1 - u0) / 0.22));
        for (let i = 0; i < n; i++) {
          const a = mix(u0, u1, i / n),
            c = mix(u0, u1, (i + 1) / n),
            z = i % 2 ? 0.12 : 0;
          M.quad([a, y0, v + z], [c, y0, v + 0.12 - z], [c, y1, v + 0.12 - z], [a, y1, v + z], m, null, [0.6, 0.6, 1, 1]);
          M.quad([c, y0, v + 0.12 - z], [a, y0, v + z], [a, y1, v + z], [c, y1, v + 0.12 - z], m, null, 0.5);
        }
      };
    M.box(-w / 2, w / 2, 0, h - 0.06, b, f, DARK, "db", "u");
    M.box(-w / 2, w / 2, h - 0.06, h, b, f + 0.08, mat(L.wood, [1.7, 1.4, 1.1]), "b", "u");
    for (const s of [-1, 1]) {
      fold(s < 0 ? -w / 2 : w / 2 - 1.5, s < 0 ? -w / 2 + 1.5 : w / 2, f - 0.5, h, top_, RED);
      M.box((s * w) / 2 - 0.22, (s * w) / 2 + 0.22, 0, top_ + 0.3, f - 0.2, f + 0.1, GOLDEN, "d");
    }
    fold(-w / 2, w / 2, f - 0.35, top_ - 0.9, top_, RED);
    M.box(-w / 2 - 0.22, w / 2 + 0.22, top_, top_ + 0.36, f - 0.28, f + 0.14, GOLDEN, "", "u");
    disc(M, 0, top_ + 0.2, f + 0.16, 0.42, 16, GOLDEN);
    disc(M, 0, top_ + 0.2, f + 0.17, 0.3, 14, cloth([1.5, 1.45, 1.3])); // the picture behind the actors: a sky, hills and a small town
    M.quad(
      [-w / 2 + 0.3, h, b + 0.1],
      [w / 2 - 0.3, h, b + 0.1],
      [w / 2 - 0.3, H, b + 0.1],
      [-w / 2 + 0.3, H, b + 0.1], // from the ceiling: nobody looks over it at a window of the wall
      cloth([0.55, 0.85, 1.05]),
    );
    for (let i = 0; i < 3; i++)
      disc(
        M,
        mix(-w * 0.3, w * 0.3, i / 2),
        h - 0.4 + i * 0.1,
        b + 0.13 + i * 0.01,
        r.in(1.7, 2.4),
        24,
        cloth(
          [
            [0.5, 0.72, 0.4],
            [0.36, 0.58, 0.36],
            [0.6, 0.7, 0.36],
          ][i],
        ),
      );
    for (let i = 0; i < 6; i++) {
      const u = r.in(-w * 0.36, w * 0.36),
        c = r.in(0.5, 0.9),
        t = r.in(1.2, 2.1);
      M.box(
        u - c / 2,
        u + c / 2,
        h,
        h + t,
        b + 0.3,
        b + 0.36,
        cloth(
          r.pick([
            [1.3, 1.1, 0.8],
            [1.2, 0.8, 0.6],
            [1, 0.95, 0.85],
          ]),
        ),
        "d",
      );
      M.tri([u - c * 0.65, h + t, b + 0.37], [u + c * 0.65, h + t, b + 0.37], [u, h + t + c * 0.8, b + 0.37], cloth([0.7, 0.25, 0.18]));
      M.box(u - 0.1, u + 0.1, h + t * 0.5, h + t * 0.5 + 0.28, b + 0.36, b + 0.365, FIRE, "b");
    }
    for (let i = 0; i < 7; i++) {
      const u = mix(-w / 2 + 0.7, w / 2 - 0.7, i / 6);
      M.box(u - 0.14, u + 0.14, h, h + 0.16, f, f + 0.05, COPPER);
      candle(M, u, h, f - 0.07, 0.07);
    }
    for (const u of [-w * 0.3, 0, w * 0.3]) out.push([u, h + 0.5, f - 0.3, 2.6]);
    for (let i = 0; i < 4; i++)
      M.box(w * 0.28, w * 0.28 + 0.9, 0, h - (i + 1) * 0.16 + 0.0, f + i * 0.24, f + 0.24 + i * 0.24, OAK, "db", "u");
  },
  council(M, q, r, H, out) {
    const { w, o } = q,
      b = -o / 2,
      n = Math.max(3, Math.round((w - 0.6) / 1.05));
    M.box(-w / 2, w / 2, 0, 0.32, b, o / 2 - 0.3, OAK, "db", "u");
    M.box(-w / 2 + 0.2, w / 2 - 0.2, 0, 0.16, o / 2 - 0.3, o / 2, OAK, "db", "u");
    M.box(-w / 2 + 0.25, w / 2 - 0.25, 0.32, 1.02, b + 1.35, b + 1.42, DARK, "d", "u");
    M.box(-w / 2 + 0.15, w / 2 - 0.15, 1.02, 1.09, b + 1.2, b + 1.85, mat(L.wood, [1.5, 1, 0.7]), "", "u");
    for (let i = 0; i < n; i++) {
      const u = mix(-w / 2 + 0.3, w / 2 - 0.3, (i + 0.5) / n),
        t = i === n >> 1 ? 2.2 : 1.62;
      M.box(u - 0.27, u + 0.27, 0.77, 0.82, b + 0.36, b + 0.86, RED);
      for (const s of [-1, 1]) M.box(u + s * 0.25 - 0.03, u + s * 0.25 + 0.03, 0.32, 0.77, b + 0.4, b + 0.84, DARK, "td");
      M.box(u - 0.29, u + 0.29, 0.32, 0.32 + t, b + 0.3, b + 0.37, DARK, "d");
      M.box(u - 0.22, u + 0.22, 0.9, 0.22 + t, b + 0.37, b + 0.39, RED, "b");
      if (r.is(0.6))
        M.quad([u - 0.16, 1.095, b + 1.75], [u + 0.12, 1.095, b + 1.75], [u + 0.12, 1.095, b + 1.4], [u - 0.16, 1.095, b + 1.4], PALE);
      if (r.is(0.4)) mug(M, u + 0.3, 1.09, b + 1.5, COPPER);
    }
    for (const u of [-w * 0.38, w * 0.38]) stick(M, u, 1.09, b + 1.55, out, 0.3);
    const y = Math.min(H - 0.5, 4.6);
    if (y > 3) {
      M.box(-1, 1, 2.75, y, b + 0.03, b + 0.06, RED, "b");
      emblem(M, 0, (2.75 + y) / 2, b + 0.06, Math.min(0.62, (y - 2.75) * 0.36), 0);
    }
    out.push([0, 1.9, b + 1.9, 2.2]);
  },
  statue(M, q, r) {
    const s = r.is(0.5) ? STONE : mat(L.plaster, [0.62, 0.56, 0.36]),
      h = 1 + r.in(0, 0.15);
    M.box(-0.5, 0.5, 0, 0.16, -0.5, 0.5, STONE, "d");
    M.box(-0.4, 0.4, 0.16, 0.86, -0.4, 0.4, STONE, "d");
    M.box(-0.46, 0.46, 0.86, 0.96, -0.46, 0.46, STONE);
    M.turn(
      0,
      0,
      [
        [0.36, 0.96],
        [0.3, 1.3],
        [0.25, 1.75 * h],
        [0.31, 2.1 * h],
        [0.29, 2.24 * h],
        [0.1, 2.34 * h],
        [0.08, 2.42 * h],
      ],
      12,
      s,
    );
    M.turn(
      0,
      0.02,
      [
        [0.02, 2.38 * h],
        [0.13, 2.5 * h],
        [0.13, 2.62 * h],
        [0.02, 2.74 * h],
      ],
      10,
      s,
    );
    for (const a of [-1, 1]) M.box(a * 0.33 - 0.07, a * 0.33 + 0.07, 1.6 * h, 2.16 * h, -0.02, 0.14, s);
    M.box(-0.3, 0.3, 1.52 * h, 1.64 * h, 0.1, 0.3, s);
    r.is(0.5)
      ? M.box(-0.2, 0.2, 1.64 * h, 1.7 * h, 0.14, 0.36, s)
      : M.turn(
          0,
          0.28,
          [
            [0.05, 1.64 * h],
            [0.13, 1.76 * h],
            [0.02, 1.95 * h],
          ],
          8,
          s,
        );
  },
  brazier(M, q, r, H, out) {
    for (let i = 0; i < 3; i++) {
      const a = i * 2.094;
      M.box(Math.sin(a) * 0.26 - 0.03, Math.sin(a) * 0.26 + 0.03, 0, 0.85, Math.cos(a) * 0.26 - 0.03, Math.cos(a) * 0.26 + 0.03, IRON, "d");
    }
    M.turn(
      0,
      0,
      [
        [0.16, 0.78],
        [0.38, 0.92],
        [0.46, 1.12],
        [0.42, 1.12],
        [0.3, 0.98],
      ],
      12,
      COPPER,
    );
    flames(M, r, 0, 1.02, 0, 1);
    out.push([0, 1.6, 0, 3]);
  },
  bookcase(M, q, r) {
    const { w, o, high: h } = q,
      b = -o / 2,
      n = Math.max(3, Math.round(h / 0.39));
    M.box(-w / 2, w / 2, 0, h, b, b + 0.04, DARK, "db");
    for (const u of [-w / 2, -0.035, w / 2 - 0.07]) M.box(u, u + 0.07, 0, h, b, o / 2, OAK, "db");
    for (let i = 0; i <= n; i++) {
      const y = 0.1 + (i / n) * (h - 0.16);
      M.box(-w / 2, w / 2, y - 0.035, y, b, o / 2 - 0.02, OAK, "b", "u");
      if (i < n)
        for (const [a, c] of [
          [-w / 2 + 0.09, -0.05],
          [0.05, w / 2 - 0.09],
        ])
          spines(M, r, a, c, y, o / 2 - r.in(0.06, 0.1));
    }
    M.box(-w / 2 - 0.06, w / 2 + 0.06, h, h + 0.1, b, o / 2 + 0.06, OAK, "", "u");
  },
  stacks(M, q, r, H, out) {
    const { w, o, high: h } = q,
      n = 6;
    M.box(-w / 2, w / 2, 0, h, -0.02, 0.02, DARK, "td");
    const m = Math.max(1, Math.round(w / 1.7));
    for (let i = 0; i <= m; i++) {
      const u = mix(-w / 2 + 0.035, w / 2 - 0.035, i / m);
      M.box(u - 0.035, u + 0.035, 0, h, -o / 2, o / 2, OAK, "d");
    }
    for (let i = 0; i <= n; i++) {
      const y = 0.1 + (i / n) * (h - 0.16);
      M.box(-w / 2, w / 2, y - 0.035, y, -o / 2 + 0.02, o / 2 - 0.02, OAK, "", "u");
      if (i < n)
        for (let k = 0; k < m; k++)
          for (const s of [-1, 1])
            spines(M, r, mix(-w / 2, w / 2, k / m) + 0.08, mix(-w / 2, w / 2, (k + 1) / m) - 0.08, y, s * (o / 2 - r.in(0.05, 0.1)), s);
    }
    M.box(-w / 2 - 0.05, w / 2 + 0.05, h, h + 0.08, -o / 2 - 0.03, o / 2 + 0.03, OAK, "", "u");
    if (r.is(0.35))
      (out.push([w / 2, 1.9, 0, 0.8]), M.box(w / 2, w / 2 + 0.1, 1.6, 1.64, -0.05, 0.05, IRON), candle(M, w / 2 + 0.08, 1.64, 0, 0.14));
  },
  long(M, q, r, H, out) {
    const { w } = q;
    if (!["books", "food", "mugs"].includes(q.what)) goods(M, r, q.what, -w / 2 + 0.25, r.in(0, w / 2 - 0.3), 0.79, -0.27, 0.3);
    M.box(-w / 2, w / 2, 0.73, 0.79, -0.48, 0.48, OAK, "", "u");
    for (let i = 0, n = Math.max(2, Math.round(w / 2.2)); i <= n; i++) {
      const u = mix(-w / 2 + 0.35, w / 2 - 0.35, i / n);
      M.box(u - 0.06, u + 0.06, 0, 0.73, -0.36, 0.36, DARK, "td");
      for (const s of [-1, 1]) M.box(u - 0.05, u + 0.05, 0, 0.42, s * 0.82 - 0.12, s * 0.82 + 0.12, DARK, "td");
      if (i < n) {
        const v = u + (w - 0.7) / n / 2;
        stick(M, v, 0.79, 0, out, 0.26);
      }
    }
    for (const s of [-1, 1]) M.box(-w / 2 + 0.1, w / 2 - 0.1, 0.42, 0.47, s * 0.82 - 0.16, s * 0.82 + 0.16, OAK, "", "u");
    for (let u = -w / 2 + 0.4; u < w / 2 - 0.3; u += 0.8)
      for (const s of [-1, 1]) {
        if (r.is(0.25)) continue;
        if (q.what === "books") {
          const a = u + r.in(-0.1, 0.1);
          M.box(a - 0.2, a + 0.2, 0.79, 0.82, s * 0.3 - 0.13, s * 0.3 + 0.13, PALE, "d");
          if (r.is(0.4))
            for (let k = 0; k < 3; k++)
              M.box(a + 0.26, a + 0.48, 0.79 + k * 0.045, 0.83 + k * 0.045, s * 0.28 - 0.09, s * 0.28 + 0.09, cloth(r.pick(COLORS)), "d");
        } else if (q.what === "food" || q.what === "mugs" || s > 0) {
          mug(M, u, 0.79, s * 0.3, r.is(0.5) ? COPPER : PALE);
          if (q.what === "food") {
            M.turn(
              u + 0.28,
              s * 0.28,
              [
                [0.02, 0.8],
                [0.13, 0.81],
                [0.15, 0.83],
              ],
              10,
              PALE,
            );
            r.is(0.6)
              ? loaf(M, r, u + 0.28, 0.82, s * 0.28)
              : M.turn(
                  u + 0.28,
                  s * 0.28,
                  [
                    [0.05, 0.82],
                    [0.1, 0.87],
                    [0.04, 0.93],
                    [0, 0.93],
                  ],
                  7,
                  cloth([1.1, 0.5, 0.38]),
                );
          }
        }
      }
  },
  basin(M, q) {
    SHAPE.basin(M, { r: Math.min(q.w, q.o) / 2 - 0.05 }, SPARE, 0);
  },
  pool(M, q, r) {
    const { w, o } = q,
      a = w / 2,
      b = o / 2,
      t = 0.38,
      m = TILES[4][0];
    for (const s of [-1, 1]) {
      M.box(-a, a, 0, 0.45, s > 0 ? b - t : -b, s > 0 ? b : -b + t, m, "d", "u");
      M.box(s > 0 ? a - t : -a, s > 0 ? a : -a + t, 0, 0.45, -b + t, b - t, m, "dfb", "v");
      M.box(-a - 0.04, a + 0.04, 0.4, 0.46, (s > 0 ? b - t : -b) - 0.04, (s > 0 ? b : -b + t) + 0.04, TILES[4][1], "", "u");
    }
    const n = Math.round((w - 2 * t) / 0.5),
      k = Math.round((o - 2 * t) / 0.5),
      wave = (u, v) => [u + 0.05 * Math.sin(v * 5 + u * 2), 0.3, v + 0.05 * Math.sin(u * 4 - v * 3)];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < k; j++) {
        const u0 = mix(-a + t, a - t, i / n),
          u1 = mix(-a + t, a - t, (i + 1) / n),
          v0 = mix(-b + t, b - t, j / k),
          v1 = mix(-b + t, b - t, (j + 1) / k),
          e = i === 0 || j === 0 || i === n - 1 || j === k - 1,
          f = e ? (u, v) => [u, 0.3, v] : wave;
        M.quad(
          f(u0, v1),
          f(u1, v1),
          f(u1, v0),
          f(u0, v0),
          cloth([0.06, 0.3, 0.33].map((c, q) => c * ((i + j) % 2 ? 1 : 1.5) * (1 + 0.25 * Math.sin(i * 0.9 + j * 0.6) + q * 0.03))),
        );
      }
  },
  telescope(M, q, r, H, out) {
    const f = Math.min(1.5, (H - 1) / 5),
      brass = mat(L.plaster, [0.95, 0.6, 0.2]),
      a = 0.62,
      d = [0, Math.sin(a), Math.cos(a)],
      at = (s) => [0, 1.9 * f + 1 + d[1] * s * f, d[2] * s * f - 0.3],
      arm = [1, 0, 0];
    M.turn(
      0,
      0,
      [
        [2.05, 0],
        [2.05, 0.18],
        [1.75, 0.18],
        [1.75, 0.36],
        [0, 0.36],
      ],
      24,
      STONE,
    );
    M.turn(
      0,
      0,
      [
        [0.95, 0.36],
        [0.9, 0.5],
        [0.55, 0.62],
        [0.5, 1.5 * f],
        [0.6, 1.6 * f],
        [0, 1.6 * f],
      ],
      14,
      OAK,
    );
    cog(M, 0, 1.05, 0.58, 0.4, 12);
    for (const s of [-1, 1]) M.box(s * 0.46 - 0.07, s * 0.46 + 0.07, 1.5 * f, 1.9 * f + 1.25, -0.62, 0.02, DARK, "d");
    const pipe = (s0, s1, R, m = brass) => {
      tube(M, [at(s0), at(s1)], R, m, 14, arm);
      for (const [s, k] of [
        [s0, -1],
        [s1, 1],
      ]) {
        const c = at(s),
          p = (f) => [c[0] + Math.cos(f) * R, c[1] + Math.sin(f) * R * d[2], c[2] - Math.sin(f) * R * d[1]];
        for (let i = 0; i < 14; i++) {
          const f = (i / 14) * 6.2832 * -k,
            g = ((i + 1) / 14) * 6.2832 * -k;
          M.tri(c, p(f), p(g), s === 3.1 ? GLASS : m);
        }
      }
    };
    pipe(-2.3, -1.6, 0.13, IRON);
    pipe(-1.7, 0.2, 0.24);
    pipe(-0.1, 1.7, 0.31);
    pipe(1.5, 3.1, 0.38);
    for (const s of [-1.7, -0.1, 1.5, 3]) pipe(s, s + 0.14, s > 1 ? 0.43 : s > -1 ? 0.36 : 0.29, COPPER);
    tube(
      M,
      [
        [-0.6, 1.9 * f + 1, -0.3],
        [0.6, 1.9 * f + 1, -0.3],
      ],
      0.09,
      IRON,
      8,
      [0, 1, 0],
    );
    out.push([1.1, 2, 1.2, 2]);
    stick(M, 1.45, 0.36, 0.6, null, 0.9);
  },
  globe(M, q, r) {
    const R = 0.52,
      y = 1.05,
      sea = mat(L.plaster, [0.3, 0.62, 0.72]);
    M.turn(
      0,
      0,
      Array.from({ length: 11 }, (_, i, a = -1.55 + (i / 10) * 3.1) => [Math.max(0.01, Math.cos(a) * R), y + Math.sin(a) * R]),
      18,
      sea,
    );
    for (let i = 0; i < 9; i++) {
      const a = r() * 6.28,
        e = r.in(-0.7, 0.7),
        s = r.in(0.1, 0.24),
        k = R + 0.008,
        p = (x, z) => {
          const b = a + x / Math.max(0.4, Math.cos(e)),
            t = e + z;
          return [Math.sin(b) * Math.cos(t) * k, y + Math.sin(t) * k, Math.cos(b) * Math.cos(t) * k];
        };
      M.quad(p(-s, -s * 0.7), p(s, -s), p(s * 0.8, s * 0.8), p(-s * 0.7, s), mat(L.plaster, [1, 0.92, 0.5]));
    }
    M.turn(
      0,
      0,
      [
        [R + 0.05, y - 0.04],
        [R + 0.16, y - 0.04],
        [R + 0.16, y + 0.02],
        [R + 0.05, y + 0.02],
      ],
      20,
      mat(L.plaster, [1.35, 0.92, 0.38]),
    );
    for (let i = 0; i < 4; i++) {
      const a = i * 1.5708 + 0.785,
        u = Math.sin(a) * (R + 0.1),
        v = Math.cos(a) * (R + 0.1);
      M.box(u - 0.035, u + 0.035, 0, y - 0.04, v - 0.035, v + 0.035, OAK, "td");
    }
    M.box(-0.5, 0.5, 0.2, 0.25, -0.03, 0.03, OAK);
    M.box(-0.03, 0.03, 0.2, 0.25, -0.5, 0.5, OAK);
  },
  orrery(M, q, r) {
    const brass = mat(L.plaster, [1.35, 0.92, 0.38]),
      y = 1.45,
      ring = (R, t) => {
        const n = 26,
          p = (f, q, h) => [Math.sin(f) * q, y + Math.cos(f + t) * R * 0.16 + h, Math.cos(f) * q];
        for (let i = 0; i < n; i++) {
          const a = (i / n) * 6.2832,
            b = ((i + 1) / n) * 6.2832;
          for (const [q0, h0, q1, h1] of [
            [R + 0.02, -0.02, R + 0.02, 0.02],
            [R + 0.02, 0.02, R - 0.02, 0.02],
            [R - 0.02, 0.02, R - 0.02, -0.02],
            [R - 0.02, -0.02, R + 0.02, -0.02],
          ])
            M.quad(p(a, q0, h0), p(b, q0, h0), p(b, q1, h1), p(a, q1, h1), brass);
        }
        return (f) => p(f, R, 0);
      },
      ball = (u, h, v, R, m) =>
        M.turn(
          u,
          v,
          Array.from({ length: 7 }, (_, i, a = -1.5 + i / 2) => [Math.max(0.004, Math.cos(a) * R), h + Math.sin(a) * R]),
          12,
          m,
        );
    M.turn(
      0,
      0,
      [
        [0.5, 0],
        [0.5, 0.08],
        [0.2, 0.16],
        [0.07, 0.4],
        [0.05, y - 0.2],
      ],
      12,
      OAK,
    );
    ball(0, y, 0, 0.2, GOLDEN);
    [
      [0.42, 0.055, [1.1, 0.6, 0.35]],
      [0.66, 0.08, [0.3, 0.62, 0.75]],
      [0.9, 0.07, [0.9, 0.3, 0.18]],
      [1.14, 0.12, [1.3, 1.05, 0.7]],
    ].forEach(([R, s, c], i) => {
      const at = ring(R, i * 1.3)(r() * 6.28);
      ball(...at, s, mat(L.plaster, c));
    });
  },
  tub(M, q, r) {
    const y = r.in(1.7, 2.1),
      fruit = r.is(0.6);
    M.turn(
      0,
      0,
      [
        [0.36, 0],
        [0.5, 0.5],
        [0.55, 0.5],
        [0.55, 0.6],
        [0.46, 0.6],
        [0.44, 0.52],
        [0, 0.52],
      ],
      12,
      CLAY,
    );
    M.turn(
      0,
      0,
      [
        [0.05, 0.5],
        [0.04, y - 0.4],
      ],
      6,
      WOOD,
    );
    for (let i = 0; i < 34; i++) {
      const a = r() * 6.28,
        e = r.in(-0.9, 1.4),
        k = r.in(0.3, 0.62),
        u = Math.sin(a) * Math.cos(e) * k,
        v = Math.cos(a) * Math.cos(e) * k,
        h = y + Math.sin(e) * k;
      M.leaves(
        u,
        h,
        v,
        r.in(0.35, 0.55),
        r,
        r.pick([
          [0.8, 1, 0.6],
          [0.65, 0.9, 0.55],
          [0.95, 1.05, 0.6],
        ]),
        [0, y - 0.15, 0],
      );
      if (fruit && i % 4 === 0)
        M.turn(
          u * 1.1,
          v * 1.1,
          [
            [0, h - 0.05],
            [0.05, h - 0.02],
            [0.05, h + 0.03],
            [0, h + 0.06],
          ],
          7,
          cloth([1.6, 0.75, 0.16]),
        );
    }
  },
  mill(M, q, r, H) {
    const s = mat(L.stone, [1.15, 1.1, 1.02]);
    M.box(-1.25, 1.25, 0, 0.7, -1.25, 1.25, OAK, "d", "u");
    M.turn(
      0,
      0,
      [
        [1.1, 0.7],
        [1.1, 1],
        [0, 1],
      ],
      26,
      s,
    );
    M.turn(
      0,
      0,
      [
        [1.06, 1.04],
        [1.08, 1.36],
        [0.95, 1.4],
        [0.2, 1.4],
      ],
      26,
      s,
    );
    M.box(-0.09, 0.09, 1.4, H, -0.09, 0.09, DARK, "td");
    const y = Math.min(H - 0.7, 3.1),
      R = Math.min(1.15, q.w / 2);
    M.turn(
      0,
      0,
      [
        [R - 0.22, y],
        [R, y],
        [R, y + 0.14],
        [R - 0.22, y + 0.14],
        [R - 0.22, y],
      ],
      24,
      OAK,
    );
    for (let i = 0; i < 4; i++) {
      const a = i * 0.7854;
      for (let t = -R + 0.1; t < R; t += 0.2)
        M.box(Math.sin(a) * t - 0.08, Math.sin(a) * t + 0.08, y + 0.02, y + 0.12, Math.cos(a) * t - 0.08, Math.cos(a) * t + 0.08, OAK);
    }
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * 6.2832;
      M.box(
        Math.sin(a) * (R - 0.1) - 0.035,
        Math.sin(a) * (R - 0.1) + 0.035,
        y - 0.16,
        y,
        Math.cos(a) * (R - 0.1) - 0.035,
        Math.cos(a) * (R - 0.1) + 0.035,
        PALE,
        "t",
      );
    }
    M.turn(
      0.5,
      0.1,
      [
        [0.12, 1.5],
        [0.42, 2],
        [0.4, 2],
        [0.1, 1.52],
      ],
      4,
      PALE,
      1,
      0,
      6.2832,
      true,
    );
    for (const [u, v] of [
      [-0.95, 1],
      [0.95, -1],
    ])
      sack(M, u, v, 0.7, r);
  },
  clockwork(M, q, r, H, out) {
    const { w, o } = q,
      h = 2.5,
      x = w / 2 - 0.08;
    for (const s of [-1, 1])
      for (const v of [-o / 2 + 0.3, o / 2 - 0.5]) M.box(s * x - 0.07, s * x + 0.07, 0, h, v - 0.07, v + 0.07, DARK, "d");
    for (const v of [-o / 2 + 0.3, o / 2 - 0.5])
      for (const y of [0.35, h]) M.box(-x, x, y - 0.07, y + 0.07, v - 0.06, v + 0.06, DARK, "", "u");
    const f = o / 2 - 0.42;
    cog(M, -0.42, 1.45, f, 0.68, 22);
    cog(M, 0.52, 1.02, f + 0.08, 0.36, 12, mat(L.plaster, [1.35, 0.92, 0.38]));
    cog(M, 0.62, 1.78, f, 0.46, 16, IRON);
    cog(M, 0.08, 2.1, f + 0.1, 0.22, 9);
    cog(M, -0.42, 1.45, f - 0.3, 0.3, 10, IRON);
    M.box(-0.012, 0.012, 0.5, 2.4, f - 0.5, f - 0.48, IRON);
    M.turn(
      0,
      f - 0.49,
      [
        [0, 0.28],
        [0.17, 0.42],
        [0.17, 0.5],
        [0, 0.62],
      ],
      12,
      GOLDEN,
    );
    for (const u of [-1, 1.02]) {
      M.box(u - 0.01, u + 0.01, 0.9, h, f - 0.3, f - 0.28, PALE);
      M.turn(
        u,
        f - 0.29,
        [
          [0.1, 0.5],
          [0.11, 0.52],
          [0.11, 0.9],
          [0.03, 0.95],
        ],
        9,
        STONE,
      );
    }
    stick(M, 0.9, h + 0.07, -o / 2 + 0.3, out, 0.1);
  },
  boat(M, q, r, H, out) {
    SHAPE.hull(M, { w: q.w - 1.2 }, { ...SPARE, r }, -0.35);
    for (let i = 0; i < 3; i++)
      M.box(-q.w * 0.3 + i * 0.2, q.w * 0.28 - i * 0.15, i * 0.07, i * 0.07 + 0.06, q.o / 2 - 0.3 + i * 0.03, q.o / 2, PALE, "d", "u");
  },
  pile(M, q, r) {
    const { w, o } = q,
      t = r();
    for (let y = 0, k = 0; k < 3; k++) {
      const s = r.in(0.6, 0.74),
        n = Math.floor((w - k * 0.5) / s),
        m = Math.floor((o - k * 0.6) / s);
      if (t < 0.3 && k === 0) {
        for (let i = 0; i < 3; i++)
          for (let j = 0; j < 2; j++) barrel(M, mix(-w / 2 + 0.45, w / 2 - 0.45, i / 2), mix(-o / 2 + 0.45, o / 2 - 0.45, j), 0);
        return;
      }
      for (let i = 0; i < n; i++)
        for (let j = 0; j < m; j++)
          if (r.is(k ? 0.7 : 0.96))
            t > 0.75 && k
              ? sack(M, (i - (n - 1) / 2) * s, (j - (m - 1) / 2) * s, y, r)
              : crate(M, (i - (n - 1) / 2) * s, (j - (m - 1) / 2) * s, y, s * 0.94);
      y += s * 0.94;
    }
  },
  carpet(M, q) {
    const { w, o } = q,
      c = cloth(HANG[(q.seed + 3) % 4]),
      e = GOLDEN;
    for (let v = -o / 2; v < o / 2; v += 1.2) {
      const z = Math.min(o / 2, v + 1.2);
      for (const [a, b, m, y] of [
        [-w / 2, w / 2, e, 0.012],
        [-w / 2 + 0.1, w / 2 - 0.1, c, 0.016],
      ])
        M.quad([a, y, z], [b, y, z], [b, y, v], [a, y, v], m, [a / 1.4, z / 1.4, b / 1.4, z / 1.4, b / 1.4, v / 1.4, a / 1.4, v / 1.4]);
    }
  },
  banner(M, q, r, H) {
    const y1 = Math.min(H - 0.5, 5.4),
      y0 = Math.max(2.1, y1 - 2.7),
      w = 0.6,
      c = cloth(HANG[q.seed % 4]),
      g = GOLDEN;
    if (y1 - y0 < 0.8) return;
    M.box(-w - 0.1, w + 0.1, y1, y1 + 0.05, 0, 0.06, DARK, "", "u");
    M.quad([-w, y0 + 0.35, 0.05], [w, y0 + 0.35, 0.05], [w, y1, 0.05], [-w, y1, 0.05], c);
    M.tri([-w, y0 + 0.35, 0.05], [0, y0, 0.05], [w, y0 + 0.35, 0.05], c);
    M.box(-w, w, y1 - 0.16, y1 - 0.08, 0.05, 0.056, g, "b");
    emblem(M, 0, (y0 + y1) / 2 + 0.15, 0.05, 0.36, q.seed % 4);
  },
  island(M, q, r, H, out) {
    // a round bar with eight sides: bottles in the middle, a copper hood above, stools all around
    const ring = (line, m, ao = 1) => M.turn(0, 0, line, 8, m, ao, -Math.PI / 8, Math.PI * 1.875, true),
      a = Math.max(2.12, H - 1.05);
    ring(
      [
        [1.24, 0],
        [1.24, 0.14],
      ],
      DARK,
    );
    ring(
      [
        [1.2, 0.14],
        [1.2, 0.98],
      ],
      TILE,
      (y) => 0.55 + 0.45 * Math.min(1, y),
    );
    for (const y of [0.36, 0.66])
      ring(
        [
          [1.205, y],
          [1.215, y + 0.03],
        ],
        WAX,
      );
    ring(
      [
        [1.2, 0.98],
        [1.36, 1],
        [1.36, 1.06],
        [0.86, 1.06],
        [0.86, 0.02],
      ],
      COPPER,
    );
    for (let k = 0; k < 8; k++) {
      const e = (k + 0.5) * 0.7854;
      M.turn(
        Math.sin(e) * 1.22,
        Math.cos(e) * 1.22,
        [
          [0.045, 0],
          [0.045, 1],
        ],
        6,
        DARK,
      );
    }
    ring(
      [
        [0.3, 0],
        [0.3, a + 0.3],
      ],
      OAK,
    );
    for (const y of [1.18, 1.52, 1.86]) {
      ring(
        [
          [0.3, y - 0.03],
          [0.6, y - 0.03],
          [0.6, y],
          [0.3, y],
        ],
        OAK,
      );
      for (let k = 0; k < 15; k++)
        if (r.is(0.86)) {
          const e = k * 0.419 + r.in(-0.06, 0.06);
          jar(
            M,
            r,
            Math.sin(e) * 0.48,
            y,
            Math.cos(e) * 0.48,
            0.8,
            cloth(
              r.pick([
                [0.2, 0.5, 0.42],
                [0.62, 0.3, 0.12],
                [0.75, 0.6, 0.22],
                [0.3, 0.42, 0.62],
              ]),
              0.14,
            ),
          );
        }
    }
    ring(
      [
        [1.3, a],
        [1.34, a + 0.1],
        [0.5, a + 0.5],
        [0.32, a + 0.66],
        [0.32, H],
      ],
      COPPER,
    );
    ring(
      [
        [0.3, a + 0.3],
        [1.3, a],
      ],
      DARK,
      0.5,
    );
    ring(
      [
        [0.7, a + 0.02],
        [0.7, a + 0.14],
      ],
      FIRE,
    );
    for (let k = 0; k < 16; k++)
      if (r.is(0.8)) {
        const e = k * 0.3927;
        M.box(
          Math.sin(e) * 1.18 - 0.006,
          Math.sin(e) * 1.18 + 0.006,
          a - 0.1,
          a + 0.04,
          Math.cos(e) * 1.18 - 0.006,
          Math.cos(e) * 1.18 + 0.006,
          IRON,
        );
        mug(M, Math.sin(e) * 1.18, a - 0.22, Math.cos(e) * 1.18, r.is(0.5) ? COPPER : PALE);
      }
    for (let k = 0; k < 8; k++) {
      const e = k * 0.7854,
        u = Math.sin(e) * 1.45,
        v = Math.cos(e) * 1.45;
      M.turn(
        u,
        v,
        [
          [0.13, 0.7],
          [0.17, 0.73],
          [0.16, 0.78],
          [0, 0.79],
        ],
        9,
        cloth([0.86, 0.34, 0.22]),
      );
      M.turn(
        u,
        v,
        [
          [0.03, 0.02],
          [0.03, 0.7],
        ],
        6,
        IRON,
      );
      M.turn(
        u,
        v,
        [
          [0.14, 0],
          [0.14, 0.02],
          [0.03, 0.05],
        ],
        8,
        IRON,
      );
      if (r.is(0.75)) mug(M, Math.sin(e + 0.1) * 1.12, 1.06, Math.cos(e + 0.1) * 1.12, r.is(0.5) ? COPPER : PALE);
    }
    for (const e of [0.4, 2.5, 4.6]) {
      candle(M, Math.sin(e) * 1.1, 1.06, Math.cos(e) * 1.1);
      out.push([Math.sin(e) * 1.1, 1.36, Math.cos(e) * 1.1, 0.95]);
    }
  },
  stove(M, q, r, H, out) {
    // a tiled stove with a copper pipe
    const { w, o } = q,
      b = -o / 2,
      f = o / 2 - 0.08;
    M.box(-w / 2, w / 2, 0, 0.26, b, o / 2, STONE, "d");
    M.box(-w / 2 + 0.08, w / 2 - 0.08, 0.26, 1.34, b, f, TILE, "d", "y", [0.75, 1]);
    M.box(-w / 2 + 0.03, w / 2 - 0.03, 1.34, 1.44, b, f + 0.04, WAX);
    M.box(-0.4, 0.4, 1.44, 2.02, b, f - 0.16, TILE, "d");
    M.box(-0.44, 0.44, 2.02, 2.1, b, f - 0.12, WAX);
    for (const u of [-0.27, 0, 0.27]) M.box(u * 1.7 - 0.012, u * 1.7 + 0.012, 0.26, 1.34, f, f + 0.006, WAX, "bd");
    for (const y of [0.62, 0.98]) M.box(-w / 2 + 0.08, w / 2 - 0.08, y - 0.012, y + 0.012, f, f + 0.006, WAX, "b");
    M.turn(
      0,
      b + 0.3,
      [
        [0.11, 2.1],
        [0.11, H],
      ],
      10,
      COPPER,
    );
    M.turn(
      0,
      b + 0.3,
      [
        [0.15, 2.4],
        [0.15, 2.46],
      ],
      10,
      DARK,
    );
    M.box(-0.3, 0.3, 0.42, 0.92, f, f + 0.05, IRON, "b");
    M.quad([-0.24, 0.47, f + 0.055], [0.24, 0.47, f + 0.055], [0.24, 0.87, f + 0.055], [-0.24, 0.87, f + 0.055], FIRE);
    for (let u = -0.2; u < 0.22; u += 0.08) M.box(u - 0.009, u + 0.009, 0.46, 0.88, f + 0.055, f + 0.07, IRON, "b");
    jar(M, r, -0.25, 2.1, b + 0.5, 1.2, COPPER);
    mug(M, 0.45, 1.44, f - 0.06);
    out.push([0, 0.72, o / 2 + 0.18, 1.25]);
  },
  booth(M, q, r, H, out) {
    // a small table between two high benches
    const { w, o } = q,
      b = -o / 2,
      e = o / 2 - 0.06,
      c = cloth(
        r.pick([
          [0.82, 0.3, 0.2],
          [0.88, 0.58, 0.2],
          [0.22, 0.52, 0.48],
        ]),
      );
    for (const s of [-1, 1]) {
      const a = (s * w) / 2,
        box = (u0, u1, ...p) => M.box(Math.min(a - s * u0, a - s * u1), Math.max(a - s * u0, a - s * u1), ...p);
      box(0, 0.05, 0, 1.26, b, e, PAINT, "d");
      box(-0.03, 0.09, 1.26, 1.31, b, e + 0.03, OAK, "", "v");
      box(0.05, 0.5, 0.33, 0.41, b, e - 0.02, OAK, "", "v");
      box(0.44, 0.48, 0, 0.33, b, e - 0.04, DARK, "td");
      box(0.1, 0.48, 0.41, 0.49, b + 0.03, e - 0.05, c, "d");
      box(0.05, 0.12, 0.56, 1.14, b + 0.05, e - 0.07, c);
    }
    M.box(-0.31, 0.31, 0.71, 0.76, b, e - 0.06, OAK, "", "v");
    M.box(-0.05, 0.05, 0, 0.71, 0.1, 0.2, OAK, "td");
    candle(M, r.in(-0.06, 0.06), 0.76, b + 0.26);
    out.push([0, 1.06, b + 0.3, 0.62]);
    for (const [u, v] of [
      [-0.18, -0.1],
      [0.18, 0.06],
      [-0.17, 0.36],
    ])
      if (r.is(0.7)) mug(M, u, 0.76, v, r.is(0.4) ? COPPER : PALE);
    if (r.is(0.4)) loaf(M, r, 0.08, 0.76, 0.26);
  },
  tank(M, q, r, H, out) {
    // the lucky eel itself
    const { w, o } = q,
      b = -o / 2,
      f = o / 2,
      y0 = 0.62,
      y1 = 1.24,
      G = cloth([0.5, 0.9, 0.5], 0.3);
    legs(M, w - 0.04, o - 0.04, y0, 0.07, DARK);
    M.box(-w / 2 + 0.02, w / 2 - 0.02, y0, y1, b + 0.02, f - 0.02, cloth([0.3, 0.74, 0.7], 0.55));
    M.box(-w / 2 + 0.02, w / 2 - 0.02, y0, y0 + 0.1, f - 0.02, f - 0.012, cloth([0.95, 0.8, 0.5], 0.3), "b");
    for (const y of [y0, y1]) M.box(-w / 2, w / 2, y - 0.03, y + 0.02, b, f, COPPER);
    for (const s of [-1, 1])
      for (const v of [b, f - 0.04]) M.box(s > 0 ? w / 2 - 0.04 : -w / 2, s > 0 ? w / 2 : 0.04 - w / 2, y0, y1, v, v + 0.04, COPPER);
    for (const u of [-0.46, -0.4, 0.3, 0.36, 0.47])
      for (let i = 0; i < 5; i++)
        M.box(
          u - 0.012 + 0.014 * Math.sin(i * 1.7 + u * 9),
          u + 0.012 + 0.014 * Math.sin(i * 1.7 + u * 9),
          y0 + 0.08 + i * 0.06,
          y0 + 0.145 + i * 0.06,
          f - 0.02,
          f - 0.01,
          G,
          "b",
        );
    for (let i = 0; i < 40; i++) {
      const t = i / 39,
        u = -0.36 + t * 0.66,
        y = 0.96 + 0.1 * Math.sin(t * 9.5),
        k = 0.014 + 0.026 * Math.sin(Math.min(1, t * 1.6) * 1.57);
      M.box(u - 0.013, u + 0.013, y - k, y + k, f - 0.02, f + 0.002, cloth([0.1, 0.2, 0.18]), "b");
      M.box(u - 0.013, u + 0.013, y - k, y - k * 0.3, f, f + 0.006, cloth([0.5, 0.62, 0.4]), "b");
    }
    M.box(0.262, 0.276, 0.955, 0.969, f, f + 0.01, FIRE, "b");
    M.box(-0.3, 0.3, y1 + 0.06, y1 + 0.3, b + 0.04, b + 0.07, OAK, "", "u");
    out.push([0, 1.3, f + 0.25, 0.4]);
  },
  table(M, q, r) {
    legs(M, q.w, q.o, 0.72);
    top(M, q.w, q.o, 0.76);
    if (q.what) goods(M, r, q.what, -q.w / 2 + 0.1, q.w / 2 - 0.1, 0.76, r.in(-0.1, 0.1), 0.5);
    else {
      candle(M, r.in(-0.3, 0.3), 0.76, 0);
      mug(M, 0.4, 0.76, 0.15);
    }
  },
  seats(M, q, r) {
    legs(M, q.w, 0.72, 0.72);
    top(M, q.w, 0.72, 0.76);
    for (const s of [-1, 1]) {
      top(M, q.w - 0.1, 0.28, 0.45, OAK, 0, s * 0.7);
      for (const u of [-1, 1])
        M.box(u * (q.w / 2 - 0.2) - 0.03, u * (q.w / 2 - 0.2) + 0.03, 0, 0.4, s * 0.7 - 0.11, s * 0.7 + 0.11, OAK, "td");
    }
    candle(M, r.in(-0.2, 0.2), 0.76, 0);
    for (let i = 0; i < 4; i++)
      if (r.is(0.7)) mug(M, (i % 2 ? 0.45 : -0.45) + r.in(-0.1, 0.1), 0.76, i < 2 ? 0.2 : -0.2, r.is(0.3) ? IRON : PALE);
    if (r.is(0.5)) loaf(M, r, r.in(-0.5, 0.5), 0.76, 0.05);
  },
  round(M, q, r) {
    M.turn(
      0,
      0,
      [
        [0.09, 0],
        [0.06, 0.7],
      ],
      6,
      OAK,
    );
    for (const a of [0, 1]) M.box(a ? -0.05 : -0.32, a ? 0.05 : 0.32, 0, 0.06, a ? -0.32 : -0.05, a ? 0.32 : 0.05, OAK, "d");
    M.turn(
      0,
      0,
      [
        [0.5, 0.71],
        [0.52, 0.73],
        [0.5, 0.765],
        [0, 0.765],
      ],
      14,
      OAK,
    );
    const n = r.int(2, 4),
      o = r() * 6;
    for (let i = 0; i < n; i++) {
      const a = o + (i / n) * 6.283,
        u = Math.sin(a) * 0.7,
        v = Math.cos(a) * 0.7;
      M.turn(
        u,
        v,
        [
          [0.15, 0.4],
          [0.165, 0.45],
          [0, 0.455],
        ],
        9,
        OAK,
      );
      for (let k = 0; k < 3; k++) {
        const b = a + k * 2.09;
        M.box(
          u + Math.sin(b) * 0.11 - 0.02,
          u + Math.sin(b) * 0.11 + 0.02,
          0,
          0.41,
          v + Math.cos(b) * 0.11 - 0.02,
          v + Math.cos(b) * 0.11 + 0.02,
          OAK,
          "td",
        );
      }
      if (r.is(0.6)) mug(M, u * 0.5, 0.765, v * 0.5);
    }
    candle(M, 0.06, 0.765, -0.04);
  },
  bed(M, q, r) {
    const { w, o } = q,
      c = cloth(r.pick(COLORS).map((x) => x * 1.35)),
      z = -o / 2;
    legs(M, w, o, 0.3);
    M.box(-w / 2, w / 2, 0.22, 0.36, z, o / 2, OAK, "", "v");
    M.box(-w / 2, w / 2, 0.3, 0.95, z, z + 0.06, OAK, "", "u");
    M.box(-w / 2, w / 2, 0.3, 0.62, o / 2 - 0.06, o / 2, OAK, "", "u");
    M.box(-w / 2 + 0.04, w / 2 - 0.04, 0.36, 0.5, z + 0.06, o / 2 - 0.07, cloth([1.35, 1.3, 1.15]), "d");
    M.box(-w / 2 + 0.01, w / 2 - 0.01, 0.38, 0.55, z + 0.62, o / 2 - 0.08, c, "d");
    M.box(-w / 2 + 0.01, w / 2 - 0.01, 0.5, 0.565, z + 0.52, z + 0.68, cloth([1.45, 1.4, 1.3]), "d");
    for (const u of w > 1.3 ? [-0.36, 0.36] : [0])
      M.turn(
        u,
        z + 0.3,
        [
          [0.24, 0.5],
          [0.27, 0.55],
          [0.2, 0.62],
          [0, 0.64],
        ],
        9,
        cloth([1.5, 1.45, 1.35]),
      );
  },
  wide(M, q, r) {
    DRAW.bed(M, q, r);
  },
  chest(M, q, r) {
    const { w, o } = q,
      m = r.is(0.5) ? OAK : DARK;
    M.box(-w / 2, w / 2, 0, 0.34, -o / 2, o / 2, m, "td", "u");
    M.turn(0, 0, [[0, 0]], 3, m);
    const n = 5;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI,
        b = ((i + 1) / n) * Math.PI,
        p = (t) => [Math.sin(t) * 0.15 + 0.34, (Math.cos(t) * o) / 2];
      const [y0, v0] = p(a),
        [y1, v1] = p(b);
      M.quad([-w / 2, y0, v0], [w / 2, y0, v0], [w / 2, y1, v1], [-w / 2, y1, v1], m);
      for (const s of [-1, 1])
        s > 0
          ? M.tri([w / 2, 0.34, 0], [w / 2, y0, v0], [w / 2, y1, v1], m)
          : M.tri([-w / 2, 0.34, 0], [-w / 2, y1, v1], [-w / 2, y0, v0], m);
    }
    for (const u of [-w * 0.36, w * 0.36]) M.box(u - 0.025, u + 0.025, 0, 0.345, o / 2, o / 2 + 0.008, IRON, "bd");
    M.box(-0.05, 0.05, 0.24, 0.38, o / 2, o / 2 + 0.025, IRON, "b");
  },
  wardrobe(M, q, r) {
    const { w, o } = q;
    M.box(-w / 2, w / 2, 0.08, 1.94, -o / 2, o / 2 - 0.02, OAK, "", "y");
    M.box(-w / 2 - 0.05, w / 2 + 0.05, 1.94, 2.02, -o / 2, o / 2 + 0.04, DARK, "", "u");
    M.box(-w / 2 - 0.02, w / 2 + 0.02, 0, 0.1, -o / 2, o / 2 + 0.01, DARK, "", "u");
    for (const s of [-1, 1]) {
      const a = s > 0 ? 0.012 : -w / 2 + 0.03;
      M.box(a, a + w / 2 - 0.045, 0.14, 1.9, o / 2 - 0.02, o / 2, PALE, "b");
      M.box(a + 0.07, a + w / 2 - 0.115, 0.24, 1.8, o / 2, o / 2 + 0.008, OAK, "b");
      M.box(s * 0.05 - 0.012, s * 0.05 + 0.012, 0.95, 1.06, o / 2, o / 2 + 0.03, IRON, "b");
    }
  },
  shelf(M, q, r) {
    const { w, o } = q,
      n = 4;
    for (const s of [-1, 1]) M.box((s * w) / 2 - 0.022, (s * w) / 2 + 0.022, 0, 2, -o / 2, o / 2, OAK, "d");
    M.box(-w / 2, w / 2, 0, 2, -o / 2, -o / 2 + 0.015, DARK, "bd");
    for (let i = 0; i <= n; i++) {
      const y = 0.1 + i * 0.46;
      M.box(-w / 2, w / 2, y, y + 0.028, -o / 2, o / 2, OAK, "lr", "u");
      if (i < n || q.what === "pots") board(M, r, w, y + 0.028, 0, q.what === "pots" && r.is(0.3) ? "jars" : q.what);
    }
  },
  fire(M, q, r, H, out) {
    const { w, o } = q,
      b = -o / 2,
      m = r.is(0.65) ? mat(L.stone, [0.9, 0.86, 0.82]) : mat(L.brick, [0.56, 0.72, 0.78]),
      k = 0.3,
      y = 1.02;
    M.box(-w / 2, -w / 2 + k, 0, y, b, o / 2 - 0.1, m, "bd");
    M.box(w / 2 - k, w / 2, 0, y, b, o / 2 - 0.1, m, "bd");
    M.box(-w / 2, w / 2, y, H, b, o / 2 - 0.16, m, "bt");
    M.box(-w / 2 - 0.06, w / 2 + 0.06, y, y + 0.13, b, o / 2 - 0.02, OAK, "", "u");
    M.quad([-w / 2 + k, 0, b + 0.01], [w / 2 - k, 0, b + 0.01], [w / 2 - k, y, b + 0.01], [-w / 2 + k, y, b + 0.01], SOOT);
    M.box(-w / 2 - 0.02, w / 2 + 0.02, 0, 0.05, b, o / 2 + 0.12, STONE, "d");
    flames(M, r, 0, 0.12, -0.02);
    for (const u of [-0.55, 0.3, 0.56]) if (r.is(0.75)) r.is(0.5) ? jar(M, r, u, y + 0.13, 0.1) : candle(M, u, y + 0.13, 0.12);
    if (r.is(0.6)) {
      M.turn(
        0,
        0.05,
        [
          [0.05, 0.46],
          [0.14, 0.5],
          [0.15, 0.62],
          [0.12, 0.68],
          [0.13, 0.7],
        ],
        9,
        IRON,
      );
      M.box(-0.008, 0.008, 0.7, y, 0.042, 0.058, IRON, "td");
    }
    out.push([0, 0.55, o / 2 + 0.12, 1.25]);
  },
  counter(M, q, r) {
    const { w, o } = q;
    M.box(-w / 2, w / 2, 0, 0.9, -o / 2 + 0.04, o / 2 - 0.06, OAK, "d");
    for (let u = -w / 2 + 0.2; u < w / 2; u += 0.4) M.box(u - 0.025, u + 0.025, 0.04, 0.9, o / 2 - 0.06, o / 2 - 0.035, DARK, "bd");
    top(M, w + 0.06, o + 0.04, 0.955);
    if (q.what) goods(M, r, q.what, -w / 2 + 0.1, w / 2 - 0.4, 0.955, 0.02, 0.4);
    M.box(w / 2 - 0.3, w / 2 - 0.08, 0.955, 0.975, -0.1, 0.12, IRON, "d");
    M.turn(
      w / 2 - 0.19,
      0,
      [
        [0.012, 0.97],
        [0.012, 1.22],
      ],
      5,
      IRON,
    );
  },
  bar(M, q, r) {
    const { w } = q,
      b = -q.o / 2,
      o = q.o - 0.5 * 2 + 0.5;
    for (let u = -w / 2 + 0.45; u < w / 2 - 0.2; u += 0.62)
      if (r.is(0.8)) {
        const v = q.o / 2 - 0.17;
        M.turn(
          u,
          v,
          [
            [0.15, 0.66],
            [0.17, 0.71],
            [0, 0.72],
          ],
          9,
          OAK,
        );
        for (let k = 0; k < 4; k++) {
          const a = k * 1.571 + 0.785;
          M.box(
            u + Math.sin(a) * 0.13 - 0.018,
            u + Math.sin(a) * 0.13 + 0.018,
            0,
            0.68,
            v + Math.cos(a) * 0.13 - 0.018,
            v + Math.cos(a) * 0.13 + 0.018,
            OAK,
            "td",
          );
        }
        M.turn(
          u,
          v,
          [
            [0.13, 0.24],
            [0.13, 0.27],
          ],
          6,
          OAK,
        );
      }
    M.box(-w / 2, w / 2, 0, 1.02, b + o - 0.52, b + o - 0.08, OAK, "d");
    for (let u = -w / 2 + 0.2; u < w / 2; u += 0.42) M.box(u - 0.03, u + 0.03, 0.04, 1, b + o - 0.08, b + o - 0.045, DARK, "bd");
    M.box(-w / 2 - 0.03, w / 2 + 0.03, 1.02, 1.085, b + o - 0.6, b + o, OAK, "", "u");
    M.box(-w / 2, w / 2, 0.16, 0.2, b + o - 0.02, b + o + 0.02, IRON, "");
    goods(M, r, "mugs", -w / 2 + 0.2, w / 2 - 0.8, 1.085, b + o - 0.3, 0.4);
    candle(M, w / 2 - 0.3, 1.085, b + o - 0.3);
    for (const y of [1.15, 1.5, 1.85]) {
      M.box(-w / 2, w / 2, y, y + 0.03, b, b + 0.28, OAK, "", "u");
      goods(M, r, y < 1.4 ? "mugs" : r.is(0.6) ? "jars" : "mugs", -w / 2 + 0.05, w / 2 - 0.05, y + 0.03, b + 0.14, 0.3);
    }
    for (const s of [-1, 1]) M.box((s * w) / 2 - 0.03, (s * w) / 2 + 0.03, 0, 2.1, b, b + 0.3, OAK, "d");
    for (let u = -w / 2 + 0.42; u < w / 2 - 0.3; u += 0.78) lying(M, u, b + 0.4, 0.42, 0.33);
  },
  barrels(M, q, r) {
    barrel(M, -0.37, 0, 0, r.in(0.95, 1.08), [1.6, 1.3, 1]);
    barrel(M, 0.36, 0.02, 0, r.in(0.9, 1.05), [1.5, 1.22, 0.95]);
    if (r.is(0.5)) barrel(M, 0, 0.04, 0.84, 0.8, [1.6, 1.3, 1]);
    else mug(M, 0.36, 0.8, 0.1);
  },
  casks(M, q) {
    const { w } = q;
    for (const s of [-0.62, 0.62]) for (const v of [-0.3, 0.3]) M.box(s - 0.05, s + 0.05, 0, 0.24, v - 0.05, v + 0.05, DARK, "d");
    for (const v of [-0.3, 0.3]) M.box(-w / 2, w / 2, 0.2, 0.28, v - 0.05, v + 0.05, DARK, "", "u");
    lying(M, -0.42, 0, 0.66, 0.4, 0.85);
    lying(M, 0.42, 0, 0.66, 0.4, 0.85);
    lying(M, 0, 0, 1.32, 0.36, 0.8);
  },
  crates(M, q, r) {
    crate(M, -0.35, 0, 0, 0.64, [1.7, 1.45, 1.15]);
    crate(M, 0.36, 0.04, 0, 0.58, [1.6, 1.35, 1.1]);
    if (r.is(0.7)) crate(M, -0.1, 0, 0.52, 0.5, [1.75, 1.5, 1.2]);
    if (q.what) goods(M, r, "food", 0.1, 0.6, 0.47, 0.04, 0.3);
  },
  sacks(M, q, r) {
    sack(M, -0.32, -0.05, 0, r);
    sack(M, 0.3, -0.03, 0, r);
    sack(M, 0, 0.02, 0, r, [0.95, 0.84, 0.64]);
    if (r.is(0.6)) sack(M, -0.05, -0.05, 0.42, r);
  },
  bench(M, q) {
    top(M, q.w, q.o, 0.46);
    for (const s of [-1, 1])
      M.box(s * (q.w / 2 - 0.16) - 0.03, s * (q.w / 2 - 0.16) + 0.03, 0, 0.42, -q.o / 2 + 0.03, q.o / 2 - 0.03, OAK, "td");
  },
  chair(M, q, r) {
    const c = cloth(r.pick(COLORS).map((x) => x * 1.3));
    legs(M, 0.56, 0.54, 0.4, 0.06, DARK);
    M.box(-0.28, 0.28, 0.32, 0.42, -0.26, 0.28, DARK, "d", "u");
    M.box(-0.25, 0.25, 0.42, 0.5, -0.2, 0.27, c, "d");
    M.box(-0.28, 0.28, 0.42, 1.12, -0.29, -0.2, DARK, "d");
    M.box(-0.24, 0.24, 0.5, 1.05, -0.2, -0.15, c, "b");
    for (const s of [-1, 1]) {
      M.box(s * 0.28 - 0.035, s * 0.28 + 0.035, 0.42, 0.68, -0.22, 0.26, DARK, "d", "v");
    }
  },
  forge(M, q, r, H, out) {
    const { w, o } = q,
      b = -o / 2,
      m = mat(L.brick, [0.62, 0.66, 0.66]);
    M.box(-w / 2, w / 2, 0, 0.78, b, o / 2, m, "bd");
    M.box(-w / 2 + 0.1, w / 2 - 0.1, 0.78, 0.8, b + 0.1, o / 2 - 0.12, SOOT, "d");
    const y = 1.62,
      p = (e) => [
        [-w / 2 + e, b],
        [w / 2 - e, b],
        [w / 2 - e, o / 2 - e],
        [-w / 2 + e, o / 2 - e],
      ],
      a = p(0),
      c = p(0.42);
    for (const [i, j] of [
      [1, 2],
      [2, 3],
      [3, 0],
    ])
      M.quad(
        [a[j][0], y, a[j][1]],
        [a[i][0], y, a[i][1]],
        [c[i][0], Math.min(H, y + 0.7), c[i][1]],
        [c[j][0], Math.min(H, y + 0.7), c[j][1]],
        m,
      );
    M.box(-w / 2 + 0.42, w / 2 - 0.42, Math.min(H, y + 0.7), H, b, o / 2 - 0.42, m, "btd");
    for (const s of [-1, 1]) M.box(s * (w / 2 - 0.06) - 0.05, s * (w / 2 - 0.06) + 0.05, 0.78, y, o / 2 - 0.12, o / 2 - 0.02, IRON, "td");
    flames(M, r, 0, 0.84, 0, 0.8);
    M.turn(
      0.1,
      0,
      [
        [0.4, 0.8],
        [0.3, 0.86],
        [0, 0.88],
      ],
      9,
      cloth([1.7, 0.7, 0.25], 0.9),
    );
    out.push([0, 1.05, 0.35, 1.5]);
  },
  anvil(M) {
    M.turn(
      0,
      0,
      [
        [0.24, 0],
        [0.21, 0.5],
        [0, 0.5],
      ],
      9,
      DARK,
    );
    M.box(-0.13, 0.13, 0.5, 0.56, -0.1, 0.1, IRON);
    M.box(-0.08, 0.08, 0.56, 0.68, -0.06, 0.06, IRON);
    M.box(-0.22, 0.2, 0.68, 0.8, -0.075, 0.075, IRON);
    M.turn(0, 0, [[0, 0]], 3, IRON);
    M.tri([0.2, 0.8, 0.075], [0.2, 0.8, -0.075], [0.44, 0.77, 0], IRON);
    M.tri([0.2, 0.7, 0.075], [0.44, 0.77, 0], [0.2, 0.7, -0.075], IRON);
    M.quad([0.2, 0.7, 0.075], [0.44, 0.77, 0], [0.44, 0.77, 0], [0.2, 0.8, 0.075], IRON);
    M.box(-0.05, 0.2, 0.8, 0.83, 0.02, 0.05, OAK);
    M.box(0.12, 0.24, 0.8, 0.88, -0.01, 0.08, IRON);
  },
  oven(M, q, r, H, out) {
    const { w, o } = q,
      b = -o / 2,
      m = mat(L.brick, [0.62, 0.78, 0.84]);
    M.box(-w / 2, w / 2, 0, 0.82, b, o / 2, m, "bd");
    M.box(-w / 2, -0.36, 0.82, 1.4, b, o / 2 - 0.06, m, "bd");
    M.box(0.36, w / 2, 0.82, 1.4, b, o / 2 - 0.06, m, "bd");
    M.box(-w / 2, w / 2, 1.4, 1.9, b, o / 2 - 0.06, m, "b");
    M.box(-0.42, 0.42, 1.36, 1.46, b, o / 2, STONE, "b", "u");
    M.quad([-0.36, 0.82, b + 0.3], [0.36, 0.82, b + 0.3], [0.36, 1.4, b + 0.3], [-0.36, 1.4, b + 0.3], SOOT);
    M.box(-0.34, 0.34, 1.9, H, b, b + 0.6, m, "bt");
    flames(M, r, -0.1, 0.9, b + 0.55, 0.7);
    loaf(M, r, 0.16, 0.83, 0.35);
    loaf(M, r, -0.2, 0.83, 0.42);
    M.box(w / 2 - 0.16, w / 2 - 0.13, 0.1, 1.9, o / 2 + 0.02, o / 2 + 0.05, OAK);
    out.push([0, 1.05, o / 2 + 0.15, 1.3]);
  },
  block(M, q, r) {
    M.turn(
      0,
      0,
      [
        [0.3, 0],
        [0.33, 0.4],
        [0.3, 0.78],
        [0, 0.78],
      ],
      11,
      PALE,
    );
    M.box(-0.05, 0.16, 0.8, 0.86, -0.02, 0.01, IRON, "");
    M.box(0.16, 0.34, 0.81, 0.85, -0.025, 0.015, OAK);
    goods(M, r, "ham", -0.25, 0.1, 0.78, 0.12, 0.1);
  },
  hams(M, q, r) {
    const { w } = q;
    M.box(-w / 2, w / 2, 1.96, 2, -0.02, 0.02, IRON, "", "u");
    for (const s of [-1, 1]) M.box((s * w) / 2 - 0.02, (s * w) / 2 + 0.02, 1.94, 2, -0.17, 0.02, IRON);
    for (let u = -w / 2 + 0.15; u < w / 2; u += r.in(0.18, 0.27)) {
      const s = r.in(0.8, 1.2),
        y = 1.92;
      M.box(u - 0.006, u + 0.006, y - 0.1, y + 0.05, -0.006, 0.006, IRON, "td");
      r.is(0.7)
        ? M.turn(
            u,
            0,
            [
              [0, y - 0.1 - 0.46 * s],
              [0.085 * s, y - 0.1 - 0.36 * s],
              [0.09 * s, y - 0.1 - 0.22 * s],
              [0.035, y - 0.1 - 0.05 * s],
              [0, y - 0.1],
            ],
            7,
            cloth(
              r.pick([
                [1.1, 0.5, 0.36],
                [0.95, 0.4, 0.3],
                [1.25, 0.85, 0.6],
              ]),
            ),
          )
        : [0, 1, 2, 3].forEach((i) =>
            M.turn(
              u + (i % 2) * 0.02,
              0.02,
              [
                [0, y - 0.24 - i * 0.13],
                [0.035, y - 0.2 - i * 0.13],
                [0.035, y - 0.14 - i * 0.13],
                [0, y - 0.1 - i * 0.13],
              ],
              6,
              cloth([0.95, 0.42, 0.3]),
            ),
          );
    }
  },
  candles(M, q, r) {
    const { w } = q;
    for (const y of [1.5, 1.95]) {
      M.box(-w / 2, w / 2, y, y + 0.025, -0.012, 0.012, OAK, "", "u");
      for (let u = -w / 2 + 0.08; u < w / 2; u += 0.085)
        if (r.is(0.9))
          M.turn(
            u,
            0,
            [
              [0, y - 0.33],
              [0.02, y - 0.31],
              [0.016, y - 0.03],
              [0, y],
            ],
            5,
            WAX,
          );
    }
    for (const s of [-1, 1]) M.box((s * w) / 2 - 0.025, (s * w) / 2 + 0.025, 0, 2.05, -0.025, 0.025, OAK);
    M.turn(
      0,
      0.02,
      [
        [0.24, 0],
        [0.3, 0.3],
        [0.3, 0.5],
        [0.27, 0.5],
        [0.26, 0.42],
        [0, 0.42],
      ],
      10,
      IRON,
    );
  },
  tools(M, q, r) {
    const { w, o } = q;
    M.box(-w / 2, w / 2, 1.05, 1.9, -o / 2, -o / 2 + 0.03, DARK, "b", "u");
    for (let u = -w / 2 + 0.14; u < w / 2 - 0.05; u += r.in(0.16, 0.26)) {
      const l = r.in(0.3, 0.6),
        y = 1.82,
        z = -o / 2 + 0.05;
      M.box(u - 0.014, u + 0.014, y - l, y, z, z + 0.025, OAK);
      r.is(0.5)
        ? M.box(u - 0.075, u + 0.075, y - l - 0.05, y - l + 0.03, z - 0.01, z + 0.04, IRON)
        : M.box(u - 0.05, u + 0.05, y - l - 0.14, y - l, z, z + 0.012, IRON);
    }
  },
  desk(M, q, r) {
    const { w, o } = q;
    legs(M, w, o, 0.72);
    top(M, w, o, 0.76);
    M.box(-w / 2 + 0.05, w / 2 - 0.05, 0.6, 0.7, -o / 2 + 0.05, o / 2 - 0.05, OAK, "td");
    goods(M, r, q.what ?? "books", -w / 2 + 0.08, w / 2 - 0.45, 0.76, -0.12, 0.22);
    candle(M, w / 2 - 0.15, 0.76, -0.15);
    M.box(w / 2 - 0.5, w / 2 - 0.2, 0.76, 0.768, -0.02, 0.2, cloth([1.6, 1.5, 1.25]), "d");
  },
  stall(M, q, r) {
    const { w, o } = q;
    for (const s of [-1, 1]) {
      for (const y of [0.35, 0.72, 1.08]) M.box((s * w) / 2 - 0.02, (s * w) / 2 + 0.02, y, y + 0.16, -o / 2, o / 2, OAK, "", "v");
      for (const v of [-o / 2 + 0.06, o / 2 - 0.06]) M.box((s * w) / 2 - 0.05, (s * w) / 2 + 0.05, 0, 1.4, v - 0.05, v + 0.05, DARK, "d");
    }
    M.box(-w / 2 + 0.05, w / 2 - 0.05, 0.5, 0.56, -o / 2, -o / 2 + 0.4, OAK, "", "u");
    M.box(-w / 2 + 0.05, w / 2 - 0.05, 0.56, 0.8, -o / 2 + 0.36, -o / 2 + 0.4, OAK, "", "u");
    M.turn(
      0,
      -0.2,
      [
        [0.62, 0],
        [0.5, 0.16],
        [0.2, 0.26],
        [0, 0.28],
      ],
      9,
      mat(L.straw, [1.25, 1.15, 0.85]),
    );
  },
  hay(M) {
    const s = mat(L.straw, [1.3, 1.2, 0.85]);
    M.turn(
      -0.1,
      -0.05,
      [
        [0.62, 0],
        [0.6, 0.35],
        [0.42, 0.72],
        [0, 0.95],
      ],
      10,
      s,
    );
    M.turn(
      0.45,
      0.15,
      [
        [0.32, 0],
        [0.26, 0.25],
        [0, 0.42],
      ],
      8,
      s,
    );
    M.box(0.66, 0.69, 0, 1.5, 0.28, 0.31, OAK);
  },
  wheel(M, q, r) {
    legs(M, 0.7, 0.7, 0.5);
    M.turn(
      0,
      0,
      [
        [0.33, 0.08],
        [0.35, 0.12],
        [0.33, 0.16],
        [0, 0.16],
      ],
      12,
      OAK,
    );
    M.turn(
      0,
      0,
      [
        [0.03, 0.16],
        [0.03, 0.66],
      ],
      6,
      IRON,
    );
    M.turn(
      0,
      0,
      [
        [0.2, 0.66],
        [0.2, 0.7],
        [0, 0.7],
      ],
      12,
      OAK,
    );
    M.turn(
      0,
      0,
      [
        [0.06, 0.7],
        [0.11, 0.78],
        [0.1, 0.88],
        [0.05, 0.94],
        [0.07, 0.98],
        [0.05, 0.96],
      ],
      10,
      CLAY,
    );
  },
  dummy(M, q, r) {
    const c = cloth(r.pick(COLORS).map((x) => x * 1.4));
    M.turn(
      0,
      0,
      [
        [0.2, 0],
        [0.18, 0.03],
        [0.025, 0.05],
        [0.022, 0.8],
      ],
      8,
      DARK,
    );
    M.turn(
      0,
      0,
      [
        [0.34, 0.42],
        [0.25, 0.7],
        [0.15, 0.98],
        [0.19, 1.2],
        [0.2, 1.32],
        [0.07, 1.42],
        [0.05, 1.5],
        [0, 1.52],
      ],
      12,
      c,
    );
  },
  wash(M, q, r) {
    legs(M, 0.56, 0.38, 0.74, 0.05);
    top(M, 0.6, 0.42, 0.78);
    M.turn(
      -0.05,
      0,
      [
        [0.1, 0.78],
        [0.19, 0.86],
        [0.18, 0.87],
        [0.08, 0.81],
        [0, 0.81],
      ],
      10,
      cloth([1.5, 1.5, 1.45]),
    );
    jar(M, r, 0.2, 0.78, -0.05, 1.4, cloth([1.45, 1.45, 1.4]));
  },
  clocks(M, q, r) {
    for (let u = -q.w / 2 + 0.18; u < q.w / 2 - 0.1; u += r.in(0.32, 0.42)) clock(M, r, u, r.in(1.15, 1.5), 0, r.in(0.8, 1.25));
  },
  rug(M, q, r) {
    const { w, o } = q,
      c = r.pick(COLORS),
      a = cloth(c.map((x) => x * 1.2)),
      b = cloth(c.map((x, i) => x * 0.5 + [0.6, 0.5, 0.3][i]));
    M.box(-w / 2, w / 2, 0, 0.012, -o / 2, o / 2, b, "d");
    M.box(-w / 2 + 0.12, w / 2 - 0.12, 0.012, 0.016, -o / 2 + 0.12, o / 2 - 0.12, a, "d");
    M.box(-w * 0.2, w * 0.2, 0.016, 0.019, -o * 0.2, o * 0.2, b, "d");
  },
};
function lying(M, u, v, y, R, l = 0.78) {
  // a cask on its side, seen from the front
  const n = 10,
    w = mat(L.wood, [1.55, 1.25, 0.98]),
    ring = [
      [-l / 2, R * 0.82],
      [-l * 0.17, R],
      [l * 0.17, R],
      [l / 2, R * 0.82],
    ];
  for (let i = 1; i < 4; i++)
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.2832,
        b = ((k + 1) / n) * 6.2832,
        p = (q, t) => [u + Math.sin(t) * q[1], y + Math.cos(t) * q[1], v + q[0]];
      M.quad(p(ring[i], a), p(ring[i - 1], a), p(ring[i - 1], b), p(ring[i], b), i === 2 ? w : mat(L.wood, [1.4, 1.12, 0.88]));
    }
  for (let k = 0; k < n; k++) {
    const a = (k / n) * 6.2832,
      b = ((k + 1) / n) * 6.2832;
    M.tri(
      [u, y, v + l / 2 - 0.03],
      [u + Math.sin(b) * R * 0.8, y + Math.cos(b) * R * 0.8, v + l / 2 - 0.03],
      [u + Math.sin(a) * R * 0.8, y + Math.cos(a) * R * 0.8, v + l / 2 - 0.03],
      PALE,
    );
  }
  M.box(u - 0.02, u + 0.02, y - R * 0.55, y - R * 0.5, v + l / 2 - 0.03, v + l / 2 + 0.09, IRON);
}

// The tiles of the floor of a hall. See the floor number in HALLS
export const TILES = [
  null,
  [
    [1.05, 1, 0.9],
    [0.52, 0.48, 0.44],
  ],
  [
    [1.12, 1.08, 1],
    [0.42, 0.5, 0.56],
  ],
  [
    [1, 0.92, 0.78],
    [0.6, 0.42, 0.32],
  ],
  [
    [1.05, 1.1, 1.05],
    [0.4, 0.66, 0.64],
  ],
  [
    [1.3, 1.1, 0.9],
    [1.3, 1.1, 0.9],
  ],
].map((l, i) => l?.map((c) => mat(i === 5 ? L.wood : L.plaster, c, i === 5 ? { big: 0.55 } : {})));
