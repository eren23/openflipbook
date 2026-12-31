// One storey of a house as shapes, and the light on it.
import { clamp, dice, mix } from "./rules.mjs";
import { IRON, L, mat, PALE, SIZE, STONE } from "./mesh.mjs";
import { GAP, T } from "./inside.mjs";
import { candle, cloth, DARK, DRAW, OAK, TILES } from "./things.mjs";

const SKIN = {
  timber: [L.plaster, [1.02, 0.96, 0.84]],
  plaster: [L.plaster, [1.12, 1.08, 0.98]],
  stone: [L.stone, [1, 0.97, 0.92]],
  brick: [L.plaster, [0.98, 0.9, 0.78]],
  planks: [L.wood, [1.5, 1.32, 1.12]],
};
export function drawLevel(M, q, k, from = 0) {
  // one storey, from its floor to its ceiling, with the flight of stairs that goes up from it. Gives back the lamps. The things of a hall come in parts: F.next is the first thing of the next part, -1 at the end
  const { h } = q,
    F = q.floors[k],
    r = dice(h.x + F.i, h.z, 13),
    // what every step of this storey needs
    st = { M, q, k, F, h, r, y0: F.y, y1: F.top, lamps: [], ...surfaces(q, F, r) };
  home(st);
  if (from) return things(st, from);
  floorAndCeiling(st);
  for (let s = 0; s < 4; s++) outerWall(st, s);
  ceilingBeams(st);
  if (F.cut !== null) innerWall(st);
  for (const post of F.posts) F.plan ? column(st, post) : woodPost(st, post);
  for (const [u, v] of F.wheels) wheelLamp(st, u, v);
  hungGoods(st);
  if (q.stair) stairs(st);
  for (const e of F.lights) wallCandle(st, e);
  things(st, from);
  home(st);
  return st.lamps;
}

// what the walls, the floor, the ceiling and the beams are made of
function surfaces(q, F, r) {
  const { h } = q,
    own = levelWall(h, F.i),
    skin = F.i < 0 ? mat(L.stone, [0.78, 0.74, 0.7]) : F.plan?.skin ? mat(...F.plan.skin) : mat(...own, {}),
    damp = h.look.dark < 1 ? 0.8 : 1;
  skin.c = skin.c.map((c, i) => c * damp * (F.i < 0 || h.wall !== "timber" ? 1 : 0.5 + h.tone[i] * 0.5));
  const ground =
      F.i < 0
        ? mat(L.earth, [0.9, 0.84, 0.78])
        : F.i === 0 && (q.use === "tavern" || q.use === "smith" || q.use === "baker" || q.use === "butcher" || h.wall === "stone")
          ? mat(L.stone, [0.66, 0.62, 0.58], { big: 1.7 })
          : q.use === "stable" && !F.i
            ? mat(L.straw, [1.1, 1, 0.75])
            : mat(
                L.wood,
                r.pick([
                  [1.35, 1.15, 0.95],
                  [1.15, 0.95, 0.78],
                  [1.5, 1.3, 1.1],
                ]),
              ),
    roof = mat(L.wood, [1.05, 0.9, 0.76]),
    beam = mat(L.wood, [0.8, 0.7, 0.6]);
  return { skin, ground, roof, beam };
}

// puts the pen back in the frame of the house
function home({ M, h }) {
  M.frame(h.x, h.ground, h.z, h.a, ...h.lean, h.tilt);
}

function cuts(a, b, more = [], step = 0.95) {
  const l = [a, ...more.filter((x) => x > a + 0.001 && x < b - 0.001), b].sort((x, y) => x - y),
    out = [l[0]];
  for (let i = 1; i < l.length; i++) {
    const n = Math.max(1, Math.ceil((l[i] - l[i - 1]) / step));
    for (let j = 1; j <= n; j++) out.push(mix(l[i - 1], l[i], j / n));
  }
  return out;
}

// one piece of a wall, on side s at depth c
function face(M, s, c, a, b, y, z, m) {
  const e = SIZE[m.l],
    A = a / e,
    B = b / e,
    Y = y / e,
    Z = z / e;
  s === 0
    ? M.quad([b, y, c], [a, y, c], [a, z, c], [b, z, c], m, [B, Y, A, Y, A, Z, B, Z])
    : s === 2
      ? M.quad([a, y, c], [b, y, c], [b, z, c], [a, z, c], m, [A, Y, B, Y, B, Z, A, Z])
      : s === 1
        ? M.quad([c, y, a], [c, y, b], [c, z, b], [c, z, a], m, [A, Y, B, Y, B, Z, A, Z])
        : M.quad([c, y, b], [c, y, a], [c, z, a], [c, z, b], m, [B, Y, A, Y, A, Z, B, Z]);
}

// a wall in pieces, with its openings left free
function panel(M, s, c, a, b, y, z, holes, m, step = 0.95) {
  const A = cuts(
      a,
      b,
      holes.flatMap((q) => [q[0], q[1]]),
      step,
    ),
    Y = cuts(
      y,
      z,
      holes.flatMap((q) => [q[2], q[3]]),
      step * 1.16,
    );
  for (let i = 1; i < A.length; i++)
    for (let j = 1; j < Y.length; j++) {
      const u = (A[i] + A[i - 1]) / 2,
        v = (Y[j] + Y[j - 1]) / 2;
      if (!holes.some((q) => u > q[0] && u < q[1] && v > q[2] && v < q[3])) face(M, s, c, A[i - 1], A[i], Y[j - 1], Y[j], m);
    }
}

// a floor (up) or a ceiling, in pieces. A hall can have a floor of tiles
function sheet({ M, q, F }, y, up, m0, hole) {
  const { U0, U1, V0 } = q,
    tiles = TILES[F.plan?.floor];
  let m = m0;
  const U = cuts(U0, U1, hole ? [hole[0], hole[1]] : []),
    V = cuts(V0, F.v1, hole ? [hole[2], hole[3]] : []),
    e = SIZE[m.l] * (m.big ?? 1);
  for (let i = 1; i < U.length; i++)
    for (let j = 1; j < V.length; j++) {
      const [a, b, c, d] = [U[i - 1], U[i], V[j - 1], V[j]];
      if (hole && (a + b) / 2 > hole[0] && (a + b) / 2 < hole[1] && (c + d) / 2 > hole[2] && (c + d) / 2 < hole[3]) continue;
      if (up && tiles) m = tiles[(i + j) % 2];
      up
        ? M.quad([a, y, d], [b, y, d], [b, y, c], [a, y, c], m, [d / e, a / e, d / e, b / e, c / e, b / e, c / e, a / e])
        : M.quad([a, y, c], [b, y, c], [b, y, d], [a, y, d], m, [c / e, a / e, c / e, b / e, d / e, b / e, d / e, a / e]);
    }
}

// the inner sides of an opening
function lining(M, u0, u1, y, z, v0, v1, m, only = "lrtd") {
  const c = (...p) => M.quad(...p, m, null, 0.9);
  if (only.includes("l")) c([u0, y, v1], [u0, y, v0], [u0, z, v0], [u0, z, v1]);
  if (only.includes("r")) c([u1, y, v0], [u1, y, v1], [u1, z, v1], [u1, z, v0]);
  if (only.includes("f")) c([u1, y, v1], [u0, y, v1], [u0, z, v1], [u1, z, v1]);
  if (only.includes("b")) c([u0, y, v0], [u1, y, v0], [u1, z, v0], [u0, z, v0]);
  if (only.includes("t")) c([u0, z, v0], [u1, z, v0], [u1, z, v1], [u0, z, v1]);
  if (only.includes("d")) c([u0, y, v1], [u1, y, v1], [u1, y, v0], [u0, y, v0]);
}

function floorAndCeiling(st) {
  const { M, q, k, F, y0, y1, ground, roof, beam } = st,
    { strip } = q;
  sheet(st, y0, true, ground, F.down ? strip : null);
  sheet(st, y1, false, roof, F.sky ?? (F.up ? strip : null));
  if (F.sky) lining(M, ...F.sky.slice(0, 2), y1, y1 + 0.5, ...F.sky.slice(2), beam, "lrfb");
  if (F.up) lining(M, strip[0], strip[1], y1, q.floors[k + 1].y, strip[2], strip[3], beam, "lrfb");
}

// wall s with its door and windows: 0 front, 1 right, 2 back, 3 left
function outerWall(st, s) {
  const { M, q, F, h, y0, y1, skin } = st,
    { U0, U1, V0 } = q,
    holes = F.holes[s].map((e) => {
      const m = s === 1 || s === 2 ? -e.m : e.m;
      return [m - e.w / 2, m + e.w / 2, y0 + e.y0, y0 + e.y1, e.kind];
    }),
    c = [F.v1, U1, V0, U0][s],
    g = s === 0 || s === 1 ? 1 : -1,
    t = (s === 0 && h.thick ? h.thick + 0.13 : T) - 0.11,
    from = s % 2 ? V0 : U0,
    to = s % 2 ? F.v1 : U1;
  panel(M, s, c, from, to, y0, y1, holes, skin);
  panel(M, s, c + g * 0.15, from - 0.18, to + 0.18, y0 - 0.18, y1 + 0.18, holes, skin, 99); // the second one is never seen: it keeps the sun out of the corners
  for (const hole of holes) opening(st, s, c, g, t, hole);
  if (h.wall === "timber" && F.i >= 0) timberPosts(st, s, c, g, from, to, holes);
}

function opening({ M, h, y0, beam }, s, c, g, t, [a, b, y, z, kind]) {
  const c2 = c + g * t,
    lo = Math.min(c, c2),
    hi = Math.max(c, c2);
  s % 2
    ? lining(M, lo, hi, y, z, a, b, beam, "fbtd")
    : lining(M, a, b, y, z, lo, hi, beam, kind === "door" ? (h.thick ? "lrtd" : "lrt") : "lrtd");
  if (kind === "door") {
    for (const x of [a - 0.06, b + 0.06]) M.box(x - 0.06, x + 0.06, y0, z + 0.1, c - 0.03, c + 0.01, beam, "f");
    M.box(a - 0.12, b + 0.12, z, z + 0.12, c - 0.035, c + 0.01, beam, "f", "u");
    return;
  }
  const p = c2 - g * 0.015;
  windowBars(M, s, p, a, b, y, z, beam);
  windowLead(M, s, p, a, b, y, z);
  // the sill
  if (s % 2) M.box(Math.min(c, c - g * 0.1), Math.max(c, c - g * 0.1), y - 0.045, y, a - 0.07, b + 0.07, OAK, "", "v");
  else M.box(a - 0.07, b + 0.07, y - 0.045, y, Math.min(c, c - g * 0.1), Math.max(c, c - g * 0.1), OAK, "", "u");
}

// the wooden bars and the frame of a window
function windowBars(M, s, p, a, b, y, z, beam) {
  const bar = (x0, x1, a0, a1, e = 0.018) =>
      s % 2 ? M.box(p - e, p + e, a0, a1, x0, x1, beam) : M.box(x0, x1, a0, a1, p - e, p + e, beam),
    n = Math.max(2, Math.round((b - a) / 0.5));
  for (let i = 1; i < n; i++) bar(mix(a, b, i / n) - 0.018, mix(a, b, i / n) + 0.018, y, z);
  bar(a, b, mix(y, z, 0.55) - 0.018, mix(y, z, 0.55) + 0.018);
  for (const [i, j] of [
    [a, a + 0.035],
    [b - 0.035, b],
  ])
    bar(i, j, y, z, 0.022);
  bar(a, b, y, y + 0.035, 0.022);
  bar(a, b, z - 0.035, z, 0.022);
}

// the slanted lead strips of a window
function windowLead(M, s, p, a, b, y, z) {
  for (const sl of [-1, 1])
    for (let x = a - (z - y) * 0.62; x < b + (z - y) * 0.62; x += 0.2) leadStrip(M, s, p, x, sl, a, b, y, z);
}

// one strip from x at the bottom, cut off at the sides a and b
function leadStrip(M, s, p, x, sl, a, b, y, z) {
  let x0 = x,
    z0 = y,
    x1 = x + sl * (z - y) * 0.62,
    z1 = z;
  const cutTo = (lim) => {
    if ((x0 - lim) * (x1 - lim) < 0) {
      const w = (lim - x0) / (x1 - x0),
        zz = mix(z0, z1, w);
      return zz;
    }
    return null;
  };
  const L0 = cutTo(a),
    R0 = cutTo(b);
  if (Math.max(x0, x1) <= a || Math.min(x0, x1) >= b) return;
  if (L0 !== null) x0 < a ? ((x0 = a), (z0 = L0)) : ((x1 = a), (z1 = L0));
  if (R0 !== null) x0 > b ? ((x0 = b), (z0 = R0)) : ((x1 = b), (z1 = R0));
  const e = 0.007,
    P = (x, yy) => (s % 2 ? [p, yy, x] : [x, yy, p]),
    pts = [P(x0 - e, z0), P(x0 + e, z0), P(x1 + e, z1), P(x1 - e, z1)];
  s === 0 || s === 3 ? M.quad(pts[1], pts[0], pts[3], pts[2], IRON) : M.quad(...pts, IRON);
}

// the posts of a timber wall, where no opening and no fireplace is
function timberPosts({ M, F, y0, y1, beam }, s, c, g, a, b, holes) {
  const n = Math.max(1, Math.round((b - a) / 2.1));
  for (let i = 0; i <= n; i++) {
    const x = clamp(mix(a, b, i / n), a + 0.08, b - 0.08);
    if (
      holes.some((e) => x > e[0] - 0.12 && x < e[1] + 0.12) ||
      F.items.some((e) => e.s === s && e.kind === "fire" && Math.abs(e.m - x) < e.w / 2 + 0.1)
    )
      continue;
    const v = [Math.min(c, c - g * 0.045), Math.max(c, c - g * 0.045)];
    s % 2 ? M.box(...v, y0, y1, x - 0.08, x + 0.08, beam, "td") : M.box(x - 0.08, x + 0.08, y0, y1, ...v, beam, "td");
  }
}

// the frame of a skylight, or the beams of a hall. A house without a hall plan gets none
function ceilingBeams(st) {
  const { M, q, F, y1, beam } = st,
    { U0, U1, V0 } = q,
    V1 = F.v1;
  if (F.sky && F.plan.sky === true) {
    for (let v = V0 + 0.7; v < V1 - 0.2; v += 1.5) M.box(U0, U1, y1 - 0.2, y1, v - 0.05, v + 0.05, PALE, "lr", "u");
    for (let u = U0 + 0.8; u < U1; u += 2) M.box(u - 0.05, u + 0.05, y1 - 0.28, y1 - 0.14, V0, V1, PALE, "fb", "v");
  } else if (F.plan)
    for (let v = V0 + 0.7; v < V1 - 0.2; v += 2.3)
      if (!F.sky || v < F.sky[2] - 0.2 || v > F.sky[3] + 0.2) M.box(U0, U1, y1 - 0.42, y1, v - 0.17, v + 0.17, beam, "tlr", "u");
      else joists(st);
}

// close small beams, where a wide beam would cross a skylight
function joists({ M, q, F, y1, beam }) {
  const { stair, strip, U0, U1, V0 } = q;
  for (let v = V0 + 0.55; v < F.v1 - 0.2; v += 0.98) {
    let a = U0,
      b = U1;
    if (F.up && v > strip[2] - 0.1 && v < strip[3] + 0.1) {
      if (stair.along === "u") continue;
      strip[0] <= U0 + 0.01 ? (a = strip[1]) : (b = strip[0]);
    }
    M.box(a, b, y1 - 0.17, y1, v - 0.085, v + 0.085, beam, "tlr", "u");
  }
}

// the wall between the front room and the back room, with its opening
function innerWall({ M, q, F, y0, y1, skin, beam }) {
  const { gap, U0, U1 } = q,
    g = [gap - GAP / 2, gap + GAP / 2, y0, y0 + 2.06];
  panel(M, 0, F.cut - 0.06, U0, U1, y0, y1, [g], skin);
  panel(M, 2, F.cut + 0.06, U0, U1, y0, y1, [g], skin);
  lining(M, g[0], g[1], g[2], g[3], F.cut - 0.06, F.cut + 0.06, beam, "lrt");
  for (const x of [g[0], g[1]]) M.box(x - 0.05, x + 0.05, y0, g[3] + 0.06, F.cut - 0.085, F.cut + 0.085, beam, "d");
  M.box(g[0] - 0.05, g[1] + 0.05, g[3], g[3] + 0.1, F.cut - 0.085, F.cut + 0.085, beam, "", "u");
}

// a round stone column of a hall
function column({ M, F, y0, y1 }, [a, b, c, d]) {
  const u = (a + b) / 2,
    v = (c + d) / 2;
  M.box(a - 0.06, b + 0.06, y0, y0 + 0.34, c - 0.06, d + 0.06, STONE, "d");
  M.turn(
    u,
    v,
    [
      [0.36, y0 + 0.34],
      [0.3, y0 + 0.5],
      [0.27, y0 + (y1 - y0) * 0.55],
      [0.25, y1 - 0.9],
      [0.42, y1 - 0.62],
    ],
    12,
    F.plan.pillar ?? STONE,
  );
  M.box(a - 0.12, b + 0.12, y1 - 0.62, y1 - 0.4, c - 0.12, d + 0.12, F.plan.pillar ?? STONE, "");
  M.box(a + 0.06, b - 0.06, y1 - 0.4, y1, c + 0.06, d - 0.06, F.plan.pillar ?? STONE, "td");
}

// a wooden post with a slanted brace to each side
function woodPost({ M, y0, y1, beam }, [a, b, c, d]) {
  M.box(a, b, y0, y1, c, d, beam, "td");
  const u = (a + b) / 2,
    v = (c + d) / 2;
  for (const s of [-1, 1]) {
    const p = [u + s * 0.1, y1 - 0.85, v],
      end = [u + s * 0.75, y1 - 0.14, v];
    for (const g of [-1, 1]) {
      const w = 0.06,
        l = [
          [p[0], p[1] - w * 1.4, v + g * w],
          [end[0], end[1] - w * 1.4, v + g * w],
          [end[0], end[1] + w, v + g * w],
          [p[0], p[1] + w, v + g * w],
        ];
      M.quad(...(g > 0 ? l : [l[1], l[0], l[3], l[2]]), beam);
    }
  }
}

// an iron wheel with candles on four chains. A hall has a larger one, with a lantern under it
function wheelLamp(st, u, v) {
  const { M, F, y0, y1 } = st,
    y = F.plan ? Math.max(y0 + 2.4, Math.min(y1 - 0.9, y0 + 3.9)) : Math.max(y0 + 2.12, y1 - 0.75),
    R = F.plan ? 0.95 : 0.52,
    n = F.plan ? 14 : 8;
  ironRim(M, u, v, y, R);
  for (let k = 0; k < n; k += 1) {
    const a = (k / n) * 6.2832;
    candle(M, u + Math.sin(a) * (R - 0.02), y + 0.055, v + Math.cos(a) * (R - 0.02), 0.12);
  }
  chains(M, u, v, y, R, y1);
  if (F.plan) lantern(M, u, v, y);
  st.lamps.push([...M.world(u, y, v), F.plan ? 5.5 : 1.15]);
}

function ironRim(M, u, v, y, R) {
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * 6.2832,
      b = ((k + 1) / 14) * 6.2832,
      p = (t, q_, h) => [u + Math.sin(t) * q_, h, v + Math.cos(t) * q_];
    M.quad(p(a, R, y), p(b, R, y), p(b, R, y + 0.055), p(a, R, y + 0.055), IRON);
    M.quad(p(b, R - 0.04, y), p(a, R - 0.04, y), p(a, R - 0.04, y + 0.055), p(b, R - 0.04, y + 0.055), IRON);
    M.quad(p(a, R - 0.04, y + 0.055), p(a, R, y + 0.055), p(b, R, y + 0.055), p(b, R - 0.04, y + 0.055), IRON);
    M.quad(p(b, R - 0.04, y), p(b, R, y), p(a, R, y), p(a, R - 0.04, y), IRON);
  }
}

function chains(M, u, v, y, R, y1) {
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * 6.2832 + 0.4,
      x = Math.sin(a) * R,
      z = Math.cos(a) * R,
      e = 0.008;
    for (const [i1, i2] of [
      [e, 0],
      [0, e],
    ]) {
      const l = [
        [u + x - i1, y + 0.05, v + z - i2],
        [u + x + i1, y + 0.05, v + z + i2],
        [u + i1, y1, v + i2],
        [u - i1, y1, v - i2],
      ];
      M.quad(...l, IRON);
      M.quad(l[1], l[0], l[3], l[2], IRON);
    }
  }
}

function lantern(M, u, v, y) {
  M.turn(
    u,
    v,
    [
      [0.05, y - 0.3],
      [0.16, y - 0.2],
    ],
    6,
    IRON,
  );
  M.turn(
    u,
    v,
    [
      [0.13, y - 0.2],
      [0.17, y + 0.2],
    ],
    6,
    cloth([1.9, 1.55, 0.9], 1),
  );
  M.turn(
    u,
    v,
    [
      [0.2, y + 0.2],
      [0.05, y + 0.42],
      [0, y + 0.5],
    ],
    6,
    IRON,
  );
}

// in a house: pots, herbs and the like on hooks over the tables and counters
function hungGoods(st) {
  const { q, F, r } = st,
    under = F.items.filter((e) => ["seats", "round", "table", "counter", "bar", "desk", "island", "booth"].includes(e.kind)),
    wet = q.use === "tavern" && F.i === 0;
  if (F.plan) return;
  for (let v = q.V0 + 0.55; v < F.v1 - 0.2; v += 0.98)
    for (const e of under) {
      if (v < e.box[2] + 0.1 || v > e.box[3] - 0.1 || r.is(0.35)) continue;
      for (let n = r.int(1, 3); n > 0; n--) onHook(st, e, v, wet);
    }
}

function onHook({ M, r, y1 }, e, v, wet) {
  const u = r.in(e.box[0] + 0.1, e.box[1] - 0.1),
    y = y1 - 0.17,
    k = r();
  M.box(u - 0.004, u + 0.004, y - 0.1, y, v - 0.004, v + 0.004, IRON, "td");
  if (wet && k < 0.5)
    M.turn(
      u,
      v,
      [
        [0.03, y - 0.27],
        [0.06, y - 0.25],
        [0.052, y - 0.12],
        [0.03, y - 0.13],
      ],
      7,
      r.is(0.5) ? IRON : mat(L.wood, [1.9, 1.5, 1.05]),
    );
  else if (k < 0.85)
    for (let c = 0; c < 4; c++)
      M.leaves(
        u,
        y - 0.2 - c * 0.035,
        v,
        r.in(0.16, 0.26),
        r,
        r.pick([
          [0.75, 0.8, 0.5],
          [0.95, 0.8, 0.45],
          [0.9, 0.55, 0.4],
        ]),
        [u, y - 0.5, v],
      );
  else
    for (let c = 0; c < 4; c++)
      M.turn(
        u + (c % 2 ? 0.02 : -0.02),
        v,
        [
          [0, y - 0.16 - c * 0.06],
          [0.035, y - 0.13 - c * 0.06],
          [0, y - 0.09 - c * 0.06],
        ],
        6,
        cloth([1.4, 1.3, 1.1]),
      );
}

// the flight that goes up from this storey, and the rails round the one that comes up to it
function stairs(st) {
  const { M, q, F } = st,
    { stair } = q,
    // S turns a place along the flight and across it into the frame of the house
    flight = {
      S: (a, b, y) => (stair.along === "v" ? [b, y, a] : [a, y, b]),
      slab: (a, b, c, d, y, z, m, skip = "") => {
        const lo = Math.min(a, b),
          hi = Math.max(a, b);
        stair.along === "v" ? M.box(c, d, y, z, lo, hi, m, skip, "u") : M.box(lo, hi, y, z, c, d, m, skip, "v");
      },
      both: (p, m) => {
        M.quad(...p, m);
        M.quad(p[1], p[0], p[3], p[2], m);
      },
    };
  if (F.up) stairsUp(st, flight);
  if (F.down) stairRails(st);
}

function stairsUp(st, flight) {
  const { q, k, F, y0: z0, beam, roof } = st,
    { a0, a1, b0, b1, open } = q.stair,
    { S, both } = flight,
    z1 = q.floors[k + 1].y;
  treads(st, flight, z0, z1);
  for (const b of [b0 + 0.02, b1 - 0.02])
    both([S(a0, b, z0 - 0.02), S(a1, b, z1 - 0.24), S(a1, b, z1 + 0.04), S(a0, b, z0 + 0.2)], beam);
  both([S(a0, b0, z0 - 0.02), S(a0, b1, z0 - 0.02), S(a1, b1, z1 - 0.2), S(a1, b0, z1 - 0.2)], roof);
  banister(st, flight, z0, z1);
  // the lowest flight is closed at its side and at its back
  if (!F.down) {
    both([S(a0, open, z0), S(a1, open, z0), S(a1, open, z1 - 0.2), S(a0, open, z0 + 0.02)], PALE);
    both([S(a1, b0, z0), S(a1, b1, z0), S(a1, b1, z1 - 0.2), S(a1, b0, z1 - 0.2)], PALE);
  }
}

function treads({ q }, { S, slab, both }, z0, z1) {
  const { a0, a1, b0, b1 } = q.stair,
    n = Math.round((z1 - z0) / 0.195);
  for (let i = 0; i < n; i++) {
    const s0 = mix(a0, a1, i / n),
      s1 = mix(a0, a1, (i + 1) / n),
      y = mix(z0, z1, (i + 1) / n),
      nose = Math.sign(a0 - a1) * 0.025;
    slab(s0 + nose, s1, b0, b1, y - 0.045, y, OAK);
    both([S(s0, b0, y - (z1 - z0) / n), S(s0, b1, y - (z1 - z0) / n), S(s0, b1, y - 0.04), S(s0, b0, y - 0.04)], DARK);
  }
}

function banister({ M, q, beam }, { S, slab, both }, z0, z1) {
  const { stair } = q,
    { a0, a1, b0, b1, open } = stair,
    o = open === b0 ? b0 + 0.03 : open === b1 ? b1 - 0.03 : open;
  for (let i = 0; i <= 6; i++) {
    const t = i / 6,
      a = mix(a0, a1, clamp(t, 0.02, 0.98)),
      y = mix(z0, z1, t);
    slab(a - 0.02, a + 0.02, o - 0.02, o + 0.02, y, y + 0.9, i % 6 ? OAK : beam, "td");
  }
  both([S(a0, o, z0 + 0.87), S(a1, o, z1 + 0.87), S(a1, o, z1 + 0.95), S(a0, o, z0 + 0.95)], OAK);
  M.quad(
    ...((p) => (stair.along === "v" ? (a0 > a1 ? p : [p[1], p[0], p[3], p[2]]) : a0 < a1 ? p : [p[1], p[0], p[3], p[2]]))([
      S(a0, o - 0.03, z0 + 0.95),
      S(a0, o + 0.03, z0 + 0.95),
      S(a1, o + 0.03, z1 + 0.95),
      S(a1, o - 0.03, z1 + 0.95),
    ]),
    OAK,
  );
}

function stairRails({ M, q, F, y0, beam }) {
  const { stair } = q,
    { a0, a1, b0, b1, open } = stair,
    rail = (p, e) => {
      const l = Math.hypot(e[0] - p[0], e[1] - p[1]),
        n = Math.max(2, Math.round(l / 0.3));
      for (let i = 0; i <= n; i++) {
        const u = mix(p[0], e[0], i / n),
          v = mix(p[1], e[1], i / n),
          t = i % n ? 0.018 : 0.045;
        M.box(u - t, u + t, y0, y0 + (i % n ? 0.9 : 1.02), v - t, v + t, i % n ? OAK : beam, "d");
      }
      M.box(
        Math.min(p[0], e[0]) - 0.03,
        Math.max(p[0], e[0]) + 0.03,
        y0 + 0.9,
        y0 + 0.95,
        Math.min(p[1], e[1]) - 0.03,
        Math.max(p[1], e[1]) + 0.03,
        OAK,
        "",
        Math.abs(e[0] - p[0]) > 0.1 ? "u" : "v",
      );
    },
    P = (a, b) => (stair.along === "v" ? [b, a] : [a, b]);
  rail(P(a0, open), P(a1, open));
  if (!F.up) rail(P(a0, b0), P(a0, b1));
}

// furniture. Each piece stands straight in its own frame, and looks away from its wall
function place(st, u, v, turn) {
  const { M, h } = st;
  home(st);
  const p = M.world(u, st.y0, v);
  M.frame(p[0], p[1], p[2], h.a + [Math.PI, Math.PI / 2, 0, -Math.PI / 2][turn]);
}

function things(st, from) {
  const { M, F, y0, y1, lamps } = st;
  F.next = -1;
  for (let i = from; i < F.items.length; i++) {
    if (F.plan && i > from && M.count > 16000) {
      F.next = i;
      break;
    }
    const e = F.items[i];
    place(st, e.u, e.v, e.turn);
    const glow = [];
    DRAW[e.kind](M, e, dice(e.seed, 1), y1 - y0, glow);
    for (const g of glow) lamps.push([...M.world(g[0], g[1], g[2]), g[3]]);
  }
  return lamps;
}

function wallCandle(st, e) {
  const { M, F } = st;
  place(st, e.u, e.v, e.s);
  M.box(-0.05, 0.05, e.y - 0.16, e.y + 0.02, -0.16, -0.14, IRON);
  M.box(-0.012, 0.012, e.y - 0.1, e.y - 0.07, -0.15, 0.03, IRON);
  M.turn(
    0,
    0.03,
    [
      [0.06, e.y - 0.07],
      [0.065, e.y - 0.05],
      [0.02, e.y - 0.045],
    ],
    7,
    IRON,
  );
  candle(M, 0, e.y - 0.05, 0.03, 0.13);
  st.lamps.push([...M.world(0, e.y + 0.2, 0.1), F.plan ? 1.6 : 0.62]);
}
const levelWall = (h, i) => SKIN[i > 0 ? h.upper : h.wall];

// Daylight. Each window lights what it can see, weaker with the distance. o: arrays from mesher.take, measured from (ox, oz)
export function daylight(q, k, o, ox, oz, lamps = []) {
  // and what candles and fires give, in the third number of K
  const { h, U0, U1, V0 } = q,
    F = q.floors[k],
    ca = Math.cos(h.a),
    sa = Math.sin(h.a),
    W_ = [],
    add = (u, v, y, nu, nv, area, ny = 0) => W_.push([u, y, v, nu, nv, area, ny]);
  if (F.sky) {
    const [a, b, c, d] = F.sky,
      n = Math.ceil((b - a) / 6),
      m = Math.ceil((d - c) / 6);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) add(mix(a, b, (i + 0.5) / n), mix(c, d, (j + 0.5) / m), F.top, 0, 0, ((b - a) / n) * ((d - c) / m), -1);
  }
  for (let s = 0; s < 4; s++)
    for (const e of F.holes[s]) {
      const m = s === 1 || s === 2 ? -e.m : e.m,
        y = F.y + (e.y0 + e.y1) / 2,
        a = e.w * (e.y1 - e.y0) * (e.kind === "door" ? 0.5 : 1);
      s === 0 ? add(m, F.v1, y, 0, -1, a) : s === 1 ? add(U1, m, y, -1, 0, a) : s === 2 ? add(m, V0, y, 0, 1, a) : add(U0, m, y, 1, 0, a);
    }
  const n = o.P.length / 3;
  for (let i = 0; i < n; i++) {
    const dx = o.P[i * 3] + ox - h.x,
      dz = o.P[i * 3 + 2] + oz - h.z,
      y = o.P[i * 3 + 1] - h.ground,
      u = dx * sa - dz * ca,
      v = dx * ca + dz * sa,
      nx = o.N[i * 4] / 127,
      ny = o.N[i * 4 + 1] / 127,
      nz = o.N[i * 4 + 2] / 127,
      nu = nx * sa - nz * ca,
      nv = nx * ca + nz * sa;
    let l = 0.035;
    for (const w of W_) {
      const a = w[0] - u,
        b = w[1] - y,
        c = w[2] - v,
        r2 = a * a + b * b + c * c + 0.12,
        r1 = Math.sqrt(r2),
        out = Math.max(0, -(a * w[3] + b * w[6] + c * w[4]) / r1),
        on = Math.max(0, (a * nu + b * ny + c * nv) / r1),
        wall = F.cut !== null && (v - F.cut) * (w[2] - F.cut) < 0 ? 0.12 : 1;
      l += (w[5] * (out * 0.85 + 0.15) * (on * 0.8 + 0.2) * wall * 0.42) / r2;
    }
    const near = Math.min(y - F.y, F.top - y, u - U0, U1 - u, v - V0, F.v1 - v),
      ao = 0.62 + 0.38 * Math.min(1, Math.max(0, near) / 0.55);
    o.C[i * 4 + 3] = Math.min(255, 255 * (1 - Math.exp(-l * 1.5)) * ao * (o.C[i * 4 + 3] / 255));
    o.K[i * 4 + 3] = 255;
    let w = 0;
    for (const p of lamps) {
      const a = p[0] - ox - o.P[i * 3],
        b = p[1] - o.P[i * 3 + 1],
        c = p[2] - oz - o.P[i * 3 + 2],
        r2 = a * a + b * b + c * c;
      if (r2 > 160) continue;
      const r1 = Math.sqrt(r2) + 0.01,
        pv = (p[0] - h.x) * ca + (p[2] - h.z) * sa;
      w +=
        ((p[3] * (Math.max(0, (a * nx + b * ny + c * nz) / r1) * 0.82 + 0.18)) / (0.62 + r2 * 1.25)) *
        (F.cut !== null && (v - F.cut) * (pv - F.cut) < 0 ? 0.1 : 1);
    }
    o.K[i * 4 + 2] = Math.min(255, w * ao * 170);
  }
  return o;
}
