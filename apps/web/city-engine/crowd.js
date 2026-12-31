// Everything that lives, on the screen. Who they are and where they go is in life.mjs, how a body moves in body.mjs, how it looks in figures.mjs.
// Here the ones near you get a place in the drawing: one drawing for each kind of body, whatever they do.
import * as THREE from "three";
import { clamp, WATER } from "./rules.mjs";
import { ROW, tables } from "./body.mjs";
import { ACTS, past } from "./life.mjs";
import * as SHAPE from "./figures.mjs";
import { spots } from "./inside.mjs";
import * as G from "./glsl.mjs";

const VIEW = 150,
  CLOSE = 24,
  WIDE = 24,
  TURN = Math.PI * 2; // metres in which you see people, and see them finely. Numbers for each body in the drawing
const KINDS = {
    fine: [SHAPE.person(true), 26],
    person: [SHAPE.person(false), 330],
    goose: [SHAPE.goose(), 48],
    bird: [SHAPE.bird(), 60],
    cart: [SHAPE.cart(), 18],
    boat: [SHAPE.boat(), 16],
  },
  STEP = { person: 1.5, goose: 0.42, bird: 1, cart: 1.9, boat: 9 },
  SHADOW = { person: 1, goose: 0.42, cart: 1.6, boat: 0, bird: 0 }; // metres for one round of the legs, size of the shadow
// colors of clothes (28), white, dark, skin (6), hair (8)
const DYES =
  "7a4a2c 9a6a3a 6b5b45 8c7b5c 4f5d3a 5f7a4a 3f5a50 3d6670 4a6a8c 35507a 55467a 7a4a6e 8c3f3a a5533a b5762f c39a4a a88a5a 6a6a64 8a8a80 4a4038 5c3a2e 74563c 93735a a89878 b8a98a 6e7f86 87545c 556b5e e6dcc6 2a2420 f0c8a4 e2ae84 c98f62 a66c44 7c4c30 55331f 17110d 38241a 5e3c22 8a4a22 c49a52 b0581f 8d8880 dcd8cc"
    .split(" ")
    .map((c) => new THREE.Color("#" + c));

export function crowd(life, { scene, lit, U, me, floor, ground, global }) {
  // ground: height of the land alone. global: from the frame of a house to the city
  const table = (a, w, h) => {
      const t = new THREE.DataTexture(a, w, h, THREE.RGBAFormat, THREE.FloatType);
      t.needsUpdate = true;
      return { value: t };
    },
    stream = (g, n, wide, parts) => {
      const b = new THREE.InstancedInterleavedBuffer(new Float32Array(n * wide), wide);
      b.setUsage(THREE.DynamicDrawUsage);
      let at = 0;
      for (const [k, size] of parts) {
        g.setAttribute(k, new THREE.InterleavedBufferAttribute(b, size, at));
        at += size;
      }
      return b;
    };
  const add = (g, m, n, wide, parts, order = 0) => {
    const buffer = stream(g, n, wide, parts),
      mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = order;
    scene.add(mesh);
    return { g, buffer, a: buffer.array, most: n, n: 0, wide };
  };
  const paint = lit(
      G.FIGURE_V,
      G.FIGURE_F,
      { joints: table(tables.joints, tables.width, 3), moves: table(tables.moves, tables.width, tables.rows), dye: { value: DYES } },
      { side: THREE.DoubleSide },
    ),
    sets = {};
  for (const [k, [q, n]] of Object.entries(KINDS)) {
    const g = new THREE.InstancedBufferGeometry();
    for (const [name, a, size] of [
      ["position", q.P, 3],
      ["normal", q.N, 3],
      ["T", q.T, 2],
      ["C", q.C, 4],
      ["S", q.S, 4],
    ])
      g.setAttribute(name, new THREE.BufferAttribute(a, size));
    g.setIndex(new THREE.BufferAttribute(q.X, 1));
    sets[k] = add(
      g,
      paint,
      n,
      WIDE,
      ["at", "how", "was", "now", "wear", "more"].map((p) => [p, 4]),
    );
  }
  const flat = new THREE.InstancedBufferGeometry();
  flat.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
  flat.setIndex([0, 1, 2, 0, 2, 3]);
  const shade = add(
      flat,
      lit(G.SHADE_V, G.SHADE_F, {}, { transparent: true, depthWrite: false, side: THREE.DoubleSide }),
      400,
      6,
      [
        ["foot", 4],
        ["end", 2],
      ],
      1,
    ),
    all = [...Object.values(sets), shade];
  const send = () => {
    for (const s of all) {
      s.g.instanceCount = s.n;
      if (!s.n) continue;
      s.buffer.clearUpdateRanges();
      s.buffer.addUpdateRange(0, s.n * s.wide);
      s.buffer.needsUpdate = true;
    }
  };
  function put(kind, p, v, x, y, z, yaw, indoor = 0) {
    // one body into its drawing
    const s = sets[kind];
    if (s.n >= s.most) return;
    const a = s.a,
      i = s.n++ * WIDE,
      w = p.look ?? life.dress(p);
    a[i] = x;
    a[i + 1] = y;
    a[i + 2] = z;
    a[i + 3] = yaw;
    a[i + 4] = v.phase;
    a[i + 5] = v.stride;
    a[i + 6] = v.free;
    a[i + 7] = v.k;
    for (let j = 0; j < 4; j++) {
      a[i + 8 + j] = v.was[j];
      a[i + 12 + j] = v.now[j];
    }
    a[i + 16] = w.coat;
    a[i + 17] = w.low;
    a[i + 18] = w.hat;
    a[i + 19] = w.skin + 10 * w.hair;
    a[i + 20] = v.bits;
    a[i + 21] = p.size;
    a[i + 22] = indoor;
    a[i + 23] = p.own;
  }
  // ---- who is near. Somebody far away is asked again only after the time that they need to come near
  const { people } = life,
    near = [];
  let turn = 0,
    clock = 0,
    count = 0,
    gap = 0,
    away = new Set(); // gap: nobody stands closer to a camera than this. away: who is not in the picture at all
  function search(T, fast, all) {
    const t = performance.now();
    for (let n = 0; n < people.length; n++) {
      const p = people[(turn = (turn + 1) % people.length)];
      if (p.view || (p.next > clock && !fast)) continue;
      const s = life.state(p, T),
        d = Math.hypot(s.x - me.x, s.z - me.z),
        gone = s.inside;
      if (!gone && d < VIEW) {
        p.view = {
          x: s.x,
          z: s.z,
          yaw: s.yaw,
          y: null,
          stride: s.stride,
          phase: 0,
          free: 0,
          k: 1,
          was: [0, 0, 0, 0],
          now: null,
          bits: 0,
          d,
        };
        near.push(p);
      } else p.next = clock + Math.max(0.6, (d - VIEW) / 10);
      if (!all && (n & 63) === 63 && performance.now() - t > 1.5) break;
    }
  }
  function pose(v, rows) {
    if (!v.now) {
      v.now = [...rows];
      v.was = [...rows];
    } else if (rows.some((r, i) => r !== v.now[i])) {
      v.was = v.now;
      v.now = [...rows];
      v.k = 0;
    }
  }
  const soft = (dt, k) => 1 - Math.exp(-dt * k),
    angle = (a) => Math.atan2(Math.sin(a), Math.cos(a)),
    seen = [];
  function step(dt, T, view) {
    // view: { yaw, pitch, half: half the angle of the picture }
    seen.length = 0;
    const s_ = U.sun.value,
      flat_ = Math.hypot(s_.x, s_.z) || 1,
      wide = view.half + 0.2,
      open = Math.abs(view.pitch) > 0.6 || wide > 1.5,
      fx = Math.sin(view.yaw),
      fz = -Math.cos(view.yaw),
      edge = Math.cos(wide);
    for (let i = near.length - 1; i >= 0; i--) {
      const p = near[i],
        v = p.view,
        s = life.state(p, T);
      const dx = s.x - me.x,
        dz = s.z - me.z,
        d = Math.hypot(dx, dz);
      if (s.inside || d > VIEW + 12) {
        p.view = null;
        p.next = clock + 1;
        near[i] = near[near.length - 1];
        near.pop();
        continue;
      }
      pose(v, life.pose(p, s));
      v.k = Math.min(1, v.k + dt / 0.5);
      const small = p.look?.step ?? 1;
      v.stride += (s.stride * small - v.stride) * soft(dt, 7);
      if (s.stride) v.phase = ((s.way * TURN) / (STEP[p.body] * p.size * (0.3 + 0.7 * small))) % TURN;
      v.yaw += angle(s.yaw - v.yaw) * soft(dt, s.high ? 30 : 7);
      v.act = s.act;
      v.on = s.on;
      const [aside, back] = p.body === "bird" || p.body === "boat" ? [0, 0] : past(v, dx, dz, dt),
        x = s.x + aside,
        z = s.z + back;
      v.x = x;
      v.z = z;
      if (v.y === null || (count + p.id) % 4 === 0) {
        v.low = p.body === "boat" ? WATER : s.high ? ground(x, z) : floor(x, z);
        const l = Math.min(4.6, (SHADOW[p.body] * 1.75 * flat_) / Math.max(s_.y, 0.08));
        v.end = floor(x - (s_.x / flat_) * l, z - (s_.z / flat_) * l);
        if (Math.abs(v.end - v.low) > 1.2) v.end = v.low;
      }
      const y = v.low + s.high;
      v.y = v.y === null ? y : v.y + (y - v.y) * soft(dt, 12);
      v.d = d;
      v.bits = life.carried(p, s);
      if (p.body === "cart") v.free = -s.way / 0.52;
      else if (p.body === "person") {
        const a = angle(Math.atan2(-dx, dz) - v.yaw),
          look = d < 4.5 && Math.abs(a) < 1.5 ? clamp(-a, -1.1, 1.1) : 0;
        v.free += (look - v.free) * soft(dt, 4);
      } // they look at you
      if (d >= gap && !away.has(p) && (open || d < 7 || (dx * fx + dz * fz) / d > edge)) seen.push(p);
    }
    seen.sort((a, b) => a.view.d - b.view.d);
    for (const s of all) s.n = 0;
    for (const p of seen) {
      const v = p.view,
        crew = life.crew(p);
      put(p.body !== "person" ? p.body : v.d < CLOSE && sets.fine.n < sets.fine.most ? "fine" : "person", p, v, v.x, v.y, v.z, v.yaw);
      if (crew) {
        const [u, h, a] = crew.at,
          c = Math.cos(v.yaw),
          s = Math.sin(v.yaw),
          r = p.rider ?? (p.rider = { phase: 0, stride: 0, free: 0, k: 1, was: crew.rows, now: crew.rows, bits: crew.bits });
        put(v.d < CLOSE ? "fine" : "person", crew.p, r, v.x + a * s - u * c, v.y + h, v.z - u * s - a * c, v.yaw);
      }
      if (SHADOW[p.body] && v.d < 90 && shade.n < shade.most) {
        const a = shade.a,
          i = shade.n++ * 6,
          k = SHADOW[p.body];
        a[i] = v.x;
        a[i + 1] = v.y;
        a[i + 2] = v.z;
        a[i + 3] = k * p.size;
        a[i + 4] = v.end;
        a[i + 5] = k;
      }
    }
  }
  // ---- who is in the open house. Each one takes a free place at the furniture that fits to what they do
  let room = null;
  function settle(home, T) {
    if (!home) {
      room = null;
      return;
    }
    if (room?.h !== home.h) {
      const free = [];
      home.q.floors.forEach((F, k) =>
        F.items.forEach((e) => {
          const A = home.h.a + [Math.PI, Math.PI / 2, 0, -Math.PI / 2][e.turn];
          for (const [u, w, look, seat, rise = 0] of spots(e)) {
            const [x, z] = global(home.h, e.u + home.h.lean[0] * F.y, e.v + home.h.lean[1] * F.y);
            free.push({
              kind: e.kind,
              k,
              seat,
              x: x + Math.sin(A) * u + Math.cos(A) * w,
              z: z - Math.cos(A) * u + Math.sin(A) * w,
              y: home.h.ground + F.y + rise + (seat > 0 ? seat - 0.47 : 0),
              yaw: Math.atan2(Math.cos(A + look), -Math.sin(A + look)),
            });
          }
        }),
      );
      room = { h: home.h, free, list: new Map(), at: -1e9 };
    }
    if (clock - room.at < 1) return;
    room.at = clock;
    for (const p of life.guests.get(home.h) ?? []) {
      const s = life.state(p, T),
        here = s.inside && s.e.q.house === home.h,
        old = room.list.get(p);
      if (old && (!here || old.act !== s.act)) {
        old.spot.taken = false;
        room.list.delete(p);
      }
      if (!here || (old && old.act === s.act)) continue;
      const act = ACTS[s.act];
      let best = null;
      for (const kinds of act.inside.split(" ")) {
        const k = kinds.split("|"),
          l = room.free.filter((q) => !q.taken && k.includes(q.kind));
        if (l.length) {
          best = l[Math.floor(p.own * l.length)];
          break;
        }
      }
      if (!best) continue;
      best.taken = true;
      const legs = ROW[best.seat < 0 ? "lie" : best.seat ? "sit" : "go"],
        rows = [legs, ROW[act.right ?? "go"], ROW[act.left ?? "go"], ROW[act.head ?? "go"]];
      room.list.set(p, {
        act: s.act,
        spot: best,
        v: { phase: 0, stride: 0, free: 0, k: 1, was: rows, now: rows, bits: life.carried(p, s) },
      });
    }
  }
  function inmates(home) {
    if (!room || !home) return;
    for (const [p, { spot: q, v }] of room.list)
      if (Math.abs(q.k - home.k) < 2)
        put(sets.fine.n < sets.fine.most && Math.hypot(q.x - me.x, q.z - me.z) < 9 ? "fine" : "person", p, v, q.x, q.y, q.z, q.yaw, 1);
  }
  return {
    get near() {
      return near;
    },
    get seen() {
      return seen;
    },
    get room() {
      return room;
    },
    sets,
    shade,
    life,
    *prepare(T) {
      for (let i = 0; i < people.length; i++) {
        life.state(people[i], T);
        if (i % 400 === 399) yield i / people.length;
      }
      for (const s of all) {
        s.n = 1;
        s.a.fill(0, 0, s.wide);
        s.a[1] = -60;
      }
      sets.fine.a[21] = 1;
      send();
    }, // one of each below the ground, so that all programs are ready
    again() {
      for (const p of people) p.next = 0;
    },
    around(x, z, T) {
      // [x, z] of all who are outside and near
      const out = [];
      for (const p of people) {
        const s = p.body === "bird" || p.body === "boat" ? null : life.state(p, T);
        if (s && !s.inside && Math.hypot(s.x - x, s.z - z) < 9) out.push([s.x, s.z]);
      }
      return out;
    },
    clearing(d, hidden = new Set()) {
      gap = d;
      away = hidden;
    }, // you stand somewhere else
    tick(dt, T, home, view, fast = false, all = false) {
      clock += dt;
      count++;
      search(T, fast, all);
      step(dt, T, view);
      settle(home, T);
      inmates(home);
      send();
    },
    facing(view) {
      // the person that you look at, within five metres
      let best = null,
        top = 0.16;
      const look = (p, x, y, z) => {
        const dx = x - me.x,
          dy = y + 1.2 * p.size - me.y,
          dz = z - me.z,
          d = Math.hypot(dx, dy, dz);
        if (d > 5 || d < 0.3) return;
        const a = Math.hypot(angle(Math.atan2(dx, -dz) - view.yaw), Math.asin(dy / d) - view.pitch) * Math.min(1, d / 2);
        if (a < top) {
          top = a;
          best = p;
        }
      };
      for (const p of seen) if (p.view.d < 5 && p.body === "person") look(p, p.view.x, p.view.y, p.view.z);
      for (const [p, { spot: q }] of room?.list ?? []) look(p, q.x, q.y - (q.seat < 0 ? 0.7 : 0.3), q.z);
      return best;
    },
  };
}
