import assert from "node:assert/strict";
import { test } from "node:test";

// files.js reads the address of the page when it loads.
globalThis.location = { search: "?world=/api/city/city_1/", origin: "http://localhost:3000" };
globalThis.window = {};
const { address, folder, inApp } = await import("./files.js");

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
