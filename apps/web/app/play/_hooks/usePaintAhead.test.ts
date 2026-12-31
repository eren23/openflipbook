import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Page } from "@/lib/session-pages";
import type { ClientGenerateBody } from "@/app/play/_lib/play-helpers";

// "Plan ahead": the pages of the first three words are written, with the page itself or while somebody reads a saved page.
// "Paint ahead" also paints the first two.

const sent = vi.hoisted(() => [] as { prefetched_subject?: string; plan_words?: string[]; plan?: object }[]);
/** The painter does not answer until this is done. */
const painter = vi.hoisted(() => ({ answers: Promise.resolve() }));
vi.mock("../_lib/generate-stream", async (original) => ({
  ...(await original<object>()),
  fetchGenerateStream: async (body: (typeof sent)[number]) => {
    sent.push(body);
    if (!body.plan_words) await painter.answers;
    const events = (body.plan_words ?? []).filter((word) => word !== "Valve").map((word) => ({ type: "planned", word, plan: { page_title: `About ${word}` }, session_spend_estimate: 0.09 }));
    return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("")).body;
  },
}));

import { usePaintAhead } from "./usePaintAhead";
import { usePlans } from "./usePlans";

const page = { nodeId: "one", parentId: null, sessionId: "s", query: "q", title: "Steam", imageDataUrl: "a.jpg", lesson: { text: "t", labels: ["Boiler", "Piston", "Valve", "Whistle", "Crank"], style: "Ink" } } as Page;
const there = { nodeId: "two", parentId: "one", lesson: { text: "t", labels: [], style: "", word: "Crank" } } as unknown as Page;
const spent = vi.fn();
const read = (switches: { on: boolean; plans: boolean }) =>
  renderHook((now: { on: boolean; plans: boolean }) => {
    const plans = usePlans(now.plans);
    const ahead = usePaintAhead({
      on: now.on, plans, page, pages: [page, there],
      order: (from, word) => ({ query: from.query, mode: "tap", current_node_id: from.nodeId, prefetched_subject: word }) as ClientGenerateBody,
      onPage: vi.fn(), onSpend: spent, onSpots: vi.fn(), onLimit: vi.fn(),
    });
    return { plans, ahead };
  }, { initialProps: switches });
const reading = () => act(() => vi.advanceTimersByTimeAsync(3100));

beforeEach(() => { sent.length = 0; vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(async () => new Response("{}"))); });
afterEach(() => { vi.useRealTimers(); });

it("writes the missing pages of the first three words with one order, and a tap gets the plan of its word", async () => {
  const { result, rerender } = read({ on: false, plans: true });
  expect(sent).toEqual([]);
  await reading();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ mode: "tap", current_node_id: "one", plan_words: ["Boiler", "Piston", "Valve"] });
  expect(sent[0]).not.toHaveProperty("prefetched_subject");
  expect(result.current.plans.of("one", "Piston")).toEqual({ plan: { page_title: "About Piston" } });
  expect(result.current.plans.of("one", "Valve")).toEqual({}); // that one failed: the tap writes it
  expect(result.current.plans.of("two", "Piston")).toEqual({});
  expect(["Piston", "Valve"].map((word) => result.current.ahead.isMade("one", word))).toEqual([true, false]);
  expect(spent).toHaveBeenLastCalledWith(0.09);

  // "Paint ahead" goes on later: the two first pages are painted from their plans, and nothing is written twice.
  rerender({ on: true, plans: true });
  await reading();
  expect(sent.slice(1).map((body) => [body.prefetched_subject, body.plan])).toEqual([["Boiler", { page_title: "About Boiler" }], ["Piston", { page_title: "About Piston" }]]);
});

it("writes nothing again when the next pages came with the page", async () => {
  const { result } = read({ on: false, plans: true });
  result.current.plans.start("one", ["Boiler", "Piston", "Valve"]);
  await reading();
  expect(sent).toEqual([]);
});

it("does nothing when both switches are off", async () => {
  read({ on: false, plans: false });
  await reading();
  expect(sent).toEqual([]);
});

it("writes only the pages that nobody paints", async () => {
  read({ on: true, plans: true });
  await reading();
  expect(sent.map((body) => body.prefetched_subject ?? body.plan_words)).toEqual(["Boiler", "Piston", ["Valve"]]);
});

it("says which pages are painted now", async () => {
  let done = () => {};
  painter.answers = new Promise((resolve) => { done = resolve; });
  const { result } = read({ on: true, plans: false });
  const now = () => ["Boiler", "Piston", "Valve"].filter((word) => result.current.ahead.isPainting("one", word));
  expect(now()).toEqual([]);
  await reading();
  expect(now()).toEqual(["Boiler", "Piston"]);
  await act(async () => { done(); await vi.advanceTimersByTimeAsync(10); });
  expect(now()).toEqual([]);
});
