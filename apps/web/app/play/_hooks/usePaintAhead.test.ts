import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Page } from "@/lib/session-pages";
import type { ClientGenerateBody } from "@/app/play/_lib/play-helpers";

// "Plan ahead": the pages of the first two words are written, with the page itself or while somebody reads a saved page.
// "Paint ahead" also paints them.

const sent = vi.hoisted(() => [] as { prefetched_subject?: string; plan_words?: string[]; plan?: object }[]);
/** The painter does not answer until this is done. */
const painter = vi.hoisted(() => ({ answers: Promise.resolve(), page: null as object | null }));
vi.mock("../_lib/generate-stream", async (original) => ({
  ...(await original<object>()),
  fetchGenerateStream: async (body: (typeof sent)[number]) => {
    sent.push(body);
    if (!body.plan_words) await painter.answers;
    const events = (body.plan_words ?? []).filter((word) => word !== "Valve").map((word): object => ({ type: "planned", word, plan: { page_title: `About ${word}` }, session_spend_estimate: 0.09 }));
    if (!body.plan_words && painter.page) events.push(painter.page);
    return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("")).body;
  },
}));

vi.mock("@/app/play/_lib/play-helpers", async (original) => ({ ...(await original<object>()), persistNode: async () => ({ id: "painted", image_url: "" }) }));

import { usePaintAhead } from "./usePaintAhead";
import { usePlans } from "./usePlans";

const page = { nodeId: "one", parentId: null, sessionId: "s", query: "q", title: "Steam", imageDataUrl: "a.jpg", lesson: { text: "t", labels: ["Boiler", "Valve", "Piston", "Whistle", "Crank"], style: "Ink" } } as Page;
const there = { nodeId: "two", parentId: "one", lesson: { text: "t", labels: [], style: "", word: "Crank" } } as unknown as Page;
const spent = vi.fn();
const spotted = vi.fn();
const read = (switches: { on: boolean; plans: boolean }, open: Page = page) =>
  renderHook((now: { on: boolean; plans: boolean }) => {
    const plans = usePlans(now.plans);
    const ahead = usePaintAhead({
      on: now.on, plans, page: open, pages: [open, there],
      order: (from, word) => ({ query: from.query, mode: "tap", current_node_id: from.nodeId, prefetched_subject: word }) as ClientGenerateBody,
      onPage: vi.fn(), onSpend: spent, onSpots: spotted, onLimit: vi.fn(),
    });
    return { plans, ahead };
  }, { initialProps: switches });
const reading = () => act(() => vi.advanceTimersByTimeAsync(3100));

beforeEach(() => { sent.length = 0; spotted.mockClear(); Object.assign(painter, { answers: Promise.resolve(), page: null }); vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(async () => new Response("{}"))); });
afterEach(() => { vi.useRealTimers(); });

it("writes the missing pages of the first two words with one order, and a tap gets the plan of its word", async () => {
  const { result, rerender } = read({ on: false, plans: true });
  expect(sent).toEqual([]);
  await reading();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ mode: "tap", current_node_id: "one", plan_words: ["Boiler", "Valve"] });
  expect(sent[0]).not.toHaveProperty("prefetched_subject");
  expect(result.current.plans.of("one", "Boiler")).toEqual({ plan: { page_title: "About Boiler" } });
  expect(result.current.plans.of("one", "Valve")).toEqual({}); // that one failed: the tap writes it
  expect(result.current.plans.of("two", "Boiler")).toEqual({});
  expect(["Boiler", "Valve"].map((word) => result.current.ahead.isMade("one", word))).toEqual([true, false]);
  expect(spent).toHaveBeenLastCalledWith(0.09);

  // "Paint ahead" goes on later: a page that is written already is painted as it is.
  rerender({ on: true, plans: true });
  await reading();
  expect(sent.slice(1).map((body) => [body.prefetched_subject, body.plan])).toEqual([["Boiler", { page_title: "About Boiler" }], ["Valve", undefined]]);
});

it("writes nothing again when the next pages came with the page", async () => {
  const { result } = read({ on: false, plans: true });
  result.current.plans.start("one", ["Boiler", "Valve"]);
  await reading();
  expect(sent).toEqual([]);
});

it("does nothing when both switches are off", async () => {
  read({ on: false, plans: false });
  await reading();
  expect(sent).toEqual([]);
});

it("writes no page that the painter gets anyway", async () => {
  read({ on: true, plans: true });
  await reading();
  expect(sent.map((body) => body.prefetched_subject ?? body.plan_words)).toEqual(["Boiler", "Valve"]);
});

it("says which pages are painted now", async () => {
  let done = () => {};
  painter.answers = new Promise((resolve) => { done = resolve; });
  const { result } = read({ on: true, plans: false });
  const now = () => ["Boiler", "Valve", "Piston"].filter((word) => result.current.ahead.isPainting("one", word));
  expect(now()).toEqual([]);
  await reading();
  expect(now()).toEqual(["Boiler", "Valve"]);
  await act(async () => { done(); await vi.advanceTimersByTimeAsync(10); });
  expect(now()).toEqual([]);
});

const spots = [{ label: "Boiler", word: [0, 0, 0.1, 0.1], thing: [0.2, 0.2, 0.4, 0.4], point: [0.3, 0.3] }];
const described = { ...page, lesson: { ...page.lesson, scene: "A boiler." } } as Page;
const looks = () => vi.mocked(fetch).mock.calls.map(([address]) => address);

it("asks at once where the things of a new page are, one time, and with both switches off", async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ spots }));
  const { rerender } = read({ on: false, plans: false }, described);
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(looks()).toEqual(["/api/nodes/one/spots"]);
  expect(spotted).toHaveBeenCalledWith("one", spots);
  rerender({ on: false, plans: true });
  await reading();
  expect(looks()).toHaveLength(1);
});

it("does not ask when the names are known, nor on an older picture that has them on it", async () => {
  read({ on: false, plans: false }, { ...described, lesson: { ...described.lesson!, spots: [] } });
  read({ on: false, plans: false });
  await reading();
  expect(looks()).toEqual([]);
});

it("finds the names of a page that is painted ahead before the reader opens it", async () => {
  painter.page = { type: "final", image_data_url: "data:image/jpeg;base64,YQ==", page_title: "Boiler", image_model: "m", prompt_author_model: "p", session_id: "s", lesson: { ...described.lesson, labels: ["Fire"] } };
  read({ on: true, plans: false });
  await reading();
  expect(looks()).toEqual(["/api/nodes/painted/spots"]);
});
