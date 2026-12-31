import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { GenerateFinalEvent, SpotBox } from "@openflipbook/config";
import type { Page } from "@/lib/session-pages";
import type { ClientGenerateBody } from "@/app/play/_lib/play-helpers";

// A page that explains: its words come before the picture, it shows before it is saved, and nobody looks for places in it.

const world = vi.hoisted(() => ({
  frames: [] as object[],
  /** A stream that stays open: the events come from `frames` and then from `more`. */
  more: null as ReadableStreamDefaultController<Uint8Array> | null,
  open: false,
  signals: [] as AbortSignal[],
  sent: [] as Record<string, unknown>[],
  save: (() => Promise.resolve({ id: "new", image_key: "k" })) as (body: Record<string, unknown>) => Promise<object | null>,
  extract: 0,
}));
vi.mock("@/lib/spatial-mode", async (original) => ({ ...(await original<object>()), SPATIAL_TRANSITIONS_ENABLED: true }));
vi.mock("../_lib/generate-stream", async (original) => ({
  ...(await original<object>()),
  fetchGenerateStream: async (body: Record<string, unknown>, _trace: string, signal: AbortSignal) => {
    world.sent.push(body);
    world.signals.push(signal);
    if (world.open) {
      return new ReadableStream<Uint8Array>({ start(to) { world.more = to; for (const f of world.frames) to.enqueue(line(f)); } });
    }
    return new Response(world.frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("")).body;
  },
}));
vi.mock("@/app/play/_lib/play-helpers", async (original) => ({
  ...(await original<object>()),
  persistNode: (body: Record<string, unknown>) => world.save(body),
  triggerExtraction: async () => { world.extract++; return null; },
}));

import { usePlayGenerate, type Made, type PendingSheet, type UsePlayGenerateOptions } from "./usePlayGenerate";
import { usePlans } from "./usePlans";

const lesson = { text: "Hot steam pushes a metal disk.", labels: ["Cylinder"], style: "Ink" };
const old: Page = {
  nodeId: "old", parentId: null, sessionId: "s", query: "How does a steam engine work?", title: "Steam Engines", imageDataUrl: "old.jpg",
  lesson: { text: "Fire turns water into steam.", labels: ["Piston"], style: "Ink" },
};
const tap = { query: old.query, session_id: "s", mode: "tap", current_node_id: "old", prefetched_subject: "Piston" } as ClientGenerateBody;
const words = [
  { type: "status", stage: "planning" },
  { type: "status", stage: "planning", page_title: "Inside the Piston", lesson },
  { type: "status", stage: "generating_image", page_title: "Inside the Piston", lesson },
];
const final = { type: "final", image_data_url: "data:image/jpeg;base64,cGFpbnQ=", page_title: "Inside the Piston", image_model: "m", prompt_author_model: "p", session_id: "s", lesson };

const line = (event: object) => new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
const soon = () => act(() => new Promise<void>((done) => { setTimeout(done, 20); }));

/** One reader with one page on the screen. Everything that was shown is in `log`, in its order. */
function reader(page: Page | null, plansAhead = false) {
  const log: string[] = [], ref = { current: page }, near: PendingSheet["near"][] = [];
  let history = { items: page ? [page] : [], trail: page?.nodeId ? [page.nodeId] : [], trailIdx: 0 };
  const nothing = vi.fn();
  const next = <T,>(value: T | ((prev: T) => T), prev: T) => (typeof value === "function" ? (value as (prev: T) => T)(prev) : value);
  const options = {
    abortRef: { current: null }, lastGenerateRef: { current: null }, erroredWhileHiddenRef: { current: false }, pageRef: ref,
    bindTrace: nothing, spatialCancel: nothing, setFailedCandidate: nothing, setEditVerdictChip: nothing, setStatusMsg: nothing,
    setProgressiveDraft: nothing, setSessionSpend: (sum: number) => log.push(`spent ${sum}`), setMorphFx: nothing, setLocalizeStatus: nothing,
    spatialNavigate: async (_from: unknown, _to: unknown, commit: () => void) => { commit(); return true; },
    setPhase: (phase: string) => log.push(phase),
    setError: (error: string | null) => { if (error) log.push(`error: ${error}`); },
    setHistory: (value: never) => { history = next(value, history as never); log.push(`history: ${history.trail.join(" ")}`); },
    setPage: (value: Page | null | ((prev: Page | null) => Page | null)) => { ref.current = next(value, ref.current); log.push(`page: ${ref.current?.title} ${ref.current?.nodeId}`); },
    setPending: (value: PendingSheet | null) => {
      log.push(value ? `sheet: ${value.title} ${value.lesson ? "with words" : "empty"}` : "sheet gone");
      if (value) near.push(value.near);
    },
  } as unknown as UsePlayGenerateOptions;
  const { result } = renderHook(() => { const plans = usePlans(plansAhead); return { plans, ...usePlayGenerate({ ...options, plans }) }; });
  const stop = () => (options.abortRef.current as AbortController | null)?.abort();
  const ask = (body: ClientGenerateBody, made?: Made) => act(() => result.current.generate(body, made));
  /** Send the order and do not wait for its end. */
  const go = (body: ClientGenerateBody) => act(() => { void result.current.generate(body); });
  return { log, ref, near, stop, history: () => history, ask, go, plans: () => result.current.plans };
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  Object.assign(world, { frames: [...words, final], more: null, open: false, signals: [], sent: [], extract: 0, save: async () => ({ id: "new", image_key: "k" }) });
});

it("turns to an empty sheet at once, then come the words, then the picture, and then it is saved", async () => {
  const saved = vi.fn((_body: Record<string, unknown>) => new Promise<object>((done) => { setTimeout(() => done({ id: "new", image_key: "k" }), 5); }));
  world.save = saved;
  const r = reader(old);
  await r.ask(tap);
  await act(() => new Promise<void>((done) => { setTimeout(done, 20); }));
  expect(r.log.filter((x) => !x.startsWith("generating"))).toEqual([
    "sheet: Piston empty",
    "sheet: Inside the Piston with words",
    "page: Inside the Piston null",
    "sheet gone",
    "ready",
    "page: Inside the Piston new",
    "history: old new",
  ]);
  expect(r.ref.current).toMatchObject({ lesson, parentId: "old", nodeId: "new" });
  expect(saved.mock.calls[0]![0]).toMatchObject({ lesson, parent_id: "old" });
  expect(world.extract).toBe(0);
});

const plan = { page_title: "Inside the Piston", text: lesson.text, labels: lesson.labels, style: lesson.style, scene: "A piston, cut open." };

it("shows the words of a page that is written already from the first moment", async () => {
  const r = reader(old);
  await r.ask({ ...tap, plan });
  expect(r.log.filter((entry) => entry.startsWith("sheet"))).toEqual(["sheet: Inside the Piston with words", "sheet gone"]);
});

it("brings the page of a typed question and of a tap up to its title, one time each", async () => {
  const sheet = document.body.appendChild(document.createElement("article"));
  sheet.className = "book-sheet";
  sheet.scrollIntoView = vi.fn();
  const low = vi.spyOn(sheet, "getBoundingClientRect").mockReturnValue({ top: innerHeight / 2 } as DOMRect);
  const r = reader(null);
  await r.ask({ query: "How does a steam engine work?", session_id: "s", mode: "query" } as ClientGenerateBody);
  expect(sheet.scrollIntoView).toHaveBeenCalledTimes(1);
  await r.ask(tap);
  expect(sheet.scrollIntoView).toHaveBeenCalledTimes(2);
  low.mockRestore();
  sheet.remove();
});

it("opens the next page of the book for the next question too, as a tap does", async () => {
  const turns: (string | undefined)[] = [];
  const done = Promise.resolve();
  Object.assign(document, { startViewTransition: (show: () => void) => {
    turns.push(document.documentElement.dataset.turn);
    show();
    return { ready: done, finished: done, updateCallbackDone: done };
  } });
  const question = { query: "How is money made?", session_id: "s", mode: "query" } as ClientGenerateBody;
  await reader(null).ask(question);
  expect(turns).toEqual(["ink", "ink"]); // the words and the picture, on a blank sheet
  turns.length = 0;
  await reader(old).ask(question);
  expect(turns).toEqual(["next", "ink"]);
  turns.length = 0;
  await reader(old).ask(tap);
  expect(turns).toEqual(["next", "ink", "ink"]);
  delete (document as { startViewTransition?: unknown }).startViewTransition;
});

it("is ready when its picture is there, and the next pages come after it", async () => {
  const described = { ...final, lesson: { ...lesson, labels: ["Cylinder", "Rod", "Ring", "Seal"], scene: plan.scene } };
  Object.assign(world, { open: true, frames: [...words, described] });
  const r = reader(old, true);
  r.go(tap);
  await soon();
  expect(world.sent[0]).toMatchObject({ prefetched_subject: "Piston", plan_next: 2 });
  expect(r.log).toContain("ready");
  expect(["Cylinder", "Rod", "Ring"].map((word) => r.plans().isKnown("new", word))).toEqual([true, true, false]);
  expect(r.plans().of("new", "Cylinder")).toEqual({});

  // The reader goes on. The plans of the page before still arrive, and they stay with that page.
  const first = world.more!;
  r.go({ ...tap, current_node_id: "new", prefetched_subject: "Seal" });
  await soon();
  expect(world.signals[0]!.aborted).toBe(false);
  first.enqueue(line({ type: "planned", word: "Cylinder", plan, session_spend_estimate: 0.09 }));
  await soon();
  expect(r.plans().of("new", "Cylinder")).toEqual({ plan });
  expect(r.log).toContain("spent 0.09");
  first.close();
  await soon();
  expect(r.log.some((entry) => entry.startsWith("error"))).toBe(false);
});

it("asks for no next pages when nobody wants them", async () => {
  await reader(old).ask(tap);
  expect(world.sent[0]).not.toHaveProperty("plan_next");
});

it("comes closer to the thing that was tapped while its picture is painted", async () => {
  const thing: SpotBox = [0.2, 0.4, 0.4, 0.8];
  const word = reader({ ...old, lesson: { ...old.lesson!, spots: [{ label: "Piston", word: [0, 0, 0.1, 0.1], thing }] } });
  await word.ask(tap);
  expect(word.near).toEqual([{ image: "old.jpg", box: thing }, { image: "old.jpg", box: thing }]); // empty, then with its words
  const ring = reader(old);
  const { prefetched_subject: _word, ...finger } = tap;
  await ring.ask({ ...finger, click: { x_pct: 0.5, y_pct: 0.75 } });
  expect(ring.near[0]).toEqual({ image: "old.jpg", box: [0.375, 0.625, 0.625, 0.875] });
  const unknown = reader(old); // nobody knows where the word is
  await unknown.ask(tap);
  expect(unknown.near[0]).toBeNull();
});

it("turns back to the old page when the picture fails", async () => {
  world.frames = [...words, { type: "error", message: "no money left" }];
  const r = reader(old);
  await r.ask(tap);
  expect(r.log.at(-1)).toBe("sheet gone");
  expect(r.log).toContain("error: no money left");
  expect(r.ref.current).toBe(old);
});

it("takes the sheet away when something else stops the order", async () => {
  world.frames = words;
  const r = reader(old);
  const asked = r.ask(tap);
  r.stop();
  await asked;
  expect(r.log.at(-1)).toBe("sheet gone");
  expect(r.ref.current).toBe(old);
});

it("orders nothing when the page is made already: it shows it, and it saves it in this book", async () => {
  const saved = vi.fn(async (_body: Record<string, unknown>) => ({ id: "new", image_key: "k" }));
  world.save = saved;
  const r = reader(old);
  await r.ask(tap, { events: [Promise.resolve(final as GenerateFinalEvent)] });
  expect(world.sent).toEqual([]);
  expect(r.ref.current).toMatchObject({ lesson, parentId: "old", nodeId: "new" });
  expect(saved.mock.calls[0]![0]).toMatchObject({ lesson, parent_id: "old", page_title: "Inside the Piston" });
  // Somebody else saves it: it is saved once.
  await r.ask(tap, { events: [Promise.resolve(final as GenerateFinalEvent)], saved: Promise.resolve({ id: "theirs", image_url: "" }) });
  expect(saved).toHaveBeenCalledTimes(1);
  expect(r.ref.current?.nodeId).toBe("theirs");
});

it("says so when a page that should be there cannot be opened, and orders nothing", async () => {
  const r = reader(old);
  await r.ask(tap, { events: [Promise.reject(new Error("Could not open this example."))] });
  expect(world.sent).toEqual([]);
  expect(r.log).toContain("error: Could not open this example.");
  expect(r.ref.current).toBe(old);
});

it("saves a page also when the reader is already on the way to the next one", async () => {
  let done: (saved: object) => void = () => {};
  world.save = () => new Promise((resolve) => { done = resolve; });
  const r = reader(old);
  await r.ask(tap);
  expect(r.ref.current?.nodeId).toBeNull();
  world.save = async () => ({ id: "third", image_key: "k" });
  setTimeout(() => done({ id: "new", image_key: "k" }), 5);
  await r.ask({ ...tap, current_node_id: "", prefetched_subject: "Cylinder" });
  // The order for the next page waits for the number of the page that it comes from.
  expect(world.sent[1]).toMatchObject({ current_node_id: "new", prefetched_subject: "Cylinder" });
  expect(r.history().trail).toEqual(["old", "new", "third"]);
});

it("does not move a reader who went back while the page is saved", async () => {
  let done: (saved: object) => void = () => {};
  world.save = () => new Promise((resolve) => { done = resolve; });
  const r = reader(old);
  await r.ask(tap);
  r.ref.current = old;
  done({ id: "new", image_key: "k" });
  await act(() => new Promise<void>((next) => { setTimeout(next, 5); }));
  expect(r.ref.current).toBe(old);
  // The page is kept in the book, and the way that the reader is on stays as it is.
  expect(r.history()).toMatchObject({ trail: ["old"], trailIdx: 0, items: [{ nodeId: "old" }, { nodeId: "new" }] });
});

it("keeps the page on the screen and says so when it cannot be saved", async () => {
  world.save = async () => null;
  const r = reader(old);
  await r.ask(tap);
  expect(r.ref.current).toMatchObject({ title: "Inside the Piston", nodeId: null });
  expect(r.log.join("\n")).toMatch(/error: .*not saved/);
});

it("keeps the words when the picture is edited", async () => {
  const saved = vi.fn(async (_body: Record<string, unknown>) => ({ id: "new", image_key: "k" }));
  world.save = saved;
  const { lesson: _none, ...edited } = final;
  world.frames = [edited];
  // The new picture has its things at other places, and it does not move yet.
  const r = reader({ ...old, lesson: { ...old.lesson!, spots: [], loop: "s1/loops/old.mp4" } });
  await r.ask({ ...tap, mode: "edit" } as ClientGenerateBody);
  expect(saved.mock.calls[0]![0]).toMatchObject({ lesson: old.lesson, relation: "edit" });
  expect(r.ref.current!.lesson).toEqual(old.lesson);
  expect(r.ref.current).toMatchObject({ lesson: old.lesson });
});

it("looks for places on a page that is a place, as before", async () => {
  const { lesson: _none, ...place } = final;
  world.frames = [place];
  await reader(null).ask({ ...tap, mode: "query", current_node_id: "" } as ClientGenerateBody);
  expect(world.extract).toBe(1);
});
