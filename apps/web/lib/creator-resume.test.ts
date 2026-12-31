import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadCreatorSession, loadOutdatedIds, saveTrail } from "./creator-resume";

const row = (i: number) => ({ id: `n${i}`, parent_id: i ? `n${i - 1}` : null, session_id: "world", page_title: `View ${i}`, query: "map", image_url: "/saved.jpg", image_key: "saved.jpg", click_in_parent: null, geo_extracted: false });
const reply = (nodes: unknown[], next_cursor: string | null = null) => new Response(JSON.stringify({ nodes, next_cursor }));
describe("creator resume", () => {
  it("loads beyond 200 nodes, opens the selected view and restores ancestry", async () => {
    const request = vi.fn().mockResolvedValueOnce(reply(Array.from({ length: 200 }, (_, i) => row(i)), "200")).mockResolvedValueOnce(reply([row(200), row(201)]));
    const result = await loadCreatorSession("world", "n201", new AbortController().signal, request);
    expect(result.history.items).toHaveLength(202); expect(result.history.trail).toHaveLength(202);
    expect(result.page.nodeId).toBe("n201"); expect(result.page.geoExtracted).toBe(false);
    expect(request.mock.calls[1]?.[0]).toContain("cursor=200");
  });
  it("restores an earlier chosen node and falls back to newest when it is missing", async () => {
    const request = vi.fn().mockImplementation(() => Promise.resolve(reply([row(0), row(1)])));
    expect((await loadCreatorSession("world", "n0", new AbortController().signal, request)).page.nodeId).toBe("n0");
    expect((await loadCreatorSession("world", "gone", new AbortController().signal, request)).page.nodeId).toBe("n1");
  });
  it("rejects failed, empty, foreign and looping pages without generation", async () => {
    for (const response of [new Response("", { status: 503 }), reply([]), reply([{ ...row(0), session_id: "other" }]), new Response('{}')]) {
      await expect(loadCreatorSession("world", null, new AbortController().signal, vi.fn().mockResolvedValue(response))).rejects.toThrow();
    }
    await expect(loadCreatorSession("world", null, new AbortController().signal, vi.fn().mockImplementation(() => Promise.resolve(reply([row(0)], "again"))))).rejects.toThrow("pagination");
  });
  it("cancels before installing a saved view", async () => {
    const ac = new AbortController(); ac.abort();
    await expect(loadCreatorSession("world", null, ac.signal, vi.fn().mockResolvedValue(reply([row(0)])))).rejects.toThrow();
  });
});

describe("the way of the reader", () => {
  const pages = [row(0), { ...row(1), parent_id: "n0" }, { ...row(2), parent_id: "n0" }];
  const open = async (id: string) => (await loadCreatorSession("world", id, new AbortController().signal, vi.fn().mockImplementation(() => Promise.resolve(reply(pages))))).history;
  beforeEach(() => { sessionStorage.clear(); });

  it("is the same after a reload: forward still works", async () => {
    saveTrail("world", { trail: ["n1", "n0", "n2"], trailIdx: 1 });
    expect(await open("n0")).toMatchObject({ trail: ["n1", "n0", "n2"], trailIdx: 1 });
  });

  it("starts new when another page is opened, a page is gone, or the note cannot be read", async () => {
    const plain = { trail: ["n0", "n2"], trailIdx: 1 };
    saveTrail("world", { trail: ["n1", "n0"], trailIdx: 1 });
    expect(await open("n2")).toMatchObject(plain);
    saveTrail("world", { trail: ["deleted", "n2"], trailIdx: 1 });
    expect(await open("n2")).toMatchObject(plain);
    sessionStorage.setItem("openflipbook.trail.world", "{");
    expect(await open("n2")).toMatchObject(plain);
  });

  it("keeps no note before the first page is saved", () => {
    saveTrail("world", { trail: [], trailIdx: -1 });
    expect(sessionStorage.length).toBe(0);
  });
});

describe("loadOutdatedIds", () => {
  it("reads the outdated pages from the server", async () => {
    const row = (id: string, scene_outdated?: boolean) => ({
      id, parent_id: null, session_id: "s1", query: "q", page_title: "t", image_url: "/a.png",
      click_in_parent: null, ...(scene_outdated ? { scene_outdated } : {}),
    });
    const request = async () => Response.json({ nodes: [row("n1"), row("n2", true)] });
    expect(await loadOutdatedIds("s1", request as typeof fetch)).toEqual(new Set(["n2"]));
  });
});
