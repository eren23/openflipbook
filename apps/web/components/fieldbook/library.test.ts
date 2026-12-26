import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDatabase } from "@/tests/fixtures/studio";
import type { Book } from "./book";

const page = (id: string) => ({ id, title: "Harbor", image: "data:," }) as Book["pages"][number];
const book = (id = "b1", pages = 1): Book =>
  ({ id, active: "p0", pages: Array.from({ length: pages }, (_, i) => page("p" + i)) }) as Book;
const answer = (status: number, body: unknown = {}) => Promise.resolve(Response.json(body, { status }));

type Init = RequestInit | undefined;
let posts: Book[];
let reply: (sent: Book, init: Init) => Promise<Response>;
const load = () => import("./library");
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);
// Lets the local database and the uploader finish.
const settle = () => after(0);

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubEnv("NODE_ENV", "development");
  posts = [];
  reply = () => answer(200);
  vi.stubGlobal("indexedDB", memoryDatabase());
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return answer(200, { projects: [] });
    const sent = JSON.parse(String(init.body)) as Book;
    posts.push(sent);
    return reply(sent, init);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const hang = (_sent: Book, init: Init) =>
  new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("timeout"))));

describe("saving a project", () => {
  it("does not wait for the server", async () => {
    reply = hang;
    const { saveBook } = await load();
    let saved = false;
    void saveBook(book()).then(() => (saved = true));
    await settle();
    expect(saved).toBe(true);
  });

  it("uploads one at a time, only the newest version, and gives up after 60 s", async () => {
    reply = hang;
    const { saveBook } = await load();
    for (const pages of [1, 2, 3]) {
      void saveBook(book("b1", pages));
      await settle();
    }
    expect(posts.map((p) => p.pages.length)).toEqual([1]);
    reply = () => answer(200);
    await after(60_000);
    expect(posts.map((p) => p.pages.length)).toEqual([1, 3]);
    await after(600_000);
    expect(posts).toHaveLength(2);
  });

  it("sends a marked project again after 5 s, 30 s, then each 5 minutes", async () => {
    reply = () => Promise.reject(new Error("offline"));
    const { saveBook } = await load();
    await saveBook(book());
    await settle();
    for (const [wait, sends] of [[5_000, 2], [30_000, 3], [300_000, 4], [300_000, 5]] as const) {
      await after(wait - 1);
      expect(posts).toHaveLength(sends - 1);
      await after(1);
      expect(posts).toHaveLength(sends);
    }
  });

  it("does not send again on a timer when the server has no database", async () => {
    reply = () => answer(503);
    const { saveBook } = await load();
    await saveBook(book());
    await after(900_000);
    expect(posts).toHaveLength(1);
    await saveBook(book("b1", 2));
    await settle();
    expect(posts.map((p) => p.pages.length)).toEqual([1, 2]);
  });

  it("sends a marked project when the page opens again", async () => {
    reply = () => Promise.reject(new Error("offline"));
    await (await load()).saveBook(book());
    await settle();
    vi.resetModules();
    vi.clearAllTimers();
    reply = () => answer(200);
    const reopened = await load();
    const states: string[] = [];
    reopened.onSync((_id, state) => states.push(state));
    await reopened.resumeSync();
    await settle();
    expect(posts).toHaveLength(2);
    expect(states).toEqual(["Saved on this device and server"]);
    await reopened.resumeSync();
    await settle();
    expect(posts).toHaveLength(2);
  });

  it("stores a copy for a new owner and keeps the local project", async () => {
    reply = (sent) => answer(sent.id === "b1" ? 403 : 200);
    const { saveBook, titles } = await load();
    await saveBook(book());
    await settle();
    const copy = posts[1]!.id;
    expect(copy).not.toBe("b1");
    expect((await titles()).map((t) => t.id)).toEqual(["b1"]);
    await saveBook(book("b1", 2));
    await settle();
    expect(posts.map((p) => p.id)).toEqual(["b1", copy, copy]);
  });

  it.each([
    ["more than 60 pages", 61, 0],
    ["a server that says it is too large", 2, 1],
  ])("keeps a project local, says it once and does not retry: %s", async (_name, pages, sends) => {
    reply = () => answer(422, { error: "too many pages" });
    const { saveBook, onSync } = await load();
    const states: string[] = [];
    onSync((_id, state) => states.push(state));
    await saveBook(book("b1", pages));
    await settle();
    await after(600_000);
    await saveBook(book("b1", pages));
    await settle();
    expect(posts).toHaveLength(sends);
    expect(states).toHaveLength(1);
    expect(states[0]).toMatch(/stays on this device/);
  });
});
