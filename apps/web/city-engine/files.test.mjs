import assert from "node:assert/strict";
import { test } from "node:test";

// files.js reads the address of the page when it loads.
globalThis.location = { search: "?world=/api/city/city_1/", origin: "http://localhost:3000" };
globalThis.window = {};
const { address, folder, inApp, moved } = await import("./files.js");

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
  assert.equal(address("city.json"), "/api/city/city_1/city.json");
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
