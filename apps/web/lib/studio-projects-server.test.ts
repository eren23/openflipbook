import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isValidStudioProject,
  listStudioProjects,
  loadStudioProject,
  saveStudioProject,
  studioPersistenceConfigured,
} from "./studio-projects-server";

const mockFindOne = vi.fn();
const mockUpdateOne = vi.fn();
const mockToArray = vi.fn();
const mockLimit = vi.fn(() => ({ toArray: mockToArray }));
const mockSort = vi.fn(() => ({ limit: mockLimit }));
const mockFind = vi.fn(() => ({ sort: mockSort }));

vi.mock("./db", () => ({
  getDb: vi.fn(async () => ({
    collection: () => ({
      findOne: mockFindOne,
      updateOne: mockUpdateOne,
      find: mockFind,
      countDocuments: async () => 0,
    }),
  })),
}));

describe("studio-projects-server", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports persistence configuration from env", () => {
    const prevUri = process.env.MONGODB_URI;
    const prevDb = process.env.MONGODB_DB;
    delete process.env.MONGODB_URI;
    expect(studioPersistenceConfigured()).toBe(false);
    process.env.MONGODB_URI = "mongodb://localhost:27017";
    process.env.MONGODB_DB = "openflipbook";
    expect(studioPersistenceConfigured()).toBe(true);
    if (prevUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = prevUri;
    if (prevDb === undefined) delete process.env.MONGODB_DB;
    else process.env.MONGODB_DB = prevDb;
  });

  it("validates studio project shapes", () => {
    expect(isValidStudioProject({ id: "b1", active: "p1", pages: [{ id: "p1", title: "Deck" }] })).toBe(true);
    expect(isValidStudioProject({ id: "b1", active: "p1", pages: [] })).toBe(false);
    expect(isValidStudioProject("bad")).toBe(false);
  });

  it("saves, lists, loads, and enforces owner isolation on studio projects", async () => {
    mockFindOne.mockResolvedValueOnce(null);
    mockUpdateOne.mockResolvedValueOnce({ acknowledged: true });
    const saved = await saveStudioProject("owner-1", {
      id: "book-1",
      active: "p1",
      pages: [{ id: "p1", title: "Port of Tides" }],
    });
    expect(saved.name).toBe("Port of Tides");
    expect(saved.count).toBe(1);

    mockFindOne.mockResolvedValueOnce({ _id: "book-1", owner_token: "other-owner" });
    await expect(
      saveStudioProject("owner-1", { id: "book-1", active: "p1", pages: [{ id: "p1", title: "Hijack" }] }),
    ).rejects.toThrow("forbidden");

    mockToArray.mockResolvedValueOnce([
      { _id: "book-1", name: "Port of Tides", count: 1, updated_at: 1234 },
    ]);
    const list = await listStudioProjects("owner-1");
    expect(list).toEqual([{ id: "book-1", name: "Port of Tides", count: 1, time: 1234 }]);

    mockFindOne.mockResolvedValueOnce({
      _id: "book-1",
      owner_token: "owner-1",
      book: { id: "book-1", active: "p1", pages: [{ id: "p1", title: "Port of Tides" }] },
    });
    const loaded = await loadStudioProject("owner-1", "book-1");
    expect(loaded?.id).toBe("book-1");

    mockFindOne.mockResolvedValueOnce(null);
    expect(await loadStudioProject("owner-1", "missing")).toBeNull();
  });
});
