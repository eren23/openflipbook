import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WalkablePlace } from "./WalkablePlace";

const steps = [{ id: "read", label: "Reading the picture" }, { id: "areas", label: "Finding water" }];
const place = (extra = {}) => ({ id: "city_1", state: "running", step: "areas", done: ["read"], spent_usd: "0.43", max_usd: "2.00", message: "", ...extra });
const view = (extra = {}) => ({ enabled: true, reason: null, steps, quote: { expected_usd: "1.10", max_usd: "2.00" }, place: null, ...extra });
let current: Record<string, unknown>;
const calls: { method: string; url: string; body?: unknown }[] = [];
let postStatus = 200;
beforeEach(() => {
  current = view(); calls.length = 0; postStatus = 200;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, url, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
    if (method === "POST" && postStatus !== 200) return new Response(JSON.stringify({ error: "The price changed." }), { status: postStatus });
    if (method === "POST") current = view({ place: place() });
    if (method === "DELETE") current = view({ place: place({ state: "stopped", message: "Stopped." }) });
    return new Response(JSON.stringify(current));
  }));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = async (onBuilt = vi.fn()) => { vi.useFakeTimers(); render(<WalkablePlace sessionId="world" nodeId="node1" onBuilt={onBuilt} />); await flush(); return onBuilt; };
const click = async (name: string) => { fireEvent.click(screen.getByRole("button", { name })); await flush(); };
const gets = () => calls.filter(c => c.method === "GET").length;

it("shows nothing when building is off", async () => {
  current = view({ enabled: false, quote: null });
  await show();
  expect(screen.queryByRole("button")).toBeNull();
});

it("asks before it builds, and Not now closes the panel", async () => {
  await show();
  await click("Walk in this place");
  expect(screen.getByText(/Builds this place in 3D from the picture/)).toBeTruthy();
  expect(screen.getByText(/About \$1\.10\. At most \$2\.00\./)).toBeTruthy();
  await click("Not now");
  expect(screen.queryByText(/At most/)).toBeNull();
  expect(calls.every(c => c.method === "GET")).toBe(true);
});

it("builds after a yes, shows the steps, and asks again every few seconds", async () => {
  await show();
  await click("Walk in this place");
  await click("Build it");
  expect(calls.find(c => c.method === "POST")!.body).toEqual({ node_id: "node1", max_usd: "2.00", confirmed: true });
  expect(screen.getByText("Reading the picture").closest("li")!.textContent).toContain("done");
  expect(screen.getByText("Finding water").closest("li")!.getAttribute("aria-current")).toBe("step");
  expect(screen.getByText(/Spent so far: \$0\.43/).closest("[aria-live]")).toBeTruthy();
  const before = gets();
  await wait(4_000);
  expect(gets()).toBe(before + 1);
});

it("shows that the first step runs, before the builder tells anything", async () => {
  current = view({ place: place({ step: "", done: [] }) });
  await show();
  expect(screen.getByText("Reading the picture").closest("li")!.getAttribute("aria-current")).toBe("step");
  expect(screen.getByText("Finding water").closest("li")!.getAttribute("aria-current")).toBeNull();
});

it("does not ask while the tab is hidden", async () => {
  current = view({ place: place() });
  const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await show();
  const before = gets();
  await wait(20_000);
  expect(gets()).toBe(before);
  state.mockReturnValue("visible");
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  await wait(4_000);
  expect(gets()).toBeGreaterThan(before);
});

it("stops, shows why, and goes on", async () => {
  current = view({ place: place() });
  await show();
  await click("Stop");
  expect(screen.getByText("Stopped.")).toBeTruthy();
  const before = gets();
  await wait(20_000);
  expect(gets()).toBe(before);
  await click("Go on");
  expect(calls.filter(c => c.method === "POST").at(-1)).toMatchObject({ method: "POST", body: { confirmed: true, max_usd: "2.00" } });
});

it("shows a refused request", async () => {
  postStatus = 409;
  await show();
  await click("Walk in this place");
  await click("Build it");
  expect(screen.getByRole("alert").textContent).toContain("The price changed.");
});

it("is one link when the place is ready, and tells Play about it", async () => {
  current = view({ enabled: false, quote: null, place: place({ state: "ready" }) });
  const onBuilt = await show();
  expect(screen.getByRole("link", { name: "Walk in this place" }).getAttribute("href")).toBe("/walk/city_1");
  expect(screen.queryByRole("button")).toBeNull();
  expect(onBuilt).toHaveBeenLastCalledWith({ nodeId: "node1", cityId: "city_1" });
});

it("offers a free new build of a place from an older builder", async () => {
  current = view({ place: place({ state: "ready", older: true, max_usd: "0.32", message: "Stopped." }) });
  await show();
  expect(screen.getByRole("link", { name: "Walk in this place" })).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Stopped."); // the new build before this one
  await click("Build again (free)");
  expect(calls.find(c => c.method === "POST")!.body).toEqual({ node_id: "node1", max_usd: "0.32", confirmed: true, again: true });
  expect(screen.getByText(/^Building\./)).toBeTruthy();
});

it("says that a place has a plan, and shows its map from above, before and after the build", async () => {
  const quote = { expected_usd: "0.16", max_usd: "0.32", planned: true };
  current = view({ quote });
  await show();
  await click("Walk in this place");
  expect(screen.getByText(/planned in meters before it was painted/)).toBeTruthy();
  const map = () => screen.getByRole("link", { name: "Map from above" }).getAttribute("href");
  expect(map()).toBe("/api/sessions/world/city/map?node=node1");
  await click("Build it");
  current = view({ quote, place: place({ state: "ready" }) });
  await wait(4_000);
  expect(screen.getByRole("link", { name: "Walk in this place" })).toBeTruthy();
  expect(map()).toBe("/api/sessions/world/city/map?node=node1");
});
