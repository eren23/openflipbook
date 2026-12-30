import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { Page } from "@/lib/session-pages";
import type { ClientGenerateBody } from "@/app/play/_lib/play-helpers";

const world = vi.hoisted(() => ({ frames: [] as object[] }));
vi.mock("@/lib/spatial-mode", async (original) => ({ ...(await original<object>()), SPATIAL_TRANSITIONS_ENABLED: true }));
vi.mock("../_lib/generate-stream", async (original) => ({
  ...(await original<object>()),
  fetchGenerateStream: async () => new Response(world.frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("")).body,
}));
vi.mock("@/app/play/_lib/play-helpers", async (original) => ({
  ...(await original<object>()),
  persistNode: async () => ({ id: "new", image_key: "k" }),
  triggerExtraction: async () => null,
}));

import { usePlayGenerate, type UsePlayGenerateOptions } from "./usePlayGenerate";
import { usePlans } from "./usePlans";

const old: Page = { nodeId: "old", parentId: null, sessionId: "s", query: "a city", title: "City", imageDataUrl: "old.jpg" };
const body = { query: "a desert town", session_id: "s", mode: "query", current_node_id: "" } as ClientGenerateBody;
const plan = [
  { type: "status", stage: "planning" },
  { type: "status", stage: "planning_place", page_title: "Desert Town" },
  { type: "status", stage: "painting_place", page_title: "Dune Gate" },
  { type: "progress", frame_index: 0, jpeg_b64: "bWFw" },
];
const final = { type: "final", image_data_url: "data:image/jpeg;base64,cGFpbnQ=", page_title: "Dune Gate", image_model: "m", prompt_author_model: "p", session_id: "s" };

/** Runs one request. Returns each page that was on the screen, each status text, and the drafts that were blurred. */
async function run(frames: object[], page: Page | null) {
  world.frames = frames;
  const pages: (Page | null)[] = [], texts: (string | null)[] = [], blurred: boolean[] = [];
  const ref = { current: page };
  const nothing = vi.fn();
  const options = {
    abortRef: { current: null }, lastGenerateRef: { current: null }, erroredWhileHiddenRef: { current: false }, pageRef: ref,
    bindTrace: nothing, spatialCancel: nothing, setPhase: nothing, setError: nothing, setFailedCandidate: nothing, setEditVerdictChip: nothing,
    setSessionSpend: nothing, setHistory: nothing, setMorphFx: nothing, setLocalizeStatus: nothing, setPending: nothing,
    spatialNavigate: async (_from: unknown, _to: unknown, commit: () => void) => { commit(); return true; },
    setStatusMsg: (text: string | null) => { texts.push(text); },
    setProgressiveDraft: (on: boolean) => { blurred.push(on); },
    setPage: (next: Page | null | ((prev: Page | null) => Page | null)) => { ref.current = typeof next === "function" ? next(ref.current) : next; pages.push(ref.current); },
  } as unknown as UsePlayGenerateOptions;
  const { result } = renderHook(() => { const plans = usePlans(true); return usePlayGenerate({ ...options, plans }); });
  await act(() => result.current.generate(body));
  return { pages, texts, blurred };
}

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response("{}"))); });

it("shows the map from above while the painter works, sharp and with nothing of the page before", async () => {
  const { pages, texts, blurred } = await run([...plan, final], old);
  expect(pages[0]).toMatchObject({ nodeId: null, title: "Dune Gate", imageDataUrl: "data:image/jpeg;base64,bWFw" });
  expect(pages.at(-1)).toMatchObject({ nodeId: "new", title: "Dune Gate" });
  expect(blurred).not.toContain(true);
  expect(texts.join("\n")).toMatch(/Planning "Desert Town" from above.*\n.*plan of "Dune Gate"/);
});

it("goes back to the page before when the painting does not arrive", async () => {
  const { pages } = await run([...plan, { type: "error", message: "no money left" }], old);
  expect(pages.at(-1)).toEqual(old);
});

it("keeps other drafts hidden, as before", async () => {
  const { pages } = await run([{ type: "status", stage: "draft" }, { type: "progress", frame_index: 0, jpeg_b64: "ZHJhZnQ=" }, final], old);
  expect(pages.map((p) => p?.nodeId)).toEqual(["new"]);
});
