import { expect, it } from "vitest";
import { exploreUrl, playNodeUrl } from "./play-url";

it("retains the exact session and node in an explorer URL", () => {
  const url = new URL(playNodeUrl("world & one", "node/two"), "https://example.test");
  expect(url.pathname).toBe("/play");
  expect(url.searchParams.get("continue")).toBe("world & one");
  expect(url.searchParams.get("node")).toBe("node/two");
});

it("opens the map explorer on its own page, with or without a saved view", () => {
  expect(exploreUrl("world & one", "node/two")).toBe("/explore/world%20%26%20one?node=node%2Ftwo");
  expect(exploreUrl("world")).toBe("/explore/world");
  expect(exploreUrl("world", null)).toBe("/explore/world");
});
