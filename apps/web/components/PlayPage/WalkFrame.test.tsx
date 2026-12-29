// The walk page and its frame.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CityPaint } from "@/lib/city-build-types";
import { CreatorError } from "@/lib/creator-error";

const { viewCity, owner, paintPrice } = vi.hoisted(() => ({ viewCity: vi.fn(), owner: vi.fn(), paintPrice: vi.fn() }));
vi.mock("@/lib/city-build", () => ({ viewCity }));
vi.mock("@/lib/city-views", () => ({ paintPrice, paintsOf: (place: { views?: CityPaint[] }) => place.views ?? [] }));
vi.mock("@/lib/session-owner", () => ({ verifyOwnerReadonly: owner }));
import WalkPage, { generateMetadata } from "@/app/walk/[id]/page";

const doc = { _id: "city_1", session_id: "world", node_id: "node1", name: "Crescent Bay", state: "ready", attempt: 2 };
beforeEach(() => {
  viewCity.mockReset().mockResolvedValue(doc);
  owner.mockReset().mockResolvedValue({ ok: true });
  paintPrice.mockReset().mockResolvedValue(null);
});
// The test does not load the engine page into the frame.
const dom = (window as unknown as { happyDOM: { settings: object } }).happyDOM;
Object.assign(dom.settings, { disableIframePageLoading: true, handleDisabledFileLoadingAsSuccess: true });
const open = async (query: Record<string, string> = {}) => render(await WalkPage({ params: Promise.resolve({ id: "city_1" }), searchParams: Promise.resolve(query) }));
const src = () => screen.getByTitle("Crescent Bay").getAttribute("src");
const say = (data: unknown, extra: Partial<MessageEventInit> = {}) => act(async () => {
  const frame = screen.getByTitle("Crescent Bay") as HTMLIFrameElement;
  window.dispatchEvent(new MessageEvent("message", { data, origin: window.location.origin, source: frame.contentWindow, ...extra }));
});

it("shows the engine for the last build of a ready place, with a way back to the picture", async () => {
  await open();
  expect(src()).toBe("/city-engine/index.html?world=/api/city/city_1&v=2");
  expect(screen.getByRole("link", { name: "Back to the picture" }).getAttribute("href")).toBe("/play?continue=world&node=node1");
  expect((await generateMetadata({ params: Promise.resolve({ id: "city_1" }) })).title).toBe("Crescent Bay");
});

it("hands a point of the picture on to the engine", async () => {
  await open({ at: "0.42,0.5" });
  expect(src()).toBe("/city-engine/index.html?world=/api/city/city_1&v=2&at=0.42,0.5");
});

it.each(["0.4", "2,0.5", "0.1,0.2&world=//x"])("drops anything else (%s)", async at => {
  await open({ at });
  expect(src()).toBe("/city-engine/index.html?world=/api/city/city_1&v=2");
});

it("listens only to its own engine", async () => {
  await open();
  await say({ type: "city", what: "failed", why: "Broken model" }, { origin: "https://other.example" });
  await say({ type: "city", what: "failed", why: "Broken model" }, { source: window });
  expect(screen.queryByText(/Broken model/)).toBeNull();
  await say({ type: "city", what: "ready" });
  expect(screen.queryByText("Opening the place...")).toBeNull();
  await say({ type: "city", what: "visit", name: "North Point Lighthouse" });
  expect(screen.getByRole("status").textContent).toBe("North Point Lighthouse");
  await say({ type: "city", what: "failed", why: "Broken model" });
  expect(screen.getByRole("alert").textContent).toContain("Broken model");
});

it("gives the keyboard to the open place", async () => {
  await open();
  const frame = screen.getByTitle("Crescent Bay");
  expect(document.activeElement).not.toBe(frame);
  await say({ type: "city", what: "ready" });
  expect(document.activeElement).toBe(frame);
});

it("leaves the keyboard with a person who is at the link", async () => {
  await open();
  const link = screen.getByRole("link", { name: "Back to the picture" });
  link.focus();
  await say({ type: "city", what: "ready" });
  expect(document.activeElement).toBe(link);
});

it.each([
  [null, "This place was not found."],
  [{ ...doc, state: "running" }, "This place is not ready yet."],
])("says plainly when there is no place to walk in (%#)", async (found, message) => {
  viewCity.mockResolvedValue(found);
  await open();
  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByTitle("Crescent Bay")).toBeNull();
});

it("says when the place belongs to someone else", async () => {
  viewCity.mockRejectedValue(new CreatorError("This world is not owned by this browser", 403));
  await open();
  expect(screen.getByText("This place was not found.")).toBeTruthy();
});

// --- Paint this view ---

const plate = { id: "view-1", at: [1, 2, 3], yaw: 0, pitch: 0, fov: 60, w: 1344, h: 768 };
const paint = (extra: Partial<CityPaint> = {}): CityPaint => ({ id: "view-1", state: "painted", message: "", again: false, off: false, plate, ...extra });
const seen = { ...plate, id: undefined, shows: [], full: "f", bare: "b", depth: "d" };
const VIEWS = "/api/sessions/world/city/views?node=node1";
const price = { expected_usd: "0.08", max_usd: "0.20", planned: false };
const BUTTON = "Paint this view · about $0.08", OFF = "Take the last paint off";
/** What the app sent to the 3D page. */
let told: { what: string; id?: string; plate?: object }[];
/** What the route answers: a list of views, an error text, or nothing at all. */
let answer: CityPaint[] | string | null;
const asked: { method: string; url: string; body?: { max_usd: string; view: { id: string } } }[] = [];

const tick = (ms = 100) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const frame = () => screen.getByTitle("Crescent Bay") as HTMLIFrameElement;
const press = async (name: string) => { fireEvent.click(screen.getByRole("button", { name })); await tick(); };
const line = () => document.querySelector("[aria-live=polite]")!.textContent;
async function walk(views?: CityPaint[]) {
  vi.useFakeTimers();
  paintPrice.mockResolvedValue(price);
  viewCity.mockResolvedValue({ ...doc, views });
  told = []; asked.length = 0; answer = null;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    asked.push({ method: init.method ?? "GET", url, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
    if (answer === null) throw new TypeError("fetch failed");
    return new Response(JSON.stringify(typeof answer === "string" ? { error: answer } : { views: answer }), { status: typeof answer === "string" ? 409 : 200 });
  }));
  await open();
  // The frame loads no page here. This is the window of the 3D page.
  Object.defineProperty(frame(), "contentWindow", { value: { postMessage: (message: never) => told.push(message) } });
}
const ready = () => say({ type: "city", what: "ready" });
/** Press the button, and the 3D page shows what it sees. The result is the id of the view. */
async function take() {
  await press(BUTTON);
  const { id } = told.at(-1)!;
  await say({ type: "city", what: "view", id, view: seen });
  return id!;
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it.each([
  ["a stranger, and asks nobody for a price", false, price, 0],
  ["the owner when nobody can paint", true, null, 1],
])("has no button for %s", async (_, ok, offer, calls) => {
  owner.mockResolvedValue({ ok }); paintPrice.mockResolvedValue(offer);
  await open();
  expect(screen.getByRole("link", { name: "Back to the picture" })).toBeTruthy();
  expect([screen.queryByRole("button"), paintPrice.mock.calls.length]).toEqual([null, calls]);
  expect(owner).toHaveBeenCalledWith("world");
});

it("shows the price on the button, and waits until the place is open", async () => {
  await walk();
  const button = screen.getByRole<HTMLButtonElement>("button", { name: BUTTON });
  expect([button.title, button.disabled]).toEqual(["At most $0.20, if it needs a second try.", true]);
  await ready();
  expect(button.disabled).toBe(false);
  expect(screen.queryByRole("button", { name: OFF })).toBeNull();
});

it("takes the view, sends it with the shown price, and hangs the paint on the walls", async () => {
  await walk(); await ready();
  fireEvent.click(screen.getByRole("button", { name: BUTTON }));
  // The 3D page draws in the same thread. So the person must read this first.
  expect([line(), told]).toEqual(["Looking...", []]);
  expect(document.activeElement).toBe(frame());
  await tick();
  const { id } = told[0]!;
  expect(told).toEqual([{ type: "app", what: "take", id }]);
  expect(id).toMatch(/^view-[a-z0-9]{1,35}$/);
  answer = [paint({ id: id!, state: "painting", plate: null })];
  await say({ type: "city", what: "view", id, view: seen });
  expect(asked).toEqual([{ method: "POST", url: VIEWS, body: { max_usd: "0.20", view: { ...seen, id } } }]);
  expect(line()).toBe("Painting. You can go on walking.");
  expect(screen.queryByRole("button")).toBeNull();
  answer = [paint({ id: id!, plate: { ...plate, id: id! } })];
  await tick(4000);
  expect(asked.at(-1)).toEqual({ method: "GET", url: VIEWS });
  expect(told.at(-1)).toEqual({ type: "app", what: "hang", plate: { ...plate, id } });
  expect(line()).toBe("Painting. You can go on walking.");
  await say({ type: "city", what: "hung", id });
  expect(line()).toBe("Painted. It stays on the walls.");
  expect(screen.getByRole("button", { name: BUTTON })).toBeTruthy();
  await tick(20_000);
  expect([asked.length, told.length]).toEqual([2, 2]);
});

it("says why the 3D page cannot take the view, and orders nothing", async () => {
  await walk(); await ready();
  await press(BUTTON);
  await say({ type: "city", what: "cannot", id: "view-other", why: "Not my view." });
  expect(line()).toBe("Looking...");
  await say({ type: "city", what: "cannot", id: told[0]!.id, why: "Go into the street first." });
  expect([line(), asked]).toEqual(["Go into the street first.", []]);
  await press(BUTTON);
  expect(told[1]!.id).not.toBe(told[0]!.id);
});

it("shows why a picture was refused. The next press is a new view", async () => {
  await walk(); await ready();
  answer = [];
  vi.mocked(fetch).mockImplementationOnce(async () => new Response(JSON.stringify({ views: [paint({ id: told[0]!.id!, state: "refused", plate: null, message: "The painter changed the building. Nothing was saved." })] })));
  const first = await take();
  expect(line()).toBe("The painter changed the building. Nothing was saved.");
  await press(BUTTON);
  expect(told.map(t => t.what)).toEqual(["take", "take"]);
  expect(told[1]!.id).not.toBe(first);
});

it("asks for the same view again when the builder says so, also after a reload", async () => {
  await walk([paint(), paint({ id: "view-2", state: "failed", plate: null, again: true, message: "The painter needs more time. Ask for the same view again." })]);
  await ready();
  expect(line()).toBe("The painter needs more time. Ask for the same view again.");
  answer = [paint(), paint({ id: "view-2", plate: { ...plate, id: "view-2" } })];
  expect(await take()).toBe("view-2");
  expect(told.at(-1)).toMatchObject({ what: "hang", plate: { id: "view-2" } });
});

it("shows the refusal of the app", async () => {
  await walk(); await ready();
  answer = "The price changed. Open this page again to see it.";
  await take();
  expect(line()).toBe("The price changed. Open this page again to see it.");
  expect(screen.getByRole("button", { name: BUTTON })).toBeTruthy();
});

it("a lost answer is no failure: it asks until it knows more", async () => {
  await walk(); await ready();
  const id = await take();
  expect(line()).toBe("Painting. You can go on walking.");
  await tick(4000);
  expect(line()).toBe("Painting. You can go on walking.");
  answer = [paint({ id, plate: { ...plate, id } })];
  await tick(4000);
  expect(told.at(-1)).toMatchObject({ what: "hang", plate: { id } });
});

it("says when the order never arrived", async () => {
  await walk(); await ready();
  await take();
  answer = [];
  await tick(4000);
  expect(line()).toBe("The order did not arrive. Try again.");
});

it("goes on after a reload during the painting, and hangs the paint when the place is open", async () => {
  await walk([paint({ state: "painting", plate: null })]);
  expect(line()).toBe("Painting. You can go on walking.");
  answer = [paint()];
  await tick(4000);
  expect(told).toEqual([]);
  await ready();
  expect(told).toEqual([{ type: "app", what: "hang", plate }]);
  await say({ type: "city", what: "hung", id: "view-1" });
  expect(line()).toBe("Painted. It stays on the walls.");
});

it("takes the last paint off and opens the 3D page again", async () => {
  await walk([paint(), paint({ id: "view-2" }), paint({ id: "view-3", off: true }), paint({ id: "view-4", state: "refused", plate: null })]);
  await ready();
  expect(line()).toBe("");
  const before = frame();
  answer = [paint(), paint({ id: "view-2", off: true })];
  await press(OFF);
  expect(asked).toEqual([{ method: "DELETE", url: `${VIEWS}&view=view-2` }]);
  expect(frame()).not.toBe(before);
  expect(screen.getByRole("status").textContent).toBe("Opening the place...");
  await ready();
  expect(document.activeElement).toBe(frame());
  answer = [paint({ off: true })];
  await press(OFF);
  expect(asked.at(-1)!.url).toBe(`${VIEWS}&view=view-1`);
  expect(screen.queryByRole("button", { name: OFF })).toBeNull();
});

it("says when the paint could not be taken off", async () => {
  await walk([paint()]); await ready();
  const before = frame();
  answer = "This session belongs to another browser";
  await press(OFF);
  expect([line(), frame()]).toEqual(["This session belongs to another browser", before]);
  answer = null;
  await press(OFF);
  expect(line()).toBe("The app did not answer. Try again.");
});
