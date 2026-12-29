// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import type { Document } from "mongodb";

const memory = vi.hoisted(() => ({
  rows: new Map<string, Map<string, Document>>(), files: new Map<string, Buffer>(), tail: Promise.resolve(),
  cookie: "me", node: null as Document | null, entities: [] as Document[], uploads: [] as string[],
}));
const store = (name: string) => memory.rows.get(name) ?? memory.rows.set(name, new Map()).get(name)!;
function collection(name: string) {
  const find = (q: Document) => [...store(name).values()].filter(row => Object.entries(q).every(([k, v]) => row[k] === v));
  return {
    findOne: async (q: Document) => structuredClone(find(q)[0] ?? null),
    find: (q: Document) => ({ toArray: async () => structuredClone(find(q)) }),
    insertOne: async (row: Document) => {
      if (store(name).has(row._id)) throw Object.assign(new Error("dup"), { code: 11000 });
      store(name).set(row._id, structuredClone(row));
    },
    updateOne: async (q: Document, change: Document, options: Document = {}) => {
      let row = find(q)[0];
      if (!row && options.upsert) { row = { _id: q._id }; store(name).set(q._id, row!); }
      if (!row) return { matchedCount: 0 };
      Object.assign(row, structuredClone(change.$set ?? {}));
      for (const [key, value] of Object.entries(change.$inc ?? {})) row[key] = (row[key] ?? 0) + Number(value);
      return { matchedCount: 1 };
    },
  };
}
const db = { collection };
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: memory.cookie }), set: () => {} }) }));
vi.mock("./db", () => ({
  getDb: async () => db,
  getNode: async (id: string) => memory.node?.id === id ? memory.node : null,
  withDbTransaction: async (run: (d: typeof db, s: object) => Promise<unknown>) => {
    const previous = memory.tail; let release!: () => void;
    memory.tail = new Promise<void>(r => { release = r; }); await previous;
    try { return await run(db, {}); } finally { release(); }
  },
}));
vi.mock("./world", () => ({ getWorldState: async () => ({ entities: memory.entities }) }));
vi.mock("./r2", () => ({
  getStoredBytes: async (key: string) => memory.files.has(key) ? { bytes: memory.files.get(key)!, contentType: "image/jpeg" } : null,
  uploadJpeg: async (key: string, bytes: Buffer) => { memory.uploads.push(key); memory.files.set(key, bytes); return { key, url: key }; },
}));
vi.mock("sharp", () => ({ default: () => ({ metadata: async () => ({ width: 1376, height: 768, format: "jpeg" }) }) }));

import { DELETE, GET, POST } from "@/app/api/sessions/[id]/city/route";
import { GET as MAP } from "@/app/api/sessions/[id]/city/map/route";
import { GET as FILE } from "@/app/api/city/[id]/[file]/route";
import { readyPlaces } from "./city-build";

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const content: Record<string, Buffer> = { "city.json": Buffer.from("{}"), "ground.bin": Buffer.from("ground"), "m0.glb": Buffer.from("model") };
const goodFiles = () => Object.entries(content).map(([name, b]) => ({ name, bytes: b.length, type: "x/y", sha256: sha(b) }));
const backend = { enabled: true, state: null as Document | null, calls: [] as { method: string; path: string; body?: Document }[], down: false, reject: 0, served: content, plan: false, builder: "one" };
const running = (extra: Document = {}) => ({ state: "running", step: "areas", done: ["read"], spent_usd: "0.10", max_usd: "2.00", message: "", files: [], ...extra });
const ready = (extra: Document = {}) => running({ state: "ready", spent_usd: "0.90", files: goodFiles(), ...extra });
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });

async function fakeFetch(input: string | URL, init: RequestInit = {}) {
  const path = new URL(String(input)).pathname, method = init.method ?? "GET";
  backend.calls.push({ method, path, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
  if (backend.down) throw new TypeError("fetch failed");
  if (path === "/city/capabilities") return json({ enabled: backend.enabled, reason: backend.enabled ? null : "No key", builder: backend.builder, steps: [{ id: "read", label: "Reading the picture" }] });
  if (path === "/city/quote") return json(backend.plan ? { expected_usd: "0.16", max_usd: "0.32", planned: true } : { expected_usd: "1.10", max_usd: "2.00" });
  if (/^\/city\/plans\/[0-9a-f]{64}\/map$/.test(path)) return backend.plan ? new Response("map from above") : json({}, 404);
  const file = /\/files\/(.+)$/.exec(path)?.[1];
  if (file) return backend.served[file] ? new Response(new Uint8Array(backend.served[file])) : json({}, 500);
  if (method === "PUT") {
    if (backend.reject) return json({ detail: "This place is too large." }, backend.reject);
    backend.state ??= running();
    return json(backend.state, 202);
  }
  if (method === "DELETE") backend.state = { ...backend.state, state: "stopped" };
  return backend.state ? json(backend.state) : json({ detail: "unknown" }, 404);
}

const params = { params: Promise.resolve({ id: "world" }) };
const url = "http://localhost/api/sessions/world/city";
const read = async (node = "node1") => { const r = await GET(new Request(`${url}?node=${node}`), params); return { status: r.status, body: await r.json() }; };
const start = async (body: object = {}) => {
  const r = await POST(new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ node_id: "node1", max_usd: "2.00", confirmed: true, ...body }) }), params);
  return { status: r.status, body: await r.json() };
};
const stop = async () => (await DELETE(new Request(`${url}?node=node1`, { method: "DELETE" }), params)).json();
const file = (id: string, name: string) => FILE(new Request("http://localhost/x"), { params: Promise.resolve({ id, file: name }) });
const spent = () => [...store("spend_ledger").values()].filter(r => String(r._id).startsWith("city:")).reduce((n, r) => n + r.total, 0);
const builds = () => [...store("city_builds").values()];
const puts = () => backend.calls.filter(c => c.method === "PUT");
/** Move past the short window in which reads do not ask the builder. */
const settleStart = () => { for (const row of builds()) delete row.starting_until; };

beforeEach(() => {
  memory.rows.clear(); memory.files.clear(); memory.uploads = []; memory.tail = Promise.resolve(); memory.cookie = "me";
  store("session_owners").set("world", { _id: "world", owner_token: "me" });
  memory.node = { id: "node1", session_id: "world", page_title: "Crescent Bay", image_key: "world/a.jpg" };
  memory.files.set("world/a.jpg", Buffer.from("jpeg"));
  memory.entities = [];
  Object.assign(backend, { enabled: true, state: null, calls: [], down: false, reject: 0, served: content, plan: false, builder: "one" });
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  vi.stubEnv("MODAL_API_URL", "http://backend"); vi.stubEnv("MONGODB_URI", "mongodb://x"); vi.stubEnv("MONGODB_DB", "x");
});

it("quotes a new picture for free and builds nothing", async () => {
  const { body } = await read();
  expect(body).toMatchObject({ enabled: true, quote: { expected_usd: "1.10", max_usd: "2.00" }, place: null });
  expect(puts()).toHaveLength(0); expect(spent()).toBe(0);
});

it("asks for the price of exactly this picture, so that a place with a plan costs less", async () => {
  await read();
  const picture = memory.files.get(memory.node!.image_key)!;
  expect(backend.calls.find(c => c.path === "/city/quote")!.body).toEqual({ width: 1376, height: 768, sha256: sha(picture) });
  backend.plan = true;
  expect((await read()).body).toMatchObject({ quote: { expected_usd: "0.16", max_usd: "0.32", planned: true }, place: null });
  await start({ max_usd: "0.32" });
  expect(spent()).toBe(0.32);
  // The answer stays the same when the builder has another opinion later.
  backend.plan = false;
  expect((await read()).body.quote).toEqual({ expected_usd: "0.16", max_usd: "0.32", planned: true });
});

it("shows the map from above of a place with a plan", async () => {
  const map = (node = "node1") => MAP(new Request(`${url}/map?node=${node}`), params);
  expect((await map()).status).toBe(404);
  backend.plan = true;
  const got = await map();
  expect([got.status, got.headers.get("content-type"), await got.text()]).toEqual([200, "image/jpeg", "map from above"]);
  expect((await map("other")).status).toBe(404);
});

it("never starts without a yes, or at another price", async () => {
  expect((await start({ confirmed: false })).status).toBe(400);
  expect((await start({ max_usd: "1.00" })).status).toBe(409);
  backend.enabled = false;
  expect((await start()).status).toBe(503);
  expect(puts()).toHaveLength(0); expect(builds()).toHaveLength(0); expect(spent()).toBe(0);
});

it("starts one place for each picture and reserves the most once", async () => {
  const [a, b] = await Promise.all([start(), start()]);
  expect(a.status).toBe(200); expect(a.body.place.id).toBe(b.body.place.id);
  await start();
  expect(builds()).toHaveLength(1); expect(spent()).toBe(2); expect(puts()).toHaveLength(1);
  expect(puts()[0]!.body).toMatchObject({ name: "Crescent Bay", max_usd: "2.00", places: [] });
  expect(puts()[0]!.body!.image).toMatch(/^data:image\/jpeg;base64,/);
});

it("lets the builder name an uploaded picture", async () => {
  memory.node = { ...memory.node, page_title: "Uploaded image" };
  await start();
  expect(puts()[0]!.body!.name).toBe("");
});

it("sends the saved places of this picture, with real boxes only, at most 60", async () => {
  const place = (i: number, box: object | null, kind = "place") => ({ id: `ent_${i}`, kind, name: `Place ${i}`, appearance_bboxes: box ? { node1: box } : {} });
  const box = { x_pct: 0.5, y_pct: 0.1, w_pct: 0.25, h_pct: 0.25 };
  memory.entities = [place(1, box), place(2, null), place(3, { ...box, w_pct: 0 }), place(4, box, "person"),
    { ...place(5, null), appearance_bboxes: { other: box } }, ...Array.from({ length: 70 }, (_, i) => place(10 + i, box))];
  await start();
  const sent = puts()[0]!.body!.places;
  expect(sent).toHaveLength(60);
  expect(sent[0]).toEqual({ name: "Place 1", box: [0.5, 0.1, 0.75, 0.35] });
  expect(sent[1].name).toBe("Place 10");
});

it("gives back the unspent money once, and goes on without a second reservation", async () => {
  await start(); settleStart();
  backend.state = running({ state: "failed", spent_usd: "0.50", message: "The image service has no money left." });
  const failed = (await read()).body.place;
  expect(failed).toMatchObject({ state: "failed", spent_usd: "0.50", message: "The image service has no money left." });
  await read(); await read();
  expect(spent()).toBeCloseTo(0.5);
  backend.state = running({ spent_usd: "0.50" });
  expect((await start()).body.place.state).toBe("running");
  expect(spent()).toBeCloseTo(2);
  settleStart(); backend.state = ready();
  await read(); await read();
  expect(spent()).toBeCloseTo(0.9); expect(builds()).toHaveLength(1);
});

it("releases on stop", async () => {
  await start(); backend.state = running({ spent_usd: "0.30" });
  expect((await stop()).place.state).toBe("stopped");
  await stop();
  expect(spent()).toBeCloseTo(0.3);
});

it("does not stop a build while its start is on the way, so that none runs without its money", async () => {
  let arrive!: () => void; const way = new Promise<void>(r => { arrive = r; });
  vi.stubGlobal("fetch", vi.fn(async (u: string, i: RequestInit = {}) => { if (i.method === "PUT") await way; return fakeFetch(u, i); }));
  const first = start();
  while (!builds().length) await new Promise(r => setTimeout(r));
  expect(await stop()).toMatchObject({ error: expect.stringMatching(/just starting/) });
  expect(spent()).toBe(2);
  arrive();
  expect((await first).body.place.state).toBe("running");
  expect((await stop()).place.state).toBe("stopped");
  expect(spent()).toBeCloseTo(0.1);
});

it("an old answer does not start a stopped place again", async () => {
  await start(); settleStart();
  let arrive!: () => void; const way = new Promise<void>(r => { arrive = r; });
  vi.stubGlobal("fetch", vi.fn(async (u: string, i: RequestInit = {}) => {
    if ((i.method ?? "GET") !== "GET" || !String(u).includes("/builds/")) return fakeFetch(u, i);
    const old = json(backend.state); await way; return old;
  }));
  const slow = read();
  await new Promise(r => setTimeout(r, 5));
  expect((await stop()).place.state).toBe("stopped");
  arrive();
  expect((await slow).body.place.state).toBe("stopped");
  expect(builds()[0]!.state).toBe("stopped"); expect(spent()).toBeCloseTo(0.1);
});

it("marks a place stopped when the builder does not know it", async () => {
  await start(); backend.state = null;
  expect((await read()).body.place.state).toBe("stopped");
  expect(spent()).toBeCloseTo(0.1);
});

it("releases when the builder refuses the order, and keeps the money when the answer is lost", async () => {
  backend.reject = 409;
  expect((await start()).body.place).toMatchObject({ state: "failed", message: "This place is too large." });
  expect(spent()).toBe(0);
  backend.reject = 0;
  vi.stubGlobal("fetch", vi.fn(async (u: string, i: RequestInit = {}) => { if (i.method === "PUT") throw new TypeError("lost"); return fakeFetch(u, i); }));
  expect((await start()).body.place.state).toBe("running");
  expect(spent()).toBe(2);
  // While the order may still arrive, a read does not ask the builder.
  expect((await read()).body.place.state).toBe("running");
  settleStart();
  expect((await read()).body.place.state).toBe("stopped");
  expect(spent()).toBe(0);
});

it("copies the files, and then needs no builder", async () => {
  await start(); settleStart(); backend.state = ready();
  const { body } = await read();
  expect(body.place).toMatchObject({ state: "ready" });
  const id = body.place.id;
  expect(memory.files.get(`world/city/${id}/m0.glb`)).toEqual(content["m0.glb"]);
  backend.down = true;
  expect((await read()).body.place.state).toBe("ready");
  backend.calls = [];
  const served = await file(id, "city.json");
  expect(served.status).toBe(200);
  expect(served.headers.get("Content-Type")).toBe("application/json");
  expect(served.headers.get("Cache-Control")).toContain("immutable");
  expect((await file(id, "m0.glb")).headers.get("Content-Type")).toBe("model/gltf-binary");
  expect(backend.calls).toHaveLength(0);
});

it("refuses a file with the wrong size or hash, then fetches it again on Go on", async () => {
  await start(); settleStart(); backend.state = ready();
  backend.served = { ...content, "ground.bin": Buffer.from("grounX") };
  expect((await read()).body.place.state).toBe("failed");
  backend.served = content; memory.uploads = [];
  expect((await start()).body.place.state).toBe("ready");
  expect(memory.uploads.map(k => k.split("/").at(-1))).toEqual(["ground.bin", "m0.glb"]);
});

it("offers a finished place a new build when the builder has changed, and takes no money for it", async () => {
  await start(); settleStart(); backend.state = ready({ builder: "one" });
  expect((await read()).body.place).toMatchObject({ state: "ready", older: false });
  backend.builder = "two";
  expect((await read()).body.place).toMatchObject({ state: "ready", older: true });
  expect((await start()).body.place.state).toBe("ready");
  expect(puts()).toHaveLength(1); // only "again" starts it
  backend.state = running({ spent_usd: "0.90" });
  expect((await start({ again: true })).body.place.state).toBe("running");
  expect(puts()[1]!.body!.again).toBe(true); expect(spent()).toBeCloseTo(0.9);
  settleStart(); backend.state = ready({ builder: "two" });
  expect((await read()).body.place).toMatchObject({ state: "ready", older: false });
  expect(spent()).toBeCloseTo(0.9);
});

it("offers no new build while the builder is away", async () => {
  await start(); settleStart(); backend.state = ready(); await read();
  backend.down = true;
  expect((await read()).body.place).toMatchObject({ state: "ready", older: false });
});

it("builds nothing again that was never finished", async () => {
  expect((await start({ again: true })).status).toBe(409);
  await start(); settleStart(); backend.state = running({ state: "failed" }); await read();
  expect((await start({ again: true })).status).toBe(409);
  expect(puts()).toHaveLength(1);
});

it("keeps the old place open when its new build ends early", async () => {
  await start(); settleStart(); backend.state = ready(); await read();
  backend.state = running({ spent_usd: "0.90" }); await start({ again: true }); settleStart();
  backend.state = running({ state: "failed", spent_usd: "0.90", message: "The builder stopped at: Building the place." });
  const { place } = (await read()).body;
  expect(place).toMatchObject({ state: "ready", older: true, message: "The builder stopped at: Building the place." });
  expect((await file(place.id, "m0.glb")).status).toBe(200);
});

it("does not open a place with old and new files in it", async () => {
  await start(); settleStart(); backend.state = ready(); await read();
  backend.state = running(); await start({ again: true }); settleStart();
  backend.state = ready({ files: goodFiles().map(f => ({ ...f, sha256: "0".repeat(64) })) });
  expect((await read()).body.place.state).toBe("failed");
  backend.state = ready();
  expect((await start()).body.place.state).toBe("ready");
});

it("keeps trying when a copy stops in the middle", async () => {
  await start(); settleStart(); backend.state = ready();
  backend.served = { "city.json": content["city.json"]! };
  expect((await read()).body.place.state).toBe("running");
  backend.served = content; memory.uploads = [];
  expect((await read()).body.place.state).toBe("ready");
  expect(memory.uploads).toHaveLength(2);
});

it("answers two readers at the same time", async () => {
  await start(); settleStart(); backend.state = ready();
  const [a, b] = await Promise.all([read(), read()]);
  expect([a.body.place.state, b.body.place.state]).toEqual(["ready", "ready"]);
  expect(spent()).toBeCloseTo(0.9);
});

it.each(["../secret.json", "a.svg", "Big.json", `${"a".repeat(41)}.bin`])("refuses the file name %s from the builder and from the browser", async name => {
  await start(); settleStart(); backend.state = ready({ files: [...goodFiles(), { name, bytes: 1, type: "x", sha256: "0".repeat(64) }] });
  const { body } = await read();
  expect(body.place.state).toBe("failed"); expect(memory.uploads).toHaveLength(0);
  expect((await file(body.place.id, name)).status).toBe(404);
});

it("answers 404 for unknown places, files and unfinished places", async () => {
  const id = (await start()).body.place.id;
  expect((await file(id, "city.json")).status).toBe(404);
  settleStart(); backend.state = ready(); await read();
  expect((await file(id, "other.json")).status).toBe(404);
  expect((await file("city_nothing", "city.json")).status).toBe(404);
});

it("lists the finished places of a world for the explorer", async () => {
  const id = (await start()).body.place.id;
  expect(await readyPlaces("world")).toEqual({});
  settleStart(); backend.state = ready(); await read();
  expect(await readyPlaces("world")).toEqual({ node1: id });
  expect(await readyPlaces("other")).toEqual({});
});

it("refuses foreign sessions", async () => {
  const id = (await start()).body.place.id;
  settleStart(); backend.state = ready(); await read();
  memory.cookie = "stranger";
  expect((await start()).status).toBe(403);
  expect((await DELETE(new Request(`${url}?node=node1`, { method: "DELETE" }), params)).status).toBe(403);
  store("creator_worlds").set("world", { _id: "world", visibility: "private" });
  expect((await read()).status).toBe(403);
  expect((await file(id, "city.json")).status).toBe(403);
});

it("refuses a picture of another session", async () => {
  memory.node = { ...memory.node!, session_id: "other" };
  expect((await start()).status).toBe(404);
  expect((await read()).status).toBe(404);
});

it("is off without a builder", async () => {
  vi.stubEnv("MODAL_API_URL", "");
  expect((await read()).body).toMatchObject({ enabled: false, place: null, quote: null });
});

it("refuses to start over the daily cap", async () => {
  vi.stubEnv("CITY_DAILY_CAP_USD", "1");
  const answer = await start();
  expect(answer.status).toBe(429);
  expect(answer.body.error).toContain("$1 a day (CITY_DAILY_CAP_USD)"); // or nobody knows which limit to raise
  expect(puts()).toHaveLength(0);
});
