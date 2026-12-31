// Life. Who lives in a world, what they do at each hour, and how they get there. Tables and rules only, no drawing.
// The same person is at the same place at the same hour, each day. Nothing is stored: a place follows from the person and the clock.
import { clamp, dice, ease, inside, mix, near } from "./rules.mjs";
import { kindOf } from "./kinds.mjs";
import { ROW } from "./body.mjs";
import { gear, GEAR } from "./figures.mjs";

export const HOUR = 120; // seconds in an hour of the city
// Two that meet pass each other a step apart. dx, dz: from you to somebody. v keeps how far aside they are, and where they were
export function past(v, dx, dz, dt) {
  const { aside: a = [0, 0], was = [dx, dz] } = v,
    x = dx - was[0],
    z = dz - was[1],
    way = Math.hypot(x, z);
  v.was = [dx, dz];
  if (way <= 0.2 * dt) return a; // both stand still
  const n = [-z / way, x / way], // across the way on which they come nearer. How far they would miss you on it does not change
    miss = dx * n[0] + dz * n[1],
    side = miss + a[0] * n[0] + a[1] * n[1] < 0 ? -1 : 1,
    by = side * Math.max(0, 1 - side * miss) * ease(3.5, 1.5, Math.hypot(dx, dz)),
    k = 1 - Math.exp(-dt * 6);
  return (v.aside = a.map((o, i) => o + (n[i] * by - o) * k));
}
// ---- what somebody does at a place: movements of body.mjs, things to hold, how they move around their spot (roam: metres, metres a second), and the furniture they use (inside)
export const ACTS = {
  stand: { say: "looks around" },
  talk: { say: "is talking", right: "talk", left: "talk", head: "talk", pair: true },
  home: { say: "is at home", inside: "chair seats round bench fire table desk", right: "rest", left: "rest" },
  sleep: { say: "is asleep", inside: "wide bed" },
  craft: { say: "is at work", inside: "table desk fire shelf chair round", right: "work", left: "work", head: "work" },
  inside: {
    say: "is at work",
    inside: "long|desk|council|telescope|orrery|stacks|bookcase|clockwork table shelf|counter seats|pew|bench",
    right: "work",
    left: "work",
    head: "work",
  },
  serve: { say: "is at work", inside: "bar counter forge oven desk wheel block table shelf", right: "work", left: "work" },
  tavern: { say: "has a drink", inside: "booth seats round island bench chair", right: "drink", left: "rest" },
  visit: {},
  watch: { say: "watches the play", inside: "pew bench" },
  pray: { say: "is quiet for a while", inside: "pew|statue|bench" },
  bathe: { say: "rests at the pool", inside: "pool|bench" },
  perform: { say: "is on the stage", inside: "stage", right: "talk", left: "out", head: "talk" },
  build: { say: "is at work", inside: "boat|tools|mill|forge|crates|pile|casks|sacks", right: "work", left: "work", head: "work" },
  stroll: { say: "looks at the plants", inside: "basin|bench|tub" }, // visit: what guests do there, see GUESTS
  steer: { say: "is on the water", right: "steer", left: "steer" },
  drive: { say: "is at work", legs: "sit", right: "rest", left: "rest" },
  sail: { legs: "drift" },
  sit: { say: "takes a rest", legs: "sit", right: "rest", left: "rest", gear: ["stool"] },
  work: { say: "is at work", legs: "kneel", right: "low", left: "low", head: "work", gear: ["stool"] },
  sell: { say: "is selling", right: "talk", left: "rest", head: "talk" },
  buy: { say: "is shopping", right: "out", head: "work" },
  browse: { say: "is shopping", inside: "counter|table|shelf|desk pew|bench|chair", right: "out", head: "work" }, // the same in a hall
  dig: { say: "is at work", legs: "kneel", right: "low", left: "low", head: "work", gear: ["stool"] },
  sweep: { say: "is sweeping", gear: ["broom"], roam: [2.2, 0.22] },
  play: { say: "is playing", roam: [4, 2.1] },
  pace: { say: "keeps watch", roam: [5, 0.7] },
  wait: { say: "is waiting" },
  graze: { roam: [3, 0.3], head: "peck" },
  circle: { roam: [26, 7], high: [17, 30], legs: "fly" },
};
// ---- jobs. of: how many of a thousand people. from: they do not live in a house but come from places of this kind, "many" for a thousand houses.
// day: [hour, kind of place, what they do]. Kinds of places: home, door (in front of the home), shop, tavern, square, market, park, quay, docks, hall, office, temple, gate, street. "a|b" means one of them
// crew: somebody who rides on it, at a place of its body
// loop: [from, to, every so many hours, one place, the other place], and what they carry on the way there
export const JOBS = {
  keeper: {
    of: 0,
    gear: ["apron"],
    day: [
      [6, "home", "serve"],
      [19.4, "tavern|square", "talk"],
      [21.8, "home", "sleep"],
    ],
  },
  porter: {
    of: 130,
    gear: ["cap"],
    load: ["crate", "sack"],
    loop: [6, 18.5, 1.3, "docks|market|gate", "shop|market|square"],
    day: [
      [19, "tavern|square", "tavern"],
      [22.5, "home", "sleep"],
    ],
  },
  trader: {
    of: 90,
    gear: ["apron", "brim"],
    day: [
      [6.4, "market|square", "sell"],
      [17.6, "bath|square|tavern", "visit"],
      [19.6, "theater|home", "visit"],
      [22.5, "home", "home"],
    ],
  },
  housekeeper: {
    of: 200,
    skirt: 1,
    gear: ["shawl"],
    load: ["basket"],
    day: [
      [8.2, "market|shop", "buy"],
      [9.8, "home", "home"],
      [15.4, "shop", "buy"],
      [16.3, "square|door", "talk"],
      [18.6, "home", "home"],
    ],
  },
  mason: {
    of: 120,
    gear: ["cap"],
    day: [
      [6.5, "docks|street", "work"],
      [12, "square|market", "sit"],
      [13.2, "docks|street", "work"],
      [18, "tavern", "tavern"],
      [21.5, "home", "sleep"],
    ],
  },
  weaver: {
    of: 150,
    skirt: 0.6,
    gear: ["apron", "shawl|scarf"],
    load: ["basket"],
    day: [
      [7, "home", "craft"],
      [11.6, "market|shop", "buy"],
      [13.2, "theater|home", "craft"],
      [17.6, "temple|door|square", "visit"],
      [19.2, "theater|home", "visit"],
      [22.6, "home", "sleep"],
    ],
  },
  clerk: {
    of: 90,
    gear: ["tail", "brim"],
    day: [
      [8.4, "office|hall", "inside"],
      [12.4, "square|park", "sit"],
      [13.6, "office|hall", "inside"],
      [16.6, "bath|square|market", "visit"],
      [19.1, "theater|tavern|home", "visit"],
      [22.4, "home", "sleep"],
    ],
  },
  scholar: {
    of: 60,
    gear: ["hood", "tail"],
    day: [
      [9.4, "hall|temple", "inside"],
      [12.8, "square|park", "talk"],
      [14.8, "hall", "inside"],
      [16.8, "park|quay|square", "talk"],
      [18.8, "tavern", "tavern"],
      [23.2, "home", "sleep"],
    ],
  },
  child: {
    of: 130,
    size: 0.66,
    day: [
      [8, "square|park|door", "play"],
      [12.2, "home", "home"],
      [13.6, "park|square|door", "play"],
      [19, "home", "sleep"],
    ],
  },
  elder: {
    of: 90,
    gear: ["scarf", "beard|bun"],
    hair: 7,
    slow: 0.75,
    day: [
      [8.6, "door|square", "sit"],
      [10.4, "temple|bath", "visit"],
      [12, "home", "home"],
      [14.6, "park|square|quay", "sit"],
      [18.4, "home", "home"],
    ],
  },
  player: {
    of: 8,
    gear: ["tail", "brim"],
    hair: 3,
    day: [
      [10.5, "theater", "perform"],
      [12.2, "square|tavern", "visit"],
      [13.8, "theater", "perform"],
      [17.2, "tavern", "tavern"],
      [18.8, "theater", "perform"],
      [22.2, "tavern", "tavern"],
      [25.5, "home", "sleep"],
    ],
  },
  priest: {
    of: 6,
    gear: ["hood", "tail"],
    day: [
      [6.6, "temple", "pray"],
      [12.6, "home", "home"],
      [14, "temple", "pray"],
      [19.6, "home", "home"],
      [22, "home", "sleep"],
    ],
  },
  gardener: {
    of: 25,
    gear: ["brim", "apron"],
    day: [
      [7, "park|door", "dig"],
      [12, "square", "sit"],
      [13, "park|door", "dig"],
      [17.4, "tavern", "tavern"],
      [20.4, "home", "sleep"],
    ],
  },
  sweeper: {
    of: 25,
    gear: ["cap"],
    day: [
      [5.4, "square|market", "sweep"],
      [9.6, "street", "sweep"],
      [12.4, "door", "sit"],
      [15.6, "square|market", "sweep"],
      [19, "home", "home"],
    ],
  },
  boatman: {
    of: 40,
    gear: ["cap", "scarf"],
    day: [
      [5.2, "quay|docks", "work"],
      [11.6, "market", "sell"],
      [14.4, "quay", "sit"],
      [17.6, "tavern", "tavern"],
      [20.8, "home", "sleep"],
    ],
  },
  "lamp lighter": { of: 6, gear: ["pole", "brim"], loop: [17, 21.6, 0.45, "street", "street"], day: [[22, "home", "sleep"]] },
  "night watch": {
    of: 14,
    gear: ["lantern", "vane"],
    loop: [19, 29.5, 1.1, "gate|office|square", "square|market|quay"],
    day: [[6.2, "home", "sleep"]],
    act: "pace",
  },
  "gate guard": { from: "gate", many: 0, each: 2, gear: ["vane", "scarf"], day: [[0, "home", "pace"]] },
  carter: {
    from: "gate",
    many: 11,
    body: "cart",
    crew: { act: "drive", at: [0, 0.42, 0.02], gear: ["brim", "scarf"] },
    wide: 5,
    slow: 1.15,
    loop: [5.5, 20.5, 2.2, "gate", "market|docks|square|office"],
    day: [[21, "home", "wait"]],
  },
  ferry: {
    from: "sail",
    every: 170,
    body: "boat",
    crew: { act: "steer", at: [0, 0.22, -1.95], gear: ["cap", "scarf"] },
    slow: 0.85,
    day: [[0, "home", "sail"]],
  }, // one for so many metres of a ring on the water
  goose: { from: "quay|park|square", many: 26, flock: 5, body: "goose", day: [[0, "home", "graze"]] },
  bird: {
    from: "tower|temple|hall|quay|gate",
    many: 40,
    flock: 7,
    body: "bird",
    day: [
      [5.4, "home", "circle"],
      [20, "home", "sleep"],
    ],
  },
};
// which places a building kind is for the people
const TAGS = {
  market: ["market"],
  "market hall": ["market"],
  garden: ["park"],
  glasshouse: ["park"],
  temple: ["temple"],
  church: ["temple"],
  shipyard: ["docks"],
  warehouse: ["docks"],
  crane: ["docks"],
  lighthouse: ["docks", "tower"],
  library: ["hall"],
  "dome hall": ["hall", "tower"],
  theater: ["theater"],
  "bath house": ["bath"],
  "town hall": ["office", "tower"],
  castle: ["office", "tower"],
  hall: ["office"],
  tower: ["office", "tower"],
  windmill: ["docks"],
};
const GUESTS = {
  theater: "watch",
  temple: "pray",
  bath: "bathe",
  tavern: "tavern",
  park: "sit",
  quay: "sit",
  square: "talk",
  market: "buy",
};
const LABOR = new Set(["inside", "serve", "work", "build", "perform", "sell", "pray", "dig"]);
const INDOORS = { craft: "watch", work: "build", sit: "stroll", dig: "stroll", talk: "stroll", sell: "serve", buy: "browse" }; // what these become at a place that has a hall
export const NAMES = {
  // of nobody in particular
  first:
    "Ada Bram Cora Dov Edda Falk Greta Hal Ilsa Jory Kit Lotte Mara Nils Odile Pim Quill Rosa Sten Tilda Ulf Vera Wim Yara Zeno Anni Bertil Clem Dorle Emil Fenna Gus Hedda Ivo Jette Knut Lene Matz Nora Olaf Petra Rolf Siri Tom Ute Vito Wanda Yorick Alma Bo Dina Ede Frida Gero Hilde Ike Jule Karl Liv Mina".split(
      " ",
    ),
  last: "Ashdown Barrow Candler Dray Eelmonger Fallow Garnet Hobb Inkwell Jessop Kettleby Larkin Marsh Nettle Oakum Pewter Quince Rushlight Saddler Thatcher Underhill Vetch Wickes Yarrow Alder Bellows Copperwell Dunnock Eaves Flint Goosegreen Hollis Ives Juniper Kelp Lathe Millrace Nutley Osier Plumb Reddish Sallow Tallow Umber Vane Wherry".split(
    " ",
  ),
};

// ---- the streets as a net. A point on it: { e: edge, s: metres along it, x, z }
function net(city, hit) {
  const C = 32,
    out = city.nodes.map(() => []),
    grid = new Map(),
    E = city.edges.map(([a, b, wide, pts], i) => {
      const at = [0];
      for (let k = 1; k < pts.length; k++) {
        const [p, q] = [pts[k - 1], pts[k]],
          l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        at.push(at[k - 1] + l);
        for (let n = Math.max(1, Math.ceil(l / 12)), m = 0; m <= n; m++) {
          const c = Math.floor(mix(p[0], q[0], m / n) / C) + ":" + Math.floor(mix(p[1], q[1], m / n) / C),
            g = grid.get(c) ?? grid.set(c, new Set()).get(c);
          g.add(i * 256 + k);
        }
      }
      out[a].push(i);
      if (b !== a) out[b].push(i);
      return { a, b, half: wide / 2, pts, at, l: at.at(-1) };
    });
  const open = (x, z, u, v) => {
    const n = Math.ceil(Math.hypot(u - x, v - z) / 0.6);
    for (let i = 1; i < n; i++) if (hit(mix(x, u, i / n), mix(z, v, i / n))) return false;
    return true;
  }; // can one walk straight from (x, z) to (u, v)?
  // the nearest street that one can walk to
  function attach(x, z, least = 0) {
    const all = new Map();
    let d = 1e9;
    const i = Math.floor(x / C),
      j = Math.floor(z / C);
    for (let r = 0; r < 9 && d > (r - 1) * C; r++)
      for (let u = -r; u <= r; u++)
        for (let v = -r; v <= r; v++)
          if (Math.max(Math.abs(u), Math.abs(v)) === r)
            for (const n of grid.get(i + u + ":" + (j + v)) ?? []) {
              const e = Math.floor(n / 256),
                k = n % 256,
                q = E[e];
              if (q.half * 2 < least) continue;
              const [w, t] = near(x, z, ...q.pts[k - 1], ...q.pts[k]);
              if (w < (all.get(e)?.d ?? 60)) {
                d = Math.min(d, w);
                all.set(e, {
                  e,
                  s: mix(q.at[k - 1], q.at[k], t),
                  x: mix(q.pts[k - 1][0], q.pts[k][0], t),
                  z: mix(q.pts[k - 1][1], q.pts[k][1], t),
                  d: w,
                });
              }
            }
    const l = [...all.values()].sort((a, b) => a.d - b.d);
    return l.slice(0, 6).find((p) => !hit(p.x, p.z) && open(x, z, p.x, p.z)) ?? l.find((p) => !hit(p.x, p.z)) ?? l[0] ?? null;
  }
  function tree(P, limit, least = 0) {
    // the shortest ways from everywhere around to one point: for each corner the metres to go, and the street to take
    const D = new Map(),
      via = new Map(),
      heap = [],
      put = (n, d, e) => {
        if (d > limit || d >= (D.get(n) ?? 1e9)) return;
        D.set(n, d);
        via.set(n, e);
        let i = heap.push([d, n]) - 1;
        while (i) {
          const p = (i - 1) >> 1;
          if (heap[p][0] <= d) break;
          heap[i] = heap[p];
          i = p;
          heap[i] = [d, n];
        }
      };
    const take = () => {
      const top = heap[0],
        x = heap.pop();
      if (heap.length) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= x[0]) break;
          heap[i] = heap[c];
          i = c;
        }
        heap[i] = x;
      }
      return top;
    };
    const q = E[P.e];
    put(q.a, P.s, P.e);
    put(q.b, q.l - P.s, P.e);
    while (heap.length) {
      const [d, n] = take();
      if (d > D.get(n)) continue;
      for (const e of out[n]) {
        const w = E[e];
        if (w.half * 2 < least) continue;
        put(w.a === n ? w.b : w.a, d + w.l, e);
      }
    }
    return { P, D, via };
  }
  function long(A, T) {
    // metres from A to the root of a tree, and the first corner
    const q = E[A.e],
      a = A.s + (T.D.get(q.a) ?? 1e9),
      b = q.l - A.s + (T.D.get(q.b) ?? 1e9),
      c = A.e === T.P.e ? Math.abs(A.s - T.P.s) : 1e9;
    return c <= a && c <= b ? [c, -1] : a < b ? [a, q.a, 0] : [b, q.b, q.l];
  }
  function part(e, s0, s1, list) {
    const q = E[e],
      on = (s) => {
        let k = 1;
        while (k < q.at.length - 1 && q.at[k] < s) k++;
        const t = (s - q.at[k - 1]) / (q.at[k] - q.at[k - 1] || 1);
        return [mix(q.pts[k - 1][0], q.pts[k][0], t), mix(q.pts[k - 1][1], q.pts[k][1], t), q.half];
      };
    list.push(on(s0));
    const ks = [...q.at.keys()].filter((k) => q.at[k] > Math.min(s0, s1) + 0.01 && q.at[k] < Math.max(s0, s1) - 0.01);
    if (s1 < s0) ks.reverse();
    for (const k of ks) list.push([...q.pts[k], q.half]);
    list.push(on(s1));
  }
  function way(A, T) {
    const list = [],
      [, first, end] = long(A, T);
    if (first < 0) {
      part(A.e, A.s, T.P.s, list);
      return list;
    }
    let n = first;
    part(A.e, A.s, end, list);
    for (let i = 0; i < 4000; i++) {
      const e = T.via.get(n),
        q = E[e],
        up = q.a === n && (q.b !== n || T.P.s < q.l / 2);
      if (e === T.P.e && Math.abs((up ? T.P.s : q.l - T.P.s) - T.D.get(n)) < 0.01) {
        part(e, up ? 0 : q.l, T.P.s, list);
        break;
      }
      part(e, q.a === n ? 0 : q.l, q.a === n ? q.l : 0, list);
      n = q.a === n ? q.b : q.a;
    }
    return list;
  }
  return { E, attach, open, tree, long, way };
}
// the line that somebody walks: beside the middle of the street, on the right hand. aside: 0 the middle, 1 the edge
export function lane(list, from, to, aside) {
  const p = list.filter((q, i) => !i || Math.hypot(q[0] - list[i - 1][0], q[1] - list[i - 1][1]) > 0.4),
    out = [from],
    off = (h) => Math.max(0, h - 0.75) * aside;
  for (let i = 0; i < p.length; i++) {
    const a = p[i - 1] ?? p[i],
      b = p[i + 1] ?? p[i],
      u = [p[i][0] - a[0], p[i][1] - a[1]],
      v = [b[0] - p[i][0], b[1] - p[i][1]],
      lu = Math.hypot(...u),
      lv = Math.hypot(...v),
      m = lu ? [-u[1] / lu, u[0] / lu] : [-v[1] / lv || 0, v[0] / lv || 0],
      n = lv ? [-v[1] / lv, v[0] / lv] : m,
      dot = m[0] * n[0] + m[1] * n[1],
      o = off(Math.min(p[i][2], (p[i + 1] ?? p[i])[2])),
      k = dot < -0.4 ? [m[0] * o, m[1] * o] : [((m[0] + n[0]) / (1 + dot)) * o, ((m[1] + n[1]) / (1 + dot)) * o],
      q = [p[i][0] + k[0], p[i][1] + k[1]],
      w = out.at(-1);
    if (i && i < p.length - 1 && (q[0] - w[0]) * u[0] + (q[1] - w[1]) * u[1] < 0) continue;
    out.push(q);
  }
  out.push(to);
  let l = out;
  for (let n = 0; n < 2; n++)
    l = [
      l[0],
      ...l.slice(1).flatMap((q, i) => {
        const a = l[i],
          d = Math.hypot(q[0] - a[0], q[1] - a[1]) || 1,
          k = Math.min(0.25, 0.9 / d);
        return [
          [mix(a[0], q[0], k), mix(a[1], q[1], k)],
          [mix(q[0], a[0], k), mix(q[1], a[1], k)],
        ];
      }),
      l.at(-1),
    ];
  return measure(l);
}
const measure = (l) => {
  const at = [0];
  for (let i = 1; i < l.length; i++) at.push(at[i - 1] + Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]));
  return { l, at, long: at.at(-1), k: 1 };
};
function along(w, s) {
  let k = w.k;
  while (k > 1 && w.at[k - 1] > s) k--;
  while (k < w.at.length - 1 && w.at[k] < s) k++;
  w.k = k;
  const t = clamp((s - w.at[k - 1]) / (w.at[k] - w.at[k - 1] || 1), 0, 1),
    [a, b] = [w.l[k - 1], w.l[k]];
  return [mix(a[0], b[0], t), mix(a[1], b[1], t)];
}

const HEADS = ["brim", "cap", "hood", "vane", "bun"], // what somebody wears on the head
  ROBES = [28, 28, 28, 24, 24, 23, 16, 15, 14, 9, 8, 13]; // colors of the clothes in a hot, dry land: white, sand, ochre, indigo and red (crowd.js)
export function life(city, homes, { hit = () => false, table = {}, share = 2 } = {}) {
  // homes: the houses as rules.mjs plans them. hit: is something solid at (x, z)?
  const N = net(city, hit),
    open = N.open,
    jobs = { ...JOBS, ...table.jobs },
    names = { ...NAMES, ...table.names },
    box = (x, z, a, w, d) => {
      const c = Math.cos(a),
        s = Math.sin(a);
      return [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([i, j]) => [x + s * i * w + c * j * d, z - c * i * w + s * j * d]);
    };
  // ---- places: an area where people stand, its tags, and its nearest point on a street
  const places = [],
    tagged = {},
    place = (name, tags, area, more) => {
      const c = area.reduce((s, p) => [s[0] + p[0] / area.length, s[1] + p[1] / area.length], [0, 0]),
        q = { id: places.length, name, tags, area, x: c[0], z: c[1], used: 0, ...more };
      places.push(q);
      for (const t of tags) (tagged[t] ??= []).push(q);
      return q;
    };
  const front = (x, z, a, w, d, deep, wide = w / 2) =>
    box(x + Math.cos(a) * (d / 2 + deep + 0.5), z + Math.sin(a) * (d / 2 + deep + 0.5), a, wide, deep);
  const halls = new Map();
  for (const h of homes) if (h.use === "hall" && !halls.has(h.name)) halls.set(h.name, h);
  homes = homes.filter((h) => h.use !== "hall"); // nobody lives in a hall
  for (const q of city.squares) place(q.name, ["square"], q.line);
  for (const p of city.places)
    if (p.at && p.size[0] && p.kind !== "bridge" && p.kind !== "inn") {
      const kind = p.hall ?? kindOf(p.name + " " + p.kind + " " + (p.words ?? ""), p.size),
        tags = TAGS[kind] ?? ["office"],
        a = p.a ?? Math.PI / 2,
        free = /market|garden/.test(kind);
      place(
        p.name,
        tags,
        free
          ? box(...p.at, a, p.size[0] / 2 - 0.5, p.size[1] / 2 + 1.5)
          : front(...p.at, a, p.size[0], p.size[1], 2.4, Math.min(p.size[0] * 0.4, 11)),
        {
          high: p.size[2],
          a,
          house: free ? undefined : halls.get(p.name),
          door: free ? undefined : [p.at[0] + (Math.cos(a) * p.size[1]) / 2, p.at[1] + (Math.sin(a) * p.size[1]) / 2],
        },
      );
    }
  for (const h of halls.values())
    if (!places.some((q) => q.house === h))
      place(h.name, TAGS[h.hall] ?? ["office"], front(h.x, h.z, h.a, h.f, h.d, 2.4, Math.min(h.f * 0.4, 11)), { a: h.a, house: h }); // behind the door of a 3D model
  for (const p of city.places) if (!p.at && p.plot && p.park !== undefined) place(p.name, ["park"], p.plot);
  for (const g of city.gates) {
    const a = Math.atan2(g.out[1], g.out[0]);
    place(g.name, ["gate"], box(g.at[0] - g.out[0] * 11, g.at[1] - g.out[1] * 11, a, 3.2, 3.5), { high: 14 });
  }
  for (const l of city.sails ?? []) place("the water", ["sail"], l, { ring: measure([...l, l[0]]) });
  for (const ring of city.water) {
    let left = 20;
    for (let i = 0; i < ring.length; i++) {
      const [a, b] = [ring[i], ring[(i + 1) % ring.length]],
        l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (left -= l; left < 0; left += 45) {
        const t = clamp(1 + left / l, 0, 1),
          x = mix(a[0], b[0], t),
          z = mix(a[1], b[1], t);
        let nx = (b[1] - a[1]) / l,
          nz = -(b[0] - a[0]) / l;
        if (inside(ring, x + nx, z + nz)) {
          nx = -nx;
          nz = -nz;
        }
        if (!inside(city.edge ?? city.wall, x + nx * 7, z + nz * 7) || hit(x + nx * 2, z + nz * 2)) continue;
        place("the water", ["quay"], box(x + nx * 2, z + nz * 2, Math.atan2(-nz, -nx), 6, 1), { a: Math.atan2(-nz, -nx) });
      }
    }
  }
  homes.forEach((h, i) => {
    h.index = i;
    if (h.trade)
      place(h.name ?? "the " + (h.keeper ?? h.trade), [h.trade === "tavern" ? "tavern" : "shop"], front(h.x, h.z, h.a, h.f, h.d, 0.7), {
        house: h,
        a: h.a,
      });
  });
  {
    const r = dice(city.nodes.length, 5, 3);
    for (let i = 0; i < city.nodes.length / 6; i++) {
      const e = N.E[r.int(0, N.E.length - 1)],
        [x, z] = e.pts[e.pts.length >> 1];
      place("the next lamp", ["street"], box(x, z, 0, e.half * 0.6, e.half * 0.6));
    }
  }
  const at = (q, least = 0) => {
    const k = least ? "wide" : "point";
    if (q[k] === undefined) q[k] = N.attach(q.x, q.z, least);
    return q[k];
  };
  function spot(q, i) {
    // the spots of a place are spread over its area. Each number has its own
    if (!q.spots) {
      const xs = q.area.map((p) => p[0]),
        zs = q.area.map((p) => p[1]),
        x0 = Math.min(...xs),
        z0 = Math.min(...zs),
        w = Math.max(...xs) - x0,
        d = Math.max(...zs) - z0,
        most = Math.min(260, Math.max(2, (w * d) / 3));
      const P = at(q) ?? q;
      q.spots = [];
      for (let n = 1; n < most * 5 && q.spots.length < most; n++) {
        const x = x0 + ((n * 0.7548777) % 1) * w,
          z = z0 + ((n * 0.5698403) % 1) * d;
        if (inside(q.area, x, z) && !hit(x, z) && open(P.x, P.z, x, z)) q.spots.push([x, z]);
      }
      if (!q.spots.length) q.spots.push([P.x, P.z]); // a building stands there: on the street beside it
    }
    return q.spots[i % q.spots.length];
  }
  // ---- who lives here
  const people = [],
    guests = new Map(),
    DAY = Object.entries(jobs),
    all = DAY.reduce((s, [, j]) => s + (j.of ?? 0), 0);
  const step = (h) =>
    (h.step ??= place("the doorstep", [], front(h.house.x, h.house.z, h.a, h.house.f, h.house.d, 0.6), { a: h.a, mine: true }));
  function pick(tags, h, r, least, last = h) {
    // a place of these kinds that is on the way from the last place to home. The first kind is the usual one
    const list = tags.split("|"),
      first = r.is(0.6) ? 0 : r.int(0, list.length - 1);
    for (let i = 0; i < list.length; i++) {
      const t = list[(first + i) % list.length];
      if (t === "home") return h;
      if (t === "door" && h.house) return step(h);
      const best = (tagged[t] ?? [])
        .map((q) => [Math.hypot(q.x - h.x, q.z - h.z) + (last === h ? 0 : Math.hypot(q.x - last.x, q.z - last.z)), q])
        .filter(([d]) => d < (last === h ? 380 : 560) || least)
        .sort((a, b) => a[0] - b[0])
        .slice(0, least ? 9 : 3);
      if (best.length) return best[Math.floor(r() ** 1.6 * best.length)][1];
    }
    return h;
  }
  function live(name, job, r, home, more = {}) {
    // one person with a home (in a house, or a place) and the plan of a day. The hours are the hours when they arrive
    const p = { id: people.length, job: name, body: job.body ?? "person", home, own: r(), flock: 0, ...more },
      late = r.in(-0.5, 0.5),
      l = [];
    const add = (t, q, act, load, loop) => {
      if (act === "visit") act = q === home ? "home" : (GUESTS[q.tags.find((t) => GUESTS[t])] ?? "talk");
      if (ACTS[act].inside === "stage" && q === home) return;
      if (q.house?.use === "hall") act = INDOORS[act] ?? act;
      t += late + r.in(-0.12, 0.12);
      if (l.length && t < l.at(-1).t) t += 24;
      l.push({
        t,
        q,
        load,
        loop,
        act: q === home && home.mine && !ACTS[act].inside ? "home" : act,
        n: p.lead ? p.lead.day[l.length].n : q.used++,
      });
    };
    if (job.loop) {
      const [a, b, every, one, two] = job.loop,
        A = pick(one, home, r, job.wide),
        B = pick(two, home, r, job.wide);
      if (A !== B)
        for (let t = a, k = 0; t < b; t += every, k++)
          add(t, k % 2 ? B : A, job.act ?? "wait", k % 2 && job.load ? r.pick(job.load) : null, true);
    }
    let bought = false;
    const same = {};
    for (const [t, tags, act] of job.day) {
      add(t, ((q) => (same[tags.split("|")[0]] ??= q))(pick(tags, home, r, job.wide, l.at(-1)?.q)), act, bought ? job.load?.[0] : null);
      bought = act === "buy";
    }
    Object.assign(p, {
      day: l,
      speed: (job.slow ?? 1) * r.in(0.95, 1.35) * (job.size ? 1.25 : 1),
      size: p.body === "person" ? (job.size ?? 1) * r.in(0.93, 1.07) : 1,
      aside: r.in(0.35, 1),
    });
    if (job.crew) p.crew = { id: p.id + 0.5, job: name, body: "person", own: r(), size: 1, home, gear: job.crew.gear };
    people.push(p);
    if (p.body === "person")
      for (const e of l)
        if (e.q.house && ACTS[e.act].inside) (guests.get(e.q.house) ?? guests.set(e.q.house, new Set()).get(e.q.house)).add(p);
    return p;
  }
  // who does what: the workplaces hire people who live near them, the rarest kind of place first. Everybody else has a job at home or at the door
  const seats = homes.map((h) => {
      const r = dice(h.x, h.z, 71);
      return { h, r, n: Math.floor(share * (h.f * h.d > 70 ? 1.3 : 0.9) + r()) - (h.trade ? 1 : 0), jobs: [] };
    }),
    open_ = seats.flatMap((q) => Array.from({ length: Math.max(0, q.n) }, () => q)),
    count = open_.length,
    rest = [];
  {
    const r = dice(homes.length, 5, 70),
      take = (i) => {
        const q = open_[i];
        open_[i] = open_.at(-1);
        open_.pop();
        return q;
      },
      work = DAY.filter(([, j]) => j.of)
        .map((e) => [e, (e[1].loop?.[3] ?? e[1].day[0][1]).split("|")])
        .map(([e, t]) => [e, t.includes("home") || t.includes("door") ? [] : t.flatMap((k) => tagged[k] ?? [])])
        .sort((a, b) => a[1].length - b[1].length);
    for (const [e, where] of work) {
      if (!where.length) {
        rest.push(e);
        continue;
      }
      for (let n = Math.round((count * e[1].of) / all); n > 0 && open_.length; n--) {
        let best = 0,
          least = 1e12;
        for (let k = 0; k < 12; k++) {
          const i = r.int(0, open_.length - 1),
            { x, z } = open_[i].h;
          let d = 1e12;
          for (const q of where) d = Math.min(d, (q.x - x) ** 2 + (q.z - z) ** 2);
          if (d < least) {
            least = d;
            best = i;
          }
        }
        take(best).jobs.push(e);
      }
    }
    const sum = rest.reduce((s, [, j]) => s + j.of, 0);
    if (sum)
      for (const q of open_) {
        let k = r() * sum,
          i = 0;
        while ((k -= rest[i][1].of) > 0) i++;
        q.jobs.push(rest[i]);
      }
  }
  for (const { h, r, jobs: list } of seats) {
    const home = {
      name: h.name ?? "home",
      house: h,
      mine: true,
      tags: [],
      area: front(h.x, h.z, h.a, h.f, h.d, 0.6),
      x: h.x + Math.cos(h.a) * (h.d / 2 + 0.7),
      z: h.z + Math.sin(h.a) * (h.d / 2 + 0.7),
      used: 0,
      a: h.a,
    };
    if (h.trade) live((!h.name && h.keeper) || h.trade, jobs.keeper, r, home);
    for (const [name, job] of list) live(name, job, r, home);
  }
  for (const [name, job] of DAY)
    if (job.from) {
      const r = dice(name.length * 7.7, DAY.length, 72),
        l = job.from.split("|").flatMap((t) => tagged[t] ?? []);
      if (!l.length) continue;
      if (job.every) {
        for (const q of l) {
          const n = Math.max(1, Math.round(q.ring.long / job.every));
          for (let i = 0; i < n; i++) live(name, job, r, q, { start: ((i + r.in(-0.3, 0.3)) * q.ring.long) / n });
        }
        continue;
      }
      const flock = job.flock ?? 1,
        n = job.each ? l.length * job.each : Math.ceil((job.many * homes.length) / 1000 / flock);
      for (let i = 0; i < n; i++) {
        const q = job.each ? l[i % l.length] : l[r.int(0, l.length - 1)];
        let lead;
        for (let k = 0; k < flock; k++) {
          const p = live(name, job, r, q, { flock: k, many: flock, lead });
          lead ??= p;
        }
      }
    }
  // ---- the way from one entry of the day to the next one
  const trees = new Map(),
    toward = (q, least) => {
      const k = (least ? "w" : "") + q.id;
      if (!trees.has(k)) trees.set(k, at(q, least) && N.tree(at(q, least), least ? 4000 : 1100, least));
      return trees.get(k);
    };
  const doorAt = (h) => h.holes.find((o) => o.kind === "door")?.m ?? 0,
    facing = (n) => (n >> 1) * 2.4 + (n % 2) * Math.PI; // two people who talk stand on both sides of one spot
  function spotOf({ q, act, n }) {
    const h = q.house,
      a = facing(n);
    if (ACTS[act].inside && h) {
      const c = Math.cos(h.a),
        s = Math.sin(h.a),
        v = h.d / 2 - 0.1,
        u = doorAt(h);
      return [h.x + c * v + s * u, h.z + s * v - c * u];
    }
    if (ACTS[act].inside && q.door) return q.door;
    const { pair, roam, high } = ACTS[act];
    let p = spot(q, pair ? n >> 1 : n);
    for (let i = 1; roam && !high && i < 12 && room(p, roam[0]) < 0.2; i++) p = spot(q, n + i); // whoever walks around there needs room
    return pair ? [p[0] + Math.cos(a) * 0.48, p[1] + Math.sin(a) * 0.48] : p;
  }
  function room([x, z], most) {
    for (const k of [1, 0.7, 0.45, 0.25]) {
      const o = most * k + 0.5;
      let free = true;
      for (let i = -2; i <= 2 && free; i++) for (let j = -2; j <= 2 && free; j++) free = !hit(x + (i * o) / 2, z + (j * o) / 2);
      if (free) return most * k;
    }
    return 0.15;
  } // how far somebody can move around a spot
  function trip(p, e, last) {
    // the way to e: its length, and how to draw it when somebody is near. False when there is none
    e.from = spotOf(last);
    e.to = spotOf(e);
    e.long = Math.hypot(e.to[0] - e.from[0], e.to[1] - e.from[1]);
    e.draw = () => lane([], e.from, e.to, 0);
    if (e.q === last.q || (e.q.mine && last.q.mine) || e.long < 9) return true;
    const least = jobs[p.job]?.wide ?? 0,
      back = e.q.mine,
      A = back ? e.q : last.q,
      a = at(A, least),
      T = toward(back ? last.q : e.q, least),
      l = a && T ? N.long(a, T)[0] : 1e9;
    if (l > 5000) return false;
    const far = (q, s) => Math.hypot(q.x - s[0], q.z - s[1]);
    e.long = Math.max(2, l + far(a, back ? e.to : e.from) + far(T.P, back ? e.from : e.to));
    e.draw = () => {
      const w = N.way(a, T);
      if (back) w.reverse();
      return lane(w, e.from, e.to, p.body === "cart" ? 0.25 : p.aside);
    };
    return true;
  }
  function plan(p) {
    // when to leave for each place. Drops what nobody can reach, rounds that do not fit before the evening, visits that are not worth their way, and visits that do not fit into the day
    const l = p.day,
      pace = p.speed * HOUR,
      end = (jobs[p.job]?.loop?.[1] ?? 0) + 0.8;
    if (l.length === 1) {
      l[0].long = 0;
      l[0].go = 0;
      l[0].to = l[0].from = spotOf(l[0]);
    }
    for (let bad = 0; bad >= 0 && l.length > 1;) {
      let free = -1e9;
      bad = l.findIndex((e, i) => {
        if (!trip(p, e, l.at(i - 1))) return true;
        e.go = Math.max(e.t - e.long / pace, free);
        free = e.go + e.long / pace + 0.12;
        return e.loop && i > 1 && free > end;
      });
      if (bad < 0) {
        const want = l.map((e, i) => (l[i + 1]?.t ?? l[0].t + 24) - e.t),
          way = l.map((e, i) => (e.loop || e.q === p.home ? 0 : e.long / pace / want[i])),
          i = way.indexOf(Math.max(...way)),
          k = l.findIndex((e, i) => {
            const n = l[i + 1];
            return n && !e.loop && n.t - n.long / pace - e.go - e.long / pace < 0.4;
          });
        if (way[i] > 0.8 && l.length > 2) bad = i;
        else if (k >= 0) bad = l[k].q === p.home ? k + 1 : l[k + 1].q === p.home || want[k] < want[k + 1] ? k : k + 1;
      }
      if (bad < 0 && free > l[0].go + 24) bad = l.length > 2 ? l.length - 2 : 0;
      if (bad >= 0) l.splice(bad, 1);
      if (l.length === 1) {
        l[0].long = 0;
        l[0].go = 0;
        l[0].to = l[0].from = spotOf(l[0]);
      }
    }
    p.ready = true;
  }
  const S = { x: 0, z: 0, high: 0, yaw: 0, stride: 0, way: 0, act: "stand", e: null, on: false, inside: false, since: 0 };
  function state(p, T) {
    // where somebody is at this hour, and what they do. The answer is the same object each time
    if (p.home.ring) {
      const w = p.home.ring,
        k = (((p.start + T * HOUR * p.speed) % w.long) + w.long) % w.long,
        a = along(w, (k + w.long - 1.6) % w.long),
        b = along(w, (k + 1.6) % w.long);
      [S.x, S.z] = along(w, k);
      S.yaw = Math.atan2(b[0] - a[0], a[1] - b[1]);
      S.e = p.day[0];
      S.act = S.e.act;
      S.on = S.inside = false;
      S.high = 0;
      S.stride = 1;
      S.way = k;
      S.since = 1e3;
      return S;
    }
    if (!p.ready) plan(p);
    const l = p.day,
      since = (k) => (((T - l[k].go) % 24) + 24) % 24;
    let i = 0;
    for (let k = 1; k < l.length; k++) if (since(k) < since(i)) i = k;
    const e = l[i],
      gone = since(i),
      s = gone * p.speed * HOUR,
      act = ACTS[e.act],
      r = p.own * 6.28;
    S.e = e;
    S.act = e.act;
    S.on = s < e.long;
    S.high = 0;
    S.since = gone * HOUR - e.long / p.speed;
    S.inside = !S.on && !!act.inside;
    if (S.on) {
      const w = (e.path ??= e.draw()),
        k = (s / e.long) * w.long,
        [x, z] = along(w, k),
        a = along(w, Math.max(0, k - 0.7)),
        b = along(w, Math.min(w.long, k + 0.7));
      S.x = x;
      S.z = z;
      S.yaw = Math.atan2(b[0] - a[0], a[1] - b[1]);
      S.stride = p.speed / 1.25;
      S.way = k;
      return S;
    }
    e.path = undefined;
    [S.x, S.z] = e.to;
    S.stride = 0;
    S.way = 0;
    if (act.pair) {
      const a = facing(e.n);
      S.yaw = Math.atan2(-Math.cos(a), Math.sin(a));
    } else S.yaw = e.q.a === undefined ? r : e.q.a + Math.PI / 2 + (e.act === "buy" ? Math.PI : 0) + (p.own - 0.5);
    if (act.roam) {
      const [most, v] = act.roam,
        R = act.high ? most : (e.room ??= room(e.to, most)),
        t = T * HOUR,
        g = l.length > 1 ? ease(0, 6, S.since) * ease(0, 6, (24 - since((i + 1) % l.length)) * HOUR) : 1,
        f = p.many ? r * 0.08 + p.flock * 0.33 : r,
        w = v / (R * 0.8),
        u = [w * (1 + (p.many ? 0 : p.own * 0.25)), w * 0.73],
        ph = [f, f * 1.7 + 1],
        dx = Math.cos(t * u[0] + ph[0]) * u[0],
        dz = Math.cos(t * u[1] + ph[1]) * u[1],
        sp = R * Math.hypot(dx, dz) * g,
        m = p.many ? 0.55 * (act.high ? 3 : 1) : 0;
      S.x += g * R * Math.sin(t * u[0] + ph[0]) + m * Math.cos(p.flock * 2.4);
      S.z += g * R * Math.sin(t * u[1] + ph[1]) + m * Math.sin(p.flock * 2.4);
      if (sp > 0.05) S.yaw = Math.atan2(dx, -dz);
      S.stride = sp < 0.06 ? 0 : Math.min(1.5, sp / (p.body === "person" ? 1.25 : 0.4));
      S.way = t * v;
      if (act.high) S.high = (e.q.high ?? 10) * 0.7 + mix(...act.high, p.many ? 0.3 : p.own) + 3 * Math.sin(t * 0.31 + f * 5);
    }
    return S;
  }
  const NOW = [0, 0, 0, 0],
    pose = (p, s) => {
      const a = ACTS[s.act],
        legs = s.on ? "go" : (a.legs ?? "go"),
        arms = s.on ? {} : a,
        w = p.look ?? dress(p);
      let R = arms.right ?? "go",
        L = arms.left ?? "go",
        H = s.on ? "go" : (a.head ?? "go");
      for (const k of [...w.gear, ...(s.on && s.e.load ? [s.e.load] : []), ...(s.on ? [] : (a.gear ?? []))]) {
        const g = GEAR[k];
        if (g.right && (s.on || !arms.right || k === "broom")) R = g.right;
        if (g.left && (s.on || !arms.left || k === "broom")) L = g.left;
        if (k === "broom") H = "sweep";
      }
      if (p.body === "goose" && H === "peck" && Math.sin(s.since * 0.7 + p.own * 40) < 0.2) H = "go";
      NOW[0] = ROW[legs];
      NOW[1] = ROW[R];
      NOW[2] = ROW[L];
      NOW[3] = ROW[H];
      return NOW;
    };
  function dress(p) {
    // what they wear, always the same
    const r = dice(p.id * 1.7, p.own * 1000, 73),
      j = jobs[p.job] ?? jobs.keeper,
      hot = !!city.scene?.dry && p.body === "person",
      skirt = p.body === "person" && r.is(hot ? 0.9 : (j.skirt ?? 0.42)),
      g = (p.gear ?? j.gear ?? [])
        .map((k) => {
          const o = k.split("|");
          return o[skirt ? o.length - 1 : 0];
        })
        .filter((k) => !(k === "tail" && skirt) && !(hot && HEADS.includes(k)));
    if (hot) g.push(r.is(0.8) ? "hood" : "scarf");
    if (skirt) g.push("skirt");
    else if (r.is(0.3) && !g.includes("beard") && !j.size && p.body === "person") g.push("beard");
    if (skirt && r.is(0.4) && !g.some((k) => HEADS.includes(k))) g.push("bun");
    if (!hot && !g.some((k) => HEADS.includes(k)) && r.is(0.3)) g.push(r.pick(["brim", "cap"]));
    if (r.is(0.15) && !g.includes("shawl") && !g.includes("scarf")) g.push("scarf");
    const beast = p.body !== "person",
      robe = hot ? r.pick(ROBES) : 0;
    return (p.look = {
      step: g.reduce((k, n) => k * (GEAR[n].step ?? 1), 1),
      gear: beast ? (p.body === "goose" && p.flock === 0 ? ["scarf"] : p.body === "boat" && r.is(0.55) ? ["mast"] : []) : g,
      coat: beast ? (p.body === "bird" ? 29 : 28) : hot ? robe : r.int(0, 27),
      low: hot ? robe : r.int(0, 27),
      hat: hot ? r.pick(ROBES) : r.int(0, 27),
      skin: r.int(0, 5),
      hair: j.hair ?? r.int(0, 6),
    });
  }
  const carried = (p, s) =>
    s.act === "sleep" && !s.on
      ? gear(["quilt", ...(p.look ?? dress(p)).gear.filter((k) => k === "beard" || k === "bun")])
      : gear([
          ...(p.look ?? dress(p)).gear,
          ...(s.on && s.e.load && p.body === "person" ? [s.e.load] : []),
          ...(!s.on && ACTS[s.act].gear && p.body === "person" && !s.inside ? ACTS[s.act].gear : []),
        ]);
  const crew = (p) =>
    p.crew &&
    (p.crew.now ??= (() => {
      const { act, at } = jobs[p.job].crew,
        a = ACTS[act];
      return {
        p: p.crew,
        at,
        bits: carried(p.crew, { act, inside: true }),
        rows: [ROW[a.legs ?? "go"], ROW[a.right ?? "go"], ROW[a.left ?? "go"], ROW.go],
      };
    })()); // who rides on a cart or a boat
  const taken = new Set(),
    firsts = [...new Set([...names.first, ...NAMES.first])];
  function baptize(p) {
    // a family shares its last name. Nobody has the full name of somebody else, so a town with few names of its own also uses the names of nobody in particular
    const h = p.home.house,
      last = " " + dice(h?.x ?? p.id, h?.z ?? 1, 75).pick(names.last),
      at = firsts.indexOf(dice(p.id * 3.1, 8, 74).pick(names.first)),
      free = firsts.findIndex((_, i) => !taken.has(firsts[(at + i) % firsts.length] + last));
    p.name = firsts[(at + Math.max(free, 0)) % firsts.length] + last;
    taken.add(p.name);
  }
  const called = (p) => {
    if (!taken.size) people.forEach(baptize); // all at once, so nobody's name depends on who was asked first
    if (!p.name) baptize(p);
    return p.name;
  };
  const inline = (name) => name.replace(/^The /, "the "); // in the middle of a sentence
  const says = (p, T) => {
    const s = state(p, T),
      q = s.e.q,
      to = q === p.home ? "home" : inline(q.name);
    return s.on ? (to === "home" ? "on the way home" : "on the way to " + to) : (ACTS[s.act].say ?? "");
  };
  // one sentence to a visitor: from the plan of the place, or something true about their own day
  const sights = [...new Set([...(city.models ?? []), ...places.filter((q) => q.high)].map((q) => q.name).filter(Boolean))],
    known = (q, p) => q && q !== p.home && !q.mine && !q.ring && !q.tags.some((t) => t === "street" || t === "quay");
  function own(p, e, r) {
    const l = p.day,
      work = l.find((e) => LABOR.has(e.act) && known(e.q, p))?.q,
      next = l[(l.indexOf(e) + 1) % l.length].q;
    return [
      work && `I work at ${inline(work.name)}.`,
      next !== e.q && known(next, p) && `Later I go to ${inline(next.name)}.`,
      e.act === "serve" && e.q === p.home && "Come in and look around.",
      ...[1, 2, 3].map(() => sights.length && `Have you seen ${inline(r.pick(sights))}?`),
      p.home.house && city.districts[p.home.house.part] && `I live in ${city.districts[p.home.house.part].name}.`,
      `Welcome to ${city.name}.`,
    ].filter(Boolean);
  }
  const talk = (p, T) => {
    if (p.body !== "person") return "";
    const { act, on, e } = state(p, T),
      r = dice(p.id * 2.3, Math.floor(T / 3), 76), // something else every three hours
      words = table.talk ?? [],
      mine = own(p, e, r);
    if (act === "sleep" && !on) return "";
    return r.pick(words.length && r.is(0.7) ? words : mine);
  };
  return { people, places, state, pose, dress, carried, crew, called, says, talk, guests, net: N, tagged };
}
