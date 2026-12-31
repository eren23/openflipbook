// The big things of a world: wall, gates, bridges, quays, boats, squares and landmarks.
// Each entry of places() has a name, a place, solids (where nobody can walk) and a drawing function.
import { chamber, dice, ease, global, house, inBox, mix, porch, WATER } from "./rules.mjs";
import { OWN, barrel, crate, drawHouse, IRON, L, lamp, mat, mesher, PALE, plant, STONE, WOOD } from "./mesh.mjs";
import { kindOf, landmark, paint, tint } from "./kinds.mjs";
import { W, ASH, GREY as PLAIN, GOLD, BRONZE, GLASS, arch, teeth, keep, drum, turret, boat, KETTLE, GLOW, leaf, poly, tube } from "./shapes.mjs";

// how much brighter the page shows a color of a 3D model (MODEL_F in glsl.mjs): the open door of a hall looks as the closed one did
const lifted = (color) =>
  Math.max(
    0.012,
    tint(color).reduce((s, v, i) => s + v * [0.3, 0.55, 0.15][i], 0),
  ) ** -0.5;

const ARCH = 17; // meters of a bridge for each arch, as painters draw it: one arch for 10 to 21 meters, three for 49
export function places(city, land, up = () => 0) {
  // up: floors above the ground, from the picture of the builder
  const GREY = city.colors?.walls ? { ...paint("stone", city.colors.walls, 0.8), o: OWN.walls } : PLAIN,
    own_ = !!city.colors?.walls,
    TRIM = own_ ? { ...GREY, c: GREY.c.map((v) => v * 1.15) } : STONE,
    PIER = own_ ? { ...GREY, c: GREY.c.map((v) => v * 0.92) } : ASH; // walls, gates and quays
  const list = [],
    H = (x, z) => land.height(x, z),
    add = (name, x, z, r, draw = () => {}, solids = []) => {
      const e = { name, x, z, r, draw, solids };
      list.push(e);
      return e;
    },
    box = (x, z, a, w, d) => ({ x, z, a, w: w / 2, d: d / 2 });
  // ---- halls. While the door of a hall is open, its room takes the place of the solid walls. Steps lead up to the door
  const top = (x, z) => H(x, z) + up(x, z); // of the ground and of the terraces on it
  const rooms = (m) => {
    // behind the doors that the builder wrote (entrances.py)
    const words = `${m.name} ${m.words ?? ""}`.toLowerCase(),
      more = { name: m.name, hall: kindOf(words, [m.r, m.r, m.high]), clock: /clock|hour|time/.test(words) };
    return (m.doors ?? [])
      .map(({ bare, ...d }) => chamber({ ...d, leaf: paint("wood", d.color, lifted(d.color)) }, { ...more, bare }, top))
      .filter(Boolean);
  };
  const shutDoor = (M, { w, y1: h }, wood) => {
    // before the wall of a model that has no door there
    for (const s of [-1, 1]) M.box(s < 0 ? -w / 2 - 0.3 : w / 2, s < 0 ? -w / 2 : w / 2 + 0.3, 0, h, -0.3, 0.2, STONE, "bd", "u");
    M.box(-w / 2 - 0.3, w / 2 + 0.3, h, h + 0.3, -0.3, 0.2, STONE, "bd", "u");
    leaf(M, (...at) => at, w, h, wood);
  };
  const unlock = (e, halls) => {
    for (const h of halls) {
      const pts = Array.from({ length: 63 }, (_, i) =>
          global(h, ((i % 7) / 6 - 0.5) * (h.f - 0.7), mix(-h.d / 2 + 0.4, h.d / 2 - 0.2, ((i / 7) | 0) / 8)),
        ),
        D = h.holes[0],
        m = D.m,
        F = h.flat;
      h.solid = e.solids.filter((s) => pts.some(([x, z]) => inBox(s, x, z, 0)) || inBox(s, ...global(h, m, h.d / 2 - 0.3), 0));
      const way = porch(h, top),
        { foot, long: l } = way,
        n = Math.max(0, Math.round((h.ground - foot) / 0.17));
      h.steps = { ...way, own: h.solid };
      if (n || h.bare) {
        const draw = e.draw;
        e.draw = (M) => {
          draw(M);
          M.frame(...((p) => [p[0], h.ground, p[1]])(global(h, m, h.d / 2)), h.a);
          if (h.bare) shutDoor(M, D, h.leaf.m);
          for (let i = 0; i < n; i++)
            M.box(
              -D.w / 2 - 0.75,
              D.w / 2 + 0.75,
              foot - h.ground - 0.8,
              -0.025 - (i * (h.ground - foot)) / n,
              0.01,
              F + 0.02 + ((i + 1) * l) / n,
              STONE,
              "bd",
              "u",
              [0.6, 1],
            );
        };
      }
    }
    e.halls = halls;
  };
  // ---- city wall
  const ring = city.ring,
    TALL = ring?.tall ?? 8.6,
    T = ring ? ring.thick / 2 : 1.6,
    big_ = Math.max(1, TALL / 12); // ring: height and thickness of the wall and its towers, read from a painting
  const gates = city.gates,
    w = city.wall,
    free = (x, z) => gates.every((g) => Math.hypot(g.at[0] - x, g.at[1] - z) > (ring ? g.wide / 2 + 1 : 8.6));
  const turn =
    w.reduce((s, p, i) => {
      const q = w[(i + 1) % w.length];
      return s + p[0] * q[1] - q[0] * p[1];
    }, 0) > 0
      ? 1
      : -1; // the way round of the wall tells its outer side
  const open = new Set(city.open),
    normal = (i) => {
      const [ax, az] = w[(i + w.length) % w.length],
        [bx, bz] = w[(i + 1 + w.length) % w.length],
        l = Math.hypot(bx - ax, bz - az) || 1;
      return [(bz - az) / l, (ax - bx) / l];
    };
  const joint = (i, j) => {
    const a = normal(i),
      b = open.has((j + w.length) % w.length) ? a : normal(j),
      x = a[0] + b[0],
      z = a[1] + b[1],
      k = 2 / Math.max(1, x * x + z * z);
    return [x * k, z * k];
  }; // two pieces of wall meet in a mitre, or a bend leaves a slit
  for (let i = 0; i < w.length; i++) {
    if (open.has(i)) continue;
    const [ax, az] = w[i],
      [bx, bz] = w[(i + 1) % w.length],
      l = Math.hypot(bx - ax, bz - az),
      n = Math.max(1, Math.round(l / 14)),
      cx = (ax + bx) / 2,
      cz = (az + bz) / 2,
      segs = [];
    for (let k = 0; k < n; k++) {
      let a = k / n,
        b = (k + 1) / n;
      const at = (t) => [mix(ax, bx, t), mix(az, bz, t)];
      if (![0, 0.25, 0.5, 0.75, 1].every((q) => free(...at(mix(a, b, q))))) {
        const m = 24;
        for (let e = 0; e < m; e++) {
          const p = mix(a, b, e / m),
            q = mix(a, b, (e + 1) / m);
          if (free(...at(p)) && free(...at(q))) segs.push([p, q]);
        }
      } else segs.push([a, b]);
    }
    const dx = (bx - ax) / l,
      dz = (bz - az) / l,
      out = [dz, -dx],
      side = turn,
      ox = out[0] * side,
      oz = out[1] * side,
      ends = [joint(i, i - 1), joint(i, i + 1)];
    add(
      "City wall",
      cx,
      cz,
      l / 2 + 12,
      (M) => {
        M.frame(0, 0, 0, 0);
        for (const [p, q] of segs) {
          const A = [mix(ax, bx, p), mix(az, bz, p)],
            B = [mix(ax, bx, q), mix(az, bz, q)],
            P = (e, s, y) => {
              const n = e === A && p < 1e-9 ? ends[0] : e === B && q > 1 - 1e-9 ? ends[1] : out;
              return W(e[0] + n[0] * side * s, y, e[1] + n[1] * side * s);
            },
            ga = Math.max(H(...A), -0.5),
            gb = Math.max(H(...B), -0.5),
            ya = ga + TALL,
            yb = gb + TALL,
            wet = land.river(...A) < 2 || land.river(...B) < 2,
            lowa = wet ? -4.2 : ga - 2.5,
            lowb = wet ? -4.2 : gb - 2.5,
            F = (a, b, c, d, m, ao) =>
              side > 0 ? M.quad(a, b, c, d, m, null, ao) : M.quad(b, a, d, c, m, null, ao && [ao[1], ao[0], ao[3], ao[2]]);
          if (ring?.smooth) {
            const e = T * 0.34,
              u = 1.3;
            F(P(B, T + 0.35, lowb), P(A, T + 0.35, lowa), P(A, T, ya), P(B, T, yb), GREY, [0.55, 0.55, 1, 1]);
            F(P(A, -T - 0.35, lowa), P(B, -T - 0.35, lowb), P(B, -T, yb), P(A, -T, ya), GREY, [0.55, 0.55, 1, 1]);
            F(P(A, e - T, ya - u), P(B, e - T, yb - u), P(B, T - e, yb - u), P(A, T - e, ya - u), TRIM, [0.75, 0.75, 0.75, 0.75]);
            F(P(A, T - e, ya - u), P(B, T - e, yb - u), P(B, T - e, yb), P(A, T - e, ya), GREY);
            F(P(B, e - T, yb - u), P(A, e - T, ya - u), P(A, e - T, ya), P(B, e - T, yb), GREY);
            for (const s of [T - e, -T]) F(P(A, s, ya), P(B, s, yb), P(B, s + e, yb), P(A, s + e, ya), TRIM);
            continue;
          } // a walk between two low walls
          F(P(B, T + 0.35, lowb), P(A, T + 0.35, lowa), P(A, T, ya), P(B, T, yb), GREY, [0.55, 0.55, 1, 1]);
          F(P(A, -T - 0.1, lowa), P(B, -T - 0.1, lowb), P(B, -T, yb - 0.9), P(A, -T, ya - 0.9), GREY, [0.55, 0.55, 1, 1]);
          F(P(A, -T, ya - 0.9), P(B, -T, yb - 0.9), P(B, T - 0.5, yb - 0.9), P(A, T - 0.5, ya - 0.9), TRIM);
          F(P(A, T - 0.5, ya - 0.9), P(B, T - 0.5, yb - 0.9), P(B, T - 0.5, yb), P(A, T - 0.5, ya), GREY);
          F(P(A, T - 0.5, ya), P(B, T - 0.5, yb), P(B, T, yb), P(A, T, ya), TRIM);
          const len = Math.hypot(B[0] - A[0], B[1] - A[1]),
            c = Math.max(1, Math.round(len / 2 / big_));
          for (let k = 0; k < c; k++) {
            const a = [mix(A[0], B[0], (k + 0.22) / c), mix(A[1], B[1], (k + 0.22) / c)],
              b = [mix(A[0], B[0], (k + 0.78) / c), mix(A[1], B[1], (k + 0.78) / c)],
              y = mix(ya, yb, (k + 0.5) / c),
              t = y + 0.95 * big_;
            F(P(b, T, y - 0.02), P(a, T, y - 0.02), P(a, T, t), P(b, T, t), GREY);
            F(P(a, T - 0.5, y - 0.02), P(b, T - 0.5, y - 0.02), P(b, T - 0.5, t), P(a, T - 0.5, t), GREY);
            F(P(a, T - 0.5, t), P(b, T - 0.5, t), P(b, T, t), P(a, T, t), TRIM);
            F(P(a, T, y - 0.02), P(a, T - 0.5, y - 0.02), P(a, T - 0.5, t), P(a, T, t), GREY);
            F(P(b, T - 0.5, y - 0.02), P(b, T, y - 0.02), P(b, T, t), P(b, T - 0.5, t), GREY);
          }
        }
      },
      segs.map(([p, q]) => box(mix(ax, bx, (p + q) / 2), mix(az, bz, (p + q) / 2), Math.atan2(oz, ox), l * (q - p) + 0.1, T * 2 + 0.3)),
    );
  }
  for (const [x, z] of city.towers)
    if (city.scene.tower) {
      let i = 0;
      w.forEach((q, j) => {
        if (Math.hypot(q[0] - x, q[1] - z) < Math.hypot(w[i][0] - x, w[i][1] - z)) i = j;
      });
      const [p, q] = [w.at(i - 1), w[(i + 1) % w.length]],
        o = landmark(
          { name: "Wall tower", ...city.scene.tower },
          x,
          Math.max(H(x, z), -0.5),
          z,
          Math.atan2(q[1] - p[1], q[0] - p[0]),
          city.colors,
        );
      add("Wall tower", x, z, 20, o.draw, o.solids);
    } else
      add(
        "Wall tower",
        x,
        z,
        20,
        (M) => {
          M.frame(x, Math.max(H(x, z), -0.5), z, x);
          turret(M, 0, 0, 4.7, 13.2, 6.5, GREY, L.tiles, -4);
        },
        [{ x, z, r: 5.1 }],
      );
  const TOPS = city.colors?.tops ? { ...paint("slate", city.colors.tops, 1), o: OWN.roofs } : mat(L.slate, [1, 0.98, 0.97]);
  for (const [x, z, a, tw, td, th, kind] of ring?.towers ?? [])
    add(
      "Wall tower",
      x,
      z,
      20,
      (M) => {
        M.frame(x, Math.max(H(x, z), -0.5), z, a + Math.PI / 2);
        kind ? drum(M, tw / 2, th, GREY, kind > 1 ? TOPS : null) : keep(M, tw, td, th, GREY);
      },
      [kind ? { x, z, r: tw / 2 + 0.2 } : box(x, z, a + Math.PI / 2, tw, td)],
    ); // kind: 0 square, 1 round, 2 round with a pointed roof
  for (const g of ring ? gates : []) {
    const [x, z] = g.at,
      a = Math.atan2(g.out[1], g.out[0]),
      high = Math.min(g.high * 0.86, TALL - 3),
      wide = Math.min(g.wide * 0.72, 2 * (high - 1)),
      all = g.wide + 2.4,
      D = 2 * T + 1,
      far = (wide / 2 + all / 2) / 2,
      rt = [Math.sin(a), -Math.cos(a)],
      at = (u, v) => [x + rt[0] * u + g.out[0] * v, z + rt[1] * u + g.out[1] * v]; // a wide arch in the wall
    add(
      g.name,
      x,
      z,
      26,
      (M) => {
        M.frame(x, H(x, z), z, a);
        arch(M, wide, high, all, TALL, D, GREY, TRIM);
        for (const s of [-1, 1])
          teeth(
            M,
            -all / 2,
            all / 2,
            TALL,
            s > 0 ? D / 2 - 0.5 : -D / 2,
            s > 0 ? D / 2 : 0.5 - D / 2,
            GREY,
            0.9 * big_,
            0.7 * big_,
            0.95 * big_,
          );
        const r = wide / 2;
        for (let i = -7; i < 8; i++) {
          const u = (i / 8) * r,
            t = high - r + Math.sqrt(r * r - u * u);
          M.box(u - 0.07, u + 0.07, t - 2.2, t, -0.08, 0.08, IRON);
        }
        for (const s of [-1, 1]) lamp(M, s * (r + 1.1), 3.6, D / 2 + 0.5, 1.7);
      },
      [-1, 1].map((s) => box(...at(s * far, 0), a, all / 2 - wide / 2, D)),
    );
    list.at(-1).lamps = [-1, 1].map((s) => {
      const [X, Z] = at(s * (wide / 2 + 1.1), D / 2 + 0.5);
      return [X, H(x, z) + 3.6, Z];
    });
  }
  for (const g of ring ? [] : gates) {
    const [x, z] = g.at,
      a = Math.atan2(g.out[1], g.out[0]),
      rt = [Math.sin(a), -Math.cos(a)];
    add(
      g.name,
      x,
      z,
      26,
      (M) => {
        const y = H(x, z);
        M.frame(x, y, z, a);
        arch(M, 5.8, 6.4, 12.6, 11.5, 6.4, GREY, TRIM);
        teeth(M, -6.2, 6.2, 11.5, 2.6, 3.2, GREY);
        teeth(M, -6.2, 6.2, 11.5, -3.2, -2.6, GREY);
        for (let i = -4; i <= 4; i++) M.box(i * 0.62 - 0.05, i * 0.62 + 0.05, 4.4, 6.5, 1.2, 1.3, IRON);
        for (const s of [-1, 1]) {
          turret(M, s * 8.1, 0.4, 3.9, 14.5, 6.5, GREY, L.tiles, -4);
          M.quad(
            [s * 4.6 - 0.75, 7.2, 3.24],
            [s * 4.6 + 0.75, 7.2, 3.24],
            [s * 4.6 + 0.75, 10, 3.24],
            [s * 4.6 - 0.75, 10, 3.24],
            mat(L.cloth, s < 0 ? [0.5, 0.16, 0.13] : [0.16, 0.24, 0.42]),
          );
        }
        M.quad([-1.5, 7.6, 3.23], [1.5, 7.6, 3.23], [1.5, 10, 3.23], [-1.5, 10, 3.23], GOLD);
        lamp(M, 3.6, 3.4, 3.7, 1.7);
        lamp(M, -3.6, 3.4, 3.7, 1.7);
      },
      [box(x + rt[0] * 8.2, z + rt[1] * 8.2, a, 10.4, 6.6), box(x - rt[0] * 8.2, z - rt[1] * 8.2, a, 10.4, 6.6)],
    );
    list.at(-1).lamps = [
      [x + rt[0] * 3.6 + g.out[0] * 3.7, H(x, z) + 3.4, z + rt[1] * 3.6 + g.out[1] * 3.7],
      [x - rt[0] * 3.6 + g.out[0] * 3.7, H(x, z) + 3.4, z - rt[1] * 3.6 + g.out[1] * 3.7],
    ];
  }
  // ---- gardens in steps: a stone wall under each step and a hedge behind its edge. The green on top is ground, see city.js
  for (const t of city.terraces ?? []) {
    const q = t.line,
      N = q.length,
      m = q.reduce((s, p) => [s[0] + p[0] / N, s[1] + p[1] / N], [0, 0]),
      turn = q.reduce((s, p, i) => s + p[0] * q[(i + 1) % N][1] - q[(i + 1) % N][0] * p[1], 0) > 0;
    add("Terrace", ...m, Math.max(...q.map((p) => Math.hypot(p[0] - m[0], p[1] - m[1]))) + 3, (M) => {
      M.frame(0, 0, 0, 0);
      const tone = (k) => (k ? { ...GREY, c: GREY.c.map((v, i) => v * k[i]) } : TRIM),
        WALL = tone(t.wall),
        RIM = tone(t.edge),
        r = dice(...m, 61),
        side = (i) => {
          const a = q[(i + N) % N],
            b = q[(i + 1 + N) % N],
            l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
            s = turn ? -1 : 1;
          return [(s * (a[1] - b[1])) / l, (s * (b[0] - a[0])) / l];
        },
        joint = q.map((_, i) => {
          const a = side(i - 1),
            b = side(i),
            k = Math.max(0.35, 1 + a[0] * b[0] + a[1] * b[1]);
          return [(a[0] + b[0]) / k, (a[1] + b[1]) / k];
        }) /* at a corner the stones of both walls meet */,
        y0 = H(...m) - 0.35,
        y1 = H(...m) + t.y;
      for (let i = 0; i < N; i++) {
        const [A, B] = turn ? [q[(i + 1) % N], q[i]] : [q[i], q[(i + 1) % N]],
          l = Math.hypot(B[0] - A[0], B[1] - A[1]);
        if (l < 0.05) continue;
        const n = [(A[1] - B[1]) / l, (B[0] - A[0]) / l],
          [jA, jB] = turn ? [joint[(i + 1) % N], joint[i]] : [joint[i], joint[(i + 1) % N]],
          P = (p, s, y) => {
            const k = p.end ?? n;
            return W(p[0] - k[0] * s, y, p[1] - k[1] * s);
          };
        M.quad(P(A, 0, y0), P(B, 0, y0), P(B, 0, y1), P(A, 0, y1), WALL, null, t.wall ? [0.9, 0.9, 1, 1] : [0.5, 0.5, 1, 1]);
        const doors = (city.flights ?? []).filter((f) => Math.abs(f.high - t.y) < 0.02),
          shut = (s) => doors.every((f) => Math.hypot(mix(A[0], B[0], s / l) - f.at[0], mix(A[1], B[1], s / l) - f.at[1]) > f.wide / 2),
          k = Math.ceil(l / 0.5);
        for (let i = 0, from = null; i <= k; i++) {
          const s = (i / k) * l,
            on = i < k && shut(((i + 0.5) / k) * l);
          if (on) from ??= s;
          else if (from !== null) {
            const [a, b] = [from, s].map((q) =>
              Object.assign([mix(A[0], B[0], q / l), mix(A[1], B[1], q / l)], { end: q < 1e-6 ? jA : q > l - 1e-6 ? jB : null }),
            );
            from = null;
            for (const [u, v, w, x] of [
              [0, y1, 0, y1 + 0.2],
              [0, y1 + 0.2, 0.55, y1 + 0.2],
              [0.55, y1 + 0.2, 0.55, y1 - 0.05],
            ])
              M.quad(P(a, u, v), P(b, u, v), P(b, w, x), P(a, w, x), RIM, null, t.wall ? [1.6, 1.6, 1, 1] : [0.8, 0.8, 1, 1]);
          }
        }
        /* the wall, and the stones on its edge: open where a stair comes up */ for (let s = 0.4; s < l; s += 0.95)
          if (shut(s) && r.is(t.wall ? 0.4 : 0.82)) {
            const at = [mix(A[0], B[0], s / l), mix(A[1], B[1], s / l)],
              p = t.wall ? P(at, -0.3, H(...m) + t.low) : P(at, 0.85, y1);
            plant(M, p[0], p[2], p[1], r, t.wall ? 0.6 : 0.9, t.wall ? [0.6, 0.78, 0.46] : [0.8, 0.95, 0.62]);
          }
      }
    });
  }
  for (const f of city.flights ?? []) {
    const [x, z] = f.at,
      n = Math.round((f.high - f.low) / 0.17),
      d = f.long / n,
      h = (f.high - f.low) / n;
    add("Stairs", x + (Math.cos(f.a) * f.long) / 2, z + (Math.sin(f.a) * f.long) / 2, f.long + 3, (M) => {
      M.frame(x, H(x, z), z, f.a);
      for (let i = 0; i < n; i++)
        M.box(
          -f.wide / 2,
          f.wide / 2,
          f.low - 0.3,
          f.high - (i + 1) * h + h * 0.98,
          i ? i * d : -0.3,
          (i + 1) * d + 0.03,
          TRIM,
          "d",
          "u",
          [0.6, 1],
        );
      for (const s of [-1, 1])
        M.box(
          s * (f.wide / 2 + 0.17) - 0.17,
          s * (f.wide / 2 + 0.17) + 0.17,
          f.low - 0.3,
          f.high + 0.22,
          -0.55,
          0.5,
          TRIM,
          "d",
          "y",
          [0.6, 1],
        );
    });
  } // stairs in a garden
  const made = (city.models ?? [])
    .filter((m) => m.parts)
    .map((m) => ({ size: [m.r, m.r, m.high].map((v) => 1.4 * v), a: Math.PI / 2, ...m })); // painted buildings that somebody took apart. a: x to the right, z to the painter
  for (const t of [...(city.things ?? []), ...made]) {
    const p = { ...t, name: t.name ?? t.kind, painted: !!city.painting },
      o = landmark(p, t.at[0], H(...t.at) + (t.foot ?? 0), t.at[1], t.a, city.colors),
      e = add(p.name, ...t.at, Math.hypot(...t.size) / 2 + 4, o.draw, o.solids);
    Object.assign(e, { lamps: o.lamps, smoke: o.smoke, kind: t.kind ?? o.kind });
    if (t.doors) unlock(e, rooms(t));
  } // and small things without a name on the map
  // ---- quays: stone down to the water, and a row of stones on the edge. Only where the town stands at the water
  if (!city.scene?.beach)
    for (const q of city.water) {
      const N = q.length;
      for (let i = 0; i < N; i++) {
        const [ax, az] = q[i],
          [bx, bz] = q[(i + 1) % N],
          l = Math.hypot(bx - ax, bz - az),
          n = Math.max(1, Math.round(l / 2.5)),
          at = (k) => [mix(ax, bx, k / n), mix(az, bz, k / n)],
          end = (k) => at(k + ((k === n) - (k === 0)) * ((0.25 * n) / l)), // a little too long, so that no corner is open
          held = (k) => land.quay(...at(k)),
          own = Array.from({ length: n }, (_, k) => k).filter((k) => land.outside(...at(k + 0.5)) < 4 && held(k) + held(k + 1) > 0.02);
        if (l < 0.05 || !own.length) continue;
        const [cx, cz] = at((own[0] + own.at(-1) + 1) / 2);
        let nx = (bz - az) / l,
          nz = -(bx - ax) / l;
        if (land.river(cx + nx * 3, cz + nz * 3) > land.river(cx - nx * 3, cz - nz * 3)) {
          nx = -nx;
          nz = -nz;
        }
        const flip = (bx - ax) * nz - (bz - az) * nx > 0; // n looks at the water
        add("Quay", cx, cz, ((own.at(-1) + 1 - own[0]) * l) / n / 2 + 4, (M) => {
          M.frame(0, 0, 0, 0);
          for (const k of own) {
            const A = end(k),
              B = end(k + 1),
              ya = H(...A) - 0.26 * (1 - held(k)),
              yb = H(...B) - 0.26 * (1 - held(k + 1)),
              P = (e, s, y) => W(e[0] + nx * s, y, e[1] + nz * s),
              F = (a, b, c, d, m, ao) =>
                flip ? M.quad(b, a, d, c, m, null, ao && [ao[1], ao[0], ao[3], ao[2]]) : M.quad(a, b, c, d, m, null, ao);
            F(P(A, 0.12, -4.4), P(B, 0.12, -4.4), P(B, 0.12, yb + 0.26), P(A, 0.12, ya + 0.26), GREY, [0.35, 0.35, 0.95, 0.95]);
            F(P(A, 0.12, ya + 0.26), P(B, 0.12, yb + 0.26), P(B, -0.5, yb + 0.26), P(A, -0.5, ya + 0.26), TRIM);
            F(P(A, -0.5, ya + 0.26), P(B, -0.5, yb + 0.26), P(B, -0.5, yb - 0.3), P(A, -0.5, ya - 0.3), TRIM);
          }
        });
      }
    }
  // ---- bridges
  for (const b of city.bridges) {
    const [A, B] = [b.line[0], b.line.at(-1)],
      l = Math.hypot(B[0] - A[0], B[1] - A[1]),
      a = Math.atan2(B[1] - A[1], B[0] - A[0]),
      wd = b.wide / 2,
      fine = b.kind === "lanterns",
      old = b.kind === "houses",
      n = fine ? 6 : old ? 9 : Math.max(1, Math.round(l / ARCH));
    b.from = A;
    b.to = B;
    b.length = l;
    b.rise = fine ? 3.2 : 2.2;
    const deck = (t) => mix(H(...A), H(...B), t) + b.rise * Math.sin(Math.PI * Math.min(1, Math.max(0, t))) ** 1.2;
    b.deck = deck;
    const rt = [Math.sin(a), -Math.cos(a)],
      solids = [];
    for (const s of [-1, 1])
      solids.push(box((A[0] + B[0]) / 2 + rt[0] * s * (wd + 0.15), (A[1] + B[1]) / 2 + rt[1] * s * (wd + 0.15), a, 0.55, l - 1));
    if (fine)
      for (const s of [-1, 1])
        for (const e of [3, l - 3])
          solids.push({ x: A[0] + Math.cos(a) * e + rt[0] * s * (wd + 2.2), z: A[1] + Math.sin(a) * e + rt[1] * s * (wd + 2.2), r: 2.9 });
    add(
      b.name,
      (A[0] + B[0]) / 2,
      (A[1] + B[1]) / 2,
      l / 2 + 12,
      (M) => {
        M.frame(A[0], 0, A[1], a);
        const st = l / n,
          m = old ? mat(L.stone, [0.84, 0.8, 0.74]) : b.color ? paint(b.metal ? "plaster" : "stone", b.color, b.metal ? 1 : 0.8) : PIER,
          S = Math.max(8, Math.round(st)),
          y = (v) => deck(v / l),
          e = wd + 0.3,
          r0 = dice(A[0], A[1], 4);
        for (let i = 0; i < n; i++)
          for (let k = 0; k < S; k++) {
            const v0 = st * (i + k / S),
              v1 = st * (i + (k + 1) / S),
              c = st * (i + 0.5),
              R = st / 2 - 1.3,
              under = (v) => {
                const q = (v - c) / R;
                return Math.abs(q) >= 1 ? -5 : WATER + 0.3 + Math.sqrt(1 - q * q) * (y(c) - 0.9 - WATER - 0.3);
              },
              u0 = Math.min(under(v0 + 0.001), y(v0) - 0.5),
              u1 = Math.min(under(v1 - 0.001), y(v1) - 0.5);
            M.quad(
              [-e, y(v0), v0],
              [e, y(v0), v0],
              [e, y(v1), v1],
              [-e, y(v1), v1].map((q) => q),
              mat(L.cobbles, [1, 1, 1]),
              [-e / 2, v0 / 2, e / 2, v0 / 2, e / 2, v1 / 2, -e / 2, v1 / 2],
              1,
              [0, 1, 0],
            );
            M.quad(
              [e, y(v0), v0],
              [-e, y(v0), v0],
              [-e, y(v1), v1],
              [e, y(v1), v1],
              mat(L.cobbles),
              [e / 2, v0 / 2, -e / 2, v0 / 2, -e / 2, v1 / 2, e / 2, v1 / 2],
              1,
              [0, 1, 0],
            );
            M.quad(
              [e, u1, v1],
              [e, u0, v0],
              [e, y(v0) + 0.1, v0],
              [e, y(v1) + 0.1, v1].map((q) => q),
              m,
              null,
              [0.6, 0.6, 1, 1],
            );
            M.quad([e, u0, v0], [e, u1, v1], [e, y(v1) + 0.1, v1], [e, y(v0) + 0.1, v0], m, null, [0.6, 0.6, 1, 1]);
            M.quad([-e, u0, v0], [-e, u1, v1], [-e, y(v1) + 0.1, v1], [-e, y(v0) + 0.1, v0], m, null, [0.6, 0.6, 1, 1]);
            M.quad([-e, u1, v1], [-e, u0, v0], [-e, y(v0) + 0.1, v0], [-e, y(v1) + 0.1, v1], m, null, [0.6, 0.6, 1, 1]);
            M.quad([-e, u0, v0], [-e, u1, v1], [e, u1, v1], [e, u0, v0], m, null, 0.5);
            M.quad([e, u0, v0], [e, u1, v1], [-e, u1, v1], [-e, u0, v0], m, null, 0.5);
            for (const s of [-1, 1]) {
              const p0 = s * (wd + 0.05),
                p1 = s * (wd + 0.42),
                t = 1.02,
                q = (u, v, d) => [u, y(v) + d, v];
              for (const [a0, a1, b0, b1] of [
                [p0, p0, 0, t],
                [p1, p1, -0.5, t],
                [p0, p1, t, t],
              ]) {
                M.quad(q(a0, v0, b0), q(a0, v1, b0), q(a1, v1, b1), q(a1, v0, b1), m);
                M.quad(q(a0, v1, b0), q(a0, v0, b0), q(a1, v0, b1), q(a1, v1, b1), m);
              }
            }
          }
        for (let i = 1; i < n; i++)
          for (const s of [-1, 1]) {
            const v = st * i;
            M.box(s > 0 ? e : -e - 1.5, s > 0 ? e + 1.5 : -e, -5, y(v) - (old ? 0.2 : 1), v - 1.1, v + 1.1, m, "", "y", [0.5, 1]);
            if (old) continue;
            M.box(s * (e + 0.1) - 0.35, s * (e + 0.1) + 0.35, y(v) - 0.5, y(v) + 1.5, v - 0.35, v + 0.35, m);
            const up = y(v) + 1.5 + 0.19 * 1.5; // its foot is on the stone
            lamp(M, s * (e + 0.1), up, v, 1.5, false);
            (list.find((q) => q.name === b.name).lamps ??= []).push(M.world(s * (e + 0.1), up, v));
          }
        if (fine)
          for (const s of [-1, 1])
            for (const v of [3, l - 3]) {
              const u = s * (wd + 2.2),
                g = y(v),
                z = g + 4.2;
              M.turn(
                u,
                v,
                [
                  [2.9, -5],
                  [2.6, g + 3.4],
                  [2.95, g + 3.7],
                  [2.95, g + 4.2],
                  [0, g + 4.2],
                ],
                14,
                PIER,
                (q) => 0.5 + 0.5 * ease(-4, 3, q),
              );
              poly(
                M,
                6,
                [
                  [2, z],
                  [1.5, z + 0.5],
                  [1.5, z + 0.7],
                ],
                KETTLE,
                1,
                u,
                v,
              );
              poly(
                M,
                6,
                [
                  [1.4, z + 0.7],
                  [1.75, z + 4],
                ],
                GLOW,
                1,
                u,
                v,
              );
              for (let i = 0; i < 6; i++) {
                const e = (i + 0.5) * 1.0472,
                  c = Math.sin(e),
                  q = Math.cos(e);
                tube(
                  M,
                  [
                    [u + c * 1.44, z + 0.6, v + q * 1.44],
                    [u + c * 1.8, z + 4.1, v + q * 1.8],
                  ],
                  0.1,
                  IRON,
                  4,
                );
              }
              poly(
                M,
                6,
                [
                  [2.4, z + 3.9],
                  [2.4, z + 4.1],
                  [1.1, z + 5.3],
                  [0.5, z + 5.8],
                  [0.7, z + 6.3],
                  [0.1, z + 7.4],
                ],
                KETTLE,
                1,
                u,
                v,
              );
              (list.find((q) => q.name === b.name).lamps ??= []).push(M.world(u, z + 1.4, v));
            } // four great lanterns
        if (old)
          for (let i = 0; i < n - 1; i++)
            for (const s of [-1, 1]) {
              if (r0.is(0.24)) continue;
              const v = st * (i + 1),
                w2 = r0.in(3.4, 5.4),
                h = r0.in(3, 5.8),
                g = y(v) - 0.1,
                u0 = s * (wd + 0.1),
                u1 = s * (wd + r0.in(2.6, 3.8)),
                c = r0.pick([mat(L.plaster, [0.92, 0.84, 0.7]), mat(L.wood, [1.5, 1.35, 1.2]), mat(L.plaster, [0.8, 0.78, 0.7])]),
                lo = Math.min(u0, u1),
                hi = Math.max(u0, u1);
              M.box(lo, hi, g - 1, g + h, v - w2 / 2, v + w2 / 2, c, "", "y", [0.6, 1]);
              M.box(lo - 0.08, hi + 0.08, g - 1.2, g - 0.9, v - w2 / 2 - 0.1, v + w2 / 2 + 0.1, WOOD, "", "v");
              const x = s > 0 ? lo - 0.03 : hi + 0.03,
                f = (z0, z1, y0, y1, k, uv) =>
                  s > 0
                    ? M.quad([x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0], k, uv)
                    : M.quad([x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1], k, uv);
              f(v - 0.5, v + 0.5, g + 0.1, g + 2.1, mat(L.door, [1.3, 1.2, 1.1]), [0, 0, 1, 0, 1, 1, 0, 1]);
              if (w2 > 3.6) f(v + 0.8, v + 1.6, g + 0.9, g + 1.9, GLASS, [0, 0, 1, 0, 1, 1, 0, 1]);
              if (h > 4.4) f(v - 0.4, v + 0.4, g + 2.9, g + 3.9, GLASS, [0, 0, 1, 0, 1, 1, 0, 1]);
              for (const q of [-w2 / 2, w2 / 2]) f(v + q - 0.1, v + q + 0.1, g, g + h, WOOD);
              f(v - w2 / 2, v + w2 / 2, g + 2.45, g + 2.62, WOOD);
              const e2 = 0.4,
                t = g + h,
                ri = r0.in(1.2, 2),
                tl = mat(r0.is(0.5) ? L.tiles : L.slate, [0.9, 0.9, 0.9]);
              M.quad(
                [lo - e2, t - 0.2, v + w2 / 2 + 0.2],
                [hi + e2, t - 0.2, v + w2 / 2 + 0.2],
                [hi + e2, t + ri, v],
                [lo - e2, t + ri, v],
                tl,
              );
              M.quad(
                [hi + e2, t - 0.2, v - w2 / 2 - 0.2],
                [lo - e2, t - 0.2, v - w2 / 2 - 0.2],
                [lo - e2, t + ri, v],
                [hi + e2, t + ri, v],
                tl,
              );
              for (const [u, k] of [
                [hi, 1],
                [lo, -1],
              ])
                k > 0
                  ? M.tri([u, t, v + w2 / 2], [u, t, v - w2 / 2], [u, t + ri, v], c)
                  : M.tri([u, t, v - w2 / 2], [u, t, v + w2 / 2], [u, t + ri, v], c);
            }
      },
      solids,
    );
  }
  // ---- piers and boats
  city.piers.forEach(([A, B, wide = 3.4, stone], i) => {
    const e = wide / 2;
    const l = Math.hypot(B[0] - A[0], B[1] - A[1]),
      a = Math.atan2(B[1] - A[1], B[0] - A[0]);
    add("Pier", (A[0] + B[0]) / 2, (A[1] + B[1]) / 2, l / 2 + 6, (M) => {
      M.frame(A[0], 0.1, A[1], a);
      const r = dice(A[0], A[1]);
      if (stone) {
        M.box(-e, e, -4.5, 0.05, 0, l, PIER, "d", "v", [0.5, 1]);
        for (const s of [-1, 1]) M.box(s * e - 0.22, s * e + 0.22, -0.3, 0.3, 0, l, TRIM, "d", "v"); // a row of stones on the edge, as on a quay
        return;
      }
      M.box(-e, e, -0.12, 0.05, city.piers[i][2] ? 0 : -3, l, PALE, "", "v");
      for (let v = Math.min(1, l / 2); v < l; v += 3.4)
        for (const s of [-1, 1])
          M.turn(
            s * (e - 0.1),
            v,
            [
              [0.17, -4.5],
              [0.15, 0.95],
            ],
            6,
            WOOD,
          );
      for (let k = 0; k < Math.min(3, l / 3 - 1); k++)
        r.is(0.6) ? barrel(M, r.in(0.6 - e, e - 0.6), l - 1.5 - k * 2, 0.05) : crate(M, r.in(0.7 - e, e - 0.7), l - 1.6 - k * 2, 0.05, 0.8);
    });
  });
  city.boats.forEach(([x, z, a, s, mast], i) => {
    if (land.river(x, z) < -5)
      add("Boat", x, z, Math.max(14, 6 * s), (M) =>
        boat(
          M,
          x,
          z,
          -a + (i % 2) * 3.1,
          s,
          mast,
          [
            [1.4, 1.1, 0.85],
            [1.1, 0.9, 0.8],
            [1.5, 1, 0.7],
          ][i % 3],
        ),
      );
  });
  // ---- squares
  for (const f of city.statues.filter((q) => q.kind === "fountain")) {
    const [x, z] = f.at,
      R = 5.2;
    add(
      "Fountain",
      x,
      z,
      10,
      (M) => {
        M.frame(x, H(x, z), z, 0);
        M.turn(
          0,
          0,
          [
            [R, -0.6],
            [R, 0.75],
            [R - 0.5, 0.75],
            [R - 0.5, 0.1],
          ],
          24,
          ASH,
          1,
        );
        M.turn(
          0,
          0,
          [
            [R - 0.5, 0.5],
            [0, 0.5],
          ],
          24,
          mat(L.plaster, [0.34, 0.42, 0.4]),
        );
        M.turn(
          0,
          0,
          [
            [0.8, 0.2],
            [0.5, 1.6],
            [0.55, 2],
            [2, 2.5],
            [2, 2.7],
            [0.3, 2.5],
            [0.25, 3.6],
            [0.9, 3.9],
            [0.9, 4],
            [0, 4.4],
          ],
          16,
          ASH,
        );
        M.turn(
          0,
          0,
          [
            [0.25, 4.2],
            [0.4, 4.8],
            [0, 5.3],
          ],
          10,
          BRONZE,
        );
      },
      [{ x, z, r: R + 0.1 }],
    );
  }
  // ---- landmarks
  const P = Object.fromEntries(city.places.map((p) => [p.name, p])),
    S = Math.PI / 2,
    base = (x, z, w, d) =>
      Math.min(H(x - w / 2, z - d / 2), H(x + w / 2, z - d / 2), H(x + w / 2, z + d / 2), H(x - w / 2, z + d / 2)) + 0.3;
  // taverns and the old watch house follow the house rules, only larger
  const inn = (n, f, d, floors, part, wall, set, more = () => {}) => {
    const p = P[n],
      [x, z] = p.at,
      h = house([x * 10, z * 10, p.a * 1000, f * 100, d * 100, floors, city.districts.findIndex((q) => q.name === part), 1], land),
      try_ = mesher(30000);
    h.levels.forEach((l) => {
      l.wall = wall;
    });
    if (set.shop === false)
      h.holes.forEach((q) => {
        if (q.kind === "shop") Object.assign(q, { kind: "window", w: 1, y0: 1.02, y1: 2.1 });
      });
    Object.assign(h, { wall, upper: wall, beams: 3, lamp: true }, set);
    const o = drawHouse(try_, h, true, [false, false, false], 9);
    add(
      n,
      x,
      z,
      Math.hypot(f, d) / 2 + 14,
      (M) => {
        drawHouse(M, h, true, [false, false, false], 9);
        more(M, h);
      },
      [box(x, z, p.a, f, d), ...o.props.map(([x, z, , r]) => ({ x, z, r }))],
    );
    Object.assign(h, { name: n, shut: [false, false, false], solid: list.at(-1).solids[0] });
    Object.assign(list.at(-1), { lamps: o.lamps, smoke: o.smoke, home: h });
  };
  const drawn = new Set(list.map((q) => q.name)); // all others from their kind, size and colors
  for (const p of city.places)
    if (p.at && p.size[0] && p.kind !== "bridge" && !drawn.has(p.name)) {
      const [w, d] = p.size,
        [x, z] = p.at,
        a = p.a ?? S;
      if (p.kind === "inn") {
        p.a = a;
        inn(p.name, w, d, 2, null, p.walls ?? "timber", { use: "tavern", sign: 6, stuff: 4, chimneys: 2 });
        continue;
      }
      const o = landmark(p, x, base(x, z, w, d), z, a, city.colors),
        e = add(p.name, x, z, Math.hypot(...p.size) / 2 + 12, o.draw, o.solids);
      Object.assign(e, { lamps: o.lamps, smoke: o.smoke, beams: o.beams, kind: o.kind });
      unlock(e, o.halls);
    }
  for (const m of city.models ?? []) {
    const halls = m.parts ? [] : rooms(m); // the page draws 3D models in another way
    if (halls.length) unlock(Object.assign(add(m.name, ...m.at, m.r), { body: true }), halls);
  }
  return list;
}
