import { beforeEach, describe, expect, it, vi } from "vitest";

// A prompt typed on a later page. Its level is not known, and it does not show the places of that page.

const mocks = vi.hoisted(() => ({
  getNode: vi.fn(),
  markNodeGeoExtracted: vi.fn(),
  recordError: vi.fn(),
  updateNodeEstimatedView: vi.fn(),
  stampUploadedRootSceneView: vi.fn(),
  requireOwner: vi.fn(),
  verifyOwnerReadonly: vi.fn(),
  inlineStoredImage: vi.fn(),
  getWorldState: vi.fn(),
  listPriorEntitiesForExtraction: vi.fn(),
  mergeExtraction: vi.fn(),
  resolveEntitiesForPrompt: vi.fn(),
  getWorldMap: vi.fn(),
  upsertEntityGeos: vi.fn(),
  deriveGeoFromExtraction: vi.fn(),
  registerPlanToImage: vi.fn(),
  spendOverCap: vi.fn(),
  recordSpend: vi.fn(),
  estimateGenerationCost: vi.fn(),
}));

vi.mock("@/lib/db", () => mocks);
vi.mock("@/lib/r2", () => mocks);
vi.mock("@/lib/session-owner", () => mocks);
vi.mock("@/lib/world", () => mocks);
vi.mock("@/lib/spend-ledger", () => mocks);
vi.mock("@/lib/world-map", async (original) => {
  const actual = await original<{ extractionSeedTarget: unknown }>();
  return { ...actual, ...mocks, extractionSeedTarget: actual.extractionSeedTarget };
});
vi.mock("@/lib/env", () => ({
  readServerEnv: () => ({ MODAL_API_URL: "https://modal.test", MONGODB_URI: "mongodb://test", MONGODB_DB: "test" }),
}));

import { POST as extract } from "@/app/api/world/[sessionId]/extract/route";
import { POST as generate } from "@/app/api/generate-page/route";

const post = (body: unknown) =>
  new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const upstream = vi.fn();
const oldMap = {
  entities: [{ id: "geo_inn", entity_id: "inn" }],
  bounds: { x: 0, y: 0, w: 100, h: 60 },
};
const found = (id: string) => ({
  id, kind: "place", name: id, appearance: "", state: {}, confidence: 1,
  appearance_bboxes: { n2: { x_pct: 0.2, y_pct: 0.2, w_pct: 0.2, h_pct: 0.2 } },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("MODAL_API_URL", "https://modal.test");
  vi.stubGlobal("fetch", upstream);
  mocks.requireOwner.mockResolvedValue({ ok: true });
  mocks.verifyOwnerReadonly.mockResolvedValue({ ok: true });
  mocks.listPriorEntitiesForExtraction.mockResolvedValue([]);
  mocks.markNodeGeoExtracted.mockResolvedValue(undefined);
  mocks.recordError.mockResolvedValue(undefined);
  mocks.resolveEntitiesForPrompt.mockResolvedValue([]);
  mocks.getWorldMap.mockResolvedValue(oldMap);
  mocks.getNode.mockResolvedValue({ id: "n2", session_id: "s1", parent_id: "n1", scene_view: null, unframed: true });
  mocks.updateNodeEstimatedView.mockResolvedValue(false);
  mocks.stampUploadedRootSceneView.mockImplementation(async (id, view, map_crop) => ({ node_id: id, level: "map", observer: null, map_crop, view }));
  mocks.mergeExtraction.mockResolvedValue({ snapshot: { entities: [found("inn"), found("quay")] }, added_ids: [], updated_ids: [] });
});

it("does not put the places of the page before into the prompt", async () => {
  upstream.mockResolvedValue(new Response("", { status: 200 }));
  const body = { session_id: "s1", query: "map of the harbour", current_node_id: "n1", mode: "query" };
  await generate(post({ ...body, unframed: true }));
  expect(mocks.resolveEntitiesForPrompt).toHaveBeenLastCalledWith(expect.objectContaining({ parentNodeId: null }));
  await generate(post(body));
  expect(mocks.resolveEntitiesForPrompt).toHaveBeenLastCalledWith(expect.objectContaining({ parentNodeId: "n1" }));
});

describe("extraction of an unframed query page", () => {
  const request = { node_id: "n2", image_data_url: "data:,", scene_view: null };
  const run = (answer: object) => {
    upstream.mockResolvedValue(Response.json({ result: {}, ...answer }));
    return extract(post(request), { params: Promise.resolve({ sessionId: "s1" }) });
  };

  it("gives a map its own frame and seeds only new places into it", async () => {
    const res = await run({ view_spec: { projection: "top_down" }, view: { level: "map" } });
    const frame = { x: 200, y: 0, w: 100, h: 60 };
    const sent = await res.json();
    expect(sent.error).toBeUndefined();
    expect(sent.estimated_scene_view).toMatchObject({ level: "map", map_crop: frame });
    const [, view, , items] = mocks.deriveGeoFromExtraction.mock.calls[0]!;
    expect(view.map_crop).toEqual(frame);
    expect(items.map((i: { entity_id: string }) => i.entity_id)).toEqual(["quay"]);
  });

  it("seeds nothing when the estimator does not know the level", async () => {
    await run({});
    expect(mocks.deriveGeoFromExtraction).not.toHaveBeenCalled();
  });
});
