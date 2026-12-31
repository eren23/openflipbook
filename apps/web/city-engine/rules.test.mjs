// the same place gives the same thing, in each order, and every door can be reached
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chamber, clear, country, global, house, inBox, land, inside, local, MEAN, MIST, onDeck, plotter, porch } from "./rules.mjs";
import { places } from "./places.mjs";
import { rooms } from "./inside.mjs";
import { slopes } from "./floors.mjs";
import { drawLevel } from "./storey.mjs";
import { drawBlock, drawHouse, L as L_, mesher, OWN, undyed } from "./mesh.mjs";
import { gunzipSync } from "node:zlib";

// Any built place can be tested: CITY=<folder> node --test rules.test.mjs
// The usual one costs nothing: cd apps/modal-backend && python -m city.mock .city-builds/small
const FOLDER = process.env.CITY ?? fileURLToPath(new URL("../../modal-backend/.city-builds/small/out", import.meta.url));
const city = JSON.parse(readFileSync(FOLDER + "/city.json", "utf8")),
  rise = city.terrain ? slopes(city.terrain, gunzipSync(readFileSync(FOLDER + "/terrain.bin"))) : undefined,
  plot = plotter(city.ground, gunzipSync(readFileSync(FOLDER + "/ground.bin"))),
  L = land(city, rise, plot),
  wet = (x, z) => city.water.reduce((on, q) => on !== inside(q, x, z), false);

test("each house is the same in any order", () => {
  const one = city.houses.map((q) => JSON.stringify(house(q, L)));
  for (let i = city.houses.length - 1; i >= 0; i -= 7) assert.equal(JSON.stringify(house(city.houses[i], L)), one[i]);
  assert.ok(new Set(one).size === one.length, "no two houses are equal");
});
test("the shops of a place have the trades of its plan, and without a plan the usual ones", () => {
  const trades = [["net mender", "tailor"]],
    own = land({ ...city, life: { trades } }, rise, plot),
    shops = (on) => city.houses.map((q) => house(q, on)).filter((h) => h.trade);
  assert.ok(shops(own).length > 0);
  for (const h of shops(own)) assert.deepEqual([h.keeper, h.trade], trades[0]);
  for (const h of shops(L)) assert.ok(city.life.trades || h.keeper === h.trade);
  assert.equal(shops(own).length, shops(L).length, "as many shops as before");
});

test("every house has one door, and its windows do not touch each other", () => {
  for (const q of city.houses) {
    const h = house(q, L);
    assert.equal(h.holes.filter((o) => o.kind === "door").length, 1);
    for (const l of h.levels.keys()) {
      const row = h.holes.filter((o) => o.level === l).sort((a, b) => a.m - b.m);
      for (let i = 1; i < row.length; i++) assert.ok(row[i].m - row[i].w / 2 > row[i - 1].m + row[i - 1].w / 2 + 0.1, String(h.part));
      for (const o of row) assert.ok(Math.abs(o.m) + o.w / 2 < h.f / 2 - 0.08 && o.y1 < h.levels[l].y1 - h.levels[l].y0 - 0.2);
    }
  }
});
test("a town with flat roofs has no ridge, no dormer and no chimney", () => {
  const flat = { ...city, districts: city.districts.map((d) => ({ ...d, look: { ...d.look, pitch: [0, 0], flat: true } })) },
    F = land(flat, rise),
    M = mesher();
  for (const q of city.houses) {
    const own = q.slice(0, 8), // a house that nobody saw in the painting
      seen = q.with(10, 0);
    for (const h of [house(own, F), house(seen, F)]) {
      assert.deepEqual([h.roof.rise, h.dormers, h.chimneys], [0, 0, 0]);
      drawBlock(M, h);
      assert.ok(M.peak() < h.ground + h.top + 0.2, "a low wall around the roof, and nothing above it");
    }
  }
});
test("a window in a hot, dry land has a grid of bars and no glass", () => {
  const change = (look) => land({ ...city, districts: city.districts.map((d) => ({ ...d, look: { ...d.look, ...look } })) }, rise),
    panes = (F, near) => {
      const M = mesher();
      for (const q of city.houses.slice(0, 12)) drawHouse(M, house(q.with(10, 0), F), near); // the flat roof has no dormer
      return M.take().K.filter((k, i) => i % 4 === 0 && k === L_.window).length;
    },
    dry = change({ pitch: [0, 0], flat: true, glass: 0, lamps: 0, shops: 0 }); // a street lamp has glass
  for (const near of [true, false]) {
    assert.ok(panes(change({}), near) > 0);
    assert.equal(panes(dry, near), 0);
  }
});
test("before a house in a hot, dry land stand clay jars and no sacks", () => {
  const cloth = (look) => {
    const F = land(
        { ...city, districts: city.districts.map((d) => ({ ...d, look: { ...d.look, pitch: [0, 0], flat: true, shops: 0, ...look } })) },
        rise,
      ),
      M = mesher();
    for (const q of city.houses.slice(0, 40)) drawHouse(M, house(q.with(10, 0), F), true);
    return M.take().K.filter((k, i) => i % 4 === 0 && k === L_.cloth).length;
  };
  assert.ok(cloth({ things: 1 }) > cloth({ things: 0 }), "sacks are of cloth");
  assert.equal(cloth({ things: 1, glass: 0 }), cloth({ things: 0, glass: 0 }));
});
test("a wooden house has the color that the painter gave it", () => {
  const wood = { ...city, districts: city.districts.map((d) => ({ ...d, look: { ...d.look, walls: [0, 0, 0, 1, 0], upper: 0 } })) },
    F = land(wood, rise),
    M = mesher();
  drawBlock(M, house(Object.assign([...city.houses[0]], { 12: [242, 234, 222] }), F));
  const m = M.take(),
    k = Array.from({ length: m.K.length / 4 }, (_, i) => i).find((i) => m.K[i * 4] === L_.wood);
  assert.equal(m.K[k * 4 + 3], OWN.house, "the page knows that this wood is painted");
  const seen = [0, 1, 2].map((i) => undyed(m.C[k * 4 + i]) * MEAN.boards[i]);
  [0.89, 0.823, 0.73].forEach((v, i) => assert.ok(Math.abs(seen[i] / v - 1) < 0.06, "white boards, not " + seen.map((v) => v.toFixed(2))));
});
test("snow on a roof of dark tiles is as white as in the painting", () => {
  const M = mesher();
  drawBlock(M, house(Object.assign([...city.houses[0]], { 7: 1, 11: [218, 224, 229] }), L));
  const m = M.take(),
    k = Array.from({ length: m.K.length / 4 }, (_, i) => i).find((i) => m.K[i * 4 + 3] === OWN.roofs),
    name = Object.keys(L_).find((n) => L_[n] === m.K[k * 4]),
    [r, g, b] = [0, 1, 2].map((i) => undyed(m.C[k * 4 + i]) * MEAN[name][i]);
  assert.ok(Math.abs(g / r - 1.06) < 0.09 && Math.abs(b / r - 1.12) < 0.09, `${name}: ${[r, g, b].map((v) => v.toFixed(2))}`);
});
test("no house stands in the river, and every street part can be reached", () => {
  for (const q of city.houses) assert.ok(!wet(q[0] / 10, q[1] / 10));
  const to = city.nodes.map(() => []);
  city.edges.forEach(([a, b]) => {
    to[a].push(b);
    to[b].push(a);
  });
  const seen = new Set([0]),
    todo = [0];
  while (todo.length)
    for (const n of to[todo.pop()])
      if (!seen.has(n)) {
        seen.add(n);
        todo.push(n);
      }
  assert.equal(seen.size, city.nodes.length);
});
test("the ground has no steps, and streets are easy to climb", () => {
  let steep = 0;
  for (const [, , , line] of city.edges)
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]],
        l = Math.hypot(b[0] - a[0], b[1] - a[1]),
        climb = Math.abs(L.height(...a) - L.height(...b));
      /* less than a metre is the short ramp of a bank */
      if (l > 3 && climb > 1)
        steep = Math.max(
          steep,
          (climb / l) * (Math.min(L.river(...a), L.river(...b)) < 10 && Math.min(L.quay(...a), L.quay(...b)) < 1 ? 0.4 : 1),
        );
    }
  /* a wild bank goes down to the water */ assert.ok(steep < 0.16, "steepest street " + steep.toFixed(3));
  for (let x = -3000; x < 3000; x += 37)
    for (let z = -2500; z < 2500; z += 41)
      assert.ok(Math.abs(L.height(x, z) - L.height(x + 1, z)) < (L.rise(x, z) > 0.1 ? 2.5 : 0.75), `${x} ${z}`);
});
test("no street and no house goes down into the water", { skip: !!city.scene.beach }, () => {
  const [x0, z0, w, h] = city.ground,
    low = [];
  for (let x = x0 + 1; x < x0 + w - 1; x += 2)
    for (let z = z0 + 1; z < z0 + h - 1; z += 2)
      if (plot(x, z, 0) > 0 && plot(x, z, 1) < 0 && L.outside(x, z) < -3 && L.height(x, z) < -0.3) low.push([x, z, L.height(x, z)]);
  for (const q of city.houses) {
    const { x, z, a, f, d } = house(q, L);
    for (const [i, j] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const at = [x + (Math.sin(a) * i * f + Math.cos(a) * j * d) / 2, z + (Math.sin(a) * j * d - Math.cos(a) * i * f) / 2];
      if (plot(...at, 1) < 0 && L.height(...at) < -0.3) low.push(at);
    }
  }
  assert.equal(low.length, 0, JSON.stringify(low.slice(0, 5)));
});
test("nobody builds a house or a field on a mountain", { skip: !city.terrain }, () => {
  const { x, z, cell, wide } = city.terrain,
    C = country(city, L),
    flat = land(city, undefined, plot),
    high = [];
  for (let i = 0; i < 400 * wide; i += 7) {
    const at = [x + (i % wide) * cell, z + Math.floor(i / wide) * cell];
    if (L.rise(...at) > 3) high.push(at);
  }
  assert.ok(high.length > 30, "there are mountains");
  for (const at of high)
    if (L.river(...at) > 10)
      assert.ok(Math.abs(L.height(...at) - flat.height(...at) - L.rise(...at)) < 1e-6, "the ground is that much higher");
  for (const k of new Set(high.map((p) => p.map((v) => Math.floor(v / 128)).join(":")))) {
    const { houses, fields } = C.cell(...k.split(":").map(Number), 128);
    for (const h of houses) assert.ok(L.rise(h[0] / 10, h[1] / 10) < 1, "a house");
    for (const f of fields) if (f.tint === undefined) assert.ok(L.rise(f.x, f.z) < 1, "a field");
  }
});
test("the country is the same from every side, has roads from each gate and dry houses", () => {
  const a = country(city, L),
    b = country(city, L),
    S = 128,
    cells = [];
  for (let i = -30; i < 30; i += 3) for (let j = -26; j < 26; j += 3) cells.push([i, j]);
  const first = new Map(cells.map(([i, j]) => [i + ":" + j, JSON.stringify(a.cell(i, j, S))]));
  for (const [i, j] of [...cells].reverse()) assert.equal(JSON.stringify(b.cell(i, j, S)), first.get(i + ":" + j));
  const sea = L.outside(9e3, 0) > 0 && L.river(9e3, 0) < 0;
  /* an island has no land outside, so no roads and no villages */ assert.equal(a.gates.length, sea || city.edge ? 0 : city.gates.length);
  /* city.edge: the gates stand inside the painted land */ for (const g of a.gates) assert.ok(g.line.length > 5, "a road leaves each gate");
  let homes = 0;
  for (let i = -6; i < 6; i++)
    for (let j = -5; j < 5; j++)
      for (const q of a.village(i, j)) {
        homes++;
        assert.ok(L.river(q[0] / 10, q[1] / 10) > 10 && L.outside(q[0] / 10, q[1] / 10) > 30);
      }
  assert.ok(sea || homes > 100, homes + " homes");
});
test("around a city in a desert there is sand: roads leave its gates, but there are no fields, trees or villages", () => {
  const C = country({ ...city, painted: undefined, forest: undefined, scene: { ...city.scene, rocks: 0, dry: 1 } }, L);
  for (let i = -20; i < 20; i++)
    for (let j = -20; j < 20; j++) {
      const { houses, trees, fields } = C.cell(i, j, 128);
      assert.deepEqual([houses, trees, fields], [[], [], []]);
    }
  assert.equal(C.gates.length, city.edge ? 0 : city.gates.length);
});
test("no field shines through the mist around the painting", { skip: !city.scene.mist }, () => {
  const C = country(city, L);
  let far = 0;
  for (let i = -20; i < 20; i++)
    for (let j = -20; j < 20; j++)
      for (const f of C.cell(i, j, 128).fields.filter((f) => f.tint === undefined)) {
        const corners = [-1, 1].flatMap((a) => [-1, 1].map((b) => L.outside(f.x + a * f.w, f.z + b * f.h)));
        assert.ok(Math.min(...corners) >= MIST, `a field ${Math.min(...corners).toFixed(0)} m from the edge`);
        far++;
      }
  assert.ok(far > 20 || city.scene.dry, far + " fields behind the mist");
});
test("a forest at the edge of the picture goes on behind it", () => {
  const { edge, kinds, trees } = city.forest,
    C = country(city, L),
    behind = (on) =>
      edge
        .filter((p) => p[2] === on)
        .flatMap(([x, z]) => {
          const l = Math.hypot(x, z),
            far = [x, z].map((v) => v * (1 + 70 / l));
          return L.outside(...far) > 40 && L.river(...far) > 40 ? C.cell(Math.floor(far[0] / 32), Math.floor(far[1] / 32), 32).trees : [];
        });
  assert.ok(trees.length > 500 && trees.every((t) => kinds.includes(t[3])));
  const more = behind(1).filter((t) => t[4]);
  assert.ok(more.length > 50 && more.every((t) => kinds.includes(t[3])), more.length + " trees behind the forest");
  const open = behind(0);
  assert.ok(open.filter((t) => t[4]).length < 0.2 * more.length, "no forest behind the open land");
});
test("each gate of a walled place and each public building stands at a street or a square, with no house in between", () => {
  const list = places(city, L),
    ways = [
      ...city.edges.flatMap((e) => e[3].slice(1).map((p, i) => [...e[3][i], ...p, e[2] / 2])),
      ...city.squares.flatMap((q) => q.line.map((p, i) => [...p, ...q.line[(i + 1) % q.line.length], 0.5])),
    ],
    bad = [];
  const nearest = (x, z) =>
    ways
      .map(([a, b, c, d, w]) => {
        const l = Math.hypot(c - a, d - b) || 1,
          t = Math.max(0, Math.min(1, ((x - a) * (c - a) + (z - b) * (d - b)) / (l * l))),
          p = [a + (c - a) * t, b + (d - b) * t];
        return [Math.hypot(x - p[0], z - p[1]) - w, p];
      })
      .sort((a, b) => a[0] - b[0])[0];
  const inHouse = (x, z) =>
    city.houses.some(([hx, hz, a, f, d]) => {
      const c = Math.cos(a / 1000),
        n = Math.sin(a / 1000),
        dx = x - hx / 10,
        dz = z - hz / 10;
      return Math.abs(dx * n - dz * c) < f / 200 && Math.abs(dx * c + dz * n) < d / 200;
    });
  const look = (name, x, z) => {
    const [d, p] = nearest(x, z),
      l = Math.hypot(p[0] - x, p[1] - z) || 1;
    if (d > 7) bad.push(`${name} is ${d.toFixed(0)} m from a street`);
    for (let s = 0; s < Math.min(d, 9); s += 0.5)
      if (inHouse(x + ((p[0] - x) / l) * s, z + ((p[1] - z) / l) * s)) {
        bad.push(name + " looks at a house");
        break;
      }
  };
  for (const p of list) if (p.entry) look(p.name, ...p.entry);
  for (const p of city.places)
    if (p.a !== undefined) {
      const h = list.find((q) => q.name === p.name)?.home,
        deep = (h ? h.d : p.size[1]) / 2;
      look(p.name, p.at[0] + Math.cos(p.a) * deep, p.at[1] + Math.sin(p.a) * deep);
    }
  assert.deepEqual(bad, []);
});
test("each hall stands inside its own building, and no two halls have the same name", () => {
  const bad = [],
    names = new Set();
  for (const e of places(city, L).filter((e) => !e.body))
    for (const h of e.halls ?? []) {
      if (names.has(h.name)) bad.push("two halls: " + h.name);
      names.add(h.name);
      const D = h.holes[0],
        sill = h.ground - L.height(...global(h, D.m, h.d / 2 + h.flat + 1));
      if (sill < -0.25) bad.push(`${h.name}: the door lies ${-sill.toFixed(1)} m too deep`);
      for (const o of e.solids)
        if (!h.solid.includes(o))
          for (let v = 0.5; v < h.flat + 3; v += 0.25)
            if (inBox(o, ...global(h, D.m, h.d / 2 + v), 0.2)) {
              bad.push(h.name + ": something stands in front of the door");
              break;
            }
      for (const u of [-1, 1])
        for (const v of [-h.d / 2, h.d / 2 - h.thick]) {
          const [x, z] = global(h, (u * h.f) / 2, v);
          if (!e.solids.some((s) => inBox(s, x, z, 0.1))) bad.push(`${h.name}: a corner is outside`);
        }
    }
  assert.deepEqual([...new Set(bad)], []);
});
test("the steps of each hall are free up to its closed door", () => {
  const bad = [],
    list = places(city, L),
    all = list.flatMap((e) => e.solids ?? []);
  for (const e of list)
    for (const h of e.halls ?? []) {
      const m = h.holes[0].m,
        far = Math.hypot(h.steps.a[0] - h.steps.b[0], h.steps.a[1] - h.steps.b[1]) - h.thick - 0.3,
        stop = (v) => {
          const p = global(h, m, h.d / 2 + v);
          return clear(...p, all, [h.steps]).some((s) => inBox(s, ...p, 0.3));
        };
      for (let v = far + 0.5; v > 0.35; v -= 0.1)
        if (stop(v)) {
          bad.push(`${h.name}: blocked ${v.toFixed(1)} m before the door`);
          break;
        }
      if (!stop(0.1)) bad.push(h.name + ": you walk through the closed door");
    }
  assert.deepEqual(bad, []);
});
test("a building that came as parts stands at its place, and nobody walks through it", () => {
  const wall = { on: "timber", color: "#c8a878" },
    [x, z] = city.models[0].at,
    file = { name: "Old Tower", file: "m1.glb", at: [x, z], r: 5, high: 9, foot: 0 },
    parts = [{ shape: "body", at: [2, 3], turn: 90, y: 0, w: 6, d: 4, h: 5, rows: 0, trim: false, wall, lid: wall }],
    hall = { name: "Reed Hall", parts, at: [x, z], r: 5, high: 5, foot: -1, walls: "timber", colors: {} },
    got = places({ ...city, models: [file, hall] }, L).filter((e) => e.name === "Reed Hall" || e.name === "Old Tower");
  assert.deepEqual(
    got.map((e) => e.name),
    ["Reed Hall"],
  );
  assert.ok(Math.hypot(got[0].solids[0].x - x - 2, got[0].solids[0].z - z - 3) < 0.01, "2 m to the right and 3 m to the painter");
  const M = mesher();
  got[0].draw(M);
  assert.ok(Math.abs(M.peak() - L.height(x, z) - 4) < 0.01, "its foot can lie below the ground");
});
test("a small dome hall keeps a ceiling around its skylight", () => {
  for (const [w, d] of [
    [6.5, 9],
    [26, 26],
  ]) {
    const h = chamber(
        { at: [0, 0], a: 0, y: 0, w: 1.2, high: 2.4, leaf: "#5a4030", room: { at: [-d / 2, 0], w, d, h: 5 } },
        { hall: "dome hall", name: "Old Mound" },
        () => 0,
      ),
      [F] = rooms(h, [false, false, false]).floors,
      [u0, u1, v0, v1] = F.sky;
    assert.ok(u1 - u0 <= 0.61 * h.f && v1 - v0 <= 0.61 * h.d && u1 - u0 > 2, `${h.f} m wide: ${u1 - u0}`);
    // each box that hangs under the ceiling, at the depth of the skylight
    const q = rooms(h, [false, false, false]),
      M = mesher(),
      { box } = M,
      beams = [];
    M.box = (...a) => {
      if (a[3] === q.floors[0].top && a[4] > v0 && a[5] < v1 && a[0] < u0 && a[1] > u1) beams.push(a.slice(0, 6));
      return box(...a);
    };
    drawLevel(M, q, 0);
    assert.equal(beams.length, 0, "a beam crosses the skylight");
  }
});

test("a door of a 3D model opens into the block behind it", () => {
  const [x, z] = city.models[0].at,
    door = {
      at: [x + 9, z - 3],
      a: 0,
      y: L.height(x, z) + 1.5,
      w: 2.4,
      high: 3,
      color: "#5a4030",
      room: { at: [x - 1, z], w: 18, d: 20, h: 11 },
    },
    model = { name: "White Horn", words: "a tall lighthouse", file: "m1.glb", at: [x, z], r: 12, high: 30, foot: 0, doors: [door] },
    up = (px, pz) => (px > x + 8 && px < x + 12 ? 1.5 : 0); // a terrace before the door
  const [e] = places({ ...city, models: [model] }, L, up).filter((e) => e.halls && e.name === "White Horn"),
    [h] = e.halls;
  assert.equal(h.hall, "lighthouse");
  const [u, v] = local({ ...h, x: x - 1, z }, h.x, h.z);
  assert.ok(Math.abs(u) + h.f / 2 < 9 && Math.abs(v) + h.d / 2 <= 10.01, "the room lies in its block");
  const at = global(h, h.holes[0].m, h.d / 2);
  assert.ok(Math.hypot(at[0] - door.at[0], at[1] - door.at[1]) < 0.01, "the door of the room is the painted door");
  assert.ok(onDeck(h.steps, ...door.at) !== null && Math.abs(h.steps.y(0) - door.y) < 0.1, "a level way from the terrace");
  assert.ok(onDeck(h.steps, ...global(h, h.holes[0].m, h.d / 2 + 1)) !== null, "it begins before the closed ground at the foot of a wall");
  const behind = global(h, h.holes[0].m, h.d / 2 - 0.1); // the face of the door itself is the edge of the closed part
  assert.ok(
    clear(...behind, [], [h.steps]).some((s) => inBox(s, ...behind, 0)),
    "it is closed until somebody comes",
  );
  assert.equal(chamber({ ...door, room: { ...door.room, w: 3 } }, {}), null, "no room in a small stall");
  const [edge, deep] = [0, 1.4].map((flat) => porch(chamber({ ...door, flat }, {}), L.height));
  assert.ok(Math.abs(deep.a[0] - edge.a[0] - 1.4) < 0.3, "the steps to a door deep in its arch begin before the arch");
  const under = (by) =>
    places({ ...city, models: [{ ...model, doors: [{ ...door, y: door.y - by }] }] }, L, up).find((e) => e.body)?.halls[0];
  assert.ok(
    Math.abs(under(0.2).ground - h.ground) < 0.01,
    "the street is a little higher than the building: the floor is as high as the street",
  );
  assert.ok(
    Math.abs(under(0.2).ground + under(0.2).holes[0].y1 - (h.ground + h.holes[0].y1) + 0.2) < 0.01,
    "and the door ends where its frame ends",
  );
  assert.equal(under(2), undefined, "a door that lies under the ground stays shut");
  const hut = { ...model, file: undefined, parts: [{ shape: "body", w: 18, d: 20, h: 11, at: [-1, 0] }] },
    own = places({ ...city, models: [hut] }, L, up).filter((e) => e.halls && e.name === "White Horn");
  assert.equal(own.length, 1, "a building that the page draws has its hall itself");
  assert.ok(!own[0].body && own[0].halls[0].solid.length === 1, "and its wall opens");
  const drawn = (bare) => {
    const M = mesher(),
      y = L.height(x, z); // a door without steps
    places({ ...city, models: [{ ...model, doors: [{ ...door, y, bare }] }] }, L).find((e) => e.body).draw(M);
    const top = M.peak() - y;
    return { faces: M.faces, top, K: M.take().K };
  };
  assert.ok(!drawn(false).K.some((k, i) => i % 4 === 0 && k > 15), "a model of the builder has its own door");
  assert.ok(drawn(true).K.some((k, i) => i % 4 === 0 && k > 15), "the page draws a shut door where the model has none");
  assert.ok(Math.abs(drawn(true).top - 3.3) < 0.1, "with a frame around it");
});
