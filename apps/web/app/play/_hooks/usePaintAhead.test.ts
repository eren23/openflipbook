import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Page } from "@/lib/session-pages";
import type { ClientGenerateBody } from "@/app/play/_lib/play-helpers";

// "Plan ahead": while somebody reads a page, the pages of all its words are written with one order. "Paint ahead" also paints the first two.

const sent = vi.hoisted(() => [] as { prefetched_subject?: string; plan_words?: string[]; plan?: object }[]);
vi.mock("../_lib/generate-stream", async (original) => ({
  ...(await original<object>()),
  fetchGenerateStream: async (body: (typeof sent)[number]) => {
    sent.push(body);
    const events = (body.plan_words ?? []).filter((word) => word !== "Valve").map((word) => ({ type: "planned", word, plan: { page_title: `About ${word}` } }));
    return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("")).body;
  },
}));

import { usePaintAhead } from "./usePaintAhead";

const page = { nodeId: "one", parentId: null, sessionId: "s", query: "q", title: "Steam", imageDataUrl: "a.jpg", lesson: { text: "t", labels: ["Boiler", "Piston", "Valve", "Crank"], style: "Ink" } } as Page;
const there = { nodeId: "two", parentId: "one", lesson: { text: "t", labels: [], style: "", word: "Crank" } } as unknown as Page;
const read = (switches: { on: boolean; plans: boolean }) =>
  renderHook((now: { on: boolean; plans: boolean }) => usePaintAhead({
    ...now, page, pages: [page, there],
    order: (from, word) => ({ query: from.query, mode: "tap", current_node_id: from.nodeId, prefetched_subject: word }) as ClientGenerateBody,
    onPage: vi.fn(), onSpend: vi.fn(), onSpots: vi.fn(), onLimit: vi.fn(),
  }), { initialProps: switches });
const reading = () => act(() => vi.advanceTimersByTimeAsync(3100));

beforeEach(() => { sent.length = 0; vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(async () => new Response("{}"))); });
afterEach(() => { vi.useRealTimers(); });

it("writes the pages of all missing words with one order, and a tap gets the plan of its word", async () => {
  const { result, rerender } = read({ on: false, plans: true });
  expect(sent).toEqual([]);
  await reading();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ mode: "tap", current_node_id: "one", plan_words: ["Boiler", "Piston", "Valve"] });
  expect(sent[0]).not.toHaveProperty("prefetched_subject");
  expect(result.current.planned("one", "Piston")).toEqual({ plan: { page_title: "About Piston" } });
  expect(result.current.planned("one", "Valve")).toEqual({}); // that one failed: the tap writes it
  expect(result.current.planned("two", "Piston")).toEqual({});

  // "Paint ahead" goes on later: the two first pages are painted from their plans, and nothing is written twice.
  rerender({ on: true, plans: true });
  await reading();
  expect(sent.slice(1).map((body) => [body.prefetched_subject, body.plan])).toEqual([["Boiler", { page_title: "About Boiler" }], ["Piston", { page_title: "About Piston" }]]);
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
