import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { PlateLimitError } from "@/lib/paint-plate-store";
import type * as PaintPlateStore from "@/lib/paint-plate-store";
import { DELETE, GET, POST } from "./route";

const readAccess = vi.fn(async (): Promise<Response | null> => null);
vi.mock("@/lib/world-read-response", () => ({
  worldReadHeaders: { "Cache-Control": "private, no-store" },
  worldReadResponse: () => readAccess(),
}));
vi.mock("@/lib/walk-world-server", () => ({ readWalkSpec: async () => ({ revision: "world1" }) }));
vi.mock("@/lib/paint-proof", () => ({ signPlate: () => "signed" }));

const mockConfigured = vi.fn(() => true);
const mockRequireOwner = vi.fn<() => Promise<{ ok: true } | { ok: false; res: NextResponse }>>(
  async () => ({ ok: true }),
);
const mockList = vi.fn();
const mockSave = vi.fn();
const mockDelete = vi.fn();

vi.mock("@/lib/session-owner", () => ({
  requireOwner: () => mockRequireOwner(),
}));

vi.mock("@/lib/paint-plate-store", async () => {
  const actual = await vi.importActual<typeof PaintPlateStore>("@/lib/paint-plate-store");
  return {
    ...actual,
    paintPlateStoreConfigured: () => mockConfigured(),
    listPaintPlates: (...args: unknown[]) => mockList(...args),
    savePaintPlate: (...args: unknown[]) => mockSave(...args),
    deletePaintPlate: (...args: unknown[]) => mockDelete(...args),
  };
});

const validBody = {
  label: "View 1",
  camera: {
    at: [0, 1.7, 20],
    yaw: 0,
    pitch: 0,
    fov: 62,
    focal: 300,
    matrix: Array.from({ length: 16 }, () => 0),
  },
  revision: "world1",
  width: 1008,
  height: 576,
  image_data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAA/AAAAJAAQAAAAACmbBiAAAAXklEQVR4nO3BMQEAAADCoPVPbQ0PoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAFwMdzwABXROYxQAAAABJRU5ErkJggg==",
  depth_b64: Buffer.alloc(1008 * 576 * 2).toString("base64"),
  source: "local_mlx",
};

describe("/api/world/[sessionId]/paint-plates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfigured.mockReturnValue(true);
    mockRequireOwner.mockResolvedValue({ ok: true });
  });

  it("lists plates and handles invalid session or unconfigured store", async () => {
    const bad = await GET(new Request("http://test"), { params: Promise.resolve({ sessionId: "../bad" }) });
    expect(bad.status).toBe(400);

    mockConfigured.mockReturnValueOnce(false);
    const unconf = await GET(new Request("http://test"), { params: Promise.resolve({ sessionId: "s1" }) });
    expect(await unconf.json()).toEqual({ plates: [], persisted: false });

    mockList.mockResolvedValueOnce([{ id: "plate_1", label: "View 1" }]);
    const ok = await GET(new Request("http://test"), { params: Promise.resolve({ sessionId: "s1" }) });
    expect((await ok.json()).plates).toHaveLength(1);
  });

  it("blocks private reads before querying plates", async () => {
    readAccess.mockResolvedValueOnce(new Response("", { status: 403 }));
    const result = await GET(new Request("http://test"), { params: Promise.resolve({ sessionId: "s1" }) });
    expect(result.status).toBe(403);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("reports a full set of plates as a conflict", async () => {
    vi.stubEnv("LOCAL_PAINTER_TOKEN", "test");
    mockSave.mockRejectedValueOnce(new PlateLimitError());
    const full = await POST(
      new Request("http://test", { method: "POST", headers: { "x-plate-proof": "signed" }, body: JSON.stringify(validBody) }),
      { params: Promise.resolve({ sessionId: "s1" }) },
    );
    expect(full.status).toBe(409);
  });

  it("saves and deletes plates with owner authorization", async () => {
    mockRequireOwner.mockResolvedValueOnce({
      ok: false,
      res: NextResponse.json({ error: "forbidden" }, { status: 403 }),
    });
    const denied = await POST(
      new Request("http://test", { method: "POST", headers: { "x-plate-proof": "signed" }, body: JSON.stringify(validBody) }),
      { params: Promise.resolve({ sessionId: "s1" }) },
    );
    expect(denied.status).toBe(403);

    const invalid = await POST(
      new Request("http://test", { method: "POST", body: JSON.stringify({}) }),
      { params: Promise.resolve({ sessionId: "s1" }) },
    );
    expect(invalid.status).toBe(400);

    vi.stubEnv("LOCAL_PAINTER_TOKEN", "test");
    mockSave.mockResolvedValueOnce({ id: "plate_1", ...validBody });
    const created = await POST(
      new Request("http://test", { method: "POST", headers: { "x-plate-proof": "signed" }, body: JSON.stringify(validBody) }),
      { params: Promise.resolve({ sessionId: "s1" }) },
    );
    expect(created.status).toBe(201);

    mockDelete.mockResolvedValueOnce(true);
    const del = await DELETE(
      new Request("http://test/api/world/s1/paint-plates?plateId=plate_1", { method: "DELETE" }),
      { params: Promise.resolve({ sessionId: "s1" }) },
    );
    expect(await del.json()).toEqual({ deleted: true });
  });
});
