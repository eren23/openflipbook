import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PlateLimitError,
  computePaintStrengthMask,
  deletePaintPlate,
  isValidPaintPlateInput,
  listPaintPlates,
  paintPlateStoreConfigured,
  savePaintPlate,
} from "./paint-plate-store";

const mockInsertOne = vi.fn();
const mockDeleteOne = vi.fn();
const mockToArray = vi.fn();
const mockLimit = vi.fn(() => ({ toArray: mockToArray }));
const mockSort = vi.fn(() => ({ limit: mockLimit }));
const mockSlots = vi.fn();
const mockFind = vi.fn(() => ({ sort: mockSort, toArray: mockSlots }));

vi.mock("./db", () => ({
  getDb: vi.fn(async () => ({
    collection: () => ({
      insertOne: mockInsertOne,
      deleteOne: mockDeleteOne,
      find: mockFind,
    }),
  })),
}));

const samplePlate = {
  label: "Conservatory Front",
  camera: {
    at: [0, 1.7, 20] as [number, number, number],
    yaw: 0,
    pitch: 0.05,
    fov: 62,
    focal: 320,
    matrix: Array.from({ length: 16 }, (_, i) => (i % 5 === 0 ? 1 : 0)),
  },
  revision: "world1",
  width: 1008,
  height: 576,
  image_data_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAA/AAAAJAAQAAAAACmbBiAAAAXklEQVR4nO3BMQEAAADCoPVPbQ0PoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAFwMdzwABXROYxQAAAABJRU5ErkJggg==",
  depth_b64: Buffer.alloc(1008 * 576 * 2).toString("base64"),
  source: "local_mlx" as const,
};

describe("paint-plate-store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSlots.mockResolvedValue([]);
  });

  it("validates plate payloads and computes keep/refine/new strength masks", () => {
    expect(isValidPaintPlateInput(samplePlate)).toBe(true);
    expect(isValidPaintPlateInput({ ...samplePlate, width: 10 })).toBe(false);
    expect(isValidPaintPlateInput(null)).toBe(false);

    // Pixel 0: sky (solid=0) -> 0
    // Pixel 1: solid wall with high existing paint density -> 0.0 (keep)
    // Pixel 2: solid wall with coarse paint density -> 0.6 (refine)
    // Pixel 3: solid wall with zero existing paint -> 0.8 (new)
    const buf = new Float32Array([
      0, 0, 0, 0,
      0.1, 40, 45, 1,
      0.2, 10, 45, 1,
      0.1, 0, 45, 1,
    ]);
    const mask = computePaintStrengthMask(buf, 4);
    expect(Array.from(mask).map((v) => Number(v.toFixed(1)))).toEqual([0, 0, 0.6, 0.8]);
  });

  it("reuses the winner when two requests save the same plate", async () => {
    const first = await savePaintPlate("s1", samplePlate);
    const prior = { _id: first.id, created_at: new Date(first.created_at) };
    mockSlots.mockResolvedValueOnce([]).mockResolvedValueOnce([prior]);
    mockInsertOne.mockRejectedValueOnce({ code: 11000 });
    expect(await savePaintPlate("s1", samplePlate)).toEqual(first);
    expect(mockInsertOne).toHaveBeenCalledTimes(2);
  });

  it("retries a slot collision and rejects a 25th plate", async () => {
    mockSlots.mockResolvedValueOnce([]).mockResolvedValueOnce([{ claim: "s1:world1:0" }]);
    mockInsertOne.mockRejectedValueOnce({ code: 11000 });
    await savePaintPlate("s1", samplePlate);
    expect(mockInsertOne).toHaveBeenLastCalledWith(expect.objectContaining({ claim: "s1:world1:1" }));
    mockSlots.mockResolvedValueOnce(Array.from({ length: 24 }, (_, i) => ({ _id: String(i) })));
    await expect(savePaintPlate("s1", samplePlate)).rejects.toBeInstanceOf(PlateLimitError);
    expect(mockInsertOne).toHaveBeenCalledTimes(2);
  });

  it("saves, lists, and deletes paint plates in MongoDB", async () => {
    const prevUri = process.env.MONGODB_URI;
    const prevDb = process.env.MONGODB_DB;
    process.env.MONGODB_URI = "mongodb://localhost:27017";
    process.env.MONGODB_DB = "openflipbook";
    expect(paintPlateStoreConfigured()).toBe(true);

    mockInsertOne.mockResolvedValueOnce({ acknowledged: true });
    const saved = await savePaintPlate("s1", samplePlate);
    expect(saved.session_id).toBe("s1");
    expect(saved.id).toMatch(/^plate_/);

    mockToArray.mockResolvedValueOnce([
      { _id: saved.id, session_id: "s1", ...samplePlate, created_at: new Date("2026-12-26T00:00:00Z") },
    ]);
    const listed = await listPaintPlates("s1");
    expect(listed).toHaveLength(1);
    expect(listed[0]?.label).toBe("Conservatory Front");

    mockDeleteOne.mockResolvedValueOnce({ deletedCount: 1 });
    expect(await deletePaintPlate("s1", saved.id)).toBe(true);

    if (prevUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = prevUri;
    if (prevDb === undefined) delete process.env.MONGODB_DB;
    else process.env.MONGODB_DB = prevDb;
  });
});
