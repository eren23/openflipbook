import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getNode: vi.fn(),
  insertNode: vi.fn(),
  deleteNode: vi.fn(),
  updateNodeParent: vi.fn(),
  recordError: vi.fn(),
  requireOwner: vi.fn(),
  uploadJpeg: vi.fn(),
  decodeDataUrl: vi.fn(),
  getIdempotentResult: vi.fn(),
  saveIdempotentResult: vi.fn(),
  getWorldMap: vi.fn(),
  setCheckWaived: vi.fn(),
  upsertEntityGeos: vi.fn(),
  removeEntityGeos: vi.fn(),
}));

vi.mock("@/lib/db", () => mocks);
vi.mock("@/lib/r2", () => mocks);
vi.mock("@/lib/session-owner", () => mocks);
vi.mock("@/lib/idempotency", () => mocks);
vi.mock("@/lib/world-map", () => mocks);
vi.mock("@/lib/env", () => ({
  readServerEnv: () => ({ MONGODB_URI: "mongodb://test", MONGODB_DB: "test", R2_BUCKET: "test" }),
}));
vi.mock("@/lib/env-flag", () => ({ envFlag: () => true }));

import { POST as createNode } from "@/app/api/nodes/route";
import { PATCH as patchNode } from "@/app/api/nodes/[id]/route";
import { POST as ascend } from "@/app/api/world/[sessionId]/ascend/route";

const child = { id: "child", parent_id: null, session_id: "s1", scale_tier: "city", aspect_ratio: "16:9" };
const createBody = { session_id: "s1", page_title: "Town", image_data_url: "data:image/jpeg;base64,YQ==" };
const ascendBody = { child_node_id: "child", page_title: "Region", image_data_url: createBody.image_data_url, parent_tier: "region" };
const params = { params: Promise.resolve({ sessionId: "s1" }) };

function request(body: unknown, key?: string) {
  return new Request("http://localhost/api/nodes", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireOwner.mockResolvedValue({ ok: true });
  mocks.getNode.mockResolvedValue(child);
  mocks.insertNode.mockResolvedValue({ id: "saved", created_at: "2026-09-05" });
  mocks.decodeDataUrl.mockReturnValue({ bytes: Buffer.from("a"), contentType: "image/jpeg" });
  mocks.uploadJpeg.mockResolvedValue({ key: "image.jpg", url: "https://images.test/image.jpg" });
  mocks.getIdempotentResult.mockResolvedValue(null);
  mocks.saveIdempotentResult.mockResolvedValue(undefined);
  mocks.getWorldMap.mockResolvedValue({ entities: [] });
  mocks.updateNodeParent.mockResolvedValue(true);
  mocks.deleteNode.mockResolvedValue(true);
});

describe("node write session boundaries", () => {
  it("keeps the mark of an unframed query", async () => {
    mocks.getNode.mockResolvedValue({ ...child, image_key: "original.png", scene_view: null });
    await createNode(request({ ...createBody, unframed: true }));
    expect(mocks.insertNode).toHaveBeenCalledWith(expect.objectContaining({ unframed: true }));
  });
  it("rejects an incomplete arrival receipt before storing bytes", async () => {
    const response = await createNode(request({ ...createBody, view_verdict: { accepted: true, arrival: { status: "unknown" } } }));
    expect(response.status).toBe(422);
    expect(mocks.uploadJpeg).not.toHaveBeenCalled(); expect(mocks.insertNode).not.toHaveBeenCalled();
  });
  it('persists server-bound transition context and returns it to fresh page state', async () => {
    mocks.getNode.mockResolvedValue({ ...child, image_key: 'original.png', scene_view: null });
    const res = await createNode(request({ ...createBody, parent_id: 'child', click_in_parent: { x_pct: .8, y_pct: .3 } }));
    expect(res.status).toBe(200);
    expect((await res.json()).transition_context).toMatchObject({ source_node_id: 'child', source_image_key: 'original.png', source_view: null, target_point: { x_pct: .8, y_pct: .3 } });
    expect(mocks.insertNode).toHaveBeenCalledWith(expect.objectContaining({ transition_context: expect.objectContaining({ version: 1 }) }));
  });
  it('refuses forged transition identity before upload', async () => {
    const res = await createNode(request({ ...createBody, parent_id: 'child', transition_context: { version: 1, source_node_id: 'other' } }));
    expect(res.status).toBe(400);
    expect(mocks.uploadJpeg).not.toHaveBeenCalled();
  });
  it("stores a well-formed grounding summary and drops a malformed one", async () => {
    const grounding = { score: 0.82, mean_iou: 0.5, matched: ["The Copper Kettle"], missing: [], extra: [], repaired: false, iterations: 1 };
    expect((await createNode(request({ ...createBody, grounding }))).status).toBe(200);
    expect(mocks.insertNode).toHaveBeenCalledWith(expect.objectContaining({ grounding }));

    mocks.insertNode.mockClear();
    expect((await createNode(request({ ...createBody, grounding: { score: 7 } }))).status).toBe(200);
    expect(mocks.insertNode).toHaveBeenCalledWith(expect.objectContaining({ grounding: null }));
  });

  it("sizes the container's frame and geo from the measured rect, conserving places", async () => {
    // The town map (100x60) occupies 0.44 of the container image, offset left
    // and up: the container therefore spans a wider world rect, and the town's
    // places must keep their absolute positions inside it (INV-1).
    const inn = { id: "geo_inn", entity_id: null, parent_id: null, kind: "place", label: "The Copper Kettle",
      pos: { x: 37, y: 29.1 }, footprint: { w: 16.2, d: 13.3 }, height: 7.2, visual: "", state: {},
      confidence: 1, source: "extracted", updated_at: "t0" };
    mocks.getWorldMap.mockResolvedValue({ entities: [inn] });
    const res = await ascend(request({ ...ascendBody, source_rect: { x_pct: 0.28, y_pct: 0.29, w_pct: 0.44, h_pct: 0.44, score: 0.74 } }), params);
    expect(res.status).toBe(200);

    const frame = (await res.json()).map_crop;
    expect(frame.w).toBeCloseTo(100 / 0.44, 6);
    expect(frame.x).toBeCloseTo(-0.28 * (100 / 0.44), 6);
    expect(mocks.insertNode).toHaveBeenCalledWith(expect.objectContaining({
      scene_view: expect.objectContaining({ map_crop: frame }),
    }));

    const geos = mocks.upsertEntityGeos.mock.calls[0]![1];
    const parent = geos.find((g: { id: string; label: string }) => g.label === "Region");
    expect(parent.pos).toEqual({ x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 });
    expect(parent.footprint).toEqual({ w: frame.w, d: frame.h });
    const child = geos.find((g: { id: string; pos: { x: number; y: number } }) => g.id === "geo_inn");
    expect(parent.pos.x + child.pos.x * parent.scale).toBeCloseTo(37, 6);
    expect(parent.pos.y + child.pos.y * parent.scale).toBeCloseTo(29.1, 6);
  });

  it("ignores a rect that could not have been measured", async () => {
    mocks.getWorldMap.mockResolvedValue({ entities: [] });
    const res = await ascend(request({ ...ascendBody, source_rect: { x_pct: 0, y_pct: 0, w_pct: 0.05, h_pct: 0.05, score: 0.99 } }), params);
    expect(res.status).toBe(200);
    expect((await res.json()).map_crop).toEqual({ x: 0, y: 0, w: 100, h: 60 });
  });

  it("refuses to reparent a root from another session before any writes", async () => {
    mocks.getNode.mockResolvedValue({ ...child, session_id: "other" });
    const res = await ascend(request(ascendBody), params);
    expect(res.status).toBe(404);
    expect(mocks.uploadJpeg).not.toHaveBeenCalled();
    expect(mocks.updateNodeParent).not.toHaveBeenCalled();
    expect(mocks.upsertEntityGeos).not.toHaveBeenCalled();
  });

  it("refuses to insert a child under another session's node", async () => {
    mocks.getNode.mockResolvedValue({ ...child, session_id: "other" });
    const res = await createNode(request({ ...createBody, parent_id: "child" }));
    expect(res.status).toBe(404);
    expect(mocks.uploadJpeg).not.toHaveBeenCalled();
    expect(mocks.insertNode).not.toHaveBeenCalled();
  });

  it("allows a child whose parent belongs to the same session", async () => {
    const res = await createNode(request({ ...createBody, parent_id: "child" }));
    expect(res.status).toBe(200);
    expect(mocks.insertNode).toHaveBeenCalledWith(expect.objectContaining({ parent_id: "child", session_id: "s1" }));
  });

  it("does not reuse another session's node-save retry result", async () => {
    const cache = new Map<string, unknown>();
    mocks.getIdempotentResult.mockImplementation(async (key: string) => cache.get(key) ?? null);
    mocks.saveIdempotentResult.mockImplementation(async (key: string, value: unknown) => { cache.set(key, value); });
    mocks.insertNode.mockResolvedValueOnce({ id: "first", created_at: "today" });
    mocks.insertNode.mockResolvedValueOnce({ id: "second", created_at: "today" });
    await createNode(request(createBody, "retry-1"));
    const second = await createNode(request({ ...createBody, session_id: "s2" }, "retry-1"));
    expect((await second.json()).id).toBe("second");
    const replay = await createNode(request(createBody, "retry-1"));
    expect((await replay.json()).id).toBe("first");
    expect(mocks.insertNode).toHaveBeenCalledTimes(2);
  });

  it("checks ownership before reading cached save results", async () => {
    mocks.requireOwner.mockResolvedValue({ ok: false, res: new Response(null, { status: 403 }) });
    const res = await createNode(request(createBody, "retry-1"));
    expect(res.status).toBe(403);
    expect(mocks.getIdempotentResult).not.toHaveBeenCalled();
  });

  it.each([null, [], { ...ascendBody, child_node_id: { $ne: null } }])("rejects malformed ascend body %j", async (body) => {
    expect((await ascend(request(body), params)).status).toBe(400);
    expect(mocks.getNode).not.toHaveBeenCalled();
  });

  it.each([null, [], { ...createBody, session_id: { $ne: null } }])("rejects malformed node body %j", async (body) => {
    expect((await createNode(request(body))).status).toBe(400);
    expect(mocks.insertNode).not.toHaveBeenCalled();
  });
});

describe("OUTWARD tier boundary", () => {
  it.each(["building", "city", "invalid", "toString"])("rejects non-coarser tier %s", async (parent_tier) => {
    expect((await ascend(request({ ...ascendBody, parent_tier }), params)).status).toBe(400);
    expect(mocks.insertNode).not.toHaveBeenCalled();
  });

  it("validates uploaded roots with the backend's city fallback", async () => {
    mocks.getNode.mockResolvedValue({ ...child, scale_tier: null, scene_view: null });
    expect((await ascend(request({ ...ascendBody, parent_tier: "building" }), params)).status).toBe(400);
  });

  it("persists a valid wider container", async () => {
    expect((await ascend(request(ascendBody), params)).status).toBe(200);
    expect(mocks.updateNodeParent).toHaveBeenCalledWith("child", expect.any(String));
  });
});

describe("client records of a saved node", () => {
  it("keeps only well-formed, limited provenance", async () => {
    const ref = { role: "r".repeat(300), sha256: "ab", bytes: 3, extra: "x".repeat(9000) };
    const rejected = { attempt: 1, sha256: "cd", same_place: 4, conformance: null, medium: "8", detail: 1, interior: null, rationale: "y".repeat(300) };
    await createNode(request({ ...createBody, sent_refs: [null, "no", { role: 1 }, ...Array(20).fill(ref)], rejected_attempts: [rejected] }));
    const saved = mocks.insertNode.mock.calls[0]![0];
    expect(saved.sent_refs).toHaveLength(12);
    expect(saved.sent_refs[0]).toEqual({ role: "r".repeat(200), sha256: "ab", bytes: 3 });
    expect(saved.rejected_attempts).toEqual([{ ...rejected, medium: null, rationale: "y".repeat(200) }]);
  });

  it("lets the owner lift the mark of a failed check", async () => {
    const patch = () => patchNode(
      new Request("http://localhost/api/nodes/n1", { method: "PATCH", body: JSON.stringify({ check_waived: true }) }),
      { params: Promise.resolve({ id: "n1" }) },
    );
    expect((await patch()).status).toBe(200);
    expect(mocks.setCheckWaived).toHaveBeenCalledWith("n1");

    mocks.setCheckWaived.mockClear();
    mocks.requireOwner.mockResolvedValue({ ok: false, res: new Response(null, { status: 403 }) });
    expect((await patch()).status).toBe(403);
    expect(mocks.setCheckWaived).not.toHaveBeenCalled();
  });
});
