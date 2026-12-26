import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteStudioProject, saveStudioProject } from "./studio-projects-server";

type Doc = { _id: string; [key: string]: unknown };
const tables = new Map<string, Map<string, Doc>>();
const table = (name: string) => tables.get(name) ?? tables.set(name, new Map()).get(name)!;
const matches = (doc: Doc, query: Record<string, unknown>) =>
  Object.entries(query).every(([key, want]) => {
    const list = (want as { $in?: unknown[] } | undefined)?.$in;
    if (list) return list.includes(doc[key]);
    return key === "updated_at" && typeof want === "object" ? true : doc[key] === want;
  });
const rows = (name: string, query: Record<string, unknown>) => [...table(name).values()].filter((d) => matches(d, query));

vi.mock("./db", () => ({
  getDb: async () => ({
    collection: (name: string) => ({
      findOne: async (query: Record<string, unknown>) => structuredClone(rows(name, query)[0] ?? null),
      find: (query: Record<string, unknown>) => ({ toArray: async () => structuredClone(rows(name, query)) }),
      countDocuments: async (query: Record<string, unknown>) => rows(name, query).length,
      updateOne: async (query: Doc, change: { $set?: object; $setOnInsert?: object }) => {
        const found = rows(name, query)[0];
        if (found) Object.assign(found, change.$set);
        else table(name).set(query._id, { ...query, ...change.$set, ...change.$setOnInsert });
        return { matchedCount: found ? 1 : 0 };
      },
      findOneAndDelete: async (query: Record<string, unknown>) => {
        const found = rows(name, query)[0];
        if (found) table(name).delete(found._id);
        return found ?? null;
      },
      deleteMany: async (query: Record<string, unknown>) => {
        for (const doc of rows(name, query)) table(name).delete(doc._id);
      },
    }),
  }),
}));

const book = (id: string, image: string, pages = 1) => ({
  id,
  active: "p0",
  pages: Array.from({ length: pages }, (_, i) => ({ id: "p" + i, title: "Harbor", image })),
});

beforeEach(() => tables.clear());

describe("studio project store", () => {
  it("keeps at most 50 projects for one owner", async () => {
    for (let i = 0; i < 50; i++) await saveStudioProject("owner", book("b" + i, "a"));
    await expect(saveStudioProject("owner", book("b50", "a"))).rejects.toThrow("limit");
    await expect(saveStudioProject("owner", book("b0", "a"))).resolves.toMatchObject({ id: "b0" });
    await expect(saveStudioProject("other", book("c0", "a"))).resolves.toMatchObject({ id: "c0" });
  });

  it("removes the pictures of a replaced or deleted project, but no shared picture", async () => {
    await saveStudioProject("owner", book("b1", "old"));
    await saveStudioProject("owner", book("b2", "shared"));
    await saveStudioProject("owner", book("b1", "shared"));
    expect(table("studio_images").size).toBe(1);
    expect(await deleteStudioProject("other", "b1")).toBe(false);
    expect(await deleteStudioProject("owner", "b1")).toBe(true);
    expect(table("studio_images").size).toBe(1);
    expect(await deleteStudioProject("owner", "b2")).toBe(true);
    expect(table("studio_images").size).toBe(0);
  });

  it("says that a merge past 60 pages is full", async () => {
    await saveStudioProject("owner", book("b1", "a", 60));
    const more = { id: "b1", active: "q", pages: [{ id: "q", title: "One more" }] };
    await expect(saveStudioProject("owner", more)).rejects.toThrow("full");
  });
});
