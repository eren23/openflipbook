// What is behind the doors. "rooms" makes the plan of a house: storeys, stairs, inner walls, furniture. "drawLevel" turns one storey into shapes.
// Places are in the frame of the house: u to the right when you look at the front, v out of the front, y up from the street at the door.
import { clamp, dice, mix, sides } from "./rules.mjs";
import { barrel, crate, IRON, L, mat, PALE, sack, SIZE, STONE, WOOD } from "./mesh.mjs";
import { SHAPE } from "./kinds.mjs";
import { tube } from "./shapes.mjs";

const T = 0.2,
  W = 0.92,
  E = 0.92,
  GAP = 1; // thickness of a wall, width of the stairs, free floor at both ends of the stairs, openings in inner walls
export const SLIM = 0.24; // half a person indoors
// along the wall, into the room, height, how it stands: at a wall, free in the room, or flat on the floor
const THINGS = {
  table: [1.45, 0.8, 0.8, "mid"],
  seats: [1.6, 1.75, 0.8, "mid"],
  round: [1.75, 1.75, 0.8, "mid"],
  bed: [1.05, 2.05, 0.9, "wall"],
  wide: [1.55, 2.05, 0.9, "wall"],
  chest: [0.95, 0.5, 0.5, "wall"],
  wardrobe: [1.1, 0.55, 2, "wall"],
  shelf: [1.25, 0.36, 2.02, "wall"],
  fire: [1.6, 0.62, 9, "wall"],
  counter: [1.8, 0.6, 0.98, "wall"],
  bar: [3.3, 2.15, 2.1, "wall"],
  barrels: [1.45, 0.75, 0.95, "wall"],
  casks: [1.7, 0.95, 1.7, "wall"],
  crates: [1.35, 0.8, 0.95, "wall"],
  sacks: [1.1, 0.62, 0.7, "wall"],
  bench: [1.35, 0.36, 0.5, "wall"],
  forge: [1.75, 1.05, 9, "wall"],
  anvil: [0.8, 0.6, 0.85, "mid"],
  oven: [1.8, 1.25, 9, "wall"],
  block: [0.75, 0.7, 0.8, "mid"],
  hams: [1.7, 0.34, 2, "wall"],
  candles: [1.6, 0.4, 2, "wall"],
  tools: [1.5, 0.22, 2, "wall"],
  desk: [1.25, 0.62, 0.8, "wall"],
  stall: [1.7, 2.1, 1.3, "wall"],
  hay: [1.5, 1.1, 1, "wall"],
  wheel: [0.8, 0.8, 0.8, "mid"],
  dummy: [0.5, 0.5, 1.5, "mid"],
  wash: [0.62, 0.42, 0.9, "wall"],
  clocks: [1.5, 0.2, 2, "wall"],
  chair: [0.62, 0.62, 1, "wall"],
  rug: [1.9, 1.3, 0, "flat"],
  island: [3.3, 3.3, 2.6, "mid"],
  stove: [1.25, 0.95, 9, "wall"],
  booth: [1.9, 1.5, 1.3, "wall"],
  tank: [1.3, 0.55, 1.35, "wall"],
  altar: [4.4, 2.1, 1.4],
  pew: [3.4, 0.92, 0.95],
  stage: [9, 4.4, 1],
  council: [6.4, 2.7, 1.5],
  statue: [1.15, 1.15, 2.9],
  brazier: [0.95, 0.95, 1.3],
  bookcase: [3.2, 0.42, 3.1],
  stacks: [4, 0.78, 2.35],
  long: [5, 2.3, 0.8],
  basin: [4.6, 4.6, 1],
  pool: [6, 9, 0.6],
  telescope: [4.2, 4.2, 3],
  globe: [1.5, 1.5, 1.9],
  orrery: [2.4, 2.4, 2.3],
  tub: [1.35, 1.35, 2.6],
  mill: [2.7, 2.7, 2.2],
  bell: [1.7, 1.2, 2.1],
  clockwork: [2.8, 1.7, 2.7],
  boat: [7.6, 2.6, 2.2],
  pile: [2.6, 2.2, 2],
};
// What stands in the hall of a landmark. end: at the far wall. mid: in the middle (along: its length down the hall). rows: on both sides of the aisle, and how far apart (whole: single things). wall: along the walls. corner: beside the door and the far end
const MARBLE = mat(L.plaster, [1.35, 1.35, 1.3]),
  HALLS = {
    church: { end: "altar", rows: ["pew", 1.15], wall: ["statue", "candles", "chest"], corner: "brazier", carpet: 1, floor: 1 },
    temple: {
      end: "altar",
      mid: "basin",
      rows: ["brazier", 3.6],
      whole: true,
      wall: ["statue", "bench"],
      corner: "statue",
      floor: 2,
      pillar: MARBLE,
    },
    library: {
      mid: "long:books",
      along: 14,
      rows: ["stacks", 2.35],
      wall: ["bookcase"],
      corner: "globe",
      end: "desk:books",
      carpet: 0,
      floor: 3,
      skin: [L.plaster, [0.98, 0.9, 0.74]],
    },
    theater: {
      end: "stage",
      wide: 13,
      rows: ["pew", 1.15],
      wall: ["bench"],
      corner: "tub",
      hang: true,
      carpet: 1,
      floor: 5,
      skin: [L.plaster, [0.86, 0.5, 0.4]],
    },
    "dome hall": {
      mid: "telescope",
      sky: 6,
      end: "clockwork",
      rows: [["orrery", "desk:books", "globe"], 4.6],
      whole: true,
      wall: ["bookcase", "clocks", "shelf:books"],
      corner: "globe",
      floor: 2,
      pillar: MARBLE,
    },
    "bath house": {
      mid: "pool",
      along: 12,
      wall: ["bench", "wash", "tub"],
      corner: "stove",
      end: "statue",
      floor: 4,
      pillar: MARBLE,
      skin: [L.plaster, [0.95, 1.02, 0.92]],
    },
    "town hall": { end: "council", rows: ["pew", 1.3], wall: ["bench", "shelf:books"], corner: "statue", hang: true, carpet: 2, floor: 1 },
    castle: { mid: "long:food", along: 11, end: "council", wall: ["dummy", "chest", "bench"], corner: "brazier", hang: true, carpet: 1 },
    hall: {
      mid: "long:mugs",
      along: 12,
      end: "fire",
      wall: ["bench", "shelf:pots", "chest"],
      corner: "barrels",
      hang: true,
      floor: 5,
      skin: [L.plaster, [1.05, 0.95, 0.78]],
    },
    tower: { mid: "round", end: "clockwork", wall: ["shelf:books", "desk:books", "chest", "barrels"] },
    lighthouse: { mid: "round", end: "fire", wall: ["barrels", "crates", "desk:books", "sacks"] },
    windmill: { mid: "mill", wall: ["sacks", "crates", "sacks", "barrels"], corner: "sacks", skin: [L.plaster, [1.12, 1.08, 0.98]] },
    glasshouse: {
      mid: "basin",
      rows: ["tub", 2.2],
      whole: true,
      wall: ["tub", "bench"],
      corner: "tub",
      floor: 4,
      sky: true,
      pillar: PALE,
      skin: [L.plaster, [1.15, 1.15, 1.05]],
    },
    shipyard: {
      mid: "boat",
      along: 9,
      wall: ["tools", "barrels", "crates", "casks"],
      corner: "pile",
      end: "forge",
      skin: [L.wood, [1.5, 1.32, 1.12]],
    },
    warehouse: {
      rows: ["pile", 3.1],
      whole: true,
      wall: ["casks", "crates", "sacks", "barrels"],
      corner: "crates",
      end: "desk:books",
      skin: [L.brick, [0.9, 0.85, 0.8]],
    },
  };
// What the people of a hall make, read from its name: whose things stand along the walls, the goods on the tables, the far end, and what stands between the tables
const CRAFTS = [
  [/glass|pot|tile|clay|brick/i, "potter", "pots", "oven", "wheel"],
  [/bell|smith|iron|found|forge|anchor/i, "smith", "bells", "forge", "bell"],
  [/puppet|mask|cloth|weav|dye|sail|tailor|hat/i, "tailor", "cloth", "stage", "dummy"],
  [/clock|barom|weather|compass|lens|star/i, "clockmaker", "clocks", "clockwork", "orrery"],
  [/map|chart|book|clerk|scribe|law|letter|post|paper|print/i, "bookseller", "books", "desk:books", "globe"],
  [/candle|wax|lamp/i, "chandler", "candles", "fire", "candles"],
  [/bank|mint|coin|treasur|custom/i, "bookseller", "books", "desk:books", "chest"],
  [/watch|warden|guard|soldier/i, "watch", "mugs", "council", "brazier"],
  [/cook|brew|bak|fish|wine|butch|mill/i, "butcher", "food", "fire", "barrels"],
];
const craft = (h) => {
  const [, who, what, end, thing] = CRAFTS.find(([k]) => k.test(h.name ?? "")) ?? [];
  return (
    who && {
      ...HALLS.hall,
      floor: /smith|potter|watch/.test(who) ? 0 : 5,
      skin: [
        L.plaster,
        [
          [1.05, 0.95, 0.78],
          [0.8, 0.93, 0.86],
          [1.04, 0.8, 0.64],
          [0.84, 0.86, 0.98],
          [1.02, 0.9, 0.92],
          [0.9, 0.92, 0.74],
        ][h.name.length % 6],
      ],
      end,
      mid: "long:" + what,
      rows: [["long:" + what, "long:" + what, thing], 3.5],
      wall: WISH[who].filter((k, i, l) => THINGS[k.split(":")[0]][3] === "wall" && THINGS[k.split(":")[0]][2] < 9 && l.indexOf(k) === i),
    }
  );
};
const WISH = {
  eel: [
    "island",
    "tank",
    "stove",
    "booth",
    "booth",
    "booth",
    "round",
    "booth",
    "seats",
    "booth",
    "round",
    "booth",
    "barrels",
    "seats",
    "round",
    "chair",
  ],
  pies: ["oven", "counter:bread", "booth", "booth", "round", "shelf:bread", "seats", "booth", "table:bread", "round", "booth", "barrels"],
  tavern: ["bar", "fire", "seats", "round", "seats", "round", "seats", "barrels", "bench", "seats", "round", "seats", "chair"],
  baker: ["oven", "counter:bread", "shelf:bread", "table:bread", "shelf:bread", "sacks", "sacks"],
  potter: ["wheel", "shelf:pots", "shelf:pots", "counter:pots", "shelf:pots", "crates", "table:pots"],
  chandler: ["counter:candles", "candles", "shelf:candles", "shelf:jars", "barrels", "table:candles"],
  tailor: ["counter:cloth", "shelf:cloth", "dummy", "shelf:cloth", "table:cloth", "dummy", "chest"],
  smith: ["forge", "anvil", "tools", "barrels", "bench", "crates", "tools"],
  butcher: ["counter:ham", "block", "hams", "hams", "shelf:jars", "barrels"],
  cobbler: ["counter:boots", "shelf:boots", "desk:boots", "shelf:boots", "chair", "chest"],
  bookseller: ["shelf:books", "shelf:books", "shelf:books", "desk:books", "shelf:books", "table:books", "shelf:books", "chair", "rug"],
  grocer: ["counter:jars", "shelf:jars", "sacks", "shelf:jars", "crates:food", "barrels", "shelf:bread"],
  clockmaker: ["desk:clocks", "clocks", "shelf:clocks", "clocks", "counter:clocks", "chair"],
  home: ["fire", "round", "shelf:pots", "chest", "chair", "shelf:jars", "rug", "bench"],
  kitchen: ["fire", "table:bread", "shelf:pots", "barrels", "sacks", "shelf:jars"],
  bed: ["wide", "chest", "wardrobe", "wash", "rug", "chair", "bed", "shelf:books"],
  guest: ["bed", "bed", "wash", "chest", "bed", "rug"],
  store: ["crates", "barrels", "casks", "sacks", "crates", "crates", "sacks", "barrels", "crates", "casks"],
  stable: ["stall", "stall", "hay", "tools", "barrels", "stall", "hay"],
  cellar: ["casks", "barrels", "crates", "shelf:jars", "casks", "sacks", "shelf:pots"],
  watch: [
    "desk:books",
    "fire",
    "seats",
    "tools",
    "chair",
    "shelf:books",
    "tools",
    "round",
    "chest",
    "bench",
    "desk:mugs",
    "shelf:books",
    "bench",
  ],
};
WISH["candle maker"] = WISH.chandler;
const ring = (n, r, y, o = 0) =>
  Array.from({ length: n }, (_, i, a = o + (i / n) * 6.2832) => [Math.sin(a) * r, Math.cos(a) * r, Math.PI - a, y]);
export function spots(e) {
  // where somebody can be at a piece of furniture, in its own frame: to the side, ahead, where they look (0: away from the wall, PI: to it), height of the seat (0: they stand, -1: they lie)
  const P = Math.PI,
    stand = [[0, e.o / 2 + 0.42, P, 0]];
  if (e.kind === "round") {
    const r = dice(e.seed, 1),
      n = r.int(2, 4);
    return ring(n, 0.7, 0.45, r() * 6);
  }
  const row = (n, f) =>
    Array.from({ length: Math.max(1, Math.round(n)) }, (_, i, a = Math.max(1, Math.round(n))) => f((i + 0.5) / a - 0.5));
  return (
    {
      pew: row(e.w / 0.66, (t) => [t * e.w, 0, 0, 0.46]),
      long: [-1, 1].flatMap((s) => row(e.w / 0.8, (t) => [t * e.w, s * 0.8, s > 0 ? P : 0, 0.45])),
      stage: [
        [-1.4, 0.4, 0, 0, 0.8],
        [1.3, 0.2, 0, 0, 0.8],
        [0, 0.9, 0, 0, 0.8],
      ],
      council: row((e.w - 0.6) / 1.05, (t) => [t * (e.w - 0.6), -0.72, 0, 0.5, 0.32]),
      altar: [[0, -0.62, 0, 0, 0.32]],
      pool: [-1, 1].flatMap((s) => row(6, (t) => [t * e.w * 0.92, s * (e.o / 2 - 0.18), s > 0 ? P : 0, 0.45])),
      stacks: [
        [-0.8, 0.72, P, 0],
        [0.9, 0.72, P, 0],
      ],
      telescope: [[0.5, 2.3, P, 0]],
      basin: ring(6, e.w / 2 + 0.5, 0),
      boat: [
        [-2.2, 1.75, P, 0],
        [0.6, 1.75, P, 0],
        [2.6, -1.75, 0, 0],
        [-0.8, -1.75, 0, 0],
      ],
      bell: [[0.2, 1.05, P, 0]],
      statue: [[0, 0.95, P, 0]],
      tub: [[0.2, 1.05, P, 0]],
      seats: [
        [-0.4, 0.7, P, 0.45],
        [0.4, -0.7, 0, 0.45],
        [0.4, 0.7, P, 0.45],
        [-0.4, -0.7, 0, 0.45],
      ],
      booth: [
        [0.67, 0.1, P / 2, 0.49],
        [-0.67, 0.1, -P / 2, 0.49],
      ],
      island: ring(8, 1.45, 0.78),
      chair: [[0, 0.04, 0, 0.5]],
      bench: [
        [-0.34, 0, 0, 0.46],
        [0.34, 0, 0, 0.46],
      ],
      bed: [[0, 0, 0, -1, 0.55]],
      wide: [
        [-0.36, 0, 0, -1, 0.55],
        [0.36, 0, 0, -1, 0.55],
      ],
      bar: [
        [-0.5, -0.35, 0, 0],
        [0.9, -0.35, 0, 0],
      ],
    }[e.kind] ?? stand
  );
}
export const CALLED = {
  baker: "A bakery",
  potter: "A pottery",
  chandler: "A chandler",
  tailor: "A tailor",
  smith: "A smithy",
  tavern: "A tavern",
  butcher: "A butcher",
  cobbler: "A cobbler",
  bookseller: "A bookshop",
  grocer: "A grocer",
  clockmaker: "A clockmaker",
  "candle maker": "A candle maker",
  home: "Somebody's home",
  store: "A warehouse",
  stable: "A stable",
  watch: "A watch house",
};
const hit = (a, b, e = 0) => a[0] < b[1] + e && a[1] > b[0] - e && a[2] < b[3] + e && a[3] > b[2] - e;

export function rooms(h, shut) {
  const r = dice(h.x, h.z, 12),
    { f, d, levels } = h,
    door = h.holes.find((q) => q.kind === "door"),
    use = h.use ?? h.trade ?? (h.look.stores && r.is(h.look.stores) ? "store" : h.wall === "planks" && h.look.stable ? "stable" : "home");
  const MOST = h.most ?? 15.2,
    thick = h.thick ?? T,
    U0 = (f > MOST && door.m > 0 ? f / 2 - MOST : -f / 2) + T,
    U1 = (f > MOST && door.m <= 0 ? MOST - f / 2 : f / 2) - T,
    V0 = Math.max(-d / 2, d / 2 - MOST) + T,
    end = (i) => d / 2 + levels[Math.max(0, i)].out - thick,
    side = h.sides ?? sides(h, shut),
    base = levels[0].y0;
  const floors = levels.map((l, i) => ({
    i,
    y: l.y0,
    top: l.y1 - 0.17,
    v1: end(i),
    holes: [
      h.holes.filter((q) => q.level === i && q.m > U0 && q.m < U1),
      side[0][i].filter((q) => U1 > f / 2 - 1 && -q.m - q.w / 2 > V0),
      side[1][i].filter((q) => V0 < 1 - d / 2 && -q.m > U0 + 0.3 && -q.m < U1 - 0.3),
      side[2][i].filter((q) => U0 < 1 - f / 2 && q.m - q.w / 2 > V0),
    ],
  }));
  if (use === "tavern" || (use !== "stable" && use !== "hall" && r.is(0.3)))
    floors.unshift({ i: -1, y: base - 2.4, top: base - 0.17, v1: end(0), holes: [[], [], [], []] });
  // stairs: one straight flight on the side away from the door, or along the back wall of a wide house. a0 is the lowest step, a1 the highest
  let stair = null;
  if (floors.length > 1) {
    const deep = end(0) - V0,
      wide = U1 - U0,
      s = door.m > 0 ? -1 : 1,
      along = deep >= 4.6 || deep >= wide ? "v" : "u",
      l = clamp((along === "v" ? deep : wide) - 2 * E, 1.6, 3.4);
    stair =
      along === "v"
        ? { along, a0: V0 + E + l, a1: V0 + E, b0: s < 0 ? U0 : U1 - W, b1: s < 0 ? U0 + W : U1, open: s < 0 ? U0 + W : U1 - W }
        : { along, a0: s < 0 ? U1 - E : U0 + E, a1: s < 0 ? U1 - E - l : U0 + E + l, b0: V0, b1: V0 + W, open: V0 + W };
  }
  const strip =
      stair &&
      (stair.along === "v"
        ? [stair.b0, stair.b1, stair.a1, stair.a0]
        : [Math.min(stair.a0, stair.a1), Math.max(stair.a0, stair.a1), stair.b0, stair.b1]),
    big = use === "tavern" || use === "store" || use === "stable";
  const gap = !stair
    ? r.in(U0 + 0.9, U1 - 0.9)
    : stair.along === "v"
      ? clamp((stair.b0 + stair.b1) / 2, U0 + GAP / 2 + 0.04, U1 - GAP / 2 - 0.04)
      : clamp(stair.a0, U0 + GAP / 2 + 0.04, U1 - GAP / 2 - 0.04);
  for (const [k, F] of floors.entries()) {
    const c = !stair ? V0 + (F.v1 - V0) * 0.42 : stair.along === "v" ? stair.a0 + E + 0.08 : stair.b1 + E;
    F.cut =
      F.i < 0 || use === "hall" || (big && F.i === 0 && F.v1 - V0 < 11) || F.v1 - c < 2.4 || c - V0 < 1.7 || (!stair && F.v1 - V0 < 6)
        ? null
        : c;
    F.up = k < floors.length - 1;
    F.down = k > 0;
    const walls = [
        [U0 - T, U0, V0 - T, F.v1 + T],
        [U1, U1 + T, V0 - T, F.v1 + T],
        [U0 - T, U1 + T, V0 - T, V0],
      ],
      hard = [],
      soft = [];
    F.i
      ? walls.push([-f / 2, f / 2, F.v1, F.v1 + T])
      : walls.push([-f / 2, door.m - door.w / 2, F.v1, F.v1 + thick], [door.m + door.w / 2, f / 2, F.v1, F.v1 + thick]);
    F.posts = [];
    F.wheels = [];
    if (F.cut !== null) {
      walls.push([U0, gap - GAP / 2, F.cut - 0.06, F.cut + 0.06], [gap + GAP / 2, U1, F.cut - 0.06, F.cut + 0.06]);
      soft.push([gap - GAP / 2, gap + GAP / 2, F.cut - 0.95, F.cut + 0.95]);
    }
    if (stair) {
      const o = stair.open,
        [lo, hi] = [Math.min(stair.a0, stair.a1), Math.max(stair.a0, stair.a1)],
        s = Math.sign(stair.a0 - stair.a1),
        cap = (a) => (stair.along === "v" ? [stair.b0, stair.b1, a - 0.03, a + 0.03] : [a - 0.03, a + 0.03, stair.b0, stair.b1]);
      walls.push(stair.along === "v" ? [o - 0.03, o + 0.03, lo, hi] : [lo, hi, o - 0.03, o + 0.03]);
      if (!F.down) walls.push(cap(stair.a1));
      if (!F.up) walls.push(cap(stair.a0));
      hard.push(strip);
      for (const a of [stair.a0 + (s * E) / 2, stair.a1 - (s * E) / 2])
        soft.push(
          stair.along === "v"
            ? [stair.b0 - (o < 0 ? 0 : 0.5), stair.b1 + (o < 0 ? 0.5 : 0), a - E / 2, a + E / 2]
            : [a - E / 2, a + E / 2, stair.b0, stair.b1 + 0.5],
        );
    }
    if (!F.i) soft.push([door.m - 0.8, door.m + 0.8, F.v1 - 1.7, F.v1]);
    F.items = [];
    F.lights = [];
    F.walls = walls;
    const single = levels.length === 1 && use === "home",
      list =
        F.i < 0
          ? [[WISH.cellar, [U0, U1, V0, F.v1]]]
          : F.cut === null
            ? [
                [
                  F.i
                    ? WISH[use === "tavern" ? "guest" : use === "store" ? "store" : "bed"]
                    : single
                      ? ["fire", "wide", "round", "shelf:pots", "chest", "bed", "rug"]
                      : WISH[h.wish ?? use],
                  [U0, U1, V0, F.v1],
                ],
              ]
            : [
                [F.i ? WISH[use === "tavern" ? "guest" : "bed"] : WISH[h.wish ?? use], [U0, U1, F.cut + 0.06, F.v1]],
                [F.i ? WISH.guest : WISH.kitchen, [U0, U1, V0, F.cut - 0.06]],
              ];
    if (use === "hall") arrange(F, hard);
    else
      for (const [wish, R] of list) {
        const a = R[1] - R[0],
          b = R[3] - R[2],
          area = a * b,
          most = Math.max(3, Math.round(area / (use === "tavern" && !F.i ? 4.6 : area > 60 ? 4.4 : 3.1)));
        if (area > 45) {
          const n = Math.max(1, Math.round(a / 4.4)),
            m = Math.max(1, Math.round(b / 4.6));
          for (let x = 1; x < n; x++)
            for (let z = 1; z < m; z++) {
              const u = mix(R[0], R[1], x / n),
                v = mix(R[2], R[3], z / m),
                box = [u - 0.12, u + 0.12, v - 0.12, v + 0.12];
              if (hard.some((q) => hit(box, q, 0.5))) continue;
              F.posts.push(box);
              walls.push(box);
              hard.push(box);
              soft.push([u - 0.5, u + 0.5, v - 0.5, v + 0.5]);
            }
          for (let x = 0; x < n; x++)
            for (let z = 0; z < m; z++) F.wheels.push([mix(R[0], R[1], (x + 0.5) / n), mix(R[2], R[3], (z + 0.5) / m)]);
        } else if (area > 20 && F.i >= 0 && (use === "tavern" || r.is(0.25))) F.wheels.push([(R[0] + R[1]) / 2, (R[2] + R[3]) / 2]);
        const all = wish.slice(0, most);
        while (all.length < most && area > 45) all.push(r.pick(wish.slice(2)));
        for (const w of all) furnish(F, R, w, hard, soft); // then one or two candles on the walls
        for (let n = 0, made = 0; n < 40 && made < (area > 60 ? 6 : area > 24 ? 3 : area > 13 ? 2 : 1); n++) {
          const s = r.int(0, 3),
            lo = s % 2 ? R[2] : R[0],
            hi = s % 2 ? R[3] : R[1],
            m = r.in(lo + 0.3, hi - 0.3);
          if (
            over(F, R, s, m, 0.3) ||
            F.items.some((q) => q.s === s && q.high > 1.5 && Math.abs(q.m - m) < q.w / 2 + 0.25) ||
            F.lights.some((q) => Math.abs(q.m - m) < 2 && q.s === s) ||
            (stair && F.up && hit(spot(R, s, m, 0.3, 0.4), strip, 0.1))
          )
            continue;
          const [u, v] = put(R, s, m, 0.16);
          F.lights.push({ s, m, u, v, y: 1.74 });
          made++;
        }
      }
    const must = [
      ...(F.i ? [] : [[door.m, F.v1 - 0.3]]),
      ...(F.far ? [F.far] : []),
      ...(F.cut === null
        ? []
        : [
            [gap, F.cut - 0.5],
            [gap, F.cut + 0.5],
          ]),
      ...(stair && F.up ? [at(stair, 1)] : []),
      ...(stair && F.down ? [at(stair, -1)] : []),
    ];
    F.solids = () => [...walls, ...F.items.filter((q) => q.high).map((q) => q.box)];
    while (!joined({ solids: strip ? [...F.solids(), strip] : F.solids() }, must, [U0, U1, V0, F.v1])) {
      const n = F.items.findLastIndex((q) => q.high);
      if (n < 0) break;
      F.items.splice(n, 1);
    }
    F.must = must;
    F.solids = F.solids();
  }
  function arrange(F, hard) {
    // a hall stands in order: columns, one thing at the far end, one in the middle, things along the walls, then rows on both sides of the aisle. See HALLS
    const P = HALLS[h.hall === "hall" ? "" : h.hall] ?? craft(h) ?? HALLS.hall,
      c = (U0 + U1) / 2,
      X = (U1 - U0) / 2,
      D = F.v1 - V0,
      m = h.bays,
      at = (i) => mix(V0, F.v1, i / m),
      sill = F.holes[1][0]?.y0 ?? 9,
      line = X * 0.54,
      two = X > 5.6 && !(P.whole && !P.mid && line - 1.45 < THINGS[P.rows[0]]?.[0]);
    F.plan = P;
    const lit = Math.min(P.sky, 0.6 * (U1 - U0), 0.6 * (F.v1 - V0)) / 2; // a small room keeps its ceiling
    F.sky = P.sky && (P.sky === true ? [U0, U1, V0, F.v1] : [c - lit, c + lit, (V0 + F.v1) / 2 - lit, (V0 + F.v1) / 2 + lit]);
    const put = (wish, u, v, turn, wide = 0, deep = 0) => {
      const [kind, what] = wish.split(":"),
        [w0, o0, high0] = THINGS[kind],
        w = wide || w0,
        o = deep || o0,
        [a, b] = turn % 2 ? [o, w] : [w, o],
        high = turn % 2 || turn === 0 ? Math.min(high0, turn % 2 && high0 < 9 ? Math.max(1, sill - 0.12) : 9) : high0,
        box = [u - a / 2, u + a / 2, v - b / 2, v + b / 2];
      if (box[0] < U0 || box[1] > U1 || box[2] < V0 || box[3] > F.v1 || (high && hard.some((q) => hit(box, q, 0.02)))) return null;
      if (high) hard.push(box);
      const e = { kind, what, w, o, high, u, v, box, seed: r.int(0, 1e6), s: -1, turn };
      F.items.push(e);
      return e;
    };
    const way = [door.m - door.w / 2 - 0.5, door.m + door.w / 2 + 0.5, F.v1 - 2.6, F.v1];
    hard.push(way);
    const end = P.end ? put(P.end, c, V0 + THINGS[P.end.split(":")[0]][1] / 2 + 0.04, 2, P.wide ? Math.min(P.wide, 2 * X - 1.4) : 0) : null,
      back = V0 + (end ? end.o : 0);
    F.far = [c, back + 0.7];
    if (two)
      for (let i = 1; i < m; i++)
        for (const s of [-1, 1]) {
          const u = c + s * line,
            v = at(i),
            b = [u - 0.34, u + 0.34, v - 0.34, v + 0.34];
          if (hard.some((q) => hit(b, q, 0.1))) continue;
          F.posts.push(b);
          F.walls.push(b);
          hard.push(b);
        }
    const room_ = [back + 1.5, F.v1 - 3],
      long = room_[1] - room_[0],
      mid =
        P.mid && long > 1
          ? put(
              P.mid,
              c,
              (room_[0] + room_[1]) / 2,
              P.along ? 1 : 0,
              P.along ? Math.min(P.along, long - 0.6) : Math.min(THINGS[P.mid.split(":")[0]][0], 2 * X - 3),
              P.deep ? Math.min(P.deep, long - 0.4) : 0,
            )
          : null,
      aisle = Math.max(0.95, mid ? (mid.box[1] - mid.box[0]) / 2 + 1 : 0);
    hard.push([c - 0.5, c + 0.5, back + 0.2, back + 1.3]);
    let depth = 0;
    if (P.wall)
      for (let i = 0; i < m; i++)
        for (const s of [-1, 1]) {
          const w = P.wall[(i + (s > 0 ? 1 : 0)) % P.wall.length],
            [wide, o] = THINGS[w.split(":")[0]],
            e = put(w, c + s * (X - o / 2 - 0.03), (at(i) + at(i + 1)) / 2, s > 0 ? 1 : 3, Math.min(wide, D / m - 0.5));
          if (e) depth = Math.max(depth, o);
        }
    if (P.corner && X > 3)
      for (const s of [-1, 1])
        for (const [v, t] of [
          [F.v1, 0],
          [V0, 2],
        ]) {
          const [w, o] = THINGS[P.corner.split(":")[0]];
          put(P.corner, c + s * (X - w / 2 - depth - 0.3), v + (t ? 1 : -1) * (o / 2 + 0.04), t);
        }
    if (P.rows) {
      const [wish_, step] = P.rows,
        kinds = [wish_].flat(),
        [w0, o] = THINGS[kinds[0].split(":")[0]],
        parts =
          two && line - 0.45 - aisle > 1.3
            ? [
                [aisle, line - 0.5],
                [line + 0.5, X - depth - 0.85],
              ]
            : [[aisle, X - depth - 0.85]],
        n = Math.floor((room_[1] - room_[0] - o) / step + 1);
      for (let i = 0; i < n; i++)
        for (const [a, b] of parts)
          for (const s of [-1, 1]) {
            const v = room_[0] + o / 2 + i * step,
              k = P.whole ? Math.max(1, Math.floor((b - a + 0.4) / (w0 + 0.4))) : 1,
              w = P.whole ? w0 : Math.min(b - a, 5);
            if (b - a < (P.whole ? w0 : 1.2)) continue;
            for (let j = 0; j < k; j++) {
              const t = kinds[(i * 2 + j + (s > 0 ? 1 : 0) + (a > line ? 1 : 0)) % kinds.length];
              put(t, c + s * mix(a, b, (j + 0.5) / k), v, 0, P.whole ? 0 : kinds.length > 1 ? Math.min(w, THINGS[t.split(":")[0]][0]) : w);
            }
          }
    }
    if (P.carpet)
      F.items.push({
        kind: "carpet",
        what: null,
        w: Math.min(2.2, door.w),
        o: D - (end ? end.o : 0) - 0.1,
        high: 0,
        u: c,
        v: (back + F.v1) / 2,
        box: [c - 1, c + 1, back, F.v1],
        seed: P.carpet,
        s: -1,
        turn: 0,
      });
    for (let i = 0; i < m; i++) {
      F.wheels.push([c, (at(i) + at(i + 1)) / 2]);
      if (X > 8 && i % 2) F.wheels.push([c - X * 0.78, (at(i) + at(i + 1)) / 2], [c + X * 0.78, (at(i) + at(i + 1)) / 2]);
    }
    for (let i = 1; i < m; i++)
      for (const s of [1, 3]) {
        const u = s === 1 ? U1 : U0;
        if (P.hang && i % 2)
          F.items.push({
            kind: "banner",
            what: null,
            w: 1.2,
            o: 0.1,
            high: 0,
            u: u + (s === 1 ? -0.06 : 0.06),
            v: at(i),
            box: [u, u, at(i), at(i)],
            seed: i * 2 + s,
            s: -1,
            turn: s,
          });
        else F.lights.push({ s, m: at(i), u: u + (s === 1 ? -0.16 : 0.16), v: at(i), y: 2.2 });
      }
  }
  function at(q, e) {
    const s = Math.sign(q.a0 - q.a1),
      a = e > 0 ? q.a0 + s * 0.45 : q.a1 - s * 0.45,
      b = (q.b0 + q.b1) / 2;
    return q.along === "v" ? [b, a] : [a, b];
  }
  function put(R, s, m, o) {
    return s === 0 ? [m, R[3] - o] : s === 1 ? [R[1] - o, m] : s === 2 ? [m, R[2] + o] : [R[0] + o, m];
  } // a point beside wall s: 0 front, 1 right, 2 back, 3 left
  function spot(R, s, m, w, o, from = 0) {
    return s === 0
      ? [m - w / 2, m + w / 2, R[3] - from - o, R[3] - from]
      : s === 1
        ? [R[1] - from - o, R[1] - from, m - w / 2, m + w / 2]
        : s === 2
          ? [m - w / 2, m + w / 2, R[2] + from, R[2] + from + o]
          : [R[0] + from, R[0] + from + o, m - w / 2, m + w / 2];
  }
  function over(F, R, s, m, w) {
    const outer = s === 0 ? R[3] === F.v1 : s === 2 ? R[2] === V0 : true;
    return outer && F.holes[s].some((q) => Math.abs((s === 1 || s === 2 ? -q.m : q.m) - m) < (q.w + w) / 2 + 0.06);
  } // in front of an opening?
  function furnish(F, R, wish, hard, soft) {
    const [kind, what] = wish.split(":"),
      [w, o, high, how] = THINGS[kind],
      add = (box, more) => {
        F.items.push({ kind, what, w, o, high, box, u: (box[0] + box[1]) / 2, v: (box[2] + box[3]) / 2, seed: r.int(0, 1e6), ...more });
      };
    for (let n = 0; n < 60; n++) {
      if (how === "wall") {
        const s = r.int(0, 3),
          lo = s % 2 ? R[2] : R[0],
          hi = s % 2 ? R[3] : R[1];
        if (hi - lo < w + 0.1) continue;
        let m = r.in(lo + w / 2 + 0.05, hi - w / 2 - 0.05);
        if (r.is(0.5)) m = r.is(0.5) ? lo + w / 2 + 0.05 : hi - w / 2 - 0.05;
        const box = spot(R, s, m, w, o, 0.03),
          zone = spot(R, s, m, w, 0.62, o + 0.03);
        if ((s % 2 ? R[1] - R[0] : R[3] - R[2]) < o + 0.7) continue;
        if (high > 1 ? over(F, R, s, m, w) : !F.i && s === 0 && Math.abs(m - door.m) < (w + door.w) / 2 + 0.1) continue;
        if (kind === "fire" && s === 0) continue;
        if ([...hard, ...soft].some((q) => hit(box, q, 0.02)) || hard.some((q) => hit(zone, q))) continue;
        hard.push(box);
        soft.push(zone);
        return add(box, { s, m, turn: s });
      }
      const q = r.int(0, 1),
        a = q ? o : w,
        b = q ? w : o,
        e = how === "mid" ? 0.62 : 0.05;
      if (R[1] - R[0] < a + 2 * e || R[3] - R[2] < b + 2 * e) continue;
      const c =
          kind === "island"
            ? [...F.wheels].sort(
                (p, q) => Math.hypot(p[0] - (R[0] + R[1]) / 2, p[1] - R[3] + 4) - Math.hypot(q[0] - (R[0] + R[1]) / 2, q[1] - R[3] + 4),
              )[n]
            : null,
        u = c?.[0] ?? r.in(R[0] + a / 2 + e, R[1] - a / 2 - e),
        v = c?.[1] ?? r.in(R[2] + b / 2 + e, R[3] - b / 2 - e),
        box = [u - a / 2, u + a / 2, v - b / 2, v + b / 2];
      if (hard.some((q) => hit(box, q, e)) || (how === "mid" && soft.some((q) => hit(box, q)))) continue;
      if (c) F.wheels.splice(F.wheels.indexOf(c), 1);
      if (how === "mid") {
        hard.push(box);
        soft.push([box[0] - e, box[1] + e, box[2] - e, box[3] + e]);
      }
      return add(box, { s: -1, turn: q ? 1 : r.is(0.5) ? 0 : 2 });
    }
  }
  function floor(u, v, foot) {
    // height of the floor under you. On the stairs the flight that is nearest to your feet
    if (stair) {
      const [a, b] = stair.along === "v" ? [v, u] : [u, v],
        t = (a - stair.a0) / (stair.a1 - stair.a0);
      if (t >= 0 && t <= 1 && b > stair.b0 - 0.05 && b < stair.b1 + 0.05) {
        let best = null;
        for (let k = 1; k < floors.length; k++) {
          const y = mix(floors[k - 1].y, floors[k].y, t);
          if (best === null || Math.abs(y - foot) < Math.abs(best - foot)) best = y;
        }
        return best;
      }
    }
    return level(foot).y;
  }
  const level = (foot) => floors.reduce((a, b) => (Math.abs(b.y - foot) < Math.abs(a.y - foot) ? b : a));
  return { h, use, floors, stair, strip, gap, door, U0, U1, V0, floor, level };
}
export function joined(F, must, [U0, U1, V0, V1], from = must[0]) {
  // can you walk from the first point to all others?
  if (must.length < 2) return true;
  const g = 0.14,
    WIDE = SLIM + 0.045,
    nx = Math.ceil((U1 - U0) / g) + 1,
    nz = Math.ceil((V1 - V0) / g) + 1,
    S = typeof F.solids === "function" ? F.solids() : F.solids,
    seen = new Uint8Array(nx * nz);
  for (const q of S) {
    const a = Math.max(0, Math.ceil((q[0] - WIDE - U0) / g)),
      b = Math.min(nx - 1, Math.floor((q[1] + WIDE - U0) / g)),
      c = Math.max(0, Math.ceil((q[2] - WIDE - V0) / g)),
      e = Math.min(nz - 1, Math.floor((q[3] + WIDE - V0) / g));
    for (let j = c; j <= e; j++) for (let i = a; i <= b; i++) seen[j * nx + i] = 1;
  }
  const cell = ([u, v]) => {
      const i = Math.round((u - U0) / g),
        j = Math.round((v - V0) / g);
      for (let k = 0; k < 5; k++)
        for (let b = -k; b <= k; b++)
          for (let a = -k; a <= k; a++) {
            const p = i + a,
              q = j + b;
            if (p >= 0 && q >= 0 && p < nx && q < nz && seen[q * nx + p] !== 1) return q * nx + p;
          }
      return -1;
    },
    start = cell(from);
  if (start < 0) return false;
  const list = [start];
  seen[start] = 2;
  while (list.length) {
    const n = list.pop(),
      i = n % nx;
    for (const m of [i ? n - 1 : -1, i < nx - 1 ? n + 1 : -1, n - nx, n + nx])
      if (m >= 0 && m < seen.length && !seen[m]) {
        seen[m] = 2;
        list.push(m);
      }
  }
  return must.every((p) => {
    const c = cell(p);
    return c >= 0 && seen[c] === 2;
  });
}

// ---- shapes
const OAK = mat(L.wood, [1.3, 1.12, 0.95]),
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
const candle = (M, u, y, v, h = 0.16) => {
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
const DRAW = {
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

const SKIN = {
  timber: [L.plaster, [1.02, 0.96, 0.84]],
  plaster: [L.plaster, [1.12, 1.08, 0.98]],
  stone: [L.stone, [1, 0.97, 0.92]],
  brick: [L.plaster, [0.98, 0.9, 0.78]],
  planks: [L.wood, [1.5, 1.32, 1.12]],
};
export function drawLevel(M, q, k, from = 0) {
  // one storey, from its floor to its ceiling, with the flight of stairs that goes up from it. Gives back the lamps. The things of a hall come in parts: F.next is the first thing of the next part, -1 at the end
  const { h, stair, strip, gap, U0, U1, V0 } = q,
    F = q.floors[k],
    y0 = F.y,
    y1 = F.top,
    V1 = F.v1,
    r = dice(h.x + F.i, h.z, 13),
    own = levelWall(h, F.i),
    skin = F.i < 0 ? mat(L.stone, [0.78, 0.74, 0.7]) : F.plan?.skin ? mat(...F.plan.skin) : mat(...own, {}),
    tiles = TILES[F.plan?.floor],
    lamps = [],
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
  const home = () => M.frame(h.x, h.ground, h.z, h.a, ...h.lean, h.tilt);
  home();
  if (from) return things();
  const cuts = (a, b, more = [], step = 0.95) => {
    const l = [a, ...more.filter((x) => x > a + 0.001 && x < b - 0.001), b].sort((x, y) => x - y),
      out = [l[0]];
    for (let i = 1; i < l.length; i++) {
      const n = Math.max(1, Math.ceil((l[i] - l[i - 1]) / step));
      for (let j = 1; j <= n; j++) out.push(mix(l[i - 1], l[i], j / n));
    }
    return out;
  };
  const face = (s, c, a, b, y, z, m) => {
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
  };
  const panel = (s, c, a, b, y, z, holes, m, step = 0.95) => {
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
        if (!holes.some((q) => u > q[0] && u < q[1] && v > q[2] && v < q[3])) face(s, c, A[i - 1], A[i], Y[j - 1], Y[j], m);
      }
  };
  const sheet = (y, up, m0, hole) => {
    let m = m0;
    const U = cuts(U0, U1, hole ? [hole[0], hole[1]] : []),
      V = cuts(V0, V1, hole ? [hole[2], hole[3]] : []),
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
  };
  const lining = (u0, u1, y, z, v0, v1, m, only = "lrtd") => {
    const c = (...p) => M.quad(...p, m, null, 0.9);
    if (only.includes("l")) c([u0, y, v1], [u0, y, v0], [u0, z, v0], [u0, z, v1]);
    if (only.includes("r")) c([u1, y, v0], [u1, y, v1], [u1, z, v1], [u1, z, v0]);
    if (only.includes("f")) c([u1, y, v1], [u0, y, v1], [u0, z, v1], [u1, z, v1]);
    if (only.includes("b")) c([u0, y, v0], [u1, y, v0], [u1, z, v0], [u0, z, v0]);
    if (only.includes("t")) c([u0, z, v0], [u1, z, v0], [u1, z, v1], [u0, z, v1]);
    if (only.includes("d")) c([u0, y, v1], [u1, y, v1], [u1, y, v0], [u0, y, v0]);
  }; // the inner sides of an opening
  sheet(y0, true, ground, F.down ? strip : null);
  sheet(y1, false, roof, F.sky ?? (F.up ? strip : null));
  if (F.sky) lining(...F.sky.slice(0, 2), y1, y1 + 0.5, ...F.sky.slice(2), beam, "lrfb");
  if (F.up) lining(strip[0], strip[1], y1, q.floors[k + 1].y, strip[2], strip[3], beam, "lrfb");
  const posts = h.wall === "timber" && F.i >= 0,
    out = [V1, U1, V0, U0],
    range = [
      [U0, U1],
      [V0, V1],
      [U0, U1],
      [V0, V1],
    ];
  for (let s = 0; s < 4; s++) {
    const holes = F.holes[s].map((e) => {
        const m = s === 1 || s === 2 ? -e.m : e.m;
        return [m - e.w / 2, m + e.w / 2, y0 + e.y0, y0 + e.y1, e.kind];
      }),
      c = out[s],
      g = s === 0 || s === 1 ? 1 : -1,
      t = (s === 0 && h.thick ? h.thick + 0.13 : T) - 0.11;
    panel(s, c, ...range[s], y0, y1, holes, skin);
    panel(s, c + g * 0.15, range[s][0] - 0.18, range[s][1] + 0.18, y0 - 0.18, y1 + 0.18, holes, skin, 99); // the second one is never seen: it keeps the sun out of the corners
    for (const [a, b, y, z, kind] of holes) {
      const c2 = c + g * t,
        lo = Math.min(c, c2),
        hi = Math.max(c, c2);
      s % 2
        ? lining(lo, hi, y, z, a, b, beam, "fbtd")
        : lining(a, b, y, z, lo, hi, beam, kind === "door" ? (h.thick ? "lrtd" : "lrt") : "lrtd");
      if (kind === "door") {
        for (const x of [a - 0.06, b + 0.06]) M.box(x - 0.06, x + 0.06, y0, z + 0.1, c - 0.03, c + 0.01, beam, "f");
        M.box(a - 0.12, b + 0.12, z, z + 0.12, c - 0.035, c + 0.01, beam, "f", "u");
        continue;
      }
      const p = c2 - g * 0.015,
        bar = (x0, x1, a0, a1, e = 0.018) =>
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
      for (const sl of [-1, 1])
        for (let x = a - (z - y) * 0.62; x < b + (z - y) * 0.62; x += 0.2) {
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
          if (Math.max(x0, x1) <= a || Math.min(x0, x1) >= b) continue;
          if (L0 !== null) x0 < a ? ((x0 = a), (z0 = L0)) : ((x1 = a), (z1 = L0));
          if (R0 !== null) x0 > b ? ((x0 = b), (z0 = R0)) : ((x1 = b), (z1 = R0));
          const e = 0.007,
            P = (x, yy) => (s % 2 ? [p, yy, x] : [x, yy, p]),
            pts = [P(x0 - e, z0), P(x0 + e, z0), P(x1 + e, z1), P(x1 - e, z1)];
          s === 0 || s === 3 ? M.quad(pts[1], pts[0], pts[3], pts[2], IRON) : M.quad(...pts, IRON);
        }
      if (s % 2) M.box(Math.min(c, c - g * 0.1), Math.max(c, c - g * 0.1), y - 0.045, y, a - 0.07, b + 0.07, OAK, "", "v");
      else M.box(a - 0.07, b + 0.07, y - 0.045, y, Math.min(c, c - g * 0.1), Math.max(c, c - g * 0.1), OAK, "", "u");
    }
    if (posts) {
      const [a, b] = range[s],
        n = Math.max(1, Math.round((b - a) / 2.1));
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
  }
  if (F.sky && F.plan.sky === true) {
    for (let v = V0 + 0.7; v < V1 - 0.2; v += 1.5) M.box(U0, U1, y1 - 0.2, y1, v - 0.05, v + 0.05, PALE, "lr", "u");
    for (let u = U0 + 0.8; u < U1; u += 2) M.box(u - 0.05, u + 0.05, y1 - 0.28, y1 - 0.14, V0, V1, PALE, "fb", "v");
  } else if (F.plan)
    for (let v = V0 + 0.7; v < V1 - 0.2; v += 2.3)
      if (!F.sky || v < F.sky[2] - 0.2 || v > F.sky[3] + 0.2) M.box(U0, U1, y1 - 0.42, y1, v - 0.17, v + 0.17, beam, "tlr", "u");
      else
        for (let v = V0 + 0.55; v < V1 - 0.2; v += 0.98) {
          let a = U0,
            b = U1;
          if (F.up && v > strip[2] - 0.1 && v < strip[3] + 0.1) {
            if (stair.along === "u") continue;
            strip[0] <= U0 + 0.01 ? (a = strip[1]) : (b = strip[0]);
          }
          M.box(a, b, y1 - 0.17, y1, v - 0.085, v + 0.085, beam, "tlr", "u");
        }
  if (F.cut !== null) {
    const g = [gap - GAP / 2, gap + GAP / 2, y0, y0 + 2.06];
    panel(0, F.cut - 0.06, U0, U1, y0, y1, [g], skin);
    panel(2, F.cut + 0.06, U0, U1, y0, y1, [g], skin);
    lining(g[0], g[1], g[2], g[3], F.cut - 0.06, F.cut + 0.06, beam, "lrt");
    for (const x of [g[0], g[1]]) M.box(x - 0.05, x + 0.05, y0, g[3] + 0.06, F.cut - 0.085, F.cut + 0.085, beam, "d");
    M.box(g[0] - 0.05, g[1] + 0.05, g[3], g[3] + 0.1, F.cut - 0.085, F.cut + 0.085, beam, "", "u");
  }
  for (const [a, b, c, d] of F.posts) {
    if (F.plan) {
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
      continue;
    }
    M.box(a, b, y0, y1, c, d, beam, "td");
    const u = (a + b) / 2,
      v = (c + d) / 2;
    for (const s of [-1, 1])
      for (const [p, q_] of [
        [
          [u + s * 0.1, y1 - 0.85, v],
          [u + s * 0.75, y1 - 0.14, v],
        ],
      ])
        for (const g of [-1, 1]) {
          const w = 0.06;
          M.quad(
            ...((l) => (g > 0 ? l : [l[1], l[0], l[3], l[2]]))(
              [
                [p[0], p[1] - w * 1.4, v + g * w],
                [q_[0], q_[1] - w * 1.4, v + g * w],
                [q_[0], q_[1] + w, v + g * w],
                [p[0], p[1] + w, v + g * w],
              ].map((l) => l),
            ),
            beam,
          );
        }
  }
  for (const [u, v] of F.wheels) {
    const y = F.plan ? Math.max(y0 + 2.4, Math.min(y1 - 0.9, y0 + 3.9)) : Math.max(y0 + 2.12, y1 - 0.75),
      R = F.plan ? 0.95 : 0.52,
      n = F.plan ? 14 : 8;
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * 6.2832,
        b = ((k + 1) / 14) * 6.2832,
        p = (t, q_, h) => [u + Math.sin(t) * q_, h, v + Math.cos(t) * q_];
      M.quad(p(a, R, y), p(b, R, y), p(b, R, y + 0.055), p(a, R, y + 0.055), IRON);
      M.quad(p(b, R - 0.04, y), p(a, R - 0.04, y), p(a, R - 0.04, y + 0.055), p(b, R - 0.04, y + 0.055), IRON);
      M.quad(p(a, R - 0.04, y + 0.055), p(a, R, y + 0.055), p(b, R, y + 0.055), p(b, R - 0.04, y + 0.055), IRON);
      M.quad(p(b, R - 0.04, y), p(b, R, y), p(a, R, y), p(a, R - 0.04, y), IRON);
    }
    for (let k = 0; k < n; k += 1) {
      const a = (k / n) * 6.2832;
      candle(M, u + Math.sin(a) * (R - 0.02), y + 0.055, v + Math.cos(a) * (R - 0.02), 0.12);
    }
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
    if (F.plan) {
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
    lamps.push([...M.world(u, y, v), F.plan ? 5.5 : 1.15]);
  }
  {
    const under = F.items.filter((e) => ["seats", "round", "table", "counter", "bar", "desk", "island", "booth"].includes(e.kind)),
      wet = q.use === "tavern" && F.i === 0;
    if (!F.plan)
      for (let v = V0 + 0.55; v < V1 - 0.2; v += 0.98)
        for (const e of under) {
          if (v < e.box[2] + 0.1 || v > e.box[3] - 0.1 || r.is(0.35)) continue;
          for (let n = r.int(1, 3); n > 0; n--) {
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
        }
  }
  // stairs: S turns a place along the flight and across it into the frame of the house
  if (stair) {
    const S = (a, b, y) => (stair.along === "v" ? [b, y, a] : [a, y, b]),
      slab = (a, b, c, d, y, z, m, skip = "") => {
        const lo = Math.min(a, b),
          hi = Math.max(a, b);
        stair.along === "v" ? M.box(c, d, y, z, lo, hi, m, skip, "u") : M.box(lo, hi, y, z, c, d, m, skip, "v");
      },
      { a0, a1, b0, b1, open } = stair,
      both = (p, m) => {
        M.quad(...p, m);
        M.quad(p[1], p[0], p[3], p[2], m);
      };
    if (F.up) {
      const z0 = y0,
        z1 = q.floors[k + 1].y,
        n = Math.round((z1 - z0) / 0.195);
      for (let i = 0; i < n; i++) {
        const s0 = mix(a0, a1, i / n),
          s1 = mix(a0, a1, (i + 1) / n),
          y = mix(z0, z1, (i + 1) / n),
          nose = Math.sign(a0 - a1) * 0.025;
        slab(s0 + nose, s1, b0, b1, y - 0.045, y, OAK);
        both([S(s0, b0, y - (z1 - z0) / n), S(s0, b1, y - (z1 - z0) / n), S(s0, b1, y - 0.04), S(s0, b0, y - 0.04)], DARK);
      }
      for (const b of [b0 + 0.02, b1 - 0.02])
        both([S(a0, b, z0 - 0.02), S(a1, b, z1 - 0.24), S(a1, b, z1 + 0.04), S(a0, b, z0 + 0.2)], beam);
      both([S(a0, b0, z0 - 0.02), S(a0, b1, z0 - 0.02), S(a1, b1, z1 - 0.2), S(a1, b0, z1 - 0.2)], roof);
      const o = open === b0 ? b0 + 0.03 : open === b1 ? b1 - 0.03 : open;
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
      if (!F.down) {
        both([S(a0, open, z0), S(a1, open, z0), S(a1, open, z1 - 0.2), S(a0, open, z0 + 0.02)], PALE);
        both([S(a1, b0, z0), S(a1, b1, z0), S(a1, b1, z1 - 0.2), S(a1, b0, z1 - 0.2)], PALE);
      }
    }
    if (F.down) {
      const rail = (p, e) => {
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
  }
  // furniture. Each piece stands straight in its own frame, and looks away from its wall
  function place(u, v, turn, y = y0) {
    home();
    const p = M.world(u, y, v);
    M.frame(p[0], p[1], p[2], h.a + [Math.PI, Math.PI / 2, 0, -Math.PI / 2][turn]);
  }
  function things() {
    F.next = -1;
    for (let i = from; i < F.items.length; i++) {
      if (F.plan && i > from && M.count > 16000) {
        F.next = i;
        break;
      }
      const e = F.items[i];
      place(e.u, e.v, e.turn);
      const glow = [];
      DRAW[e.kind](M, e, dice(e.seed, 1), y1 - y0, glow);
      for (const g of glow) lamps.push([...M.world(g[0], g[1], g[2]), g[3]]);
    }
    return lamps;
  }
  for (const e of F.lights) {
    place(e.u, e.v, e.s);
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
    lamps.push([...M.world(0, e.y + 0.2, 0.1), F.plan ? 1.6 : 0.62]);
  }
  things();
  home();
  return lamps;
}
const TILES = [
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
