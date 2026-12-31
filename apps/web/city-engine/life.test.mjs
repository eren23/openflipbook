// the same person is at the same place at the same hour, and nobody walks through walls or water
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { chamber, global, house, inside, land, near, plotter } from "./rules.mjs";
import { ACTS, HOUR, JOBS, life, past } from "./life.mjs";
import { GEAR, gear } from "./figures.mjs";
import { MOVES } from "./body.mjs";

test("each act, job and thing names only movements and things that exist", () => {
  for (const [k, a] of Object.entries(ACTS)) {
    for (const m of [a.legs, a.right, a.left, a.head]) assert.ok(!m || MOVES[m], k + " " + m);
    for (const g of a.gear ?? []) assert.ok(GEAR[g], k + " " + g);
  }
  for (const [k, j] of Object.entries(JOBS)) {
    for (const g of [...(j.gear ?? []), ...(j.load ?? [])].flatMap((g) => g.split("|"))) assert.ok(GEAR[g], k + " " + g);
    for (const [, , act] of j.day) assert.ok(ACTS[act], k + " " + act);
  }
});
test("hands at work have something before them: furniture, or a block on the ground", () => {
  for (const [k, a] of Object.entries(ACTS)) if (a.say === "is at work" && a.right !== "rest") assert.ok(a.inside || a.gear, k);
});
// Any built place can be tested: CITY=<folder> node --test life.test.mjs
// The usual one costs nothing: cd apps/modal-backend && python -m city.mock .city-builds/small
const FOLDER = process.env.CITY ?? fileURLToPath(new URL("../../modal-backend/.city-builds/small/out", import.meta.url));
const city = JSON.parse(readFileSync(FOLDER + "/city.json", "utf8")),
  L = land(city, undefined, plotter(city.ground, gunzipSync(readFileSync(FOLDER + "/ground.bin")))),
  homes = city.houses.map((q) => house(q, L)),
  start = () => life(city, homes, { table: city.life, hit: (x, z) => !!within(x, z, -0.25) || wet(x, z) });
const C = 12,
  grid = new Map();
for (const h of homes) {
  const R = Math.hypot(h.f, h.d) / 2;
  for (let i = Math.floor((h.x - R) / C); i <= (h.x + R) / C; i++)
    for (let j = Math.floor((h.z - R) / C); j <= (h.z + R) / C; j++)
      (grid.get(i + ":" + j) ?? grid.set(i + ":" + j, []).get(i + ":" + j)).push(h);
}
const within = (x, z, by) =>
  (grid.get(Math.floor(x / C) + ":" + Math.floor(z / C)) ?? []).find((h) => {
    const c = Math.cos(h.a),
      s = Math.sin(h.a),
      dx = x - h.x,
      dz = z - h.z;
    return Math.abs(dx * c + dz * s) < h.d / 2 - by && Math.abs(dx * s - dz * c) < h.f / 2 - by;
  });
const wet = (x, z) => city.water.reduce((on, q) => on !== inside(q, x, z), false),
  bridges = city.edges.filter(
    ([, , , l]) =>
      l.some((p) => wet(...p)) ||
      l.some(
        (p, i) => i && [0.25, 0.5, 0.75].some((t) => wet(l[i - 1][0] + (p[0] - l[i - 1][0]) * t, l[i - 1][1] + (p[1] - l[i - 1][1]) * t)),
      ),
  );
const onBridge = (x, z) => bridges.some(([, , wide, l]) => l.some((p, i) => i && near(x, z, ...l[i - 1], ...p)[0] < wide / 2 + 0.3));

test("nobody shares a name with somebody else, and a family shares its last one", () => {
  const few = { first: ["Ada", "Bram", "Cora", "Dov", "Edda"], last: ["Ash", "Barrow", "Candler", "Dray", "Eel", "Fallow"] };
  for (const table of [city.life, { names: few }]) {
    const A = life(city, homes, { table }),
      all = A.people.map((p) => A.called(p)),
      last = (p) => A.called(p).split(" ").pop();
    assert.equal(new Set(all).size, all.length);
    for (const p of A.people.filter((p) => p.home.house)) assert.equal(last(p), last(A.people.find((o) => o.home.house === p.home.house)));
  }
});

test("everybody has something to say: the words of the place, or something true about their own day", () => {
  const words = ["The tide is late today."],
    [own, plan] = [undefined, words].map((talk) => life(city, homes, { table: { ...city.life, talk } })),
    some = own.people.filter((p) => p.body === "person" && p.id % 23 === 0),
    said = [];
  for (const p of some)
    for (const T of [4, 9.5, 12.5, 16, 19]) {
      const s = own.talk(p, T);
      assert.equal(own.talk(p, T + 0.01), s, "nobody changes the subject while you read");
      if (own.state(p, T).act === "sleep" && !own.state(p, T).on) assert.equal(s, "");
      const to = /^(?:Later I go|I work at) (?:to )?(.+)\.$/.exec(s)?.[1];
      if (to) assert.ok(p.day.some((e) => e.q.name === to) && !/doorstep|next lamp/.test(to), s);
      if (s) said.push(s);
    }
  assert.ok(said.length > some.length * 2, `${said.length} sentences of ${some.length} people`);
  assert.ok(new Set(said).size > 2, "not all say the same");
  assert.ok(some.filter((p) => plan.talk(plan.people[p.id], 12.5) === words[0]).length > some.length / 3);
  assert.equal(own.talk(own.people.find((p) => p.body === "goose") ?? { body: "goose" }, 12), "");
});
test("a shop has the name of its trade, also when the place has trades of its own", () => {
  const mine = homes.map((h) => (h.trade ? { ...h, trade: "tailor", keeper: "net mender" } : h)),
    A = life(city, mine, { table: city.life }),
    shop = A.tagged.shop.find((q) => q.house.keeper);
  assert.equal(shop.name, "the net mender");
  assert.ok(A.people.some((p) => p.job === "net mender" && p.home.house === shop.house));
});

test("people in a hot, dry land wear long robes and a cloth on the head", () => {
  const share = (scene, k) => {
    const A = life({ ...city, scene }, homes, { table: city.life }),
      all = A.people.filter((p) => p.body === "person").map((p) => A.dress(p).gear);
    return all.filter((g) => k.some((n) => g.includes(n))).length / all.length;
  };
  assert.ok(share({ ...city.scene, dry: 1 }, ["skirt"]) > 0.8 && share({ ...city.scene, dry: 1 }, ["hood", "scarf"]) > 0.95);
  assert.equal(share({ ...city.scene, dry: 1 }, ["brim", "cap", "vane"]), 0);
  assert.ok(share({ ...city.scene, dry: 0 }, ["brim", "cap"]) > 0.1);
});
test("the blanket stays in the bed: nobody walks home in it", () => {
  const A = start(),
    quilt = String(gear(["quilt"])),
    seen = { true: new Set(), false: new Set() };
  for (const p of A.people)
    for (let T = 19; T < 25; T += 0.05) {
      const s = A.state(p, T % 24);
      if (s.act === "sleep") seen[s.on].add(String(A.carried(p, s)) === quilt);
    }
  assert.ok(seen.true.size && !seen.true.has(true), "on the way");
  assert.ok(seen.false.has(true), "in bed");
});
const withHall = (kind) => {
  // the town with a hall, and the place in front of it
  const { a, x, z, d } = homes[0],
    room = { at: [x, z], w: 14, d: 12, h: 8 },
    hall = chamber({ at: global(homes[0], 0, d / 2), a, y: L.height(x, z), w: 2, high: 3, room }, { name: "Reed Hall", hall: kind }),
    A = life(city, [...homes, hall], { table: city.life });
  return { A, hall, place: A.places.find((q) => q.name === "Reed Hall") };
};
test("people go into the hall of a 3D model", () => {
  const { A, hall, place } = withHall("temple");
  assert.deepEqual(place.tags, ["temple"]);
  assert.ok(A.guests.get(hall)?.size > 3);
});
test("a play has players and an audience, in the afternoon and in the evening", () => {
  const { A, place } = withHall("theater");
  for (const T of [15, 20]) {
    const acts = A.people.map((p) => ({ ...A.state(p, T) })).filter((s) => !s.on && s.e.q === place).map((s) => s.act);
    assert.ok(acts.includes("perform") && acts.filter((a) => a === "watch").length > 9, T + ": " + acts);
  }
});
test("people buy and sell inside a market hall, not in a row before its door", () => {
  const { A, place } = withHall("market hall"),
    acts = A.people.flatMap((p) => p.day.filter((e) => e.q === place).map((e) => e.act));
  assert.ok(acts.length > 20, "people come here");
  assert.deepEqual(
    [...new Set(acts)].filter((act) => /sell|buy/.test(act) && !ACTS[act].inside),
    [],
  );
});
test("where something is built on the yard before a shop, people wait on the street beside it", () => {
  const shop = life(city, homes, { table: city.life }).places.find((q) => q.tags.includes("shop")),
    yard = shop.area,
    street = Math.min(...city.edges.flatMap(([, , , l]) => l.slice(1).map((p, i) => near(shop.x, shop.z, ...l[i], ...p)[0])));
  /* the second time it also covers the nearest street */
  for (const built of [(x, z) => inside(yard, x, z), (x, z) => Math.hypot(x - shop.x, z - shop.z) < street + 1]) {
    const A = life(city, homes, { table: city.life, hit: built }),
      come = A.people.flatMap((p) =>
        p.day.filter((e) => e.q.area.every((c, i) => c.join() === yard[i].join())).map((e) => A.state(p, e.t + 0.2)),
      );
    assert.ok(come.length > 0);
    for (const s of come) assert.ok(!built(s.x, s.z), `somebody stands in a wall at ${s.x.toFixed(1)}, ${s.z.toFixed(1)}`);
  }
});
test("many flocks graze on a narrow bank, and no goose stands in the water", () => {
  const water = (x, z) => wet(x, z) || city.water.some((l) => l.some((p, i) => near(x, z, ...p, ...l[(i + 1) % l.length])[0] < 0.8)),
    A = life(city, homes, { table: { ...city.life, jobs: { goose: { ...JOBS.goose, from: "quay", many: 4000 } } }, hit: water }),
    geese = A.people.filter((p) => p.body === "goose"),
    swim = geese.filter((p) => Array.from({ length: 48 }, (_, i) => A.state(p, i / 2)).some(({ x, z }) => water(x, z)));
  assert.ok(geese.length > 200);
  assert.ok(swim.length < 3, `${swim.length} of ${geese.length} geese`);
});
test("the same person is at the same place at the same hour", () => {
  const a = start(),
    b = start(),
    look = (l, i, T) => {
      const s = l.state(l.people[i], T);
      return [s.x, s.z, s.yaw, s.act, s.on].join();
    },
    n = a.people.length,
    ask = Array.from({ length: 4000 }, (_, k) => [(k * 7919) % n, (k * 3.7) % 24]);
  const first = ask.map(([i, T]) => look(a, i, T));
  for (let k = ask.length - 1; k >= 0; k--) assert.equal(look(b, ...ask[k]), first[k]);
  for (let k = 0; k < 400; k++) assert.equal(look(a, ask[k][0], ask[k][1] + 24).split(",")[4], first[k].split(",")[4]);
});
test("whoever arrives somewhere stays there for a while", () => {
  const l = start(),
    short = [];
  let n = 0;
  for (const p of l.people) {
    if (p.home.ring || p.body === "bird") continue;
    l.state(p, 12);
    const d = p.day;
    if (d.length < 2) continue;
    d.forEach((e, i) => {
      if (e.loop || e.q === d[(i + 1) % d.length].q) return;
      const next = d[(i + 1) % d.length],
        here = e.go + e.long / (p.speed * HOUR),
        stay = (((next.go - here) % 24) + 24) % 24;
      n++;
      if (stay < 0.3 || stay > 23.9) short.push(p.job + " at " + e.q.name + " " + stay.toFixed(1));
    });
  }
  if (process.env.SHOW) console.log(name, n, short.length, short.slice(0, 6));
  assert.ok(short.length < n * 0.01, `${short.length} of ${n} turn round at once, as ${short[0]}`);
});
test("somebody who meets you walks past beside you, and nobody jumps", () => {
  const dt = 1 / 60;
  for (const [yours, theirs] of [
    [1.6, 1.4],
    [5, 1.4],
    [0, 1.4],
    [1.6, 0],
  ])
    for (const beside of [0, 0.05, -0.3, 0.8, 2]) {
      const v = {};
      let old = null,
        near = 9;
      for (let t = -4; t < 4; t += dt) {
        const [ox, oz] = past(v, beside, (yours + theirs) * t, dt), // from you to them, as you walk to each other
          at = [beside + ox, (yours + theirs) * t + oz];
        near = Math.min(near, Math.hypot(...at));
        if (old)
          assert.ok(Math.hypot(at[0] - old[0], at[1] - old[1]) < (yours + theirs) * dt + 0.11, `a jump: ${[yours, theirs, beside, t]}`);
        old = at;
      }
      assert.ok(near > 0.75, `${near.toFixed(2)} m away: ${[yours, theirs, beside]}`);
      assert.ok(Math.hypot(...past(v, beside, 40, dt)) < 0.05, "they go back to their way");
    }
});
test("nobody walks through walls or water, and nobody jumps", () => {
  const l = start(),
    bad = {},
    n = l.people.length,
    step = Math.max(1, Math.floor(n / 1500));
  let asked = 0;
  const note = (k, p, s) => {
    (bad[k] ??= []).push(`${p.job}, ${s.act}, ${s.e?.q.name}: ${s.x?.toFixed(1)}, ${s.z?.toFixed(1)}`);
  };
  for (let i = 0; i < n; i += step) {
    const p = l.people[i];
    for (let T = 0.3; T < 24; T += 2.9) {
      const s = l.state(p, T);
      if (!Number.isFinite(s.x + s.z + s.yaw + s.high + s.stride + s.way)) note("nowhere", p, s);
    }
    if (p.body === "bird") continue;
    if (p.body === "boat") {
      for (let T = 0; T < 24; T += 0.37) {
        const s = l.state(p, T);
        asked++;
        if (!wet(s.x, s.z)) note("boat on land", p, s);
      }
      continue;
    }
    for (let T = (i % 17) / 17; T < 24; T += 1.37) {
      const s = l.state(p, T),
        x = s.x,
        z = s.z;
      if (s.inside) continue;
      asked++;
      if (within(x, z, 0.25)) note("house", p, s);
      if (wet(x, z) && !onBridge(x, z)) note("water", p, s);
      const t = l.state(p, T + 0.1 / 120);
      if (!t.inside && Math.hypot(t.x - x, t.z - z) > 0.5) note("jump", p, t);
    }
  }
  if (process.env.SHOW) console.log(city.name, asked, bad);
  // a small place has few people, and one of them may touch the corner of a house
  for (const [k, all] of Object.entries(bad))
    assert.ok(all.length <= Math.max(2, asked * 0.001), `${k}: ${all.length} of ${asked}, as ${[...new Set(all)].slice(0, 4).join(" | ")}`);
});
