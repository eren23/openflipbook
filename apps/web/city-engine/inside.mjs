// What is behind the doors. "rooms" makes the plan of a house: storeys, stairs, inner walls, furniture. "drawLevel" in storey.mjs turns one storey into shapes.
// Places are in the frame of the house: u to the right when you look at the front, v out of the front, y up from the street at the door.
import { clamp, dice, mix, sides } from "./rules.mjs";
import { L, mat, PALE } from "./mesh.mjs";

export const T = 0.2, // thickness of a wall
  GAP = 1; // openings in inner walls
const W = 0.92, // width of the stairs
  E = 0.92; // free floor at both ends of the stairs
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
    door = h.holes.find((q) => q.kind === "door"),
    use = h.use ?? h.trade ?? (h.look.stores && r.is(h.look.stores) ? "store" : h.wall === "planks" && h.look.stable ? "stable" : "home"),
    { U0, U1, V0 } = inner(h, door),
    floors = storeys(h, shut, use, r, U0, U1, V0),
    stair = floors.length > 1 ? flightIn(door, floors[0].v1, U0, U1, V0) : null,
    strip =
      stair &&
      (stair.along === "v"
        ? [stair.b0, stair.b1, stair.a1, stair.a0]
        : [Math.min(stair.a0, stair.a1), Math.max(stair.a0, stair.a1), stair.b0, stair.b1]),
    gap = gapIn(stair, r, U0, U1),
    // what every step of the plan needs
    plan = { h, r, use, door, stair, strip, gap, U0, U1, V0 };
  for (const [k, F] of floors.entries()) planStorey(plan, F, k, floors.length);
  const { floor, level } = heights(stair, floors);
  return { h, use, floors, stair, strip, gap, door, U0, U1, V0, floor, level };
}

// the inside of the outer walls. A very large house has rooms only near its door
function inner({ f, d, most }, door) {
  const MOST = most ?? 15.2;
  return {
    U0: (f > MOST && door.m > 0 ? f / 2 - MOST : -f / 2) + T,
    U1: (f > MOST && door.m <= 0 ? MOST - f / 2 : f / 2) - T,
    V0: Math.max(-d / 2, d / 2 - MOST) + T,
  };
}

// the storeys with the openings in their walls, and a cellar under some houses
function storeys(h, shut, use, r, U0, U1, V0) {
  const { f, d, levels } = h,
    thick = h.thick ?? T,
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
  return floors;
}

// stairs: one straight flight on the side away from the door, or along the back wall of a wide house. a0 is the lowest step, a1 the highest. front: the front wall of the ground floor (a cellar has the same)
function flightIn(door, front, U0, U1, V0) {
  const deep = front - V0,
    wide = U1 - U0,
    s = door.m > 0 ? -1 : 1,
    along = deep >= 4.6 || deep >= wide ? "v" : "u",
    l = clamp((along === "v" ? deep : wide) - 2 * E, 1.6, 3.4);
  return along === "v"
    ? { along, a0: V0 + E + l, a1: V0 + E, b0: s < 0 ? U0 : U1 - W, b1: s < 0 ? U0 + W : U1, open: s < 0 ? U0 + W : U1 - W }
    : { along, a0: s < 0 ? U1 - E : U0 + E, a1: s < 0 ? U1 - E - l : U0 + E + l, b0: V0, b1: V0 + W, open: V0 + W };
}

// where the opening in the inner walls is
function gapIn(stair, r, U0, U1) {
  return !stair
    ? r.in(U0 + 0.9, U1 - 0.9)
    : stair.along === "v"
      ? clamp((stair.b0 + stair.b1) / 2, U0 + GAP / 2 + 0.04, U1 - GAP / 2 - 0.04)
      : clamp(stair.a0, U0 + GAP / 2 + 0.04, U1 - GAP / 2 - 0.04);
}

// where an inner wall parts a storey into a front room and a back room. null: one room
function cutOf({ use, stair, V0 }, F) {
  const big = use === "tavern" || use === "store" || use === "stable",
    c = !stair ? V0 + (F.v1 - V0) * 0.42 : stair.along === "v" ? stair.a0 + E + 0.08 : stair.b1 + E;
  return F.i < 0 || use === "hall" || (big && F.i === 0 && F.v1 - V0 < 11) || F.v1 - c < 2.4 || c - V0 < 1.7 || (!stair && F.v1 - V0 < 6)
    ? null
    : c;
}

// one storey: its walls, its furniture and lamps, and the way through it
function planStorey(plan, F, k, count) {
  F.cut = cutOf(plan, F);
  F.up = k < count - 1;
  F.down = k > 0;
  F.posts = [];
  F.wheels = [];
  // hard: where nothing else can stand. soft: where nothing that stands free or at a wall can stand
  const { walls, hard, soft } = wallsOf(plan, F);
  F.items = [];
  F.lights = [];
  F.walls = walls;
  if (plan.use === "hall") arrange(plan, F, hard);
  else for (const [wish, R] of wishesOf(plan, F)) furnishRoom(plan, F, R, wish, hard, soft);
  keepWayFree(plan, F, walls);
}

function wallsOf(plan, F) {
  const { h, door, gap, U0, U1, V0 } = plan,
    { f } = h,
    thick = h.thick ?? T,
    walls = [
      [U0 - T, U0, V0 - T, F.v1 + T],
      [U1, U1 + T, V0 - T, F.v1 + T],
      [U0 - T, U1 + T, V0 - T, V0],
    ],
    hard = [],
    soft = [];
  F.i
    ? walls.push([-f / 2, f / 2, F.v1, F.v1 + T])
    : walls.push([-f / 2, door.m - door.w / 2, F.v1, F.v1 + thick], [door.m + door.w / 2, f / 2, F.v1, F.v1 + thick]);
  if (F.cut !== null) {
    walls.push([U0, gap - GAP / 2, F.cut - 0.06, F.cut + 0.06], [gap + GAP / 2, U1, F.cut - 0.06, F.cut + 0.06]);
    soft.push([gap - GAP / 2, gap + GAP / 2, F.cut - 0.95, F.cut + 0.95]);
  }
  if (plan.stair) stairWalls(plan, F, walls, hard, soft);
  if (!F.i) soft.push([door.m - 0.8, door.m + 0.8, F.v1 - 1.7, F.v1]);
  return { walls, hard, soft };
}

// the sides of the flight, and the free floor at its two ends
function stairWalls({ stair, strip }, F, walls, hard, soft) {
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

// the rooms of a storey, each with the wish list of the things in it
function wishesOf({ h, use, U0, U1, V0 }, F) {
  const single = h.levels.length === 1 && use === "home";
  return F.i < 0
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
}

// one room R: posts and wheel lamps if it is large, then the things of the wish list, then candles on the walls
function furnishRoom(plan, F, R, wish, hard, soft) {
  const { r, use } = plan,
    a = R[1] - R[0],
    b = R[3] - R[2],
    area = a * b,
    most = Math.max(3, Math.round(area / (use === "tavern" && !F.i ? 4.6 : area > 60 ? 4.4 : 3.1)));
  if (area > 45) postGrid(F, R, a, b, hard, soft);
  else if (area > 20 && F.i >= 0 && (use === "tavern" || r.is(0.25))) F.wheels.push([(R[0] + R[1]) / 2, (R[2] + R[3]) / 2]);
  const all = wish.slice(0, most);
  while (all.length < most && area > 45) all.push(r.pick(wish.slice(2)));
  for (const w of all) furnish(plan, F, R, w, hard, soft);
  wallLights(plan, F, R, area);
}

function postGrid(F, R, a, b, hard, soft) {
  const n = Math.max(1, Math.round(a / 4.4)),
    m = Math.max(1, Math.round(b / 4.6));
  for (let x = 1; x < n; x++)
    for (let z = 1; z < m; z++) {
      const u = mix(R[0], R[1], x / n),
        v = mix(R[2], R[3], z / m),
        box = [u - 0.12, u + 0.12, v - 0.12, v + 0.12];
      if (hard.some((q) => hit(box, q, 0.5))) continue;
      F.posts.push(box);
      F.walls.push(box);
      hard.push(box);
      soft.push([u - 0.5, u + 0.5, v - 0.5, v + 0.5]);
    }
  for (let x = 0; x < n; x++)
    for (let z = 0; z < m; z++) F.wheels.push([mix(R[0], R[1], (x + 0.5) / n), mix(R[2], R[3], (z + 0.5) / m)]);
}

// one or two candles on the walls, more in a large room
function wallLights(plan, F, R, area) {
  const { r, stair, strip } = plan;
  for (let n = 0, made = 0; n < 40 && made < (area > 60 ? 6 : area > 24 ? 3 : area > 13 ? 2 : 1); n++) {
    const s = r.int(0, 3),
      lo = s % 2 ? R[2] : R[0],
      hi = s % 2 ? R[3] : R[1],
      m = r.in(lo + 0.3, hi - 0.3);
    if (
      over(plan, F, R, s, m, 0.3) ||
      F.items.some((q) => q.s === s && q.high > 1.5 && Math.abs(q.m - m) < q.w / 2 + 0.25) ||
      F.lights.some((q) => Math.abs(q.m - m) < 2 && q.s === s) ||
      (stair && F.up && hit(spot(R, s, m, 0.3, 0.4), strip, 0.1))
    )
      continue;
    const [u, v] = beside(R, s, m, 0.16);
    F.lights.push({ s, m, u, v, y: 1.74 });
    made++;
  }
}

// takes things away, the last one first, until you can walk to all places of the storey
function keepWayFree({ door, gap, stair, strip, U0, U1, V0 }, F, walls) {
  const must = [
    ...(F.i ? [] : [[door.m, F.v1 - 0.3]]),
    ...(F.far ? [F.far] : []),
    ...(F.cut === null
      ? []
      : [
          [gap, F.cut - 0.5],
          [gap, F.cut + 0.5],
        ]),
    ...(stair && F.up ? [stairEnd(stair, 1)] : []),
    ...(stair && F.down ? [stairEnd(stair, -1)] : []),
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

// a hall stands in order: columns, one thing at the far end, one in the middle, things along the walls, then rows on both sides of the aisle. See HALLS
function arrange(plan, F, hard) {
  const hall = hallOf(plan, F, hard),
    { P, c, X } = hall,
    { door } = plan;
  F.plan = P;
  skylight(hall);
  hard.push([door.m - door.w / 2 - 0.5, door.m + door.w / 2 + 0.5, F.v1 - 2.6, F.v1]); // the way in
  const end = farEnd(hall),
    back = plan.V0 + (end ? end.o : 0);
  F.far = [c, back + 0.7];
  if (hall.two) columns(hall);
  const span = [back + 1.5, F.v1 - 3],
    mid = middle(hall, span),
    aisle = Math.max(0.95, mid ? (mid.box[1] - mid.box[0]) / 2 + 1 : 0);
  hard.push([c - 0.5, c + 0.5, back + 0.2, back + 1.3]);
  const depth = P.wall ? alongWalls(hall) : 0;
  if (P.corner && X > 3) corners(hall, depth);
  if (P.rows) sideRows(hall, span, aisle, depth);
  if (P.carpet) carpet(hall, end, back);
  hallLights(hall);
}

// the hall as a whole. c: its middle line, X: half its width, D: its length, m: its bays, two: two aisles
function hallOf(plan, F, hard) {
  const { h, U0, U1, V0 } = plan,
    P = HALLS[h.hall === "hall" ? "" : h.hall] ?? craft(h) ?? HALLS.hall,
    X = (U1 - U0) / 2,
    m = h.bays,
    line = X * 0.54;
  return {
    plan,
    F,
    hard,
    P,
    c: (U0 + U1) / 2,
    X,
    D: F.v1 - V0,
    m,
    bay: (i) => mix(V0, F.v1, i / m),
    sill: F.holes[1][0]?.y0 ?? 9,
    line,
    two: X > 5.6 && !(P.whole && !P.mid && line - 1.45 < THINGS[P.rows[0]]?.[0]),
  };
}

function skylight({ plan: { U0, U1, V0 }, F, P, c }) {
  const lit = Math.min(P.sky, 0.6 * (U1 - U0), 0.6 * (F.v1 - V0)) / 2; // a small room keeps its ceiling
  F.sky = P.sky && (P.sky === true ? [U0, U1, V0, F.v1] : [c - lit, c + lit, (V0 + F.v1) / 2 - lit, (V0 + F.v1) / 2 + lit]);
}

// one thing of a hall at (u, v), if there is room for it
function putInHall({ plan: { r, U0, U1, V0 }, F, hard, sill }, wish, u, v, turn, wide = 0, deep = 0) {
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
}

function farEnd(hall) {
  const { P, c, X, plan } = hall;
  return P.end
    ? putInHall(hall, P.end, c, plan.V0 + THINGS[P.end.split(":")[0]][1] / 2 + 0.04, 2, P.wide ? Math.min(P.wide, 2 * X - 1.4) : 0)
    : null;
}

function columns({ F, hard, c, line, m, bay }) {
  for (let i = 1; i < m; i++)
    for (const s of [-1, 1]) {
      const u = c + s * line,
        v = bay(i),
        b = [u - 0.34, u + 0.34, v - 0.34, v + 0.34];
      if (hard.some((q) => hit(b, q, 0.1))) continue;
      F.posts.push(b);
      F.walls.push(b);
      hard.push(b);
    }
}

// the thing in the middle. span: the part of the length that is free for it
function middle(hall, span) {
  const { P, c, X } = hall,
    long = span[1] - span[0];
  return P.mid && long > 1
    ? putInHall(
        hall,
        P.mid,
        c,
        (span[0] + span[1]) / 2,
        P.along ? 1 : 0,
        P.along ? Math.min(P.along, long - 0.6) : Math.min(THINGS[P.mid.split(":")[0]][0], 2 * X - 3),
        P.deep ? Math.min(P.deep, long - 0.4) : 0,
      )
    : null;
}

// one thing in each bay at each side wall. Gives back how far they stand out
function alongWalls(hall) {
  const { P, c, X, D, m, bay } = hall;
  let depth = 0;
  for (let i = 0; i < m; i++)
    for (const s of [-1, 1]) {
      const w = P.wall[(i + (s > 0 ? 1 : 0)) % P.wall.length],
        [wide, o] = THINGS[w.split(":")[0]],
        e = putInHall(hall, w, c + s * (X - o / 2 - 0.03), (bay(i) + bay(i + 1)) / 2, s > 0 ? 1 : 3, Math.min(wide, D / m - 0.5));
      if (e) depth = Math.max(depth, o);
    }
  return depth;
}

function corners(hall, depth) {
  const { P, c, X, F, plan } = hall;
  for (const s of [-1, 1])
    for (const [v, t] of [
      [F.v1, 0],
      [plan.V0, 2],
    ]) {
      const [w, o] = THINGS[P.corner.split(":")[0]];
      putInHall(hall, P.corner, c + s * (X - w / 2 - depth - 0.3), v + (t ? 1 : -1) * (o / 2 + 0.04), t);
    }
}

// the rows on both sides of the aisle
function sideRows(hall, span, aisle, depth) {
  const { P, X, line, two } = hall,
    [wish, step] = P.rows,
    kinds = [wish].flat(),
    [w0, o] = THINGS[kinds[0].split(":")[0]],
    parts =
      two && line - 0.45 - aisle > 1.3
        ? [
            [aisle, line - 0.5],
            [line + 0.5, X - depth - 0.85],
          ]
        : [[aisle, X - depth - 0.85]],
    n = Math.floor((span[1] - span[0] - o) / step + 1);
  for (let i = 0; i < n; i++)
    for (const [a, b] of parts) for (const s of [-1, 1]) rowPart(hall, kinds, w0, a, b, s, span[0] + o / 2 + i * step, i);
}

// one piece of row i, from a to b beside the middle line, on side s
function rowPart(hall, kinds, w0, a, b, s, v, i) {
  const { P, c, line } = hall,
    k = P.whole ? Math.max(1, Math.floor((b - a + 0.4) / (w0 + 0.4))) : 1,
    w = P.whole ? w0 : Math.min(b - a, 5);
  if (b - a < (P.whole ? w0 : 1.2)) return;
  for (let j = 0; j < k; j++) {
    const t = kinds[(i * 2 + j + (s > 0 ? 1 : 0) + (a > line ? 1 : 0)) % kinds.length];
    putInHall(hall, t, c + s * mix(a, b, (j + 0.5) / k), v, 0, P.whole ? 0 : kinds.length > 1 ? Math.min(w, THINGS[t.split(":")[0]][0]) : w);
  }
}

function carpet({ plan: { door }, F, P, c, D }, end, back) {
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
}

// wheel lamps down the middle, then banners or wall lamps between the bays
function hallLights({ plan: { U0, U1 }, F, P, c, X, m, bay }) {
  for (let i = 0; i < m; i++) {
    F.wheels.push([c, (bay(i) + bay(i + 1)) / 2]);
    if (X > 8 && i % 2) F.wheels.push([c - X * 0.78, (bay(i) + bay(i + 1)) / 2], [c + X * 0.78, (bay(i) + bay(i + 1)) / 2]);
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
          v: bay(i),
          box: [u, u, bay(i), bay(i)],
          seed: i * 2 + s,
          s: -1,
          turn: s,
        });
      else F.lights.push({ s, m: bay(i), u: u + (s === 1 ? -0.16 : 0.16), v: bay(i), y: 2.2 });
    }
}

// the floor just before the flight (e > 0: its lowest step) or just after it
function stairEnd(q, e) {
  const s = Math.sign(q.a0 - q.a1),
    a = e > 0 ? q.a0 + s * 0.45 : q.a1 - s * 0.45,
    b = (q.b0 + q.b1) / 2;
  return q.along === "v" ? [b, a] : [a, b];
}
// a point beside wall s of room R: 0 front, 1 right, 2 back, 3 left
function beside(R, s, m, o) {
  return s === 0 ? [m, R[3] - o] : s === 1 ? [R[1] - o, m] : s === 2 ? [m, R[2] + o] : [R[0] + o, m];
}
// a box at wall s, w along it and o out of it
function spot(R, s, m, w, o, from = 0) {
  return s === 0
    ? [m - w / 2, m + w / 2, R[3] - from - o, R[3] - from]
    : s === 1
      ? [R[1] - from - o, R[1] - from, m - w / 2, m + w / 2]
      : s === 2
        ? [m - w / 2, m + w / 2, R[2] + from, R[2] + from + o]
        : [R[0] + from, R[0] + from + o, m - w / 2, m + w / 2];
}
// in front of an opening?
function over({ V0 }, F, R, s, m, w) {
  const outer = s === 0 ? R[3] === F.v1 : s === 2 ? R[2] === V0 : true;
  return outer && F.holes[s].some((q) => Math.abs((s === 1 || s === 2 ? -q.m : q.m) - m) < (q.w + w) / 2 + 0.06);
}

// finds a free place in room R for one thing of the wish list
function furnish(plan, F, R, wish, hard, soft) {
  const [kind, what] = wish.split(":"),
    [w, o, high, how] = THINGS[kind],
    add = (box, more) => {
      F.items.push({ kind, what, w, o, high, box, u: (box[0] + box[1]) / 2, v: (box[2] + box[3]) / 2, seed: plan.r.int(0, 1e6), ...more });
    },
    thing = { kind, w, o, high, how, add };
  for (let n = 0; n < 60; n++) if (how === "wall" ? tryAtWall(plan, F, R, thing, hard, soft) : tryFree(plan, F, R, thing, n, hard, soft)) return;
}

// one try at a wall. true: it stands there now
function tryAtWall(plan, F, R, { kind, w, o, high, add }, hard, soft) {
  const { r, door } = plan,
    s = r.int(0, 3),
    lo = s % 2 ? R[2] : R[0],
    hi = s % 2 ? R[3] : R[1];
  if (hi - lo < w + 0.1) return false;
  let m = r.in(lo + w / 2 + 0.05, hi - w / 2 - 0.05);
  if (r.is(0.5)) m = r.is(0.5) ? lo + w / 2 + 0.05 : hi - w / 2 - 0.05;
  const box = spot(R, s, m, w, o, 0.03),
    zone = spot(R, s, m, w, 0.62, o + 0.03);
  if ((s % 2 ? R[1] - R[0] : R[3] - R[2]) < o + 0.7) return false;
  if (high > 1 ? over(plan, F, R, s, m, w) : !F.i && s === 0 && Math.abs(m - door.m) < (w + door.w) / 2 + 0.1) return false;
  if (kind === "fire" && s === 0) return false;
  if ([...hard, ...soft].some((q) => hit(box, q, 0.02)) || hard.some((q) => hit(zone, q))) return false;
  hard.push(box);
  soft.push(zone);
  add(box, { s, m, turn: s });
  return true;
}

// try n in the room, away from the walls (or flat on the floor). true: it stands there now
function tryFree({ r }, F, R, { kind, w, o, how, add }, n, hard, soft) {
  const q = r.int(0, 1),
    a = q ? o : w,
    b = q ? w : o,
    e = how === "mid" ? 0.62 : 0.05;
  if (R[1] - R[0] < a + 2 * e || R[3] - R[2] < b + 2 * e) return false;
  const c =
      kind === "island"
        ? [...F.wheels].sort(
            (p, q) => Math.hypot(p[0] - (R[0] + R[1]) / 2, p[1] - R[3] + 4) - Math.hypot(q[0] - (R[0] + R[1]) / 2, q[1] - R[3] + 4),
          )[n]
        : null,
    u = c?.[0] ?? r.in(R[0] + a / 2 + e, R[1] - a / 2 - e),
    v = c?.[1] ?? r.in(R[2] + b / 2 + e, R[3] - b / 2 - e),
    box = [u - a / 2, u + a / 2, v - b / 2, v + b / 2];
  if (hard.some((q) => hit(box, q, e)) || (how === "mid" && soft.some((q) => hit(box, q)))) return false;
  if (c) F.wheels.splice(F.wheels.indexOf(c), 1);
  if (how === "mid") {
    hard.push(box);
    soft.push([box[0] - e, box[1] + e, box[2] - e, box[3] + e]);
  }
  add(box, { s: -1, turn: q ? 1 : r.is(0.5) ? 0 : 2 });
  return true;
}

// the floor and the storey under your feet
function heights(stair, floors) {
  const level = (foot) => floors.reduce((a, b) => (Math.abs(b.y - foot) < Math.abs(a.y - foot) ? b : a));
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
  return { floor, level };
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
