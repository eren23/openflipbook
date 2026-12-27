// The walk page and its frame.
import { act, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { CreatorError } from "@/lib/creator-error";

const viewCity = vi.hoisted(() => vi.fn());
vi.mock("@/lib/city-build", () => ({ viewCity }));
import WalkPage, { generateMetadata } from "@/app/walk/[id]/page";

const doc = { _id: "city_1", session_id: "world", node_id: "node1", name: "Crescent Bay", state: "ready" };
beforeEach(() => { viewCity.mockReset().mockResolvedValue(doc); });
// The test does not load the engine page into the frame.
const dom = (window as unknown as { happyDOM: { settings: object } }).happyDOM;
Object.assign(dom.settings, { disableIframePageLoading: true, handleDisabledFileLoadingAsSuccess: true });
const open = async (query: Record<string, string> = {}) => render(await WalkPage({ params: Promise.resolve({ id: "city_1" }), searchParams: Promise.resolve(query) }));
const src = () => screen.getByTitle("Crescent Bay").getAttribute("src");
const say = (data: unknown, extra: Partial<MessageEventInit> = {}) => act(async () => {
  const frame = screen.getByTitle("Crescent Bay") as HTMLIFrameElement;
  window.dispatchEvent(new MessageEvent("message", { data, origin: window.location.origin, source: frame.contentWindow, ...extra }));
});

it("shows the engine for a ready place, with a way back to the picture", async () => {
  await open();
  expect(src()).toBe("/city-engine/index.html?world=/api/city/city_1");
  expect(screen.getByRole("link", { name: "Back to the picture" }).getAttribute("href")).toBe("/play?continue=world&node=node1");
  expect((await generateMetadata({ params: Promise.resolve({ id: "city_1" }) })).title).toBe("Crescent Bay");
});

it("hands a point of the picture on to the engine", async () => {
  await open({ at: "0.42,0.5" });
  expect(src()).toBe("/city-engine/index.html?world=/api/city/city_1&at=0.42,0.5");
});

it.each(["0.4", "2,0.5", "0.1,0.2&world=//x"])("drops anything else (%s)", async at => {
  await open({ at });
  expect(src()).toBe("/city-engine/index.html?world=/api/city/city_1");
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
