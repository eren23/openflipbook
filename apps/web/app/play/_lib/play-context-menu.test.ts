import { afterEach, expect, it, vi } from "vitest";
import { buildPlayContextMenuItems, type BuildPlayContextMenuArgs } from "./play-context-menu";

const hit = { entity: { id: "ent_1", name: "Lighthouse" }, bbox: { x_pct: 0.2, y_pct: 0.1, w_pct: 0.2, h_pct: 0.4 } };
const items = (built: unknown, menu: object = { hit, clickPct: null }) => buildPlayContextMenuItems({
  contextMenu: { xPx: 0, yPx: 0, ...menu }, phase: "ready", page: { nodeId: "node1", sessionId: "world" },
  hasGeoEntities: false, overrideEnabled: false, close: () => {}, built,
} as unknown as BuildPlayContextMenuArgs);
const built = { nodeId: "node1", cityId: "city_1" };
afterEach(() => { vi.unstubAllGlobals(); });

it.each([
  ["a known place", { hit, clickPct: { x_pct: 0.21, y_pct: 0.11 } }, "0.3,0.3"],
  ["any other point of the picture", { hit: null, clickPct: { x_pct: 0.123456, y_pct: 0 } }, "0.1235,0"],
])("flies to %s", (_, menu, at) => {
  const assign = vi.fn();
  vi.stubGlobal("window", { location: { assign } });
  items(built, menu).find(i => i.label === "Fly there")!.onClick();
  expect(assign).toHaveBeenCalledWith(`/walk/city_1?at=${at}`);
});

it.each([null, { ...built, nodeId: "node2" }])("offers nothing new without a built place (%#)", other => {
  expect(items(other).map(i => i.label)).not.toContain("Fly there");
});
