import assert from "node:assert/strict";
import { test } from "node:test";

// files.js reads the address of the page when it loads.
globalThis.location = { search: "?world=/api/city/city_1/&v=2", origin: "http://localhost:3000" };
globalThis.window = {};
const { address, folder, inApp, moved, plates } = await import("./files.js");

test("only a folder of this site can be a city", () => {
  assert.equal(folder("/api/city/city_1"), "/api/city/city_1");
  assert.equal(folder("/worlds/crescent-bay/"), "/worlds/crescent-bay");
  for (const other of [
    "",
    "/",
    "//other.example/city",
    "https://other.example/city",
    "/api/../city",
    "/city?x=1",
    "/city/%2e%2e",
    "javascript:alert(1)",
    "city",
  ])
    assert.equal(folder(other), null, other);
});

test("the surface pictures lie next to the page, the rest belongs to the city", () => {
  assert.equal(inApp, true);
  assert.equal(address("tex/plaster.jpg"), "tex/plaster.jpg");
  assert.equal(address("city.json"), "/api/city/city_1/city.json?v=2"); // a new build has new addresses, because a browser keeps the files
});

test("a point of a map finds its place in the picture that was painted after it", () => {
  const pairs = [
      [0.2, 0.2, 0.3, 0.25],
      [0.8, 0.8, 0.8, 0.7],
    ],
    near = (a, b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01, `${a} and not ${b}`);
  assert.deepEqual(moved([], 0.4, 0.6), [0.4, 0.6]);
  near(moved(pairs, 0.2, 0.2), [0.3, 0.25]);
  near(moved(pairs, 0.21, 0.2), [0.31, 0.25]);
  near(moved(pairs, 0.5, 0.5), [0.55, 0.475]);
});

test("a place shows its painted views again when it opens, and opens without them", async () => {
  const good = { id: "view-a1", at: [1, 2, 3], yaw: 0.5, pitch: 0, fov: 62, w: 1344, h: 768 },
    answer = (r) => (globalThis.fetch = async (url) => (assert.equal(url, "/api/city/city_1/plates.json?v=2"), r));
  answer(Response.json([good, { ...good, id: "view-b2" }]));
  assert.deepEqual(
    (await plates()).map((p) => p.id),
    ["view-a1", "view-b2"],
  );
  answer(Response.json([{ id: "painting" }, good]));
  assert.deepEqual(await plates(), [good], "a plate that cannot hang does not stop the others");
  for (const r of [new Response("no", { status: 404 }), new Response("{"), Response.json({ list: [] })]) {
    answer(r);
    assert.deepEqual(await plates(), []);
  }
});

test("one page with a whole city inside shows its painted views too, and asks for nothing that it does not have", async () => {
  globalThis.location = { search: "", origin: "null" }; // this page has no address of a city
  const files = await import("./files.js?alone"),
    good = { id: "view-a1", at: [1, 2, 3], yaw: 0.5, pitch: 0, fov: 62, w: 1344, h: 768 },
    asked = [];
  globalThis.fetch = async (url) => (asked.push(url), Response.json([good]));
  window.FILES = { "plates.json": "data:the list" };
  assert.deepEqual([files.inApp, await files.plates(), asked], [false, [good], ["data:the list"]]);
  window.FILES = {};
  assert.deepEqual([await files.plates(), asked.length], [[], 1]);
  delete window.FILES;
});
