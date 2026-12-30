// Shapes: everything that stands in a world is put together from these. Frame of each shape: u to the right, y up, v out of the front.
import { dice, ease, mix, WATER } from "./rules.mjs";
import { IRON, L, mat, PALE, SIZE, WOOD } from "./mesh.mjs";

const W = (x, y, z) => [-z, y, x],
  ASH = mat(L.stone, [1.12, 1.08, 1]),
  GREY = mat(L.stone, [0.86, 0.87, 0.88]),
  GOLD = mat(L.plaster, [1.5, 1.05, 0.35]),
  BRONZE = mat(L.plaster, [0.62, 0.5, 0.3]),
  COPPER = mat(L.plaster, [0.5, 0.78, 0.7]),
  GLASS = mat(L.window, [1.05, 1.02, 0.98], { g: 0.8 }),
  DIM = mat(L.window, [0.42, 0.5, 0.6]);
const tint = (m, k) => ({ ...m, c: m.c.map((c) => c * k) });

// a wall block with a round arch through it. Frame: u across, v through
function arch(M, w, h, W2, H, D, m, inner = m) {
  const r = w / 2,
    s = h - r,
    n = 10,
    pts = [
      [-r, 0],
      [-r, s],
    ];
  for (let i = 1; i < n; i++) {
    const a = Math.PI * (1 - i / n);
    pts.push([Math.cos(a) * r, s + Math.sin(a) * r]);
  }
  pts.push([r, s], [r, 0]);
  for (const v of [D / 2, -D / 2]) {
    const f = v > 0,
      q = (a, b, c, d) => (f ? M.quad(a, b, c, d, m) : M.quad(b, a, d, c, m));
    q([-W2 / 2, -1, v], [-r, -1, v], [-r, H, v], [-W2 / 2, H, v]);
    q([r, -1, v], [W2 / 2, -1, v], [W2 / 2, H, v], [r, H, v]);
    for (let i = 2; i < pts.length - 1; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      q([a[0], a[1], v], [b[0], b[1], v], [b[0], H, v], [a[0], H, v]);
    }
  }
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    M.quad([a[0], a[1], D / 2], [a[0], a[1], -D / 2], [b[0], b[1], -D / 2], [b[0], b[1], D / 2], inner, null, 0.6);
  }
  M.quad([-W2 / 2, -1, -D / 2], [-W2 / 2, -1, D / 2], [-W2 / 2, H, D / 2], [-W2 / 2, H, -D / 2], m);
  M.quad([W2 / 2, -1, D / 2], [W2 / 2, -1, -D / 2], [W2 / 2, H, -D / 2], [W2 / 2, H, D / 2], m);
  M.quad([-W2 / 2, H, D / 2], [W2 / 2, H, D / 2], [W2 / 2, H, -D / 2], [-W2 / 2, H, -D / 2], m);
}
function teeth(M, u0, u1, y, v0, v1, m, w = 0.9, gap = 0.75, h = 0.95) {
  const n = Math.max(1, Math.round((u1 - u0 + gap) / (w + gap))),
    st = (u1 - u0 + gap) / n;
  for (let i = 0; i < n; i++) M.box(u0 + st * i, u0 + st * i + st - gap, y, y + h, v0, v1, m, "d");
}
function cap(M, w, d, y, rise, m, over = 0.5, hip = 0) {
  // roof over a block. hip: how far the ends lean in
  const a = w / 2 + over,
    b = d / 2 + over,
    r = a - Math.min(a - 0.01, hip),
    t = y + rise,
    e = y - (over * rise) / (d / 2);
  M.quad([-a, e, b], [a, e, b], [r, t, 0], [-r, t, 0], m, null, [0.85, 0.85, 1, 1]);
  M.quad([a, e, -b], [-a, e, -b], [-r, t, 0], [r, t, 0], m, null, [0.85, 0.85, 1, 1]);
  if (hip) {
    M.tri([a, e, b], [a, e, -b], [r, t, 0], m);
    M.tri([-a, e, -b], [-a, e, b], [-r, t, 0], m);
  }
  M.quad([-a, e - 0.06, -b], [a, e - 0.06, -b], [a, e - 0.06, b], [-a, e - 0.06, b], WOOD, null, 0.4);
  return r;
}
// a square tower of a city wall: a wider foot, a wider head, teeth on all four sides and slits
function keep(M, w, d, h, m) {
  const a = w / 2,
    b = d / 2,
    e = 0.05 * w,
    k = Math.max(1, h / 14),
    top = h - 3 * k,
    ao = [0.6, 0.6, 1, 1],
    side = (y0, y1, a0, b0, a1, b1) => {
      M.quad([-a0, y0, b0], [a0, y0, b0], [a1, y1, b1], [-a1, y1, b1], m, null, ao);
      M.quad([a0, y0, -b0], [-a0, y0, -b0], [-a1, y1, -b1], [a1, y1, -b1], m, null, ao);
      M.quad([a0, y0, b0], [a0, y0, -b0], [a1, y1, -b1], [a1, y1, b1], m, null, ao);
      M.quad([-a0, y0, -b0], [-a0, y0, b0], [-a1, y1, b1], [-a1, y1, -b1], m, null, ao);
    };
  side(-3, top, a + e, b + e, a - e, b - e);
  side(top - 0.6 * k, top, a - e, b - e, a, b);
  M.box(-a, a, top, h, -b, b, m);
  const t = 0.5 * k,
    g = 0.7 * k,
    H = 0.95 * k;
  teeth(M, -a, a, h, b - t, b, m, 0.9 * k, g, H);
  teeth(M, -a, a, h, -b, t - b, m, 0.9 * k, g, H);
  const n = Math.max(1, Math.round((d - 2 * t) / (1.6 * k))),
    st = (d - 2 * t) / n;
  for (let i = 0; i < n; i++)
    for (const s of [-1, 1])
      M.box(
        Math.min(s * a, s * (a - t)),
        Math.max(s * a, s * (a - t)),
        h,
        h + H,
        -b + t + st * (i + 0.22),
        -b + t + st * (i + 0.78),
        m,
        "d",
      );
  for (const y of [0.36, 0.66])
    for (const s of [-1, 1]) {
      const q = mix(a + e, a - e, y) + 0.04,
        r = mix(b + e, b - e, y) + 0.04,
        z = y * top;
      M.quad([-0.22 * k, z, s * r], [0.22 * k, z, s * r], [0.22 * k, z + 1.5 * k, s * r], [-0.22 * k, z + 1.5 * k, s * r], HOLE);
      M.quad([0.22 * k, z, s * r], [-0.22 * k, z, s * r], [-0.22 * k, z + 1.5 * k, s * r], [0.22 * k, z + 1.5 * k, s * r], HOLE);
      M.quad([s * q, z, -0.22 * k], [s * q, z, 0.22 * k], [s * q, z + 1.5 * k, 0.22 * k], [s * q, z + 1.5 * k, -0.22 * k], HOLE);
      M.quad([s * q, z, 0.22 * k], [s * q, z, -0.22 * k], [s * q, z + 1.5 * k, -0.22 * k], [s * q, z + 1.5 * k, 0.22 * k], HOLE);
    }
}
// a round tower of a city wall: a wider foot and head, slits, and teeth or a pointed roof
function drum(M, r, h, m, roof) {
  const k = Math.max(1, h / 14),
    top = h - 2.4 * k,
    n = Math.max(6, Math.round((r * 6.283) / (1.7 * k))),
    ao = (y) => 0.6 + 0.4 * ease(0, 6, y);
  M.turn(
    0,
    0,
    [
      [r * 1.12, -3],
      [r, 1.6 * k],
      [r * 0.95, top],
      [r * 1.08, top + 0.7 * k],
      [r * 1.08, h],
      [0, h],
    ],
    20,
    m,
    ao,
  );
  if (roof) {
    const R = r * 1.26,
      t = r * 2.3;
    M.turn(
      0,
      0,
      [
        [r * 1.02, h - 0.05],
        [R, h - 0.1],
        [R * 0.52, h + t * 0.46],
        [0.06, h + t],
      ],
      20,
      roof,
    );
    M.turn(
      0,
      0,
      [
        [0.06, h + t - 0.2],
        [0.04, h + t + 1.6 * k],
      ],
      5,
      IRON,
    );
  } else
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283,
        b = a + (6.283 / n) * 0.56,
        R = r * 1.08,
        q = R - 0.5 * k,
        e = h + 0.95 * k,
        at = (s, d, y) => [Math.sin(d) * s, y, Math.cos(d) * s];
      M.quad(at(R, a, h), at(R, b, h), at(R, b, e), at(R, a, e), m);
      M.quad(at(q, b, h), at(q, a, h), at(q, a, e), at(q, b, e), m);
      M.quad(at(R, a, e), at(R, b, e), at(q, b, e), at(q, a, e), m);
      M.quad(at(q, a, h), at(R, a, h), at(R, a, e), at(q, a, e), m);
      M.quad(at(R, b, h), at(q, b, h), at(q, b, e), at(R, b, e), m);
    }
  for (const y of [0.36, 0.66])
    for (let i = 0; i < 4; i++) {
      const a = i * 1.5708 + y,
        R = mix(r, r * 0.95, y) + 0.05,
        s = 0.2 * k,
        z = y * top,
        at = (d, e) => [Math.sin(a) * R + Math.cos(a) * d, e, Math.cos(a) * R - Math.sin(a) * d];
      M.quad(at(-s, z), at(s, z), at(s, z + 1.5 * k), at(-s, z + 1.5 * k), HOLE);
    }
}
// a large building in rows of windows. Frame: front to +v
function leaf(M, q, w, h, m, round = false, face = null) {
  // a closed door: painted boards, iron bands and rings. All of it goes away when the real door opens
  const on = { ...m, leaf: true },
    seam = { ...tint(m, 0.45), leaf: true },
    iron = { ...IRON, leaf: true },
    a = w / 2,
    top = (u) => (round ? h - a + Math.sqrt(Math.max(0, a * a - u * u)) : h),
    flat = (u0, u1, b0, b1, e, k) => M.quad(q(u0, b0, e), q(u1, b0, e), q(u1, b1, e), q(u0, b1, e), k);
  if (face) face(0, 0.09, on);
  else flat(-a, a, 0, h, 0.09, on);
  const n = Math.max(2, Math.round(w / 0.34));
  for (let i = 1; i < n; i++) {
    const u = -a + (i * w) / n,
      s = w > 1.6 && Math.abs(u) < 0.1 ? 0.022 : 0.009;
    flat(u - s, u + s, 0, top(u) - 0.02, 0.094, seam);
  }
  for (const y of [0.32, h * 0.48, round ? h - a - 0.1 : h - 0.5])
    for (const s of w > 1.6 ? [-1, 1] : [1]) {
      const [x0, x1] = w > 1.6 ? (s < 0 ? [-a, -0.1] : [0.1, a]) : [-a, a];
      flat(x0 + 0.03, x1 - 0.03, y, y + 0.1, 0.1, iron);
    }
  for (const s of w > 1.6 ? [-1, 1] : [1]) {
    const u = w > 1.6 ? s * 0.16 : a - 0.2,
      y = 1.05;
    for (const [x0, x1, y0, y1] of [
      [-0.07, 0.07, 0.1, 0.13],
      [-0.07, 0.07, -0.05, -0.02],
      [-0.07, -0.04, -0.02, 0.1],
      [0.04, 0.07, -0.02, 0.1],
    ])
      flat(u + x0, u + x1, y + y0, y + y1, 0.115, iron);
  }
}
// a flat wall that looks to the front, from a to b, with a hole for a door at u. Then the doorway itself: frame, closed door, three steps, and the report that a hall can stand behind it. flat: metres of terrace before the steps begin
const GATE = 1.1,
  HIGH = 3;
function cutWall(M, a, b, y0, y1, v, u, y, m, ao = () => 1, k = 2) {
  for (const [p, q, c, e] of [
    [a, u - GATE, y0, y1],
    [u + GATE, b, y0, y1],
    [u - GATE, u + GATE, y + HIGH, y1],
    [u - GATE, u + GATE, y0, y],
  ])
    if (e - c > 0.01)
      M.quad([p, c, v], [q, c, v], [q, e, v], [p, e, v], m, [p / k, c / k, q / k, c / k, q / k, e / k, p / k, e / k], [c, c, e, e].map(ao));
}
function doorway(M, u, y, v, body, c = ASH, flat = 0) {
  const wood = mat(L.wood, [1.2, 0.78, 0.52]);
  M.mark("door", u, y, v, { w: 2 * GATE, high: HIGH, body, leaf: wood, flat });
  for (const s of [-1, 1])
    M.box(Math.min(u + s * 1.1, u + s * 1.5), Math.max(u + s * 1.1, u + s * 1.5), y - 0.5, y + HIGH, v, v + 0.22, c, "bd");
  M.box(u - 1.5, u + 1.5, y + HIGH, y + HIGH + 0.5, v, v + 0.22, c, "b");
  leaf(M, (a, b, e) => [u + a, y + b, v + e], 2 * GATE, HIGH, wood);
  if (!flat)
    for (let i = 0; i < 3; i++)
      M.box(u - 2 - i * 0.3, u + 2 + i * 0.3, y - 1.6, y - i * 0.16 - 0.03, v + 0.02 + i * 0.36, v + 0.56 + i * 0.36, ASH, "bd", "u");
}
function polyGate(M, n, R, y0, y1, m, ao, y, h, c, flat) {
  const a = Math.PI / n,
    v = R * Math.cos(a);
  M.turn(
    0,
    0,
    [
      [R, y0],
      [R, y1],
    ],
    n - 1,
    m,
    ao,
    a,
    Math.PI * 2 - a,
    true,
  );
  cutWall(M, -R * Math.sin(a), R * Math.sin(a), y0, y1, v, 0, y, m, ao);
  doorway(M, 0, y, v, { r: R, sides: n, h, door: true }, c, flat);
} // the lowest part of a body with n sides, with a door in front
function block(
  M,
  w,
  d,
  h,
  {
    m = ASH,
    floors = 2,
    bay = 3.4,
    win = [1.1, 1.8],
    rise = 5,
    cover = L.tiles,
    tone = 1,
    hip = 0,
    over = 0.5,
    y0 = 0,
    lit = 5,
    seed = 1,
    door = true,
    roof = true,
  } = {},
) {
  const r = dice(w, d, seed),
    c = mat(cover, [tone, tone * 0.98, tone * 0.96]),
    step = h / floors;
  const nn = Math.max(1, Math.round((w - 1) / bay)),
    gate = door === true ? -w / 2 + 0.5 + ((w - 1) / nn) * (((nn - 1) >> 1) + 0.5) : door === false ? null : door;
  M.box(-w / 2, w / 2, y0 - 2.5, y0 + h, -d / 2, d / 2, m, gate === null ? "td" : "tdf", "y", [0.62, 1]);
  if (gate !== null) cutWall(M, -w / 2, w / 2, y0 - 2.5, y0 + h, d / 2, gate, y0, m, (y) => mix(0.62, 1, (y - y0 + 2.5) / (h + 2.5)));
  const foot = (a, b, v0, v1, skip) => M.box(a, b, y0 - 2.5, y0 + 0.9, v0, v1, GREY, skip, "u", [0.5, 0.95]),
    D = d / 2 + 0.18,
    W2 = w / 2 + 0.18;
  if (gate === null) foot(-W2, W2, -D, D, "d");
  else {
    foot(-W2, gate - 1.5, d / 2, D, "db");
    foot(gate + 1.5, W2, d / 2, D, "db");
    foot(-W2, W2, -D, -d / 2, "df");
    foot(-W2, -w / 2, -d / 2, d / 2, "dfbr");
    foot(w / 2, W2, -d / 2, d / 2, "dfbl");
  }
  for (let f = 1; f <= floors; f++) {
    const y = y0 + step * f,
      c = tint(m, 1.08),
      e = 0.14,
      band = (a, b, v0, v1, skip) => M.box(a, b, y - 0.22, y, v0, v1, c, skip, "u", 0.9);
    if (f === floors) band(-w / 2 - e, w / 2 + e, -d / 2 - e, d / 2 + e, "");
    else {
      band(-w / 2 - e, w / 2 + e, d / 2, d / 2 + e, "b");
      band(-w / 2 - e, w / 2 + e, -d / 2 - e, -d / 2, "f");
      band(-w / 2 - e, -w / 2, -d / 2, d / 2, "fbr");
      band(w / 2, w / 2 + e, -d / 2, d / 2, "fbl");
    }
  }
  const side = (len, put) => {
    const n = Math.max(1, Math.round((len - 1) / bay)),
      st = (len - 1) / n;
    for (let f = 0; f < floors; f++)
      for (let i = 0; i < n; i++) put(-len / 2 + 0.5 + st * (i + 0.5), y0 + step * f + Math.max(0.9, (step - win[1]) * 0.5), f, i, n);
  };
  const one = (p, s, y) => {
    const g = r() * 10 < lit ? GLASS : DIM,
      a = win[0] / 2,
      H = win[1];
    M.quad(
      p(s - a - 0.16, y - 0.16, 0.03),
      p(s + a + 0.16, y - 0.16, 0.03),
      p(s + a + 0.16, y + H + 0.2, 0.03),
      p(s - a - 0.16, y + H + 0.2, 0.03),
      tint(m, 1.18),
    );
    M.quad(p(s - a, y, 0.05), p(s + a, y, 0.05), p(s + a, y + H, 0.05), p(s - a, y + H, 0.05), g, [
      0,
      0,
      1,
      0,
      1,
      H > 2.4 ? 2 : 1,
      0,
      H > 2.4 ? 2 : 1,
    ]);
  };
  side(w, (s, y, f, i, n) => {
    if (!(door && f === 0 && i === (n - 1) >> 1)) one((a, b, e) => [a, b, d / 2 + e], s, y);
    one((a, b, e) => [-a, b, -d / 2 - e], s, y);
  });
  side(d, (s, y) => {
    one((a, b, e) => [w / 2 + e, b, -a], s, y);
    one((a, b, e) => [-w / 2 - e, b, a], s, y);
  });
  if (gate !== null) doorway(M, gate, y0, d / 2, { w, d, h, door: true }, tint(m, 1.15));
  if (!roof) return;
  const ridge = cap(M, w, d, y0 + h, rise, c, over, hip);
  if (!hip)
    for (const s of [1, -1]) {
      const a = [(s * w) / 2, y0 + h, (s * d) / 2],
        b = [(s * w) / 2, y0 + h, (-s * d) / 2];
      M.tri(a, b, [(s * w) / 2, y0 + h + rise, 0], m);
    }
  return ridge;
}
const dome = (r, y, h, n = 8) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((i / n) * Math.PI) / 2;
    return [Math.cos(a) * r, y + Math.sin(a) * h];
  });
function turret(M, u, v, r, h, roof, m = ASH, cover = L.slate, y0 = -2) {
  M.turn(
    u,
    v,
    [
      [r * 1.08, y0],
      [r, 1.5],
      [r, h],
      [r * 1.12, h + 0.3],
      [r * 1.12, h + 0.9],
    ],
    14,
    m,
    (y) => 0.6 + 0.4 * ease(0, 5, y),
  );
  M.turn(
    u,
    v,
    [
      [r * 1.3, h + 0.7],
      [r * 0.5, h + 0.7 + roof * 0.5],
      [0.05, h + 0.7 + roof],
    ],
    14,
    mat(cover, [1, 0.98, 0.97]),
  );
  for (let i = 0; i < 4; i++)
    for (let y = 3.4; y < h - 1.2; y += 4.4) {
      const a = i * 1.571 + y * 0.5,
        c = Math.sin(a),
        s = Math.cos(a),
        q = r + 0.06;
      M.quad(
        [u + c * q - s * 0.28, y, v + s * q + c * 0.28],
        [u + c * q + s * 0.28, y, v + s * q - c * 0.28],
        [u + c * q + s * 0.28, y + 1.3, v + s * q - c * 0.28],
        [u + c * q - s * 0.28, y + 1.3, v + s * q + c * 0.28],
        (i + (y | 0)) % 2 ? GLASS : DIM,
        [0, 0, 0.5, 0, 0.5, 1, 0, 1],
      );
    }
}
const columns = (M, u0, u1, v, h, n, m = ASH) => {
  for (let i = 0; i < n; i++) {
    const u = mix(u0, u1, n > 1 ? i / (n - 1) : 0.5);
    M.box(u - 0.5, u + 0.5, -0.6, 0.25, v - 0.5, v + 0.5, m, "d");
    M.turn(
      u,
      v,
      [
        [0.42, 0.25],
        [0.36, h * 0.5],
        [0.32, h - 0.5],
        [0.5, h - 0.3],
      ],
      10,
      m,
      (y) => 0.65 + 0.35 * ease(0, 3, y),
    );
    M.box(u - 0.52, u + 0.52, h - 0.3, h, v - 0.52, v + 0.52, m);
  }
};
// a boat. Large ones with a mast are ships: castles at both ends, two masts and ropes. mast 2: the sail is set
// Two lines from the stern (-1) to the bow (1), how wide the side is and how high, and all parts follow them
function boat(M, x, z, a, s, mast, c) {
  M.frame(x, WATER + 0.1, z, a);
  const ship = s > 1.2 && mast,
    m = mat(L.wood, c),
    SAIL = mat(L.cloth, [1.12, 1.04, 0.88]),
    wide = (t) => 1.3 * (t < 0 ? 1 - 0.3 * t * t : Math.max(0.02, 1 - t ** 2.6) ** 0.8),
    rail = (t) => 0.66 + (t < 0 ? 0.39 : 0.56) * t * t,
    at = (t, y, k = 1) => [wide(t) * k * s, y * s, (4.4 * t + 0.4 * Math.max(0, t) ** 5 * y) * s],
    line = (from, to, n) => Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n),
    both = (p, uv = p.flatMap(([u, y, v]) => [y / SIZE[L.wood], (u + v) / SIZE[L.wood]])) => {
      M.quad(...p, m, uv, [0.6, 0.6, 1, 1]); // its planks run along the ship
      M.quad(p[1], p[0], p[3], p[2], m, null, 0.6);
    },
    // the planks on both sides. rows: height at t and share of the width, from below
    side = (ts, rows) => {
      for (let i = 1; i < ts.length; i++)
        for (let j = 1; j < rows.length; j++) {
          const p = [at(ts[i], ...rows[j - 1](ts[i])), at(ts[i - 1], ...rows[j - 1](ts[i - 1])), at(ts[i - 1], ...rows[j](ts[i - 1])), at(ts[i], ...rows[j](ts[i]))],
            q = p.map(([u, y, v]) => [-u, y, v]);
          both(p);
          both([q[1], q[0], q[3], q[2]]);
        }
    },
    deck = (ts, y, k = 0.97) => {
      for (let i = 1; i < ts.length; i++) {
        const [p, q] = [at(ts[i - 1], y(ts[i - 1]), k), at(ts[i], y(ts[i]), k)];
        M.quad([-p[0], p[1], p[2]], [-q[0], q[1], q[2]], q, p, PALE, null, 0.7);
      }
    },
    trim = (ts, y, k, r, of) => {
      for (const e of [1, -1])
        tube(
          M,
          ts.map((t) => at(t, y(t), k)).map(([u, h, v]) => [e * u, h, v]),
          r * s,
          of,
          4,
          [0, 1, 0],
        );
    },
    rope = (...p) =>
      tube(
        M,
        p.map((q) => q.map((n) => n * s)),
        0.018 * s,
        IRON,
        3,
        [1, 0, 0],
      ),
    spar = (y, v, w, r, of = WOOD) =>
      tube(
        M,
        [-w, 0, w].map((u) => [u * s, y * s, v * s]),
        [r * 0.5 * s, r * s, r * 0.5 * s],
        of,
        6,
      ),
    pole = (v, r, h) =>
      M.turn(
        0,
        v * s,
        [
          [r * s, 0],
          [r * 0.5 * s, h * s],
        ],
        6,
        WOOD,
      );
  const all = line(-1, 1, 12),
    hull = [() => [-0.3, 0.6], (t) => [0.3 * rail(t), 0.9], (t) => [rail(t), 1]];
  side(all, hull);
  for (let j = 1; j < 3; j++) {
    const [p, q] = [at(-1, ...hull[j - 1](-1)), at(-1, ...hull[j](-1))];
    both([p, [-p[0], p[1], p[2]], [-q[0], q[1], q[2]], q]);
  }
  trim(all, rail, 1, 0.045, PALE);
  if (!ship) {
    deck(all, () => 0.22, 0.86);
    for (const v of [-1.6, 0.3, 1.7]) M.box(-1.1 * s, 1.1 * s, 0.5 * s, 0.56 * s, v * s - 0.13, v * s + 0.13, PALE);
  } else {
    trim(all, (t) => 0.58 * rail(t), 0.97, 0.04, tint(m, 0.6));
    deck(all, (t) => rail(t) - 0.3);
    for (const [from, to, h] of [
      [-1, -0.44, 0.85],
      [0.6, 1, 0.42],
    ]) {
      const ts = line(from, to, 4),
        inner = from < 0 ? to : from,
        up = (k) => (t) => [rail(t) + h * k, 1 - 0.06 * k],
        [u, y, v] = at(inner, rail(inner) + h, 0.94);
      side(ts, [up(0), up(1)]);
      deck(ts, (t) => rail(t) + h - 0.16, 0.94);
      trim(ts, (t) => rail(t) + h, 0.94, 0.045, PALE);
      M.box(-u, u, (rail(inner) - 0.3) * s, y, v - 0.03 * s, v + 0.03 * s, m, "");
      if (from > 0) continue;
      const [w, top, end] = at(-1, rail(-1) + h, 0.94);
      M.box(-w, w, rail(-1) * s, top, end - 0.03 * s, end + 0.03 * s, m, "");
      for (const k of [-0.5, 0, 0.5]) M.box((k - 0.13) * s, (k + 0.13) * s, (rail(-1) + 0.2) * s, (rail(-1) + 0.6) * s, end - 0.06 * s, end, GLASS, "f");
    }
    // the front mast with its sail rolled up, the spar over the bow, and the ropes
    pole(2.3, 0.08, 4.9);
    spar(4.1, 2.36, 1.5, 0.05);
    spar(3.97, 2.42, 1.35, 0.13, SAIL);
    tube(
      M,
      [
        [0, 1.2 * s, 3.9 * s],
        [0, 2.2 * s, 6 * s],
      ],
      [0.08 * s, 0.04 * s],
      WOOD,
      6,
      [1, 0, 0],
    );
    rope([0, 6.5, 0.1], [0, 4.8, 2.3], [0, 2.2, 6]);
    rope([0, 6.5, 0.1], [0, rail(-1) + 0.85, -4.3]);
    for (const [mid, h] of [
      [0.1, 5.4],
      [2.3, 4.2],
    ])
      for (const e of [1, -1])
        for (const d of [-0.75, -0.3]) {
          const t = (mid + d) / 4.4;
          rope([0, h, mid], [e * wide(t), rail(t), mid + d]);
        }
    M.turn(
      0,
      0.1 * s,
      [
        [0.1, 5.55],
        [0.3, 5.75],
        [0.32, 6],
      ].map((q) => q.map((n) => n * s)),
      8,
      m,
    );
  }
  if (!mast) return;
  pole(0.1, 0.1, 6.7);
  spar(5.2, 0.18, 2.15, 0.07);
  if (mast < 2) return spar(5.05, 0.24, 1.95, 0.16, SAIL);
  const n = 6,
    q = (u, j) => [u * s * (2 - 0.06 * j), (5.18 - (3.1 * j) / n) * s, (0.24 + 0.8 * Math.sin((Math.PI * j) / n) ** 0.8 * (1 - 0.4 * u * u)) * s];
  for (let j = 0; j < n; j++)
    for (const b of [-0.5, 0, 0.5, 1]) {
      const p = [q(b - 0.5, j + 1), q(b, j + 1), q(b, j), q(b - 0.5, j)];
      M.quad(...p, SAIL);
      M.quad(p[1], p[0], p[3], p[2], SAIL, null, 0.85);
    }
}

const TEAL = mat(L.plaster, [0.34, 0.66, 0.62]),
  SAFFRON = mat(L.plaster, [1.34, 0.86, 0.32]),
  CREAM = mat(L.plaster, [1.1, 1.03, 0.88]),
  CORAL = mat(L.plaster, [1.2, 0.56, 0.44]),
  KETTLE = mat(L.plaster, [1.16, 0.52, 0.27]),
  FIRE = mat(L.window, [1.9, 1.1, 0.5], { g: 1 }),
  GLOW = mat(L.window, [1.6, 1.3, 0.8], { g: 1 }),
  HOLE = mat(L.wood, [0.22, 0.18, 0.15]),
  FLAG = (c) => mat(L.cloth, c, { s: 0.5 });
// a body with n flat sides, one of them to the front; a window or panel on each side; a thick round plate that looks to the front; a bent pipe; rows of windows; a weather vane
const poly = (M, n, line, m, ao = 1, u = 0, v = 0) => M.turn(u, v, line, n, m, ao, -Math.PI / n, Math.PI * 2 - Math.PI / n, true);
function girdle(M, n, R, y, w, h, m, u = 0, v = 0, off = 0.06, t = 0) {
  const q = R * Math.cos(Math.PI / n) + off,
    a = w / 2;
  for (let i = 0; i < n; i++) {
    const e = (i / n) * 6.283185,
      c = Math.sin(e),
      s = Math.cos(e),
      k = typeof m === "function" ? m(i) : m,
      U = u + c * q + s * t,
      V = v + s * q - c * t;
    if (k)
      M.quad([U - s * a, y, V + c * a], [U + s * a, y, V - c * a], [U + s * a, y + h, V - c * a], [U - s * a, y + h, V + c * a], k, [
        0,
        0,
        1,
        0,
        1,
        h > 2.4 ? 2 : 1,
        0,
        h > 2.4 ? 2 : 1,
      ]);
  }
}
function wheel(M, u, y, v, r, t, m, n = 20) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283185,
      b = ((i + 1) / n) * 6.283185,
      p = (e, s) => [u + Math.cos(e) * r, y + Math.sin(e) * r, v + (s * t) / 2];
    M.tri([u, y, v + t / 2], p(a, 1), p(b, 1), m);
    M.tri([u, y, v - t / 2], p(b, -1), p(a, -1), m);
    M.quad(p(a, 1), p(a, -1), p(b, -1), p(b, 1), m);
  }
}
function tube(M, pts, rad, m, n = 8, up = [0, 0, 1]) {
  const x3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    one = (a) => {
      const l = Math.hypot(...a) || 1;
      return a.map((q) => q / l);
    },
    rings = pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)],
        b = pts[Math.min(pts.length - 1, i + 1)],
        t = one([b[0] - a[0], b[1] - a[1], b[2] - a[2]]),
        e = one(x3(t, up)),
        f = x3(t, e),
        r = Array.isArray(rad) ? rad[i] : rad;
      return Array.from({ length: n }, (_, j) => {
        const q = (j / n) * 6.283185;
        return [0, 1, 2].map((w) => p[w] + (e[w] * Math.cos(q) + f[w] * Math.sin(q)) * r);
      });
    });
  for (let i = 1; i < rings.length; i++)
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      M.quad(rings[i - 1][j], rings[i - 1][k], rings[i][k], rings[i][j], m, null, 0.92);
    }
}
function panes(M, u0, u1, y0, v, nx, ny, sy, w, h, r, s = 1, lit = 5) {
  const q = (u, y, e, a, b) => [
      [u - a * s, y - b, v + s * e],
      [u + a * s, y - b, v + s * e],
      [u + a * s, y + h + b, v + s * e],
      [u - a * s, y + h + b, v + s * e],
    ],
    k = h > 2.4 ? 2 : 1;
  for (let f = 0; f < ny; f++)
    for (let i = 0; i < nx; i++) {
      const u = mix(u0, u1, (i + 0.5) / nx),
        y = y0 + f * sy;
      M.quad(...q(u, y, 0.04, w / 2 + 0.16, 0.16), CREAM);
      M.quad(...q(u, y, 0.07, w / 2, 0), r() * 10 < lit ? GLASS : DIM, [0, 0, 1, 0, 1, k, 0, k]);
    }
}
const vane = (M, u, y, v) => {
  M.turn(
    u,
    v,
    [
      [0.09, y],
      [0.05, y + 3.6],
    ],
    5,
    IRON,
  );
  M.box(u - 1.3, u + 1.3, y + 2.7, y + 2.8, v - 0.03, v + 0.03, GOLD);
  M.box(u - 1.8, u - 1.1, y + 2.4, y + 3.1, v - 0.02, v + 0.02, GOLD);
  M.tri([u + 1.3, y + 2.35, v], [u + 2.1, y + 2.75, v], [u + 1.3, y + 3.15, v], GOLD);
  M.tri([u + 1.3, y + 3.15, v], [u + 2.1, y + 2.75, v], [u + 1.3, y + 2.35, v], GOLD);
};

export {
  W,
  ASH,
  GREY,
  GOLD,
  BRONZE,
  COPPER,
  GLASS,
  DIM,
  tint,
  arch,
  teeth,
  keep,
  drum,
  cap,
  dome,
  turret,
  columns,
  boat,
  TEAL,
  SAFFRON,
  CREAM,
  CORAL,
  KETTLE,
  FIRE,
  GLOW,
  HOLE,
  FLAG,
  poly,
  girdle,
  wheel,
  leaf,
  cutWall,
  doorway,
  polyGate,
  tube,
  panes,
  vane,
  block,
};
