// Shapes. Turns the plans of rules.mjs into triangles: a simple house for the distance, a full house for the street in front of you.
// No drawing library here, so that Node can build, count and time everything.
import { dice, dyed, MEAN, mix, sides, WALL } from "./rules.mjs";
export { MEAN };

export const L = {
  plaster: 0,
  stone: 1,
  tiles: 2,
  wood: 3,
  cobbles: 4,
  brick: 5,
  slate: 6,
  straw: 7,
  grass: 8,
  earth: 9,
  window: 10,
  door: 11,
  bills: 12,
  leaves: 13,
  cloth: 14,
  field: 15,
};
const SIZE = [2.6, 2, 1.7, 1.15, 2, 1.5, 2.3, 2.4, 3, 3, 1, 1, 1, 1, 1.4, 6]; // metres covered by one picture
export const OWN = { roofs: 1, walls: 2, house: 3, meadow: 4 }; // colors that come from the painting. The page corrects each of the four until city and painting look the same (tune.mjs)
const M_ = (l, c = [1, 1, 1], more) => ({ l, c, g: 0, s: 0, o: 0, ...more }),
  WOOD = M_(L.wood, [0.98, 0.92, 0.88]),
  PALE = M_(L.wood, [1.7, 1.5, 1.3]),
  IRON = M_(L.wood, [0.34, 0.34, 0.38]),
  STONE = M_(L.stone, [0.98, 0.96, 0.94]);
export { M_ as mat, WOOD, PALE, IRON, STONE, SIZE };
export const undyed = (byte) => 27 * (byte / 255) ** 3; // a color is up to 27 times its picture: snow on dark tiles needs 16. Dark colors have finer steps. The same number is in glsl.mjs

export function mesher(cap = 60000) {
  let P = new Float32Array(cap * 3),
    N = new Int8Array(cap * 4),
    T = new Float32Array(cap * 2),
    C = new Uint8Array(cap * 4),
    K = new Uint8Array(cap * 4),
    X = new Uint32Array(cap * 2),
    Y = new Uint32Array(4096),
    n = 0,
    m = 0,
    q_ = 0,
    high = -1e9,
    fx = 0,
    fy = 0,
    fz = 0,
    ca = 1,
    sa = 0,
    lu = 0,
    lv = 0,
    ti = 0,
    since = 0;
  const more = (a, k) => {
      const b = new a.constructor(a.length * k);
      b.set(a);
      return b;
    },
    byte = (v) => (v < 0 ? 0 : v > 1 ? 255 : v * 255),
    dye = (v) => byte(Math.cbrt(v) / 3);
  const frame = (x, y, z, a = 0, leanU = 0, leanV = 0, tilt = 0) => {
    fx = x;
    fy = y;
    fz = z;
    ca = Math.cos(a);
    sa = Math.sin(a);
    lu = leanU;
    lv = leanV;
    ti = tilt;
  };
  const world = (u, y, v) => {
    const h = y > 0 ? y : 0,
      a = u + lu * h,
      b = v + lv * h;
    return [fx + sa * a + ca * b, fy + y + ti * u * (h > 3 ? 1 : h / 3), fz - ca * a + sa * b];
  }; // u: to the right when you look at the front. v: out of the front
  function vert(p, nu, ny, nv, s, t, mat, ao) {
    if (n === cap) {
      P = more(P, 2);
      N = more(N, 2);
      T = more(T, 2);
      C = more(C, 2);
      K = more(K, 2);
      X = more(X, 2);
      cap *= 2;
    }
    const h = p[1] > 0 ? p[1] : 0,
      a = p[0] + lu * h,
      b = p[2] + lv * h,
      i = n * 3,
      j = n * 4;
    P[i] = fx + sa * a + ca * b;
    P[i + 1] = fy + p[1] + ti * p[0] * (h > 3 ? 1 : h / 3);
    P[i + 2] = fz - ca * a + sa * b;
    if (P[i + 1] > high) high = P[i + 1];
    N[j] = (sa * nu + ca * nv) * 127;
    N[j + 1] = ny * 127;
    N[j + 2] = (-ca * nu + sa * nv) * 127;
    N[j + 3] = 0;
    T[n * 2] = s;
    T[n * 2 + 1] = t;
    const c = mat.c;
    C[j] = dye(c[0]);
    C[j + 1] = dye(c[1]);
    C[j + 2] = dye(c[2]);
    C[j + 3] = byte(ao);
    K[j] = mat.l + (mat.leaf ? 16 : 0);
    K[j + 1] = byte(mat.g);
    K[j + 2] = byte(mat.s);
    K[j + 3] = mat.o;
    return n++;
  }
  const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  function index(a, b, c) {
    if (K[a * 4] === L.leaves) {
      if (q_ + 3 > Y.length) Y = more(Y, 2);
      Y[q_++] = a;
      Y[q_++] = b;
      Y[q_++] = c;
      return;
    }
    if (m + 3 > X.length) X = more(X, 2);
    X[m++] = a;
    X[m++] = b;
    X[m++] = c;
  }
  // four corners against the clock, seen from outside. uv: eight numbers, or nothing for metres. ao: one light value or four
  function quad(a, b, c, d, mat, uv, ao = 1, normal) {
    let nu, ny, nv;
    if (normal) [nu, ny, nv] = normal;
    else {
      const x = b[0] - a[0],
        y = b[1] - a[1],
        z = b[2] - a[2],
        X_ = d[0] - a[0],
        Y_ = d[1] - a[1],
        Z_ = d[2] - a[2];
      nu = y * Z_ - z * Y_;
      ny = z * X_ - x * Z_;
      nv = x * Y_ - y * X_;
      const l = Math.hypot(nu, ny, nv) || 1;
      nu /= l;
      ny /= l;
      nv /= l;
    }
    if (!uv) {
      const k = SIZE[mat.l],
        s = len(a, b) / k,
        t = len(a, d) / k,
        o = (a[0] * 0.37 + a[1] * 0.61 + a[2] * 0.83) % 1;
      uv = [o, o, o + s, o, o + s, o + t, o, o + t];
    }
    const q = typeof ao === "number";
    const i = vert(a, nu, ny, nv, uv[0], uv[1], mat, q ? ao : ao[0]);
    vert(b, nu, ny, nv, uv[2], uv[3], mat, q ? ao : ao[1]);
    vert(c, nu, ny, nv, uv[4], uv[5], mat, q ? ao : ao[2]);
    vert(d, nu, ny, nv, uv[6], uv[7], mat, q ? ao : ao[3]);
    index(i, i + 1, i + 2);
    index(i, i + 2, i + 3);
  }
  function tri(a, b, c, mat, uv, ao = 1) {
    const x = b[0] - a[0],
      y = b[1] - a[1],
      z = b[2] - a[2],
      X_ = c[0] - a[0],
      Y_ = c[1] - a[1],
      Z_ = c[2] - a[2];
    let nu = y * Z_ - z * Y_,
      ny = z * X_ - x * Z_,
      nv = x * Y_ - y * X_;
    const l = Math.hypot(nu, ny, nv) || 1,
      k = SIZE[mat.l];
    nu /= l;
    ny /= l;
    nv /= l;
    uv ??= [0, 0, len(a, b) / k, 0, len(a, b) / k / 2, len(a, c) / k];
    const i = vert(a, nu, ny, nv, uv[0], uv[1], mat, ao);
    vert(b, nu, ny, nv, uv[2], uv[3], mat, ao);
    vert(c, nu, ny, nv, uv[4], uv[5], mat, ao);
    index(i, i + 1, i + 2);
  }
  // a box between two corners. skip: faces that nobody sees (f front, b back, l left, r right, t top, d down). grain: the axis along which wood runs
  function box(u0, u1, y0, y1, v0, v1, mat, skip = "", grain = "y", ao = 1) {
    const k = SIZE[mat.l],
      o = (((u0 * 3.1 + y0 * 1.7 + v0 * 2.3) % 1) + 1) % 1,
      U = (u1 - u0) / k,
      Y = (y1 - y0) / k,
      V = (v1 - v0) / k,
      uv = (s, t, turn) => (turn ? [o, o, o, o + s, o + t, o + s, o + t, o] : [o, o, o + s, o, o + s, o + t, o, o + t]),
      a0 = typeof ao === "number" ? ao : ao[0],
      a1 = typeof ao === "number" ? ao : ao[1],
      up = [a0, a0, a1, a1];
    if (!skip.includes("f")) quad([u0, y0, v1], [u1, y0, v1], [u1, y1, v1], [u0, y1, v1], mat, uv(U, Y, grain === "u"), up);
    if (!skip.includes("b")) quad([u1, y0, v0], [u0, y0, v0], [u0, y1, v0], [u1, y1, v0], mat, uv(U, Y, grain === "u"), up);
    if (!skip.includes("r")) quad([u1, y0, v1], [u1, y0, v0], [u1, y1, v0], [u1, y1, v1], mat, uv(V, Y, grain === "v"), up);
    if (!skip.includes("l")) quad([u0, y0, v0], [u0, y0, v1], [u0, y1, v1], [u0, y1, v0], mat, uv(V, Y, grain === "v"), up);
    if (!skip.includes("t")) quad([u0, y1, v1], [u1, y1, v1], [u1, y1, v0], [u0, y1, v0], mat, uv(U, V, grain === "u"), a1);
    if (!skip.includes("d")) quad([u0, y0, v0], [u1, y0, v0], [u1, y0, v1], [u0, y0, v1], mat, uv(U, V, grain === "u"), a0 * 0.7);
  }
  // turned things: towers, barrels, domes, pots. line: [radius, height] from bottom to top
  function turn(cu, cv, line, seg, mat, ao = 1, from = 0, to = Math.PI * 2, flat = false) {
    const k = SIZE[mat.l],
      R = Math.max(...line.map((p) => p[0])),
      rep = Math.max(1, Math.round(((to - from) * R) / k));
    let t = 0;
    for (let i = 1; i < line.length; i++) {
      const [r0, y0] = line[i - 1],
        [r1, y1] = line[i],
        l = Math.hypot(r1 - r0, y1 - y0) || 1e-6,
        ny = (r0 - r1) / l,
        nr = (y1 - y0) / l;
      for (let j = 0; j < seg; j++) {
        const a = from + ((to - from) * j) / seg,
          b = from + ((to - from) * (j + 1)) / seg,
          c0 = Math.sin(a),
          s0 = Math.cos(a),
          c1 = Math.sin(b),
          s1 = Math.cos(b),
          p = [
            [cu + c0 * r0, y0, cv + s0 * r0],
            [cu + c1 * r0, y0, cv + s1 * r0],
            [cu + c1 * r1, y1, cv + s1 * r1],
            [cu + c0 * r1, y1, cv + s0 * r1],
          ],
          u0 = (j / seg) * rep,
          u1 = ((j + 1) / seg) * rep,
          w = l / k,
          shade = typeof ao === "function" ? [ao(y0), ao(y0), ao(y1), ao(y1)] : ao;
        if (flat) quad(...p, mat, [u0, t, u1, t, u1, t + w, u0, t + w], shade);
        else {
          const q = typeof shade === "number",
            at = [
              [c0, s0, u0, t],
              [c1, s1, u1, t],
              [c1, s1, u1, t + w],
              [c0, s0, u0, t + w],
            ],
            f = n;
          at.forEach(([c, s, x, y], e) => vert(p[e], c * nr, ny, s * nr, x, y, mat, q ? shade : shade[e]));
          index(f, f + 1, f + 2);
          index(f, f + 2, f + 3);
        }
      }
      t += l / k;
    }
  }
  // a card of leaves that lights like a round bush around (cu, cy, cv)
  function leaves(u, y, v, size, r, c, centre, mat) {
    const a = r() * 6.28,
      b = r.in(-0.7, 0.7),
      w = size / 2,
      dx = Math.cos(a) * w,
      dz = Math.sin(a) * w,
      tx = -Math.sin(a) * Math.sin(b) * w,
      ty = Math.cos(b) * w,
      tz = Math.cos(a) * Math.sin(b) * w,
      l = Math.hypot(u - centre[0], y - centre[1], v - centre[2]) || 1,
      nn = [(u - centre[0]) / l, Math.max(-0.3, (y - centre[1]) / l) * 0.8 + 0.2, (v - centre[2]) / l],
      p = [
        [u - dx - tx, y - ty, v - dz - tz],
        [u + dx - tx, y - ty, v + dz - tz],
        [u + dx + tx, y + ty, v + dz + tz],
        [u - dx + tx, y + ty, v - dz + tz],
      ],
      q = mat ?? M_(L.leaves, c, { s: 0.5 });
    quad(p[0], p[1], p[2], p[3], q, [0, 0, 1, 0, 1, 1, 0, 1], 0.9, nn);
    quad(p[1], p[0], p[3], p[2], q, [1, 0, 0, 0, 0, 1, 1, 1], 0.9, nn);
  }
  const marks = []; // places that a drawing reports: doors, and the bodies that can hold a hall
  return {
    frame,
    world,
    quad,
    tri,
    box,
    turn,
    leaves,
    marks,
    mark: (kind, u, y, v, more) => {
      const [x, b, z] = world(u, y, v),
        o = world(0, y, 0);
      marks.push({ kind, x, y: b, z, a: Math.atan2(sa, ca), mid: { x: o[0], z: o[2], a: Math.atan2(sa, ca) }, ...more });
    },
    get count() {
      return n;
    },
    peak() {
      const y = high;
      high = -1e9;
      since = m;
      return y;
    }, // the highest point since the last call
    drawn: () => [(i, k) => P[i * 3 + k], X.subarray(since, m)], // and its triangles, as spread() in landing.mjs wants them
    get faces() {
      return (m + q_) / 3;
    },
    take(ox = 0, oz = 0) {
      // everything so far, measured from (ox, oz). The first "solid" numbers of X are walls and things, the rest are leaves
      const at = P.slice(0, n * 3),
        all = new (n < 65536 ? Uint16Array : Uint32Array)(m + q_);
      for (let i = 0; i < at.length; i += 3) {
        at[i] -= ox;
        at[i + 2] -= oz;
      }
      all.set(X.subarray(0, m));
      all.set(Y.subarray(0, q_), m);
      const out = { P: at, N: N.slice(0, n * 4), T: T.slice(0, n * 2), C: C.slice(0, n * 4), K: K.slice(0, n * 4), X: all, solid: m };
      n = m = q_ = 0;
      return out;
    },
  };
}

// ---- things in the street. Each one stands at (u, v) of the current frame
export const barrel = (M, u, v, y = 0, s = 1, c = [1.5, 1.2, 0.95]) => {
  const r = 0.33 * s,
    h = 0.86 * s,
    w = M_(L.wood, c);
  M.turn(
    u,
    v,
    [
      [r * 0.82, y],
      [r, y + h * 0.3],
      [r, y + h * 0.7],
      [r * 0.82, y + h],
    ],
    10,
    w,
    (t) => 0.55 + 0.45 * Math.min(1, (t - y) / h),
  );
  for (const t of [0.12, 0.34, 0.66, 0.88]) {
    const q = r * (1.03 - Math.abs(t - 0.5) * 0.36 * Math.abs(t - 0.5) * 2.2);
    M.turn(
      u,
      v,
      [
        [q, y + h * t - 0.025],
        [q, y + h * t + 0.025],
      ],
      10,
      IRON,
    );
  }
  M.turn(
    u,
    v,
    [
      [r * 0.8, y + h - 0.02],
      [0, y + h - 0.02],
    ],
    10,
    w,
    0.8,
  );
};
export const crate = (M, u, v, y, s, c = [1.6, 1.35, 1.1]) => {
  const w = M_(L.wood, c),
    t = s * 0.08;
  M.box(u - s / 2, u + s / 2, y, y + s * 0.8, v - s / 2, v + s / 2, w, "d", "u", [0.6, 1]);
  for (const a of [-1, 1])
    for (const b of [-1, 1])
      M.box(
        u + (a * s) / 2 - t,
        u + (a * s) / 2 + t,
        y,
        y + s * 0.8 + 0.01,
        v + (b * s) / 2 - t,
        v + (b * s) / 2 + t,
        PALE,
        "d",
        "y",
        [0.6, 1],
      );
};
export const sack = (M, u, v, y, r, c = [0.86, 0.74, 0.56]) => {
  const s = r.in(0.8, 1.15),
    w = M_(
      L.cloth,
      c.map((x) => x * r.in(0.85, 1.1)),
    );
  M.turn(
    u,
    v,
    [
      [0.2 * s, y],
      [0.29 * s, y + 0.14 * s],
      [0.27 * s, y + 0.38 * s],
      [0.1 * s, y + 0.56 * s],
      [0.13 * s, y + 0.64 * s],
      [0, y + 0.62 * s],
    ],
    7,
    w,
    (t) => 0.55 + 0.7 * Math.min(0.6, t - y),
  );
};
// what a dry land keeps its water, oil and grain in
export const jar = (M, u, v, y, r) => {
  const s = r.in(0.75, 1.2),
    wide = r.in(0.85, 1.15),
    c = r.in(0.85, 1.1),
    line = [
      [0.13, 0],
      [0.25, 0.18],
      [0.3, 0.42],
      [0.23, 0.63],
      [0.11, 0.74],
      [0.11, 0.8],
      [0.16, 0.86],
      [0.1, 0.8],
      [0, 0.7],
    ];
  M.turn(
    u,
    v,
    line.map(([w, h]) => [w * wide * s, y + h * s]),
    10,
    M_(L.plaster, [0.95 * c, 0.5 * c, 0.32 * c]),
    (t) => 0.55 + 0.45 * Math.min(1, (t - y) / (0.5 * s)),
  );
};
/** A lantern with its middle at this point. It hangs on an iron arm from the wall behind it, or it stands and needs no arm. */
export const lamp = (M, u, y, v, s = 1, arm = true) => {
  if (arm) M.box(u - 0.015, u + 0.015, y + 0.22 * s, y + 0.26 * s, v - 0.42, v + 0.02, IRON, "");
  M.box(u - 0.08 * s, u + 0.08 * s, y - 0.16 * s, y + 0.12 * s, v - 0.08 * s, v + 0.08 * s, M_(L.window, [1.5, 1.3, 1], { g: 1 }));
  M.turn(
    u,
    v,
    [
      [0.14 * s, y + 0.12 * s],
      [0.02, y + 0.26 * s],
    ],
    6,
    IRON,
    1,
    0,
    6.2832,
    true,
  );
  M.box(u - 0.1 * s, u + 0.1 * s, y - 0.19 * s, y - 0.16 * s, v - 0.1 * s, v + 0.1 * s, IRON);
};
export const plant = (M, u, v, y, r, s = 1, c = [1, 1, 0.95]) => {
  const n = r.int(2, 4);
  for (let i = 0; i < n; i++)
    M.leaves(u + r.in(-0.2, 0.2) * s, y + r.in(0.12, 0.4) * s, v + r.in(-0.12, 0.12) * s, r.in(0.4, 0.75) * s, r, alone(c), [
      u,
      y - 0.3,
      v,
    ]);
};
export const LEAFY = { single: [1, 1, 1] }; // the painted color of the trees that stand alone against the one of the forest
const alone = (c) => c.map((v, i) => v * LEAFY.single[i]);
export const TREES = [
  [5.2, 2.5],
  [7.5, 1.15],
  [0.95, 1],
  [6.3, 3],
  [7.4, 2],
]; // how high and how wide from the middle: round, slim, a boulder, a palm, a fir
export function tree(M, x, y, z, s, kind = 0, full = 2, forest = false) {
  // kind: its number in TREES. full: 2 beside you, 1 along the street, 0 far away
  if (kind === 2) {
    const r = dice(x, z, 32),
      k = r.in(0.7, 1.1),
      m = M_(L.earth, [2.5 * k, 2.35 * k, 2.1 * k]);
    M.frame(x, y, z, r() * 6.28, r.in(-0.4, 0.4), r.in(-0.4, 0.4));
    M.turn(
      0,
      0,
      [
        [s * 0.9, -s * 0.9],
        [s, s * 0.1],
        [s * 0.66, s * 0.7],
        [0, s * 0.95],
      ],
      full ? 6 : 4,
      m,
      (t) => 0.5 + 0.5 * Math.min(1, Math.max(0, t / s + 0.3)),
      0,
      Math.PI * 2,
      true,
    );
    return;
  }
  if (kind === 3) {
    // a bare trunk that bends a little, and long feathers at its top
    const r = dice(x, z, 33),
      h = TREES[3][0] * s * r.in(0.85, 1.15),
      bend = r.in(0.2, 1.2) * s,
      n = [3, 4, 7][full],
      k = [1, 3, 6][full],
      bark = M_(L.wood, [1.55, 1.36, 1.14]),
      green = M_(
        L.grass,
        r.pick([
          [0.62, 0.78, 0.8],
          [0.72, 0.86, 0.76],
          [0.55, 0.72, 0.86],
        ]),
        { s: 0.5 },
      ),
      R = (t) => (0.19 - 0.07 * t + 0.12 * Math.max(0, 1 - t * 8)) * s,
      f = (t, w) => [bend * t * t + Math.sin(w) * R(t), t ? h * t : -0.3, Math.cos(w) * R(t)];
    M.frame(x, y, z, r() * 6.28);
    for (let i = 0; i < k; i++)
      for (let j = 0; j < n; j++) {
        const a = (j / n) * 6.2832,
          b = ((j + 1) / n) * 6.2832,
          c = (a + b) / 2;
        M.quad(f(i / k, a), f(i / k, b), f((i + 1) / k, b), f((i + 1) / k, a), bark, null, i ? 1 : [0.6, 0.6, 1, 1], [
          Math.sin(c),
          0,
          Math.cos(c),
        ]);
      }
    const many = [6, 8, 12][full],
      m = [2, 2, 9][full];
    for (let i = 0; i < many; i++) {
      const a = ((i + r.in(-0.3, 0.3)) / many) * 6.2832,
        l = TREES[3][1] * s * r.in(0.8, 1.1),
        up = r.in(0.2, 0.85),
        c = Math.cos(a),
        q = Math.sin(a),
        rib = (t) => [bend + q * l * t * (1 - 0.1 * t), h + l * (up * t - 0.95 * t * t), c * l * t * (1 - 0.1 * t)],
        w = (t) => 0.56 * s * Math.sin(Math.PI * Math.min(0.97, 0.1 + 0.87 * t)),
        edge = (t, e, on = t) => {
          const p = rib(on),
            v = w(t);
          return [p[0] + c * v * e, p[1] - 0.4 * v, p[2] - q * v * e];
        };
      for (const e of full ? [-1, 1] : [1])
        for (let j = 0; j < m; j++) {
          const t = full > 1 ? 0.08 + (0.92 * j) / m : j / m,
            o = full > 1 ? t + 0.72 / m : (j + 1) / m,
            p =
              full > 1
                ? [rib(t), rib(o), edge(t, e, Math.min(1, o + 0.13)), edge(t, e, Math.min(1, t + 0.13))]
                : full
                  ? [rib(t), rib(o), edge(o, e), edge(t, e)]
                  : [edge(t, -1), edge(o, -1), edge(o, 1), edge(t, 1)],
            up_ = [c * 0.35 * e, 0.9, -q * 0.35 * e];
          M.quad(...p, green, null, 0.92, up_);
          M.quad(p[1], p[0], p[3], p[2], green, null, 0.8, up_);
        }
    }
    return;
  }
  const r = dice(x, z, 31),
    fir = kind === 4,
    [h, w] = TREES[kind].map((v) => v * s),
    own = r.pick([[1, 1, 1], [1.12, 1.05, 0.8], [0.86, 0.98, 0.84], forest ? [1.05, 1.1, 1] : [1.2, 0.98, 0.62]]),
    c = forest ? own : alone(own);
  M.frame(x, y, z, r() * 6.28, r.in(-0.05, 0.05), r.in(-0.05, 0.05));
  M.turn(
    0,
    0,
    full
      ? [
          [(fir ? 0.2 : 0.3) * s, -0.3],
          [(fir ? 0.15 : 0.19) * s, 0.8 * s],
          [(fir ? 0.04 : 0.13) * s, h * (fir ? 0.9 : 0.62)],
        ]
      : [
          [0.22 * s, -0.3],
          [0.13 * s, h * 0.5],
        ],
    full > 1 ? 7 : 3,
    WOOD,
    (t) => 0.6 + 0.4 * Math.min(1, t),
  );
  for (let i = 0; i < 3 && !kind && full > 1; i++) {
    const a = r() * 6.28,
      e = r.in(0.7, 1.3) * s;
    M.quad(
      [-0.07 * s, h * 0.38, 0.05],
      [0.07 * s, h * 0.38, 0.05],
      [Math.cos(a) * e + 0.03, h * 0.66, Math.sin(a) * e],
      [Math.cos(a) * e - 0.03, h * 0.66, Math.sin(a) * e],
      WOOD,
    );
  }
  const n = [4, 11, kind ? 22 : 34][full],
    big = [2.5, 1.7, 1][full],
    mid = [0, h * (kind ? 0.56 : 0.78), 0];
  if (fir) {
    // skirts of branches, one above the other. In a forest people walk below them
    const tiers = [2, 3, 6][full],
      m = [5, 6, 9][full],
      low = Math.max(0.12 * h, forest ? 2.3 : 0),
      green = M_(L.leaves, c, { s: 0.4 });
    for (let i = 0; i < tiers; i++) {
      const y = low + ((h - low) * i) / tiers,
        top = i === tiers - 1 ? h * 1.06 : y + (1.75 * (h - low)) / tiers,
        R = w * (1 - i / tiers) + 0.1 * s,
        turn = r() * 6.28,
        rim = Array.from({ length: m }, (_, j, a = turn + (j / m) * 6.2832, q = R * r.in(0.82, 1.12)) => [
          Math.sin(a) * q,
          y - r.in(0, 0.12) * R,
          Math.cos(a) * q,
        ]),
        tip = ([x, , z]) => (i === tiers - 1 ? [0, top, 0] : [x * 0.22, top, z * 0.22]);
      for (let j = 0; j < m; j++) {
        const [p, q] = [rim[j], rim[(j + 1) % m]],
          k = full ? 2 : 1,
          uv = [0, 0, k, 0, k, 1.5 * k, 0, 1.5 * k],
          l = Math.hypot(p[0] + q[0], p[2] + q[2]) || 1,
          n = [((p[0] + q[0]) / l) * 0.85, 0.5, ((p[2] + q[2]) / l) * 0.85];
        M.quad(p, q, tip(q), tip(p), green, uv, [0.95, 0.95, 0.55, 0.55], n);
        if (full > 1) M.quad(q, p, tip(p), tip(q), green, uv, [0.5, 0.5, 0.35, 0.35], n);
      }
    }
    return;
  }
  for (let i = 0; i < n; i++) {
    const a = r() * 6.28,
      b = Math.acos(r.in(-0.75, 1)),
      q = r.in(0.55, 1);
    M.leaves(
      Math.cos(a) * Math.sin(b) * w * q,
      mid[1] + Math.cos(b) * h * (kind ? 0.42 : 0.34) * q,
      Math.sin(a) * Math.sin(b) * w * q,
      r.in(1.3, 2) * s * (kind ? 0.75 : 1) * big,
      r,
      c,
      mid,
    );
  }
}

// ---- the same house from far away: walls and a roof
const NAME = Object.fromEntries(Object.entries(L).map(([k, v]) => [v, k]));
const tileOf = (h, m = 1) => {
  const { roof } = h;
  return M_(roof.cover, roof.color ? dyed(NAME[roof.cover], roof.color, roof.tone) : [roof.tone, roof.tone * m, roof.tone * 0.95], {
    o: roof.color ? OWN.roofs : 0,
  });
};
const PAINTED = { stone: "stone", brick: "brick", planks: "boards" }; // what lies under the color of the painting
const skinOf = (h, w) => {
  const dark = h.look.dark,
    own = { o: OWN.house };
  if (h.paint && PAINTED[w]) return M_(WALL[w], dyed(PAINTED[w], h.paint, 0.97 + (h.seed % 7) / 100), own);
  return w === "timber" || w === "plaster"
    ? M_(L.plaster, h.tone, own)
    : w === "stone"
      ? M_(
          L.stone,
          h.tone.map((c) => c * 1.02),
          own,
        )
      : w === "brick"
        ? M_(
            L.brick,
            [0.84 * dark, 0.95 * dark, 0.96 * dark].map((c) => c * (0.86 + (h.seed % 9) / 32)),
          )
        : M_(
            L.wood,
            [1.75, 1.6, 1.42].map((c) => c * (0.72 + (h.seed % 7) / 14) * dark),
          );
};
// a flat roof: its floor lies behind a low wall
function terrace(M, h, wall) {
  const u = h.f / 2,
    a = h.d / 2 + h.out,
    b = -h.d / 2,
    y = h.top - 0.5,
    t = 0.24,
    H = h.top,
    { color, tone } = h.roof,
    floor = M_(L.plaster, color ? dyed("plaster", color, tone) : h.tone.map((c) => c * 0.9), { o: color ? OWN.roofs : OWN.house });
  M.quad([-u + t, y, a - t], [u - t, y, a - t], [u - t, y, b + t], [-u + t, y, b + t], floor);
  const outer = [
      [-u, a],
      [u, a],
      [u, b],
      [-u, b],
    ],
    inner = outer.map(([x, z]) => [x - Math.sign(x) * t, z === a ? a - t : b + t]);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4,
      at = ([x, z], h_) => [x, h_, z];
    M.quad(at(outer[i], H), at(outer[j], H), at(inner[j], H), at(inner[i], H), wall);
    M.quad(at(inner[j], y), at(inner[i], y), at(inner[i], H), at(inner[j], H), wall, null, [0.7, 0.7, 1, 1]);
  }
}
export function drawBlock(M, h) {
  const { f, d, roof } = h,
    H = h.top,
    R = roof.rise,
    e = 0.3,
    q0 = skinOf(h, h.upper),
    q = h.upper === "timber" ? { ...q0, c: q0.c.map((c) => c * 0.8) } : q0,
    tile = tileOf(h, 0.98),
    V = d / 2 + h.out,
    u = f / 2,
    low = h.low - h.ground - 0.7,
    ao = [0.55, 0.55, 0.9, 0.9];
  M.frame(h.x, h.ground, h.z, h.a, ...h.lean, h.tilt);
  M.quad([-u, low, V], [u, low, V], [u, H, V], [-u, H, V], q, null, ao);
  M.quad([u, low, -d / 2], [-u, low, -d / 2], [-u, H, -d / 2], [u, H, -d / 2], q, null, ao);
  M.quad([u, low, V], [u, low, -d / 2], [u, H, -d / 2], [u, H, V], q, null, ao);
  M.quad([-u, low, -d / 2], [-u, low, V], [-u, H, V], [-u, H, -d / 2], q, null, ao);
  if (!R) terrace(M, h, q);
  else if (roof.front) {
    const y = H - (e * R) / u;
    M.quad([u + e, y, V + e], [u + e, y, -d / 2], [0, H + R, -d / 2], [0, H + R, V + e], tile);
    M.quad([-u - e, y, -d / 2], [-u - e, y, V + e], [0, H + R, V + e], [0, H + R, -d / 2], tile);
    M.tri([-u, H, V], [u, H, V], [0, H + R, V], q);
    M.tri([u, H, -d / 2], [-u, H, -d / 2], [0, H + R, -d / 2], q);
  } else {
    const c = h.out / 2,
      y = H - (e * R) / ((V + d / 2) / 2);
    M.quad([-u, y, V + e], [u, y, V + e], [u, H + R, c], [-u, H + R, c], tile);
    M.quad([u, y, -d / 2 - e], [-u, y, -d / 2 - e], [-u, H + R, c], [u, H + R, c], tile);
    M.tri([u, H, V], [u, H, -d / 2], [u, H + R, c], q);
    M.tri([-u, H, -d / 2], [-u, H, V], [-u, H + R, c], q);
  }
}

// ---- one house. near: everything that you can touch. shut: sides that a neighbour covers [right, back, left]. room: free metres in front of the door
export function drawHouse(M, h, near, shut = [false, false, false], room = 9) {
  const { f, d, levels, roof, n } = h,
    r = dice(h.x, h.z, 7),
    H = h.top,
    out = { lamps: [], smoke: [], props: [] },
    dark = h.look.dark,
    wood =
      h.look.frame === "stone"
        ? M_(L.stone, [1.75, 1.72, 1.62])
        : M_(
            L.wood,
            [0.98, 0.9, 0.84].map((c) => c * (h.beams === 2 ? 1.35 : 1) * (dark < 1 ? 0.85 : 1)),
          );
  M.frame(h.x, h.ground, h.z, h.a, ...h.lean, h.tilt);
  const skin = (w) => skinOf(h, w),
    side = sides(h, shut);
  const size = (s, o) => (s === 0 ? [-f / 2, f / 2] : s === 2 ? [-f / 2, f / 2] : s === 1 ? [-(d / 2 + o), d / 2] : [-d / 2, d / 2 + o]),
    at = (s, o, a, y, e) =>
      s === 0 ? [a, y, d / 2 + o + e] : s === 1 ? [f / 2 + e, y, -a] : s === 2 ? [-a, y, -d / 2 - e] : [-f / 2 - e, y, a];
  const flat = (s, o, a, b, y0, y1, e, mat, uv, ao) =>
    M.quad(at(s, o, a, y0, e), at(s, o, b, y0, e), at(s, o, b, y1, e), at(s, o, a, y1, e), mat, uv, ao);
  // a beam on a wall, from one point to another
  function beam(s, o, a0, y0, a1, y1, w, thick = 0.05, mat = wood) {
    const l = Math.hypot(a1 - a0, y1 - y0) || 1,
      x = ((-(y1 - y0) / l) * w) / 2,
      y = (((a1 - a0) / l) * w) / 2,
      k = SIZE[mat.l],
      q = (((a0 * 1.9 + y0 * 2.7 + s) % 1) + 1) % 1,
      W = w / k,
      E = l / k,
      uv = [q, 0, q, E, q + W, E, q + W, 0],
      e = near ? thick : 0.022;
    const p = [
        [a0 - x, y0 - y],
        [a1 - x, y1 - y],
        [a1 + x, y1 + y],
        [a0 + x, y0 + y],
      ],
      t = p.map(([i, j]) => at(s, o, i, j, e));
    M.quad(t[0], t[1], t[2], t[3], mat, uv, 0.97);
    if (!near) return;
    const g = p.map(([i, j]) => at(s, o, i, j, -0.01));
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      M.quad(g[i], g[j], t[j], t[i], mat, i % 2 ? [q, 0, q + W, 0, q + W, 0.05, q, 0.05] : [q, 0, q, E, q + 0.05, E, q + 0.05, 0], 0.62);
    }
  }
  const lit = (s) => {
    const on = r.is(h.look.lit);
    return M_(L.window, on ? [1.12, 1.08, 1.02] : [0.36, 0.42, 0.5], { g: on ? r.in(0.55, 1) : 0 });
  };
  function grid(s, o, a, b, y0, y1, many) {
    // a window in a hot, dry land: a deep hole behind a grid of thin bars, and one beam above it. The front of a shop is open
    const on = r.is(h.look.lit),
      deep = M_(L.wood, [0.3, 0.26, 0.22], { g: on ? r.in(0.5, 0.9) : 0 });
    if (!near) return flat(s, o, a, b, y0, y1, 0.02, deep);
    const e = -0.24,
      m = skin(h.wall),
      side = (x, u, v) => M.quad(at(s, o, x, y0, u), at(s, o, x, y0, v), at(s, o, x, y1, v), at(s, o, x, y1, u), m, null, 0.5);
    flat(s, o, a, b, y0, y1, e, deep);
    side(a, 0, e);
    side(b, e, 0);
    M.quad(at(s, o, a, y0, 0), at(s, o, b, y0, 0), at(s, o, b, y0, e), at(s, o, a, y0, e), m, null, 0.8);
    M.quad(at(s, o, a, y1, e), at(s, o, b, y1, e), at(s, o, b, y1, 0), at(s, o, a, y1, 0), m, null, 0.4);
    beam(s, o, a - 0.16, y1 + 0.06, b + 0.16, y1 + 0.06, 0.15, 0.05);
    if (many > 1) return;
    const bar = h.shutters
        ? M_(
            L.wood,
            h.shutters.map((x) => x * 2.4),
          )
        : wood,
      n = Math.max(2, Math.round((b - a) / 0.15)),
      k = Math.max(2, Math.round((y1 - y0) / 0.15)),
      w = 0.02;
    for (let i = 1; i < n; i++) flat(s, o, mix(a, b, i / n) - w, mix(a, b, i / n) + w, y0, y1, -0.07, bar);
    for (let i = 1; i < k; i++) flat(s, o, a, b, mix(y0, y1, i / k) - w, mix(y0, y1, i / k) + w, -0.065, bar);
  }
  function pane(s, o, a, b, y0, y1, many = 1) {
    // glass, frame and sill
    if (h.look.glass === 0) return grid(s, o, a, b, y0, y1, many);
    const g = lit(s);
    if (!near) return flat(s, o, a - 0.05, b + 0.05, y0 - 0.05, y1 + 0.05, 0.03, g, [0, 0, many, 0, many, 1, 0, 1]);
    flat(s, o, a, b, y0, y1, -0.11, g, [0.02, 0.02, many - 0.02, 0.02, many - 0.02, 0.98, 0.02, 0.98], 0.9);
    const side = wood,
      e = -0.11;
    M.quad(at(s, o, a, y0, 0), at(s, o, a, y0, e), at(s, o, a, y1, e), at(s, o, a, y1, 0), side, null, 0.5);
    M.quad(at(s, o, b, y0, e), at(s, o, b, y0, 0), at(s, o, b, y1, 0), at(s, o, b, y1, e), side, null, 0.5);
    M.quad(at(s, o, a, y0, 0), at(s, o, b, y0, 0), at(s, o, b, y0, e), at(s, o, a, y0, e), side, null, 0.8);
    M.quad(at(s, o, a, y1, e), at(s, o, b, y1, e), at(s, o, b, y1, 0), at(s, o, a, y1, 0), side, null, 0.4);
    beam(s, o, a - 0.04, y0, a - 0.04, y1, 0.1, 0.06);
    beam(s, o, b + 0.04, y0, b + 0.04, y1, 0.1, 0.06);
    beam(s, o, a - 0.12, y1 + 0.05, b + 0.12, y1 + 0.05, 0.13, 0.09);
    beam(s, o, a - 0.14, y0 - 0.05, b + 0.14, y0 - 0.05, 0.11, 0.15);
    for (let i = 1; i < many; i++) {
      const x = mix(a, b, i / many);
      beam(s, o, x, y0, x, y1, 0.08, 0.03);
    }
    if (h.shutters && many === 1 && s === 0)
      for (const k of [-1, 1]) {
        const w = (b - a) * 0.46,
          c = (k < 0 ? a : b) + k * (w / 2 + 0.1),
          t = M_(
            L.wood,
            h.shutters.map((x) => x * 2.4),
          );
        beam(s, o, c, y0 - 0.02, c, y1 + 0.02, w, 0.055, t);
        for (const y of [0.2, 0.8]) beam(s, o, c - w * 0.44, mix(y0, y1, y), c + w * 0.44, mix(y0, y1, y), 0.07, 0.075, t);
      }
  }
  function wall(s, i, holes) {
    // one storey on one side: the wall around its openings, then what is in them
    const l = levels[i],
      [a, b] = size(s, l.out),
      m = skin(l.wall),
      k = SIZE[m.l],
      o0 = (h.seed % 97) / 97 + s * 0.37,
      o1 = (h.seed % 89) / 89,
      under = levels[i + 1]?.out > l.out && s === 0 ? 0.62 : i === levels.length - 1 ? 0.8 : 1,
      sh = (y) => (i ? 0.96 : 0.58) + (under - (i ? 0.96 : 0.58)) * ((y - l.y0) / (l.y1 - l.y0)),
      part = (x0, x1, y0, y1) =>
        x1 > x0 + 0.001 &&
        y1 > y0 + 0.001 &&
        flat(
          s,
          l.out,
          x0,
          x1,
          y0,
          y1,
          0,
          m,
          [o0 + x0 / k, o1 + y0 / k, o0 + x1 / k, o1 + y0 / k, o0 + x1 / k, o1 + y1 / k, o0 + x0 / k, o1 + y1 / k],
          [sh(y0), sh(y0), sh(y1), sh(y1)],
        );
    if (!near) part(a, b, l.y0, l.y1);
    else {
      let x = a;
      for (const q of holes) {
        const q0 = q.m - q.w / 2,
          q1 = q.m + q.w / 2;
        part(x, q0, l.y0, l.y1);
        part(q0, q1, l.y0, l.y0 + q.y0);
        part(q0, q1, l.y0 + q.y1, l.y1);
        x = q1;
      }
      part(x, b, l.y0, l.y1);
    }
    for (const q of holes) {
      const q0 = q.m - q.w / 2,
        q1 = q.m + q.w / 2,
        y0 = l.y0 + q.y0,
        y1 = l.y0 + q.y1;
      if (q.kind === "window") pane(s, l.out, q0, q1, y0, y1);
      else if (q.kind === "shop") pane(s, l.out, q0, q1, y0, y1, Math.max(1, Math.round(q.w / 0.95)));
      else doorway(l, q0, q1, y0, y1);
    }
    if (l.wall === "timber") timber(s, l, a, b, holes, i);
  }
  function doorway(l, a, b, y0, y1) {
    const t = r.in(0.8, 1.5),
      m = M_(
        L.door,
        r.is(0.3)
          ? r.pick([
              [1.2, 1.7, 1.3],
              [2, 1.1, 0.9],
              [1.1, 1.4, 1.9],
            ])
          : [t * 1.1, t, t * 0.95],
      ),
      e = near ? -0.13 : 0.03,
      flip = r.is(0.5);
    h.leaf = { m, flip };
    flat(0, l.out, a, b, y0, y1, e, m, flip ? [0, 0, 1, 0, 1, 1, 0, 1] : [1, 0, 0, 0, 0, 1, 1, 1], [0.7, 0.7, 1, 1]);
    const hood = r.is(0.2);
    if (!near) return beam(0, l.out, a - 0.1, y1 + 0.06, b + 0.1, y1 + 0.06, 0.16);
    M.quad(at(0, 0, a, y0, 0), at(0, 0, a, y0, e), at(0, 0, a, y1, e), at(0, 0, a, y1, 0), wood, null, 0.5);
    M.quad(at(0, 0, b, y0, e), at(0, 0, b, y0, 0), at(0, 0, b, y1, 0), at(0, 0, b, y1, e), wood, null, 0.5);
    M.quad(at(0, 0, a, y1, e), at(0, 0, b, y1, e), at(0, 0, b, y1, 0), at(0, 0, a, y1, 0), wood, null, 0.4);
    beam(0, 0, a - 0.07, y0 - 0.1, a - 0.07, y1, 0.15, 0.07);
    beam(0, 0, b + 0.07, y0 - 0.1, b + 0.07, y1, 0.15, 0.07);
    beam(0, 0, a - 0.18, y1 + 0.08, b + 0.18, y1 + 0.08, 0.18, 0.1);
    M.box(a - 0.2, b + 0.2, -0.5, y0 + 0.01, d / 2 - 0.14, d / 2 + 0.34, STONE, "bd", "u", [0.6, 1]);
    if (!h.shop && hood && levels[0].y1 > y1 + 0.45) {
      const y = y1 + 0.42,
        v = d / 2,
        w = 0.85,
        c = M_(roof.cover, [0.95, 0.95, 0.95]);
      M.quad([a - 0.3, y - 0.32, v + w], [b + 0.3, y - 0.32, v + w], [b + 0.3, y + 0.1, v], [a - 0.3, y + 0.1, v], c);
      M.quad([a - 0.3, y + 0.02, v], [b + 0.3, y + 0.02, v], [b + 0.3, y - 0.38, v + w], [a - 0.3, y - 0.38, v + w], WOOD, null, 0.5);
      for (const u of [a - 0.2, b + 0.2])
        M.quad(
          [u - 0.04, y - 0.8, v + 0.02],
          [u + 0.04, y - 0.8, v + 0.02],
          [u + 0.04, y - 0.36, v + w - 0.1],
          [u - 0.04, y - 0.36, v + w - 0.1],
          wood,
        );
    }
    if (h.lamp) {
      const u = a - 0.34 > -f / 2 + 0.15 ? a - 0.34 : b + 0.34;
      lamp(M, u, y1 - 0.12, d / 2 + 0.42);
      out.lamps.push(M.world(u, y1 - 0.12, d / 2 + 0.5));
    }
  }
  function timber(s, l, a, b, holes, i) {
    const o = l.out,
      y0 = l.y0,
      y1 = l.y1,
      w = 0.17,
      count = s === 0 ? n : Math.max(2, Math.round((b - a) / 1.75)),
      step = (b - a) / count,
      blocked = (x, y, e = 0.08) =>
        holes.some((q) => x > q.m - q.w / 2 - e && x < q.m + q.w / 2 + e && y > y0 + q.y0 - e && y < y0 + q.y1 + e),
      rail = y0 + 0.74;
    if (s && shut[s - 1] && !near) return;
    if (i || h.wall !== "timber") beam(s, o, a, y0 + 0.1, b, y0 + 0.1, 0.2, 0.075);
    beam(s, o, a, y1 - 0.08, b, y1 - 0.08, 0.16, 0.055);
    beam(s, o, a + 0.09, y0, a + 0.09, y1, 0.19, 0.065);
    beam(s, o, b - 0.09, y0, b - 0.09, y1, 0.19, 0.065);
    if (s && !near) return;
    for (let k = 1; k < count; k++) {
      const x = a + step * k;
      if (!blocked(x, y0 + 1.4) && !blocked(x, y0 + 0.3)) beam(s, o, x, y0 + 0.18, x, y1 - 0.15, w * 0.88);
    }
    for (let k = 0; k < count; k++) {
      const x0 = a + step * k + 0.08,
        x1 = a + step * (k + 1) - 0.08,
        x = (x0 + x1) / 2,
        free = !blocked(x, y0 + 0.4);
      if (free && !blocked(x, rail)) beam(s, o, x0, rail, x1, rail, 0.13, 0.045);
      if (!free) continue;
      const end = k === 0 || k === count - 1,
        low = y0 + 0.2,
        up = rail - 0.06;
      if (h.beams === 1 && i) {
        beam(s, o, x0, low, x1, up, 0.1, 0.035);
        beam(s, o, x0, up, x1, low, 0.1, 0.038);
      } else if (h.beams === 0 && end) beam(s, o, k ? x1 : x0, up, k ? x0 : x1, low, 0.12, 0.04);
      else if (h.beams === 2 && end && !blocked(x, y0 + 1.5)) beam(s, o, k ? x0 : x1, low, k ? x1 : x0, y1 - 0.2, 0.14, 0.045);
      else if (h.beams === 3) beam(s, o, x, low, x, up, 0.1, 0.04);
    }
  }
  const low = h.low - h.ground - 0.7,
    foot = h.wall === "timber" ? 0.42 + (h.seed % 5) * 0.1 : h.wall === "planks" ? 0.3 : 0.24; // stone foot down into the ground
  for (let s = 0; s < 4; s++)
    if (s === 0 || !shut[s - 1]) {
      const [a, b] = size(s, 0),
        o = (h.seed % 53) / 53,
        k = SIZE[1],
        door = s === 0 ? h.holes.find((q) => q.kind === "door") : null,
        spans = door
          ? [
              [a, door.m - door.w / 2 - 0.14],
              [door.m + door.w / 2 + 0.14, b],
            ]
          : [[a, b]];
      for (const [x0, x1] of spans)
        if (x1 > x0 + 0.05) {
          flat(
            s,
            0,
            x0,
            x1,
            low,
            foot,
            0.05,
            STONE,
            [o + x0 / k, low / k, o + x1 / k, low / k, o + x1 / k, foot / k, o + x0 / k, foot / k],
            [0.45, 0.45, 0.85, 0.85],
          );
          if (near)
            M.quad(at(s, 0, x0, foot, 0.05), at(s, 0, x1, foot, 0.05), at(s, 0, x1, foot, 0), at(s, 0, x0, foot, 0), STONE, null, 0.95);
        }
    }
  for (let i = 0; i < levels.length; i++) {
    const l = levels[i],
      back = levels[i - 1]?.out ?? 0;
    wall(
      0,
      i,
      h.holes.filter((q) => q.level === i),
    );
    for (let s = 1; s < 4; s++) wall(s, i, side[s - 1][i]);
    if (l.out > back) {
      const v0 = d / 2 + back,
        v1 = d / 2 + l.out;
      M.quad([-f / 2, l.y0, v0], [f / 2, l.y0, v0], [f / 2, l.y0, v1], [-f / 2, l.y0, v1], wood, null, 0.45);
      if (near)
        for (let u = -f / 2 + 0.22; u < f / 2 - 0.1; u += 0.62)
          M.box(u - 0.07, u + 0.07, l.y0 - 0.17, l.y0, v0 - 0.02, v1 + 0.03, wood, "bt", "v", 0.8);
    }
  }
  // roof
  const top = levels[levels.length - 1],
    o = top.out,
    V1 = d / 2 + o,
    V0 = -d / 2,
    R = roof.rise,
    g = roof.sag,
    tile = tileOf(h, roof.moss > 0.7 ? 1.03 : 0.98),
    k = SIZE[tile.l],
    up = skin(top.wall);
  function slope(p) {
    // p: three pairs along the roof, each from the eave to the ridge
    const l = len3(p[0][0], p[0][1]);
    let s = (h.seed % 31) / 31;
    for (let i = 1; i < 3; i++) {
      const w = len3(p[i - 1][0], p[i][0]) / k,
        [a, b, c, e] = [p[i - 1][0], p[i][0], p[i][1], p[i - 1][1]];
      M.quad(a, b, c, e, tile, [s, 0, s + w, 0, s + w, l / k, s, l / k], [0.86, 0.86, 1, 1]);
      if (near) {
        const t = (q) => [q[0], q[1] - 0.09, q[2]];
        M.quad(t(b), t(a), t(e), t(c), WOOD, null, 0.42);
        M.quad(t(a), t(b), b, a, tile, null, 0.6);
      }
      s += w;
    }
  }
  if (!R) terrace(M, h, up);
  else if (roof.front) {
    const e = shut[0] || shut[2] ? 0.12 : 0.34,
      q = R / (f / 2),
      a0 = V0 - 0.16,
      a1 = V1 + 0.36,
      am = (a0 + a1) / 2;
    for (const s of [1, -1]) {
      const E = (v, sag) => [s * (f / 2 + e), H - e * q - sag, v],
        T = (v, sag) => [0, H + R - sag, v],
        row = [
          [E(a1, 0), T(a1, 0)],
          [E(am, g * 0.4), T(am, g)],
          [E(a0, 0), T(a0, 0)],
        ];
      slope(s > 0 ? row : row.reverse());
    }
    M.tri([-f / 2, H, V1], [f / 2, H, V1], [0, H + R, V1], up, null, 0.88);
    M.tri([f / 2, H, V0], [-f / 2, H, V0], [0, H + R, V0], up, null, 0.88);
    if (h.upper === "timber" || top.wall === "timber") {
      const c = H + R * 0.42,
        w = (f / 2) * 0.58;
      beam(0, o, 0, H, 0, H + R - 0.25, 0.15);
      beam(0, o, -w, c, w, c, 0.13);
      if (h.beams % 2 === 0) {
        beam(0, o, -f * 0.3, H + 0.05, -0.1, c - 0.05, 0.11, 0.04);
        beam(0, o, f * 0.3, H + 0.05, 0.1, c - 0.05, 0.11, 0.04);
      }
    }
    if (R > 2.5 && r.is(0.6)) {
      const y = H + R * 0.16;
      pane(0, o + 0.01, -0.32, 0.32, y, y + 0.8);
    }
    for (const s of [-1, 1]) {
      const a = [s * (f / 2 + e), H - e * q];
      const p = [
        [a[0], a[1] - 0.14, a1 + 0.01],
        [0, H + R - 0.16, a1 + 0.01],
        [0, H + R + 0.05, a1 + 0.01],
        [a[0], a[1] + 0.07, a1 + 0.01],
      ];
      s < 0 ? M.quad(p[0], p[1], p[2], p[3], wood) : M.quad(p[1], p[0], p[3], p[2], wood);
    }
  } else {
    const c = (V0 + V1) / 2,
      q = R / ((V1 - V0) / 2),
      e = 0.42,
      a = f / 2 + (shut[0] ? 0.02 : 0.2),
      b = -f / 2 - (shut[2] ? 0.02 : 0.2);
    for (const s of [1, -1]) {
      const E = (u, sag) => [u, H - e * q - sag, s > 0 ? V1 + e : V0 - e],
        T = (u, sag) => [u, H + R - sag, c],
        row = [
          [E(b, 0), T(b, 0)],
          [E((a + b) / 2, g * 0.4), T((a + b) / 2, g)],
          [E(a, 0), T(a, 0)],
        ];
      slope(s > 0 ? row : row.reverse());
    }
    M.tri([f / 2, H, V1], [f / 2, H, V0], [f / 2, H + R, c], up, null, 0.9);
    M.tri([-f / 2, H, V0], [-f / 2, H, V1], [-f / 2, H + R, c], up, null, 0.9);
    for (let i = 0; i < h.dormers; i++) {
      const u = h.dormers === 1 ? r.in(-0.2, 0.2) * f : (i ? 1 : -1) * f * 0.24,
        w = 0.66,
        v = V1 - 0.42,
        y = H + 0.42 * q,
        t = y + 1.18,
        rr = 0.62,
        bk = (z) => V1 - (z - H) / q;
      if (t + rr > H + R - 0.1) continue;
      M.quad([u - w, y - 0.1, v], [u + w, y - 0.1, v], [u + w, t, v], [u - w, t, v], up, null, 0.9);
      M.tri([u - w, t, v], [u + w, t, v], [u, t + rr, v], up);
      {
        const g2 = lit(0);
        M.quad(
          [u - 0.4, y + 0.12, v + 0.03],
          [u + 0.4, y + 0.12, v + 0.03],
          [u + 0.4, t - 0.06, v + 0.03],
          [u - 0.4, t - 0.06, v + 0.03],
          g2,
          [0, 0, 1, 0, 1, 1, 0, 1],
        );
      }
      M.tri([u - w, y, v], [u - w, t, v], [u - w, t, bk(t)], up, null, 0.8);
      M.tri([u + w, t, v], [u + w, y, v], [u + w, t, bk(t)], up, null, 0.8);
      const x = w + 0.16,
        z = t - 0.12;
      M.quad([u + x, z, v + 0.2], [u + x, z, bk(z) - 0.1], [u, t + rr, bk(t + rr) - 0.1], [u, t + rr, v + 0.2], tile);
      M.quad([u - x, z, bk(z) - 0.1], [u - x, z, v + 0.2], [u, t + rr, v + 0.2], [u, t + rr, bk(t + rr) - 0.1], tile);
      if (near) {
        M.quad([u - x, z - 0.1, v + 0.21], [u, t + rr - 0.12, v + 0.21], [u, t + rr + 0.02, v + 0.21], [u - x, z + 0.02, v + 0.21], wood);
        M.quad([u, t + rr - 0.12, v + 0.21], [u + x, z - 0.1, v + 0.21], [u + x, z + 0.02, v + 0.21], [u, t + rr + 0.02, v + 0.21], wood);
      }
    }
  }
  for (let i = 0; i < h.chimneys; i++) {
    const c = M_(h.wall === "brick" || r.is(0.4) ? L.brick : L.stone, [0.95, 0.92, 0.9]),
      u = (i ? -1 : r.is(0.5) ? 1 : -1) * f * r.in(0.12, 0.34),
      v = roof.front ? r.in(-0.3, 0.1) * d : (V0 + V1) / 2 - r.in(0.1, 0.7),
      y = H + R + r.in(0.5, 1.1),
      a = r.in(0.34, 0.46),
      b = 0.3,
      base = H + 0.2;
    M.box(u - a, u + a, base, y, v - b, v + b, c, "d");
    M.box(u - a - 0.07, u + a + 0.07, y, y + 0.14, v - b - 0.07, v + b + 0.07, c, near ? "" : "d");
    for (const s of a > 0.4 ? [-0.5, 0.5] : [0])
      M.turn(
        u + s * a,
        v,
        [
          [0.13, y + 0.14],
          [0.1, y + 0.5],
        ],
        near ? 8 : 5,
        M_(L.tiles, [1.1, 0.95, 0.85]),
      );
    if (r.is(0.5)) out.smoke.push(M.world(u, y + 0.55, v));
  }
  if (!near) return out;
  // what people put on and before their house
  const door = h.holes.find((q) => q.kind === "door"),
    shop = h.holes.find((q) => q.kind === "shop"),
    y1 = levels[0].y1;
  if (shop) {
    const a = shop.m - shop.w / 2,
      b = shop.m + shop.w / 2,
      v = d / 2,
      y = levels[0].y0 + shop.y0;
    M.box(a - 0.05, b + 0.05, y - 0.14, y - 0.08, v, v + 0.42, PALE, "", "u");
    for (const u of [a + 0.1, b - 0.1])
      M.quad(
        [u - 0.04, y - 0.55, v + 0.02],
        [u + 0.04, y - 0.55, v + 0.02],
        [u + 0.04, y - 0.14, v + 0.36],
        [u - 0.04, y - 0.14, v + 0.36],
        wood,
      );
    for (let u = a + 0.16; u < b - 0.1; u += r.in(0.2, 0.32)) {
      const w = r.in(0.06, 0.11),
        c = r.pick([
          [1.2, 0.7, 0.3],
          [0.9, 0.3, 0.2],
          [0.6, 0.75, 0.3],
          [1.2, 1, 0.5],
          [0.6, 0.4, 0.3],
        ]);
      r.is(0.5)
        ? M.turn(
            u,
            v + 0.24,
            [
              [w * 0.5, y - 0.08],
              [w, y - 0.08 + w * 0.6],
              [w * 0.7, y - 0.08 + w * 1.3],
              [0, y - 0.08 + w * 1.6],
            ],
            6,
            M_(L.cloth, c),
          )
        : M.box(u - w, u + w, y - 0.08, y - 0.08 + w * 1.7, v + 0.14, v + 0.34, M_(L.cloth, c), "d");
    }
    if (room > 3.6 && r.is(0.75)) {
      const w = 1.05,
        t = y1 - 0.3,
        e = t - 0.55,
        c = r.pick([
          [1.25, 0.5, 0.4],
          [0.5, 0.72, 0.5],
          [0.5, 0.62, 0.95],
          [1.25, 0.95, 0.45],
          [1.1, 1.05, 0.95],
        ]),
        m = M_(L.cloth, c, { s: 0.15 }),
        n = Math.max(3, Math.round((b - a + 0.5) / 0.42)),
        x = (i) => mix(a - 0.25, b + 0.25, i / n);
      for (let i = 0; i < n; i++) {
        const q = i % 2 ? m : M_(L.cloth, [1.15, 1.1, 1], { s: 0.15 });
        M.quad([x(i), e, v + w], [x(i + 1), e, v + w], [x(i + 1), t, v + 0.04], [x(i), t, v + 0.04], q);
        M.quad(
          [x(i + 1), e - 0.01, v + w],
          [x(i), e - 0.01, v + w],
          [x(i), t - 0.02, v + 0.04],
          [x(i + 1), t - 0.02, v + 0.04],
          q,
          null,
          0.55,
        );
        M.quad([x(i), e - 0.2, v + w], [x(i + 1), e - 0.2, v + w], [x(i + 1), e, v + w], [x(i), e, v + w], q);
      }
    }
  }
  const clear = (u, w) =>
    u - w > -f / 2 + 0.1 &&
    u + w < f / 2 - 0.1 &&
    Math.abs(u - door.m) > door.w / 2 + w + 0.2 &&
    (!shop || Math.abs(u - shop.m) > shop.w / 2 + w);
  if (h.bill >= 0)
    for (let i = 0; i < 1 + (h.seed % 2); i++) {
      const u = r.in(-f / 2 + 0.5, f / 2 - 0.5),
        b = (h.bill + i) % 6;
      if (h.holes.some((q) => q.level === 0 && Math.abs(q.m - u) < q.w / 2 + 0.42)) continue;
      const y = r.in(1.05, 1.35),
        x = b % 4,
        z = 1 - Math.floor(b / 4);
      flat(0, 0, u - 0.24, u + 0.24, y, y + 0.86, h.wall === "timber" ? 0.085 : 0.02, M_(L.bills, [1.05, 1.05, 1.05]), [
        x / 4 + 0.004,
        z / 2 + 0.004,
        (x + 1) / 4 - 0.004,
        z / 2 + 0.004,
        (x + 1) / 4 - 0.004,
        (z + 1) / 2 - 0.004,
        x / 4 + 0.004,
        (z + 1) / 2 - 0.004,
      ]);
    }
  if (h.sign >= 0 && room > 2.6) {
    const u = door.m > 0 ? door.m - door.w / 2 - 0.5 : door.m + door.w / 2 + 0.5,
      y = Math.min(y1 - 0.1, 2.95),
      v = d / 2,
      x = (h.sign % 4) / 4,
      m = M_(L.bills, [1.15, 1.15, 1.15], { s: 0.2 }),
      q = [x + 0.004, 0.004, x + 0.246, 0.004, x + 0.246, 0.496, x + 0.004, 0.496];
    M.box(u - 0.025, u + 0.025, y, y + 0.05, v, v + 1, IRON);
    M.box(u - 0.02, u + 0.02, y - 0.5, y, v + 0.04, v + 0.08, IRON);
    M.quad(
      [u + 0.01, y - 1.02, v + 0.92],
      [u + 0.01, y - 1.02, v + 0.28],
      [u + 0.01, y - 0.04, v + 0.28],
      [u + 0.01, y - 0.04, v + 0.92],
      m,
      q,
    );
    M.quad(
      [u - 0.01, y - 1.02, v + 0.28],
      [u - 0.01, y - 1.02, v + 0.92],
      [u - 0.01, y - 0.04, v + 0.92],
      [u - 0.01, y - 0.04, v + 0.28],
      m,
      q,
    );
  }
  if (h.ivy) {
    const s = r.is(0.5) ? 1 : -1,
      t = r.in(2, Math.min(H, 6)),
      w = r.in(0.7, 1.5);
    for (let i = 0; i < 26; i++) {
      const y = r() ** 1.3 * t,
        u = s * (f / 2 - r() * w * (1.1 - (y / t) * 0.7)),
        lv = levels.findLast((l) => l.y0 <= y) ?? levels[0];
      if (h.holes.some((q) => q.level === levels.indexOf(lv) && Math.abs(q.m - u) < q.w / 2 + 0.2)) continue;
      M.leaves(u, y, d / 2 + lv.out + 0.1, r.in(0.45, 0.8), r, alone([0.62, 0.62, 0.5]), [u, y - 0.2, d / 2 - 1]);
    }
  }
  for (let u = -f / 2 + 0.3; u < f / 2; u += r.in(0.5, 1.9))
    if (r.is(0.34) && clear(u, 0.2)) plant(M, u, d / 2 + 0.16, 0.02, r, r.in(0.45, 0.85), [0.7, 0.66, 0.48]);
  const clay = h.look.glass === 0, // a dry land
    full = clay ? jar : sack;
  if (room > 3.2)
    for (let i = 0; i < h.stuff * 2; i++) {
      const u = r.in(-f / 2 + 0.5, f / 2 - 0.5),
        v = d / 2 + 0.5;
      if (!clear(u, 0.4) || out.props.some((p) => Math.abs(p[2] - u) < 0.85)) continue;
      const q = r(),
        w = M.world(u, 0, v);
      let size = 0.38;
      M.frame(w[0], h.ground - 0.04, w[2], h.a + r.in(-0.3, 0.3));
      if (q < 0.42) {
        if (clay) jar(M, 0, 0, 0, r);
        else barrel(M, 0, 0, 0, r.in(0.9, 1.1));
        if (!clay && r.is(0.25)) crate(M, 0, 0, 0.9, 0.42);
      } else if (q < 0.68) {
        crate(M, 0, 0, 0, r.in(0.5, 0.72));
        if (r.is(0.4)) full(M, 0.05, 0, 0.5, r);
      } else if (q < 0.86) {
        full(M, -0.18, 0, 0, r);
        full(M, 0.24, 0.06, 0, r);
        size = 0.45;
      } else {
        M.box(-0.7, 0.7, 0.4, 0.46, -0.18, 0.18, PALE, "", "u");
        for (const e of [-0.55, 0.55]) M.box(e - 0.05, e + 0.05, 0, 0.4, -0.15, 0.15, wood, "td");
        size = 0.6;
      }
      M.frame(h.x, h.ground, h.z, h.a, ...h.lean, h.tilt);
      out.props.push([w[0], w[2], u, size]);
    }
  return out;
}
const len3 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
