// The rules of the city. What a place is follows only from where it is, so it is the same each time you come back. No drawing here.

export function dice(x, y, k = 0) {
  // a row of numbers that belongs to one place
  let s = (Math.imul(Math.round(x * 10), 374761393) + Math.imul(Math.round(y * 10), 668265263) + Math.imul(k, 1274126177)) | 0;
  s = Math.imul(s ^ (s >>> 13), 1274126177);
  s ^= s >>> 16;
  const r = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.in = (a, b) => a + (b - a) * r();
  r.int = (a, b) => Math.floor(r.in(a, b + 1));
  r.pick = (l) => l[Math.floor(r() * l.length)];
  r.is = (p) => r() < p;
  return r;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)),
  ease = (a, b, v) => {
    const t = clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  },
  mix = (a, b, t) => a + (b - a) * t;
export { clamp, ease, mix };

// ---- the land
export const WATER = -2.3;
const near = (px, pz, ax, az, bx, bz) => {
  const dx = bx - ax,
    dz = bz - az,
    t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return [Math.hypot(px - ax - dx * t, pz - az - dz * t), t];
};
export { near };
export const inside = (line, x, z) => {
  let on = false;
  for (let i = 0, j = line.length - 1; i < line.length; j = i++) {
    const [a, b] = line[i],
      [c, d] = line[j];
    if (b > z !== d > z && x < ((c - a) * (z - b)) / (d - b) + a) on = !on;
  }
  return on;
};
const ring = (line, x, z) => {
  let d = 1e18;
  for (let i = 0, j = line.length - 1; i < line.length; j = i++) {
    const a = x - line[j][0],
      b = z - line[j][1],
      u = line[i][0] - line[j][0],
      v = line[i][1] - line[j][1],
      t = clamp((a * u + b * v) / (u * u + v * v || 1), 0, 1),
      q = (a - t * u) ** 2 + (b - t * v) ** 2;
    if (q < d) d = q;
  }
  return Math.sqrt(d); // near() for a whole line, without a list for each piece: the land asks this a million times
};
const wave = (x, z) =>
  7 * Math.sin(x / 210 + 1.3) * Math.sin(z / 190 - 0.4) +
  5 * Math.sin(x / 97 - z / 131) +
  11 * Math.sin(x / 520 + z / 610 + 2) +
  2 * Math.sin(z / 61 + 1) * Math.sin(x / 73);

// The picture of the ground from above, three numbers for each square metre: metres inside a street × 10, metres inside the water × 6, how green it is. The page has it as "plot"
export const plotter =
  ([x0, z0, w, h], data) =>
  (x, z, c) => {
    const a = clamp(x - x0 - 0.5, 0, w - 1.001),
      b = clamp(z - z0 - 0.5, 0, h - 1.001),
      i = a | 0,
      j = b | 0,
      u = a - i,
      v = b - j,
      n = (j * w + i) * 3 + c,
      m = w * 3;
    return mix(mix(data[n], data[n + 3], u), mix(data[n + m], data[n + m + 3], u), v) - 128;
  };
export function land(city, rise = () => 0, plot) {
  // hills, water and the edge of the city are data: rings of points in metres. rise: the height of the mountains (floors.mjs). plot: the picture of the ground, which knows the shore and the streets better
  const [gx, gz, gw, gh] = city.ground,
    { hills, water, wall, edge = wall, stream: way } = city,
    beach = city.scene?.beach,
    xs = edge.map((p) => p[0]),
    west = Math.min(...xs),
    east = Math.max(...xs);
  const stream = (x) => {
    const [a, b, k] = x > 0 ? way.east : way.west;
    return b + k * (x - a) + 70 * Math.sin((x - a) / 330);
  }; // the river outside the walls
  const toWall = (x, z) => ring(edge, x, z) * (inside(edge, x, z) ? -1 : 1),
    toWater = (x, z, lines = water) => {
      let d = 1e3,
        on = false;
      for (const q of lines) {
        d = Math.min(d, ring(q, x, z));
        if (inside(q, x, z)) on = !on;
      }
      return on ? -d : d;
    };
  const S = 8,
    X0 = gx - 60,
    Z0 = gz - 60,
    NX = Math.ceil((gw + 120) / S),
    NZ = Math.ceil((gh + 120) / S),
    table = (f) => Float32Array.from({ length: NX * NZ }, (_, n) => f(X0 + (n % NX) * S, Z0 + Math.floor(n / NX) * S)),
    g0 = table(toWall),
    g1 = table(toWater), // distances on a grid of 8 m, negative inside
    known = (x, z) => x > X0 && z > Z0 && x < X0 + NX * S && z < Z0 + NZ * S,
    rough = water.map((q) => q.filter(([x, z], i) => i % Math.ceil(q.length / 48) === 0 || (!known(x, z) && Math.hypot(x, z) < 2000))); // the grid knows its own shore. Behind it each bend counts, as far as one can see
  const grid = (g, x, z) => {
    const a = (x - X0) / S,
      b = (z - Z0) / S,
      i = Math.floor(a),
      j = Math.floor(b);
    if (i < 0 || j < 0 || i >= NX - 1 || j >= NZ - 1) return null;
    const u = a - i,
      v = b - j,
      n = j * NX + i;
    return mix(mix(g[n], g[n + 1], u), mix(g[n + NX], g[n + NX + 1], u), v);
  };
  const outside = (x, z) => grid(g0, x, z) ?? toWall(x, z);
  const river = (x, z) => {
    const seen = !plot || beach || outside(x, z) > 0 ? 99 : -plot(x, z, 1) / 6;
    if (Math.abs(seen) < 20) return seen;
    if (!way || (x >= west + 6 && x <= east - 6)) {
      const d = grid(g1, x, z) ?? toWater(x, z, rough);
      return Math.abs(d) < 12 && known(x, z) ? toWater(x, z) : d; // a narrow stream runs between the points of the grid
    }
    const slope = (stream(x + 2) - stream(x - 2)) / 4;
    return Math.abs(z - stream(x)) / Math.hypot(1, slope) - way.half;
  }; // metres to the water, negative in it
  let tall = 1;
  function raw(x, z, r = river(x, z)) {
    // the ground without the water, r metres from it
    let h = 0.15;
    for (const [a, b, w, t] of hills) h += tall * t * Math.exp(-((x - a) ** 2 + (z - b) ** 2) / (2 * w * w));
    const o = outside(x, z);
    h *= ease(8, 110, r);
    if (o > 0) {
      h = h * (1 - ease(0, 260, o)) + (wave(x, z) + 9) * ease(4, 320, o) * ease(12, 170, r);
      const u = h + 1.4;
      if (u < 3) h = mix(h, (u < -3 ? 0 : (u + 3) ** 2 / 12) - 1.4, ease(0, 60, o));
    } // valleys end above the water
    return h + rise(x, z);
  }
  {
    let most = 0;
    for (const [, , , l] of city.edges ?? [])
      for (let i = 1; i < l.length; i++) {
        const [a, b] = [l[i - 1], l[i]],
          d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (d > 3) most = Math.max(most, Math.abs(raw(...a) - raw(...b)) / d);
      }
    tall = Math.min(1, 0.15 / most);
  } // hills are as high as their streets allow
  // level ground under large buildings. From its edge the land rises or falls by one metre in ten at most, and neighbours agree on their heights first
  const UP = 0.1,
    away = (q, x, z) => {
      const dx = x - q.x,
        dz = z - q.z;
      return Math.hypot(Math.max(0, Math.abs(dx * q.s - dz * q.c) - q.w), Math.max(0, Math.abs(dx * q.c + dz * q.s) - q.d));
    };
  const level = (city.places ?? [])
      .filter((p) => p.flat && p.at)
      .map((p, i, _, a = p.a ?? Math.PI / 2) => ({
        x: p.at[0],
        z: p.at[1],
        c: Math.cos(a),
        s: Math.sin(a),
        w: p.size[0] / 2 + 3,
        d: p.size[1] / 2 + 3,
        y: raw(...p.at),
      })),
    rim = (q) =>
      Array.from({ length: 16 }, (_, i, t = i / 2.546) => {
        const u = clamp(Math.sin(t) * 1.42, -1, 1) * q.w,
          v = clamp(Math.cos(t) * 1.42, -1, 1) * q.d;
        return [q.x + q.s * u + q.c * v, q.z - q.c * u + q.s * v];
      });
  const pairs = level.flatMap((p, i) =>
    level.slice(i + 1).map((q) => [p, q, UP * Math.min(...rim(p).map((e) => away(q, ...e)), ...rim(q).map((e) => away(p, ...e)))]),
  );
  for (let i = 0; i < 80; i++)
    for (const [p, q, most] of pairs) {
      const over = Math.abs(p.y - q.y) - most;
      if (over > 0) {
        const k = (Math.sign(p.y - q.y) * over) / 2;
        p.y -= k;
        q.y += k;
      }
    }
  const flat = level.length
    ? (x, z, r) => {
        let lo = -1e3,
          hi = 1e3;
        for (const q of level) {
          const e = away(q, x, z) * UP;
          if (q.y - e > lo) lo = q.y - e;
          if (q.y + e < hi) hi = q.y + e;
        }
        return clamp(raw(x, z, r), lo, hi);
      }
    : raw;
  // ---- the shore. The ground goes down into the water by itself, on up to 10 m of free land. Where the town stands at the water, there is no such land, and a quay holds the ground
  const square = (x, z) => Math.floor(x / 32) * 9999 + Math.floor(z / 32),
    post = (map, x, z, R, q) => {
      for (let i = x - R; i < x + R + 32; i += 32)
        for (let j = z - R; j < z + R + 32; j += 32) map.get(square(i, j))?.push(q) ?? map.set(square(i, j), [q]);
    }; // each square of 32 m knows what is near
  const firm = new Map(),
    box = (x, z, a, w, d, r = 0) => post(firm, x, z, Math.hypot(w, d) + r + 12, { x, z, c: Math.cos(a), s: Math.sin(a), w, d, r }),
    rod = ([ax, az], [bx, bz], d) => box((ax + bx) / 2, (az + bz) / 2, Math.atan2(bx - ax, az - bz), Math.hypot(bx - ax, bz - az) / 2, d);
  for (const [x, z, a, front, deep] of city.houses ?? []) box(x / 10, z / 10, a / 1000, front / 200, deep / 200);
  for (const { at, size, a = Math.PI / 2 } of [...(city.places ?? []), ...(city.things ?? [])])
    if (at && size) box(...at, a, size[0] / 2, size[1] / 2);
  for (const { at, r } of city.models ?? []) box(...at, 0, 0, 0, r);
  for (const { line } of city.squares ?? []) line.forEach((p, i) => rod(line.at(i - 1), p, 0));
  wall.forEach((p, i) => city.open?.includes(i) || rod(p, wall[(i + 1) % wall.length], 2));
  for (const [p, q, wide = 3.4] of city.piers ?? []) rod(p, q, wide / 2 + 3);
  for (const { line, wide } of city.bridges ?? []) rod(line[0], line.at(-1), wide / 2 + 3);
  const free = ([x, z]) => {
    const o = outside(x, z);
    if (o > 8) return 10;
    let d = plot ? -plot(x, z, 0) / 10 : 11;
    for (const q of firm.get(square(x, z)) ?? []) d = Math.min(d, away(q, x, z) - q.r);
    return mix(clamp(d - 1, 0, 10), 10, ease(-3, 8, o));
  }; // metres of free land behind a point of the shore
  const banks = new Map();
  for (const q of beach ? [] : water) {
    const p = q.flatMap((a, i) => {
        const b = q[(i + 1) % q.length],
          n = Math.min(outside(...a), outside(...b)) > 99 ? 1 : Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4);
        return Array.from({ length: n }, (_, k) => [mix(a[0], b[0], k / n), mix(a[1], b[1], k / n)]);
      }),
      w = p.map(free),
      N = p.length;
    for (const way of [1, N - 1])
      for (let i = 0, a = 0; i < 2 * N; i++) {
        const b = (a + way) % N;
        w[b] = Math.min(w[b], w[a] + 0.3 * Math.hypot(p[b][0] - p[a][0], p[b][1] - p[a][1]));
        a = b;
      } // 3 m more on 10 m of shore: a quay ends as a ramp, and a short gap in it stays stone
    p.forEach((a, i) => {
      const j = (i + 1) % N,
        b = p[j];
      post(banks, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.min(200, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2) + 22, [
        ...a,
        ...b,
        w[i],
        w[j],
      ]);
    });
  }
  const room = (x, z, r) => {
    if (beach || r < -12 || r > 10 || outside(x, z) > 8) return 10;
    let w = 10;
    for (const [ax, az, bx, bz, a, b] of banks.get(square(x, z)) ?? []) {
      const [d, t] = near(x, z, ax, az, bx, bz);
      w = Math.min(w, mix(a, b, t) + d - Math.abs(r));
    }
    return Math.max(0, w);
  };
  const quay = (x, z) => (outside(x, z) > 8 ? 0 : 1 - ease(2, 5, room(x, z, river(x, z))));
  const height = (x, z) => {
    const r = river(x, z),
      h = flat(x, z, r),
      w = room(x, z, r);
    return r > 10 || w <= 2 ? h : mix(h, mix(-4.2, 0.15, ease(-0.9 * w, w, r)) + (h - 0.15) * ease(0, w, r), ease(2, 5, w));
  }; // the shore is where the ground meets the water, also below a mountain
  return { height, rise, outside, river, quay, stream, west, east, look: (i) => city.districts[i]?.look ?? city.country, trades: city.life?.trades };
}

// ---- houses
const PLASTER = [
    [1.02, 0.97, 0.86],
    [1, 0.9, 0.74],
    [0.95, 0.84, 0.72],
    [0.9, 0.9, 0.85],
    [0.86, 0.79, 0.67],
    [1.04, 1, 0.93],
    [0.98, 0.8, 0.62],
  ],
  BRIGHT = [
    [0.74, 0.86, 0.82],
    [1.02, 0.74, 0.58],
    [0.8, 0.85, 0.95],
    [0.88, 0.92, 0.72],
    [1.02, 0.88, 0.5],
  ];
const USUAL = [
  "baker",
  "potter",
  "chandler",
  "tailor",
  "smith",
  "tavern",
  "butcher",
  "cobbler",
  "bookseller",
  "grocer",
  "clockmaker",
  "candle maker",
].map((t) => [t, t]);
export const WALL = { timber: 0, stone: 1, brick: 5, planks: 3, plaster: 0 };

// colors from a painting, [r, g, b] of 0 to 255, on a surface picture with its own mean color.
export const MEAN = {
  plaster: [0.529, 0.406, 0.281],
  stone: [0.277, 0.204, 0.14],
  tiles: [0.173, 0.083, 0.049],
  wood: [0.104, 0.069, 0.046],
  boards: [0.54, 0.54, 0.54], // painted wood: only the grain is left of the picture (glsl.mjs)
  brick: [0.243, 0.084, 0.046],
  slate: [0.102, 0.114, 0.142],
  cloth: [0.636, 0.568, 0.449],
  earth: [0.161, 0.102, 0.051],
  grass: [0.141, 0.165, 0.036],
  field: [0.375, 0.248, 0.054],
  straw: [0.282, 0.188, 0.066],
};
const linear = (v) => {
  const a = v / 255;
  return a <= 0.04045 ? a / 12.92 : ((a + 0.055) / 1.055) ** 2.4;
};
export const dyed = (on, rgb, k = 1) => rgb.map((v, i) => (linear(v) / MEAN[on][i]) * k);

export function house(q, land) {
  // q: one row of city.houses. Behind the first eight numbers a house from a painting has more: ridge (0: gable to the street, 1: along it), height of the eave in cm, rise of the roof in cm for each metre, color of the roof
  const x = q[0] / 10,
    z = q[1] / 10,
    a = q[2] / 1000,
    f = q[3] / 100,
    d = q[4] / 100,
    floors = q[5],
    red = q[7],
    r = dice(x, z),
    s = land.look(q[6]),
    out = [Math.cos(a), Math.sin(a)],
    right = [Math.sin(a), -Math.cos(a)];
  const g = land.height(x + (out[0] * d) / 2, z + (out[1] * d) / 2),
    low = Math.min(
      ...[
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([i, j]) => land.height(x + (right[0] * i * f) / 2 + (out[0] * j * d) / 2, z + (right[1] * i * f) / 2 + (out[1] * j * d) / 2)),
    );
  let pick = r(),
    wall = "timber";
  for (const [i, n] of ["timber", "stone", "brick", "planks", "plaster"].entries()) {
    if (pick < s.walls[i]) {
      wall = n;
      break;
    }
    pick -= s.walls[i];
  }
  const crooked = s.crooked,
    upper = wall !== "timber" && r.is(s.upper) ? "timber" : wall,
    plain = (r.is(s.bright) ? r.pick(BRIGHT) : r.pick(s.paint ?? PLASTER)).map((c) => c * s.shade * r.in(0.95, 1.05)),
    tone = q[12] ? dyed("plaster", q[12]) : plain;
  const shop = r.is(s.shops) && f > 4.8,
    [keeper, trade] = shop ? r.pick(land.trades ?? USUAL) : [null, null], // what people call the keeper, and the shop that it looks like
    tall = [r.in(2.75, 3.15) + (shop ? 0.15 : 0)];
  for (let i = 1; i < floors; i++) tall.push(r.in(2.4, 2.72));
  const seen = q.length > 8,
    fit = seen ? (Math.max(q[9] / 100, 2.3 * floors + 0.14) - 0.14) / tall.reduce((a, b) => a + b) : 1;
  tall.forEach((v, i) => (tall[i] = v * fit));
  const push = wall === "stone" || s.flat || seen ? 0 : r.is(0.35 + crooked * 0.5) ? r.in(0.2, 0.32 + crooked * 0.22) : 0,
    levels = [];
  let y = 0.14,
    o = 0; // upper floors reach out over the street
  for (let i = 0; i < floors; i++) {
    if (i) o += i === 1 || r.is(0.5) ? push : 0;
    levels.push({ y0: y, y1: (y += tall[i]), out: o, wall: i ? upper : wall });
  }
  const n = Math.max(2, Math.round(f / r.in(1.45, 1.9))),
    bay = f / n,
    door = shop ? (r.is(0.5) ? 0 : n - 1) : r.int(0, n - 1),
    holes = []; // openings in the front: from left to right as you look at the house
  const open = s.glass === 0, // no glass: small windows, and high above the street
    wide = Math.min(bay - 0.42, r.in(0.72, 1)) * (open ? 0.85 : 1),
    high = r.in(1, 1.3),
    [foot, part] = open ? [1.5, 0.55] : [1.02, 0.92],
    blank = s.blank,
    shutters = r.is(s.shutters) && bay > 1.55;
  for (let i = 0; i < n; i++) {
    const m = -f / 2 + bay * (i + 0.5);
    if (i === door) holes.push({ level: 0, m, w: Math.min(1.08, bay - 0.34), y0: 0, y1: 2.06, kind: "door" });
    else if (shop && !holes.some((h) => h.kind === "shop") && i !== door) {
      const span = n > 2 ? Math.min(n - 1, 2) : 1,
        c = door === 0 ? i + (span - 1) / 2 : i + (span - 1) / 2;
      holes.push({
        level: 0,
        m: -f / 2 + bay * (c + 0.5),
        w: bay * span - 0.4,
        y0: 0.72,
        y1: Math.min(2.28, tall[0] - 0.22),
        kind: "shop",
      });
      i += span - 1;
    } else if (!r.is(blank))
      holes.push({ level: 0, m, w: wide * 0.95, y0: foot, y1: Math.min(foot + high * part, tall[0] - 0.22), kind: "window" });
  }
  for (let l = 1; l < floors; l++)
    for (let i = 0; i < n; i++)
      if (!r.is(blank))
        holes.push({ level: l, m: -f / 2 + bay * (i + 0.5), w: wide, y0: 0.84, y1: Math.min(tall[l] - 0.42, 0.84 + high), kind: "window" });
  const own = f < 5 ? r.is(0.72) : r.is(s.gable),
    front = seen ? q[8] === 0 : own,
    span = front ? f : d + o,
    pitch = r.in(...s.pitch),
    rise = seen ? ((span / 2) * q[10]) / 100 : pitch ? clamp((span / 2) * pitch, 1.5, front ? 5 : 5.6) : 0; // 0: a flat roof
  const cover = q[11] ? 2 : red === 2 ? 6 : red === 1 ? 2 : r.is(s.thatch) ? 7 : red === 0 && r.is(s.slate) ? 6 : 2; // 0: the style decides, 1: tiles, 2: slate, 3: thatch or tiles
  return {
    x,
    z,
    a,
    f,
    d,
    part: q[6],
    look: s,
    paint: q[12],
    floors,
    levels,
    wall,
    upper,
    tone,
    holes,
    n,
    bay,
    door,
    shop,
    trade,
    keeper,
    ground: g,
    low,
    top: y,
    out: o,
    seed: r.int(0, 1e6),
    roof: {
      front,
      rise,
      cover,
      color: q[11],
      sag: crooked * r.in(0.02, 0.24),
      tone: r.in(...(q[11] ? [0.95, 1.05] : [0.8, 1.12])) * s.roof,
      moss: r(),
    },
    lean: [crooked * r.in(-0.02, 0.02), crooked * r.in(-0.006, 0.03)],
    tilt: crooked * r.in(-0.011, 0.011),
    shutters: shutters
      ? r.pick(
          s.trim ?? [
            [0.42, 0.56, 0.46],
            [0.66, 0.34, 0.28],
            [0.4, 0.5, 0.66],
            [0.62, 0.56, 0.46],
            [0.72, 0.6, 0.34],
          ],
        )
      : null,
    dormers: rise && !front && f > 6 && r.is(0.42) ? r.int(1, f > 8.5 ? 2 : 1) : 0,
    chimneys: rise && r.is(0.86) ? (f > 8 && r.is(0.4) ? 2 : 1) : 0,
    lamp: r.is(s.lamps) || shop,
    stuff: r.is(s.things) ? r.int(1, 3) : 0,
    sign: shop || r.is(0.04) ? r.int(6, 7) : -1,
    bill: r.is(0.16) ? r.int(0, 5) : -1,
    ivy: r.is(s.ivy),
    beams: wall === "timber" || upper === "timber" ? r.int(0, 3) : -1,
  };
}

export function sides(h, shut) {
  // windows in the other three walls [right, back, left], one list for each storey. shut: walls that a neighbour covers
  const r = dice(h.x, h.z, 8),
    { f, d } = h;
  return [1, 2, 3].map((s) =>
    h.levels.map((l, i) => {
      const a = s === 2 ? -f / 2 : s === 1 ? -(d / 2 + l.out) : -d / 2,
        b = s === 2 ? f / 2 : s === 1 ? d / 2 : d / 2 + l.out,
        c = Math.max(2, Math.round((b - a) / 1.75)),
        st = (b - a) / c,
        y0 = i ? 0.84 : 1.02,
        out = [];
      for (let k = 0; k < c; k++)
        if (r.is(0.42) && !shut[s - 1] && (i || s === 2))
          out.push({ level: i, m: a + st * (k + 0.5), w: Math.min(0.84, st - 0.45), y0, y1: y0 + 1.08, kind: "window" });
      return out;
    }),
  );
}

// ---- the frame of a house: u to the right when you look at its front, v out of the front
export const local = (h, x, z) => {
    const dx = x - h.x,
      dz = z - h.z,
      c = Math.cos(h.a),
      n = Math.sin(h.a);
    return [dx * n - dz * c, dx * c + dz * n];
  },
  global = (h, u, v) => [h.x + Math.sin(h.a) * u + Math.cos(h.a) * v, h.z - Math.cos(h.a) * u + Math.sin(h.a) * v];
export function inBox(s, x, z, e) {
  const dx = x - s.x,
    dz = z - s.z;
  if (s.r) return Math.hypot(dx, dz) < s.r + e;
  const c = Math.cos(s.a),
    n = Math.sin(s.a);
  return Math.abs(dx * n - dz * c) < s.w + e && Math.abs(dx * c + dz * n) < s.d + e;
}
export function onDeck(d, x, z) {
  const dx = d.b[0] - d.a[0],
    dz = d.b[1] - d.a[1],
    l = Math.hypot(dx, dz),
    t = ((x - d.a[0]) * dx + (z - d.a[1]) * dz) / (l * l);
  return t > -0.01 && t < 1.01 && Math.abs((x - d.a[0]) * dz - (z - d.a[1]) * dx) / l < d.w ? clamp(t, 0, 1) : null;
} // how far along a bridge, a pier or steps, null beside it
export function clear(x, z, solids, decks) {
  const d = decks.find((d) => d.own && onDeck(d, x, z) !== null);
  return d ? [...solids.filter((s) => !d.own.includes(s)), d.shut] : solids;
} // on the steps of a building nothing stops you but its closed door

// ---- halls: the large room behind the door of a landmark, written as a house of one storey with a thick front wall. Null when there is no space
export function hall(door, room, more) {
  // door: where it is, its size and its body. room: the larger body behind it, if there is one
  const p = (room ?? door).body,
    o = (room ?? door).mid,
    [ud, vd] = local(o, door.x, door.z),
    n = p.r ? (p.sides ?? 8) : 0,
    T = 0.35,
    W = 0.2;
  const lean = p.door ? 1 : mix(1, p.top ?? 1, Math.min(1, 8 / p.h)),
    R = (n ? p.r * Math.cos(Math.PI / n) : p.d / 2) * lean,
    half = (v) => {
      if (!n) return (p.w / 2) * lean;
      let u = 1e9;
      for (let i = 1; i < n / 2; i++) {
        const e = (i / n) * 2 * Math.PI;
        u = Math.min(u, (R - v * Math.cos(e)) / Math.sin(e));
      }
      return u;
    };
  let v1 = R - T;
  while (n && v1 > 0 && half(v1) - T < Math.min(12, R * 0.62)) v1 -= 0.1;
  const X = Math.min(12, half(v1) - T),
    v0 = Math.max(n ? -v1 : T - R, v1 - 30),
    high = Math.min(p.h - 0.5, Math.max(door.high + 0.4, Math.min(10, 3.4 + 0.6 * X)));
  if (X < 1.8 || v1 - v0 < 3.4 || high < 2.5) return null;
  const uc = clamp(ud, Math.min(0, X + T - half(0)), Math.max(0, half(0) - T - X)),
    vc = (vd + v0 - W) / 2,
    [x, z] = global(o, uc, vc),
    bays = Math.max(1, Math.round((v1 - v0) / 4.6)),
    tall = high > 4.4,
    wide = Math.min(1.6, ((v1 - v0) / bays) * 0.42),
    win = { kind: "window", level: 0, w: wide, y0: tall ? high * 0.36 : 1.1, y1: tall ? high * 0.84 : Math.min(2.3, high - 0.4) },
    row = Array.from({ length: bays }, (_, i) => mix(v0, v1, (i + 0.5) / bays) - vc);
  if (Math.abs(ud - uc) > X - door.w / 2 - 0.1) return null;
  return {
    x,
    z,
    a: o.a,
    f: 2 * (X + W),
    d: vd - v0 + W,
    thick: vd - v1,
    ground: door.y + 0.03,
    lean: [0, 0],
    tilt: 0,
    tone: [1, 1, 1],
    shut: [false, false, false],
    look: { dark: 1, stores: 0, stable: 0 },
    wall: "stone",
    upper: "stone",
    use: "hall",
    bays,
    most: 40,
    leaf: { m: door.leaf },
    flat: door.flat ?? 0,
    levels: [{ y0: 0, y1: high + 0.17, out: 0 }],
    holes: [{ kind: "door", level: 0, m: ud - uc, w: door.w, y0: 0, y1: door.high }],
    sides: [
      [row.map((v) => ({ ...win, m: -v }))],
      [tall ? [{ ...win, m: 0, w: Math.min(3, X * 0.5), y0: high * 0.44, y1: high * 0.9 }] : []],
      [row.map((v) => ({ ...win, m: v }))],
    ],
    ...more,
  };
}

// The hall behind a door of a 3D model, as the builder wrote it (entrances.py). at, a: place and direction of the door. room: the block behind it.
// The street can be a little higher than the foot of the building. Then the floor is as high as the street, and the door is lower. H: height of the ground outside
export function chamber({ at: [x, z], a, y, w, high, leaf, flat, room: { at: mid, h, ...body } }, more, H = () => y) {
  const up = Math.max(0, H(x + Math.cos(a), z + Math.sin(a)) - y);
  if (high - up < 1.8) return null; // the ground hides it
  return hall({ x, z, y: y + up, w, high: high - up, leaf, flat, body: { ...body, h: h - up }, mid: { x: mid[0], z: mid[1], a } }, null, more);
}
// The way up to the door of a hall and through its wall. H: height of the ground outside. foot: where its steps begin, long: how far they reach
export function porch(h, H) {
  const { m, w } = h.holes[0],
    F = h.flat;
  let long = 1.2; // at least 1.1 m: the builder closes the ground up to 0.9 m before a wall (SIDE in floors.mjs and one square)
  for (let i = 0; i < 4; i++) long = clamp((h.ground - H(...global(h, m, h.d / 2 + F + long))) * 2.6 + 0.5, 1.1, 14);
  const a = global(h, m, h.d / 2 + F + long),
    foot = H(...a),
    all = long + F + h.thick + 0.3,
    [x, z] = global(h, m, h.d / 2 - (h.thick + 0.3) / 2);
  return {
    a,
    b: global(h, m, h.d / 2 - h.thick - 0.3),
    w: w / 2 + 0.75,
    long,
    foot,
    shut: { x, z, a: h.a, w: w / 2 + 0.75, d: (h.thick + 0.3) / 2 },
    y: (t) => (t * all < long ? mix(foot, h.ground, (t * all) / long) : h.ground),
  };
}

// ---- the country without an end: villages on a loose grid of 900 m, joined by roads
const V = 900;
export function site(i, j) {
  const r = dice(i * 7.3, j * 9.1, 5),
    x = (i + 0.5 + r.in(-0.27, 0.27)) * V,
    z = (j + 0.5 + r.in(-0.27, 0.27)) * V;
  return {
    i,
    j,
    x,
    z,
    homes: r.int(5, 22),
    name:
      r.pick(["Little", "Upper", "Nether", "Old", "Great", "Long", "Cold", "Sour"]) +
      " " +
      r.pick(["Pumpkin", "Mallow", "Turnip", "Barley", "Hobb", "Fennel", "Sedge", "Thistle", "Marrow", "Leek"]) +
      r.pick(["ham", " End", "ford", "wick", " Green", "ton", " Cross"]),
  };
}
export const REACH = 950; // metres: so far around you there is land, and the haze closes before it ends
export const MIST = 75; // metres from the edge of the painting to the place where the mist hides everything, as seen from above. Fields begin there
export function country(city, land) {
  const own = city.painted,
    seen = (x, z) => own && inside(own.area, x, z); // the land that the painting shows: its houses, fields and trees stand where the painter put them, and no others
  const level = (x, z, w = 0, h = 0) =>
    Math.max(...[-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => land.rise(x + i * w, z + j * h)))) < 0.5; // no mountain here
  const dry = city.scene?.dry; // a desert
  const free = (s) => !dry && land.outside(s.x, s.z) > 190 && land.river(s.x, s.z) > 95 && level(s.x, s.z),
    wet = (a, b) => {
      for (let t = 0; t <= 1; t += 0.04) {
        const at = [mix(a.x, b.x, t), mix(a.z, b.z, t)];
        if (land.river(...at) < 12 || land.outside(...at) < 22 || !level(...at)) return true;
      }
      return false;
    };
  const bend = (a, b, k) => {
    const r = dice(a.x + b.x, a.z + b.z, 9),
      l = Math.hypot(b.x - a.x, b.z - a.z),
      nx = -(b.z - a.z) / l,
      nz = (b.x - a.x) / l,
      p = r.in(-0.09, 0.09) * l,
      q = r.in(-0.05, 0.05) * l,
      out = [],
      n = Math.max(4, Math.round(l / 22));
    for (let i = 0; i <= n; i++) {
      const t = i / n,
        s = Math.sin(t * Math.PI) * p + Math.sin(t * 2 * Math.PI) * q;
      out.push([mix(a.x, b.x, t) + nx * s, mix(a.z, b.z, t) + nz * s]);
    }
    return { line: out, wide: k };
  };
  const roads = new Map(),
    sites = new Map(),
    get = (i, j) => {
      const k = i + ":" + j;
      if (!sites.has(k)) {
        const s = site(i, j);
        s.on = free(s);
        sites.set(k, s);
      }
      return sites.get(k);
    };
  function from(i, j) {
    // roads that start at one village: to the right, down, and across
    const k = i + ":" + j;
    if (roads.has(k)) return roads.get(k);
    const s = get(i, j),
      list = [];
    if (s.on)
      for (const [a, b, p] of [
        [1, 0, 0.85],
        [0, 1, 0.85],
        [1, 1, 0.3],
        [1, -1, 0.3],
      ]) {
        const t = get(i + a, j + b),
          r = dice(s.x + a, s.z + b, 3);
        if (t.on && r.is(p) && !wet(s, t)) list.push(bend(s, t, a && b ? 3.2 : 4.4));
      }
    roads.set(k, list);
    return list;
  }
  const gates = city.edge
    ? []
    : city.gates.map((g) => {
        const start = { x: g.at[0] + g.out[0] * 28, z: g.at[1] + g.out[1] * 28 },
          i0 = Math.floor(start.x / V),
          j0 = Math.floor(start.z / V);
        let best = null;
        for (let i = i0 - 2; i <= i0 + 2; i++)
          for (let j = j0 - 2; j <= j0 + 2; j++) {
            const s = get(i, j),
              dx = s.x - start.x,
              dz = s.z - start.z,
              l = Math.hypot(dx, dz);
            if (!s.on || (dx * g.out[0] + dz * g.out[1]) / l < 0.35 || wet(start, s)) continue;
            if (!best || l < best.l) best = { s, l };
          }
        const road = best
          ? bend(start, best.s, 5.5)
          : {
              line: [
                [start.x, start.z],
                [start.x + g.out[0] * 300, start.z + g.out[1] * 300],
              ],
              wide: 5.5,
            };
        road.line.unshift([g.at[0] - g.out[0] * 6, g.at[1] - g.out[1] * 6], [g.at[0] + g.out[0] * 12, g.at[1] + g.out[1] * 12]);
        return road;
      });
  const box = (r) =>
    (r.box ??= r.line.reduce(
      (b, [x, z]) => [Math.min(b[0], x), Math.min(b[1], z), Math.max(b[2], x), Math.max(b[3], z)],
      [1e9, 1e9, -1e9, -1e9],
    ));
  const around = (x, z, w) => {
    const i0 = Math.floor(x / V),
      j0 = Math.floor(z / V),
      out = [...gates];
    for (let i = i0 - 2; i <= i0 + 1; i++) for (let j = j0 - 2; j <= j0 + 2; j++) out.push(...from(i, j));
    return out.filter((r) => {
      const b = box(r);
      return x + w > b[0] - 8 && x - w < b[2] + 8 && z + w > b[1] - 8 && z - w < b[3] + 8;
    });
  };
  const off = (x, z, list = around(x, z, 40)) => {
    let d = 1e9;
    for (const r of list)
      for (let i = 1; i < r.line.length; i++) d = Math.min(d, near(x, z, ...r.line[i - 1], ...r.line[i])[0] - r.wide / 2);
    return d;
  }; // metres to the nearest road
  const hamlets = new Map();
  function village(i, j) {
    // houses along the roads that meet here
    const k = i + ":" + j;
    if (hamlets.has(k)) return hamlets.get(k);
    const s = get(i, j),
      out = [];
    if (s.on) {
      const r = dice(s.x, s.z, 11),
        list = around(s.x, s.z, 170),
        k_ = [];
      for (const road of list)
        for (let i = 1; i < road.line.length; i++) {
          const [ax, az] = road.line[i - 1],
            [bx, bz] = road.line[i],
            l = Math.hypot(bx - ax, bz - az),
            m = Math.hypot((ax + bx) / 2 - s.x, (az + bz) / 2 - s.z);
          if (m < 40 + s.homes * 6)
            for (const side of [-1, 1])
              for (let t = r.in(2, 9); t < l; t += r.in(9, 17))
                k_.push([
                  ax + ((bx - ax) * t) / l,
                  az + ((bz - az) * t) / l,
                  (-(bz - az) / l) * side,
                  ((bx - ax) / l) * side,
                  road.wide,
                  m,
                ]);
        }
      k_.sort((a, b) => a[5] - b[5]);
      for (const [x, z, nx, nz, w] of k_) {
        if (out.length >= s.homes) break;
        const f = r.in(6, 10),
          d = r.in(6, 9),
          o = w / 2 + d / 2 + r.in(1, 4.5),
          hx = x + nx * o,
          hz = z + nz * o,
          R = Math.hypot(f, d) / 2;
        if (
          seen(hx, hz) ||
          land.river(hx, hz) < 16 ||
          land.outside(hx, hz) < 40 ||
          !level(hx, hz, 5, 5) ||
          off(hx, hz, list) < Math.min(f, d) / 2 + 0.2 ||
          out.some((h) => Math.hypot(h[0] / 10 - hx, h[1] / 10 - hz) < R + Math.hypot(h[3], h[4]) / 200)
        )
          continue;
        out.push([
          Math.round(hx * 10),
          Math.round(hz * 10),
          Math.round(Math.atan2(-nz, -nx) * 1000),
          Math.round(f * 100),
          Math.round(d * 100),
          r.int(1, 2),
          -1,
          3,
        ]);
      }
    }
    hamlets.set(k, out);
    return out;
  }
  const beside = (x, z) => {
    // the forest that the painting shows at its edge goes on behind it
    const { edge = [], apart, size, kinds } = city.forest ?? {},
      far = Math.max(0, land.outside(x, z));
    if (!edge.length || far > 420 + 90 * Math.sin(x / 70) + 90 * Math.sin(z / 90)) return null;
    const near = (p) => Math.hypot(p[0] - x, p[1] - z),
      best = edge.reduce((a, b) => (near(b) < near(a) ? b : a));
    return best[2] ? { kinds, apart: apart * (1 + far / 200), size: size * (1 + far / 500) } : null; // farther away fewer and larger trees look the same
  };
  function cell(cx, cz, S) {
    // what stands in one square of the country
    const x0 = cx * S,
      z0 = cz * S,
      mx = x0 + S / 2,
      mz = z0 + S / 2,
      r = dice(cx * 3.7, cz * 5.3, 21),
      list = around(mx, mz, S),
      houses = [],
      trees = [],
      fields = [],
      i0 = Math.floor(mx / V),
      j0 = Math.floor(mz / V);
    for (let i = i0 - 1; i <= i0 + 1; i++)
      for (let j = j0 - 1; j <= j0 + 1; j++)
        for (const h of village(i, j)) if (Math.floor(h[0] / 10 / S) === cx && Math.floor(h[1] / 10 / S) === cz) houses.push(h);
    if (own) {
      const here = (x, z) => Math.floor(x / S) === cx && Math.floor(z / S) === cz,
        clear = (x, z, r) => off(x, z, list) > r;
      for (const h of own.houses)
        if (here(h[0] / 10, h[1] / 10) && clear(h[0] / 10, h[1] / 10, Math.max(h[3], h[4]) / 200 + 0.3)) houses.push(h);
      for (const [x, z, w, h, a, tint] of own.fields) if (here(x, z)) fields.push({ x, z, w, h, a, kind: 3, tint });
      for (const [x, z, s] of own.trees) if (here(x / 10, z / 10) && clear(x / 10, z / 10, 1.6)) trees.push([x / 10, z / 10, s / 100, 0]);
    }
    const forest = beside(mx, mz),
      wood = forest ? 2 : Math.sin(mx / 430 + 1) + Math.sin(mz / 370 - 2) + Math.sin((mx + mz) / 690); // woods, fields and meadows change over a few hundred metres
    if (wood < 0.7 && !dry)
      for (let i = 0; i < 2; i++)
        for (let j = 0; j < 2; j++) {
          const x = x0 + (S * (i + 0.5)) / 2,
            z = z0 + (S * (j + 0.5)) / 2,
            w = S * r.in(0.17, 0.22),
            h = S * r.in(0.16, 0.22),
            kind = r.int(0, 3),
            a = r.in(-0.12, 0.12);
          if (
            r.is(0.72) &&
            !seen(x, z) &&
            land.outside(x, z) > (city.scene?.mist ? MIST + Math.hypot(w, h) : (city.scene?.fields ?? 45)) &&
            land.river(x, z) > 60 &&
            level(x, z, w, h) &&
            off(x, z, list) > Math.max(w, h) * 1.25 &&
            !houses.some((q) => Math.hypot(q[0] / 10 - x, q[1] / 10 - z) < Math.max(w, h) + 9)
          )
            fields.push({ x, z, w, h, a, kind });
        }
    const many = forest ? (S * S) / forest.apart ** 2 : dry ? 0 : wood > 0.9 ? (S * S) / 46 : (S * S) / 620;
    for (let i = 0; i < many; i++) {
      const x = x0 + r() * S,
        z = z0 + r() * S,
        s = forest ? forest.size * r.in(0.8, 1.2) : r.in(0.7, 1.5);
      if (
        !seen(x, z) &&
        land.outside(x, z) > (forest ? 1 : 16) &&
        land.river(x, z) > 7 &&
        land.rise(x, z) < (forest ? 25 : 0.5) &&
        off(x, z, list) > 1.6 &&
        !fields.some((q) => Math.abs(x - q.x) < q.w + 2 && Math.abs(z - q.z) < q.h + 2) &&
        !houses.some((q) => Math.hypot(q[0] / 10 - x, q[1] / 10 - z) < 8)
      )
        trees.push(forest ? [x, z, s, r.pick(forest.kinds), true] : [x, z, s, r.is(0.3) ? 1 : 0]);
    }
    const rocks = city.scene?.rocks ?? 0;
    if (rocks)
      for (let i = 0; i < (S * S) / 22; i++) {
        const x = x0 + r() * S,
          z = z0 + r() * S,
          s = r.in(0.6, 2.2),
          w = land.river(x, z);
        if (w > -4 && w < 9 && land.outside(x, z) > s + 1 && off(x, z, list) > s + 1 && r.is(rocks)) trees.push([x, z, s, 2]);
      } // a rocky shore
    return { houses, trees, fields, roads: list };
  }
  return { cell, village, around, off, get, gates };
}
