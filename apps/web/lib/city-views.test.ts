// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import type { Document } from "mongodb";

const memory = vi.hoisted(() => ({
  rows: new Map<string, Map<string, Document>>(), files: new Map<string, Buffer>(), tail: Promise.resolve(),
  cookie: "me", pages: new Map<string, Document>(), saves: true, uploads: [] as string[], joined: [] as string[], whole: true,
}));
const store = (name: string) => memory.rows.get(name) ?? memory.rows.set(name, new Map()).get(name)!;
function collection(name: string) {
  const find = (q: Document) => [...store(name).values()].filter(row => Object.entries(q).every(([k, v]) => row[k] === v));
  return {
    findOne: async (q: Document) => structuredClone(find(q)[0] ?? null),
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
  insertNode: async (page: Document) => {
    if (!memory.saves) throw new Error("no room for a page");
    if (memory.pages.has(page.id)) throw Object.assign(new Error("dup"), { code: 11000 });
    memory.pages.set(page.id, page);
  },
  withDbTransaction: async (run: (d: typeof db, s: object) => Promise<unknown>) => {
    const previous = memory.tail; let release!: () => void;
    memory.tail = new Promise<void>(r => { release = r; }); await previous;
    try { return await run(db, {}); } finally { release(); }
  },
}));
vi.mock("./world", () => ({ getWorldState: async () => ({ entities: [] }) }));
vi.mock("./r2", () => ({
  getStoredBytes: async (key: string) => memory.files.has(key) ? { bytes: memory.files.get(key)!, contentType: "x" } : null,
  uploadJpeg: async (key: string, bytes: Buffer) => { memory.uploads.push(key); memory.files.set(key, bytes); return { key, url: key }; },
}));
vi.mock("./motion-video", () => ({
  joinPictures: async (jpegs: ReadableStream, want: object) => {
    memory.joined.push(`${await new Response(jpegs).text()} ${JSON.stringify(want)}`);
    if (!memory.whole) throw new Error("The walk has 153 pictures of 1920 x 1080 points");
    return { guides: ["back", "on"].map(n => Buffer.from(n)), stills: ["1", "2", "3"].map(n => Buffer.from(n)) };
  },
  joinHalves: async (back: Buffer, on: Buffer, rate: number, cut: number) => {
    if (!memory.whole) throw new Error("moov atom not found");
    return { film: Buffer.from(`${back}, ${on}, ${rate} in a second, each without its last ${cut}`), first: Buffer.from("first picture") };
  },
}));

import { GET as FILMS, POST as SHOOT } from "@/app/api/sessions/[id]/city/films/route";
import { DELETE, GET, POST } from "@/app/api/sessions/[id]/city/views/route";
import { GET as FILE } from "@/app/api/city/[id]/[file]/route";

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const CITY = `city_${sha("world:node1").slice(0, 32)}`;
const camera = { at: [4, 1.7, -20], yaw: 0.5, pitch: 0.1, fov: 62, w: 1344, h: 768 };
const shows = [
  { model: 3, name: "Harbor Gate", share: 0.05, box: [0, 0.2, 0.2, 0.6] },
  { model: 1, name: "Castle Hill", share: 0.31, box: [0.3, 0.1, 0.8, 0.7] },
];
const png = "data:image/png;base64,iVBORw0KGgo=";
const view = (extra: Document = {}) => ({ id: "view-1", ...camera, shows, full: png, bare: png, depth: png, ...extra });

// The builder: what it answers about a view, and what it was asked.
const builder = {
  enabled: true, price: { expected_usd: "0.08", max_usd: "0.20" }, film: { expected_usd: "1.60", max_usd: "2.00" } as Document | undefined, answer: null as Document | null, lost: false, reject: 0,
  served: {} as Record<string, Buffer>, calls: [] as { method: string; path: string; body?: Document }[],
};
const working = () => ({ state: "working", message: "", again: false, tries: 0, spent_usd: "0.10", plate: null, files: [] });
const ended = (state: string, extra: Document = {}) => ({ ...working(), state, tries: 1, spent_usd: "0.07", ...extra });
function painted(id = "view-1", extra: Document = {}) {
  builder.served = { [`${id}.jpg`]: Buffer.from(`picture ${id}`), [`${id}.png`]: Buffer.from(`paint ${id}`) };
  const files = Object.entries(builder.served).map(([name, b]) => ({ name, bytes: b.length, type: "x/y", sha256: sha(b) }));
  return ended("painted", { plate: { id, ...camera }, files, ...extra });
}
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });

async function fakeFetch(input: string | URL, init: RequestInit = {}) {
  const path = new URL(String(input)).pathname, method = init.method ?? "GET";
  builder.calls.push({ method, path, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
  if (path === "/city/capabilities") return json({ enabled: builder.enabled, reason: null, steps: [], view: builder.price, film: builder.film });
  if (path.includes("/files/")) {
    const bytes = builder.served[path.split("/").at(-1)!];
    return bytes ? new Response(new Uint8Array(bytes)) : json({}, 500);
  }
  if (method === "PUT") {
    if (builder.lost) throw new TypeError("fetch failed");
    if (builder.reject) return json({ detail: "This place is not known." }, builder.reject);
  }
  return builder.answer ? json(builder.answer) : json({ detail: "This view is not known." }, 404);
}

const params = { params: Promise.resolve({ id: "world" }) };
const url = "http://localhost/api/sessions/world/city/views?node=node1";
const answer = async (r: Response) => ({ status: r.status, body: await r.json() });
const start = async (v: Document = view(), max_usd: string | null = "0.20") => answer(await POST(
  new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ max_usd, view: v }) }), params));
const read = async () => answer(await GET(new Request(url), params));
const off = async (id: string) => answer(await DELETE(new Request(`${url}&view=${id}`, { method: "DELETE" }), params));
const file = (name: string) => FILE(new Request("http://localhost/x"), { params: Promise.resolve({ id: CITY, file: name }) });
const plates = async () => (await file("plates.json")).json();
const spent = () => Number([...store("spend_ledger").values()].filter(r => String(r._id).startsWith("city:")).reduce((n, r) => n + r.total, 0).toFixed(2));
const orders = () => builder.calls.filter(c => c.method === "PUT");
const saved = () => store("city_builds").get(CITY)!.views as Document[];
/** The time passes. After half a minute a read asks the builder. After some minutes an order can no longer arrive there. */
const later = (ms = 60_000) => { for (const v of [...saved() ?? [], ...takes() ?? []]) v.ordered_at = new Date(Date.now() - ms); };
const takes = () => store("city_builds").get(CITY)!.films as Document[];

beforeEach(() => {
  memory.rows.clear(); memory.files.clear(); memory.pages.clear(); memory.uploads = []; memory.tail = Promise.resolve();
  Object.assign(memory, { cookie: "me", saves: true, joined: [], whole: true });
  store("session_owners").set("world", { _id: "world", owner_token: "me" });
  // A place from before the painted views. It has no list of them.
  store("city_builds").set(CITY, { _id: CITY, session_id: "world", node_id: "node1", name: "Small Harbor", state: "ready", files: [{ name: "city.json" }] });
  memory.files.set(`world/city/${CITY}/city.json`, Buffer.from("{}"));
  Object.assign(builder, { enabled: true, price: { expected_usd: "0.08", max_usd: "0.20" }, film: { expected_usd: "1.60", max_usd: "2.00" }, answer: null, lost: false, reject: 0, served: {}, calls: [] });
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  vi.unstubAllEnvs();
  vi.stubEnv("MODAL_API_URL", "http://backend"); vi.stubEnv("MONGODB_URI", "mongodb://x"); vi.stubEnv("MONGODB_DB", "x");
});

it("paints a view, keeps its files, and gives the unspent money back once", async () => {
  builder.answer = painted();
  const { status, body } = await start();
  expect([status, body.views]).toEqual([200, [{ id: "view-1", state: "painted", message: "", again: false, off: false, plate: { id: "view-1", ...camera } }]]);
  expect(orders()).toHaveLength(1);
  expect(orders()[0]!.path).toBe(`/city/builds/${CITY}/views/view-1`);
  expect(orders()[0]!.body).toMatchObject({ ...camera, shows, full: png, bare: png, depth: png, max_usd: "0.20" });
  expect(memory.uploads).toEqual([`world/city/${CITY}/view-1.jpg`, `world/city/${CITY}/view-1.png`]);
  expect(spent()).toBe(0.07);
  await read(); await read();
  expect(spent()).toBe(0.07);
});

it("reserves the most while the painter works, and a read finds the end", async () => {
  builder.answer = working();
  expect((await start()).body.views[0]).toMatchObject({ state: "painting", plate: null });
  expect((await read()).body.views[0].state).toBe("painting");
  expect(spent()).toBe(0.2);
  builder.answer = painted(); later();
  const both = await Promise.all([read(), read()]);
  expect(both.map(r => r.body.views[0].state)).toEqual(["painted", "painted"]);
  expect([spent(), memory.pages.size]).toEqual([0.07, 1]);
});

it("neither pays nor orders the same view twice", async () => {
  builder.answer = working();
  await Promise.all([start(), start()]);
  await start();
  expect([orders().length, spent()]).toEqual([1, 0.2]);
  builder.answer = painted(); later();
  await read(); await start();
  builder.answer = ended("refused", { message: "The painter changed the building. Nothing was saved." });
  await start(view({ id: "view-2" })); await start(view({ id: "view-2" }));
  expect([orders().length, spent()]).toEqual([2, 0.14]);
});

it("paints one view at a time", async () => {
  builder.answer = working();
  await start();
  const second = await start(view({ id: "view-2" }));
  expect([second.status, second.body.error]).toEqual([409, "The painter still works on another view. Wait until it is done."]);
  expect([orders().length, spent(), saved().length]).toEqual([1, 0.2, 1]);
  // Nobody asked after the first view again. It must not keep the second one waiting.
  builder.answer = ended("refused"); later();
  expect((await start(view({ id: "view-2" }))).body.views.map((v: Document) => [v.id, v.state])).toEqual([["view-1", "refused"], ["view-2", "refused"]]);
});

it("never orders without the right price, or when nobody can paint", async () => {
  const other = await start(view(), "0.10");
  expect([other.status, other.body.error]).toEqual([409, "The price changed. Open this page again to see it."]);
  expect((await start(view(), null)).status).toBe(409);
  builder.enabled = false;
  expect((await start()).status).toBe(503);
  vi.stubEnv("MODAL_API_URL", "");
  expect((await start()).status).toBe(503);
  expect([orders().length, spent()]).toEqual([0, 0]);
});

it("stays inside the daily cap", async () => {
  vi.stubEnv("CITY_DAILY_CAP_USD", "0.1");
  const { status, body } = await start();
  expect(status).toBe(429);
  expect(body.error).toContain("CITY_DAILY_CAP_USD");
  expect(orders()).toHaveLength(0);
  expect(saved()).toBeUndefined();
});

it("a lost answer is no failure: the money stays, and a read asks the builder", async () => {
  builder.lost = true;
  expect((await start()).body.views[0].state).toBe("painting");
  later();
  // The builder does not know the view yet, because the order can still be on its way.
  expect((await read()).body.views[0].state).toBe("painting");
  expect(spent()).toBe(0.2);
  builder.answer = painted();
  expect((await read()).body.views[0].state).toBe("painted");
  expect(spent()).toBe(0.07);
});

it("an order that never arrived ends after some minutes and costs nothing", async () => {
  builder.lost = true;
  await start(); later(600_000);
  expect((await read()).body.views[0]).toMatchObject({ state: "failed", again: false, message: "The order did not arrive. Try again." });
  await read();
  expect(spent()).toBe(0);
});

it("says what the builder says when it refuses the order", async () => {
  builder.reject = 404;
  expect((await start()).body.views[0]).toMatchObject({ state: "failed", message: "This place is not known." });
  expect(spent()).toBe(0);
});

it("a refused picture leaves no trace", async () => {
  builder.answer = ended("refused", { spent_usd: "0.15", message: "The painter changed the building. Nothing was saved." });
  expect((await start()).body.views[0]).toMatchObject({ state: "refused", again: false, plate: null, message: "The painter changed the building. Nothing was saved." });
  expect([memory.uploads.length, memory.pages.size, await plates(), spent()]).toEqual([0, 0, [], 0.15]);
});

it("asks for the same view again without paying for it twice, at most three times", async () => {
  builder.answer = ended("failed", { again: true, message: "The painter needs more time. Ask for the same view again." });
  expect((await start()).body.views[0]).toMatchObject({ state: "failed", again: true });
  expect(spent()).toBe(0.07);
  builder.answer = working();
  // The person can stand in another street now. The painter still has the first view.
  await start(view({ shows: [{ ...shows[0], share: 0.9 }] }));
  expect(spent()).toBe(0.2);
  builder.answer = ended("failed", { again: true }); later();
  expect((await read()).body.views[0].again).toBe(true);
  expect((await start()).body.views).toEqual([expect.objectContaining({ state: "failed", again: false })]);
  expect([orders().length, spent()]).toEqual([3, 0.07]);
  expect(saved()[0]!.title).toBe("Castle Hill, from the street");
});

it("a read does not take the end of the last try for the end of a new order", async () => {
  builder.answer = ended("failed", { again: true });
  await start();
  // The second order is still on its way. The builder tells how the first one ended.
  builder.lost = true;
  await start();
  expect((await read()).body.views[0].state).toBe("painting");
  expect(spent()).toBe(0.2);
});

it("an old answer does not end a newer order", async () => {
  let arrive!: () => void; const way = new Promise<void>(r => { arrive = r; });
  vi.stubGlobal("fetch", vi.fn(async (u: string, i: RequestInit = {}) => {
    const old = await fakeFetch(u, i);
    if (i.method === "PUT" && orders().length === 1) await way;
    return old;
  }));
  builder.answer = ended("failed", { again: true });
  const first = start();
  while (!orders().length) await new Promise(r => setTimeout(r));
  later();
  expect((await read()).body.views[0].state).toBe("failed");
  builder.answer = working();
  await start();
  arrive(); await first;
  expect([saved()[0]!.state, spent()]).toEqual(["painting", 0.2]);
});

it("refuses a damaged file, and the next press fetches it again", async () => {
  builder.answer = painted();
  builder.served["view-1.png"] = Buffer.from("paint view-X");
  expect((await start()).body.views[0]).toMatchObject({ state: "failed", again: true, message: "The picture did not arrive whole. Try again." });
  expect([await plates(), memory.pages.size]).toEqual([[], 0]);
  builder.answer = painted();
  expect((await start()).body.views[0].state).toBe("painted");
  expect([memory.uploads.length, spent()]).toEqual([2, 0.07]);
});

it("goes on when the copy stops in the middle", async () => {
  builder.answer = painted();
  delete builder.served["view-1.png"];
  expect((await start()).body.views[0].state).toBe("painting");
  builder.answer = painted(); later();
  expect((await read()).body.views[0].state).toBe("painted");
  expect([memory.uploads.length, memory.pages.size, spent()]).toEqual([2, 1, 0.07]);
});

it.each([
  ["a missing file", (a: Document) => a.files.pop()],
  ["a file that is too large", (a: Document) => { a.files[0].bytes = 1e9; }],
  ["no camera", (a: Document) => { a.plate = null; }],
])("never takes over an answer with %s", async (_, spoil) => {
  builder.answer = painted(); spoil(builder.answer);
  expect((await start()).body.views[0].state).toBe("failed");
  expect(memory.uploads).toHaveLength(0);
});

it("copies only the two files of the view", async () => {
  builder.answer = painted();
  builder.served["city.json"] = Buffer.from("[]");
  builder.answer.files.push({ name: "city.json", bytes: 2, type: "x/y", sha256: sha("[]") });
  expect((await start()).body.views[0].state).toBe("painted");
  expect(memory.files.get(`world/city/${CITY}/city.json`)!.toString()).toBe("{}");
});

it("lists the cameras of the paint on the walls, always fresh, and keeps the other files for good", async () => {
  expect(await plates()).toEqual([]);
  builder.answer = painted(); await start();
  builder.answer = painted("view-2"); await start(view({ id: "view-2" }));
  const list = await file("plates.json");
  expect([list.headers.get("Cache-Control"), list.headers.get("Content-Type")]).toEqual(["no-store", "application/json"]);
  expect(await list.json()).toEqual([{ id: "view-1", ...camera }, { id: "view-2", ...camera }]);
  const paint = await file("view-2.png");
  expect([paint.status, paint.headers.get("Content-Type"), await paint.text()]).toEqual([200, "image/png", "paint view-2"]);
  expect(paint.headers.get("Cache-Control")).toContain("immutable");
  expect((await file("city.json")).headers.get("Cache-Control")).toContain("immutable");
  expect((await file("view-3.png")).status).toBe(404);
});

it("takes the paint off. The page in Play and its picture stay", async () => {
  builder.answer = painted(); await start();
  const { status, body } = await off("view-1");
  expect([status, body.views[0].off]).toEqual([200, true]);
  expect(await plates()).toEqual([]);
  expect([(await file("view-1.jpg")).status, (await file("view-1.png")).status]).toEqual([404, 404]);
  expect([memory.pages.size, memory.files.has(`world/city/${CITY}/view-1.jpg`)]).toEqual([1, true]);
  expect((await off("view-1")).status).toBe(200);
  expect((await off("view-9")).status).toBe(404);
});

it("does not take off a view that is still painting", async () => {
  builder.answer = working(); await start();
  expect((await off("view-1")).status).toBe(404);
  builder.answer = painted(); later();
  expect((await read()).body.views[0]).toMatchObject({ state: "painted", off: false });
});

it("makes the picture a page in Play, a child of the painting", async () => {
  builder.answer = painted(); await start();
  const id = `${CITY}_view-1`;
  expect([...memory.pages.values()]).toEqual([expect.objectContaining({
    id, parent_id: "node1", session_id: "world", page_title: "Castle Hill, from the street", image_key: `world/city/${CITY}/view-1.jpg`, relation: "descend",
    scene_view: { node_id: id, level: "eye", observer: null, map_crop: null, view: { projection: "eye_level", source: "policy" }, place_form: "generic" },
  })]);
  expect(saved()[0]!.node_id).toBe(id);
  builder.answer = painted("view-2"); await start(view({ id: "view-2", shows: [] }));
  expect([...memory.pages.values()][1]).toMatchObject({ page_title: "Street view" });
});

it("keeps the paint when the page cannot be saved, and says so in the log", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  memory.saves = false; builder.answer = painted();
  expect((await start()).body.views[0].state).toBe("painted");
  expect(saved()[0]!.node_id).toBeNull();
  expect(log).toHaveBeenCalledWith(expect.stringContaining("not saved"), expect.any(Error));
  log.mockRestore();
});

it("refuses strangers", async () => {
  builder.answer = painted(); await start();
  memory.cookie = "stranger"; builder.calls = [];
  expect([(await start(view({ id: "view-2" }))).status, (await off("view-1")).status]).toEqual([403, 403]);
  expect(builder.calls).toHaveLength(0);
  store("creator_worlds").set("world", { _id: "world", visibility: "private" });
  expect([(await read()).status, (await file("plates.json")).status, (await file("view-1.jpg")).status]).toEqual([403, 403, 403]);
});

it("refuses other sites and other kinds of a body", async () => {
  const post = (headers: Record<string, string>, body = "{}") => POST(new Request(url, { method: "POST", headers, body }), params);
  const type = { "Content-Type": "application/json" };
  expect((await post({ ...type, origin: "https://other.example" })).status).toBe(403);
  expect((await post({ "Content-Type": "text/plain" })).status).toBe(415);
  expect((await post(type, "no json")).status).toBe(400);
  expect((await post(type, `{"view":"${"x".repeat(21_000_000)}"}`)).status).toBe(413);
  expect((await DELETE(new Request(`${url}&view=view-1`, { method: "DELETE", headers: { origin: "https://other.example" } }), params)).status).toBe(403);
});

it.each([
  ["an id of another kind", { id: "city" }], ["an id that is no text", { id: ["view-1"] }], ["a long id", { id: `view-${"a".repeat(36)}` }], ["another size", { w: 1376 }],
  ["a camera without a place", { at: [1, 2] }], ["a turn that is no number", { yaw: "1" }], ["a wrong lens", { fov: 0 }],
  ["another kind of picture", { depth: "data:image/jpeg;base64,/9j/" }], ["a missing picture", { bare: undefined }], ["no list of landmarks", { shows: "all" }],
])("refuses a view with %s", async (_, wrong) => {
  expect((await start(view(wrong))).status).toBe(400);
  expect([orders().length, spent()]).toEqual([0, 0]);
});

it("needs a finished place", async () => {
  store("city_builds").get(CITY)!.state = "running";
  expect((await start()).status).toBe(409);
  store("city_builds").clear();
  expect([(await start()).status, (await read()).status]).toEqual([404, 404]);
  expect(orders()).toHaveLength(0);
});

// --- Films of a walk. They use the same money, states and pages (city-films.ts) ---

const films = "http://localhost/api/sessions/world/city/films?node=node1";
const walk = { from: "Old Well", to: "Harbor Gate", hour: "noon, rain", seen: [["Harbor Gate", "Castle Hill"], [], ["Harbor Gate"]] };
const pictures = (extra: Document = {}) => ({ about: JSON.stringify(walk), film: "all pictures", ...extra });
const shootRequest = ({ film, ...told }: Document, headers: Record<string, string> = {}) =>
  new Request(`${films}&${new URLSearchParams(told)}`, { method: "POST", ...(film && { body: film }), headers: { ...(film && { "Content-Type": "video/x-motion-jpeg", "content-length": "9000" }), ...headers } });
const shoot = async (fields: Document = pictures(), id = "film-1", max_usd = "2.00") => answer(await SHOOT(shootRequest({ id, max_usd, ...fields }), params));
const watch = async () => answer(await FILMS(new Request(films), params));
const onlyId = {}; // a film that goes on. The builder has its pictures
function filmed(id = "film-1", extra: Document = {}) {
  builder.served = { [`${id}-1.mp4`]: Buffer.from("back"), [`${id}-2.mp4`]: Buffer.from("on") };
  const files = Object.entries(builder.served).map(([name, b]) => ({ name, bytes: b.length, type: "x/y", sha256: sha(b) }));
  return ended("filmed", { spent_usd: "1.58", files, ...extra });
}
const PAGE = `${CITY}_film-1`;

it("orders a film with all that the walk knows, and a later read finds it", async () => {
  builder.answer = working();
  const { status, body } = await shoot();
  expect([status, body]).toEqual([200, { films: [{ id: "film-1", state: "painting", message: "", again: false, node_id: null }] }]);
  expect(memory.joined).toEqual([`all pictures ${JSON.stringify({ half: 193, rate: 60, width: 1920, height: 1080 })}`]);
  const data = (type: string, words: string) => `data:${type};base64,${Buffer.from(words).toString("base64")}`;
  expect(orders()).toEqual([{ method: "PUT", path: `/city/builds/${CITY}/films/film-1`, body: {
    max_usd: "2.00", back: data("video/mp4", "back"), on: data("video/mp4", "on"), first: data("image/jpeg", "1"), middle: data("image/jpeg", "2"), last: data("image/jpeg", "3"),
    about: { place: "Small Harbor", start: "Old Well", goal: "Harbor Gate", hour: "noon, rain", seen: walk.seen },
  } }]);
  expect(spent()).toBe(2);
  builder.answer = filmed(); later();
  expect((await watch()).body.films).toEqual([{ id: "film-1", state: "painted", message: "", again: false, node_id: PAGE }]);
  await watch();
  const saved = [`world/city/${CITY}/film-1.jpg`, `world/city/${CITY}/film-1.mp4`];
  expect([spent(), memory.uploads]).toEqual([1.58, saved]);
  expect(saved.map(key => String(memory.files.get(key)))).toEqual(["first picture", "back, on, 60 in a second, each without its last 32"]);
});

it("halves that cannot be joined are fetched again, and not paid again", async () => {
  memory.whole = true; builder.answer = working(); await shoot();
  memory.whole = false; builder.answer = filmed(); later();
  expect((await watch()).body.films[0]).toMatchObject({ state: "failed", again: true, message: "The film did not arrive whole. Press Go on to fetch it again." });
  expect([spent(), memory.uploads]).toEqual([1.58, []]);
  memory.whole = true;
  expect((await shoot(onlyId)).body.films[0]).toMatchObject({ state: "painted", node_id: PAGE });
  expect([spent(), orders()[1]!.body]).toEqual([1.58, { max_usd: "2.00" }]);
});

it("makes the film a page in Play, a child of the painting", async () => {
  builder.answer = filmed(); await shoot();
  expect([...memory.pages.values()]).toEqual([expect.objectContaining({
    id: PAGE, parent_id: "node1", session_id: "world", page_title: "A walk from Old Well to Harbor Gate", image_key: `world/city/${CITY}/film-1.jpg`, film: true, relation: "descend",
  })]);
  builder.answer = filmed("film-2"); await shoot(pictures({ about: JSON.stringify({ ...walk, from: "" }) }), "film-2");
  expect([...memory.pages.values()][1]).toMatchObject({ page_title: "A walk to Harbor Gate" });
});

it("tries again to save the page of a film, because the film has no other address", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  memory.saves = false; builder.answer = filmed();
  expect((await shoot()).body.films[0].state).toBe("painting");
  expect(spent()).toBe(2);
  memory.saves = true; later();
  expect((await watch()).body.films[0]).toMatchObject({ state: "painted", node_id: PAGE });
  expect(spent()).toBe(1.58);
  log.mockRestore();
});

it("neither pays nor orders the same film twice, and makes one film at a time", async () => {
  builder.answer = working();
  await Promise.all([shoot(), shoot()]);
  await shoot();
  expect([orders().length, spent()]).toEqual([1, 2]);
  const second = await shoot(pictures(), "film-2");
  expect([second.status, second.body.error]).toEqual([409, "Another film of this place is still in work. Wait until it is done."]);
  // The painter of the views is somebody else.
  expect((await start()).status).toBe(200);
  expect([orders().length, takes().length, saved().length]).toEqual([2, 1, 1]);
});

it("pictures that did not arrive whole cost nothing", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  memory.whole = false;
  const bad = await shoot();
  expect([bad.status, bad.body.error]).toEqual([400, "The pictures of this walk did not arrive whole. Make the film again."]);
  memory.whole = true;
  for (const extra of [{ film: undefined }, { about: "no words" }, { about: JSON.stringify({ ...walk, seen: [[]] }) }])
    expect((await shoot(pictures(extra))).status).toBe(400);
  for (const id of ["view-1", "film-A", `film-${"a".repeat(34)}`, ""]) expect((await shoot(pictures(), id)).status).toBe(400);
  expect([orders().length, spent(), takes()]).toEqual([0, 0, undefined]);
  log.mockRestore();
});

it("a film that stopped goes on with its id alone, and is not paid twice", async () => {
  builder.answer = ended("failed", { again: true, spent_usd: "1.46", message: "The film needs more time. Press Go on to fetch it. This costs nothing more." });
  expect((await shoot()).body.films[0]).toMatchObject({ state: "failed", again: true });
  expect(spent()).toBe(1.46);
  builder.answer = working();
  expect((await shoot(onlyId)).body.films).toEqual([expect.objectContaining({ id: "film-1", state: "painting" })]);
  expect([orders()[1]!.body, memory.joined.length, spent()]).toEqual([{ max_usd: "2.00" }, 1, 2]);
  builder.answer = filmed(); later();
  await watch();
  expect(spent()).toBe(1.58);
  expect([...memory.pages.values()][0]).toMatchObject({ page_title: "A walk from Old Well to Harbor Gate" });
});

it("a lost answer keeps the money of a film, and an order that never arrived gives it back", async () => {
  builder.lost = true;
  expect((await shoot()).body.films[0].state).toBe("painting");
  later();
  expect([(await watch()).body.films[0].state, spent()]).toEqual(["painting", 2]);
  later(600_000);
  expect((await watch()).body.films[0]).toMatchObject({ state: "failed", again: false, message: "The order did not arrive. Try again." });
  expect(spent()).toBe(0);
});

it("the daily cap counts films too", async () => {
  vi.stubEnv("CITY_DAILY_CAP_USD", "1.99");
  const { status, body } = await shoot();
  expect([status, body.error]).toEqual([429, expect.stringContaining("CITY_DAILY_CAP_USD")]);
  expect([orders().length, takes()]).toEqual([0, undefined]);
});

it("never orders a film without the right price, or from a builder that makes none", async () => {
  expect((await shoot(pictures(), "film-1", "1.60")).status).toBe(409);
  builder.film = undefined; // a builder from before the films
  const off = await shoot();
  expect([off.status, off.body.error]).toEqual([503, "Films are not available now."]);
  expect([orders().length, spent(), memory.joined.length]).toEqual([0, 0, 0]);
});

it("takes pictures only from the owner, from this site, and not too many", async () => {
  const send = async (headers: Record<string, string>) => (await SHOOT(shootRequest({ id: "film-1", max_usd: "2.00", ...pictures() }, headers), params)).status;
  expect(await send({ origin: "https://other.example" })).toBe(403);
  expect(await send({ "content-length": "300000001" })).toBe(413);
  expect(await send({ "Content-Type": "application/json" })).toBe(415);
  memory.cookie = "stranger";
  expect((await shoot()).status).toBe(403);
  store("creator_worlds").set("world", { _id: "world", visibility: "private" });
  expect((await watch()).status).toBe(403);
  expect([orders().length, memory.joined.length]).toEqual([0, 0]);
});
