// @vitest-environment node
// A film of a walk is a page of its world: it plays in Play and on the shared page.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { CreatorError } from "@/lib/creator-error";

const { film, read, stored } = vi.hoisted(() => ({
  film: { id: "city_1_film-1", session_id: "world", parent_id: "map", query: "A walk to the Mill", page_title: "A walk to the Mill", image_key: "world/city/city_1/film-1.jpg", film: true, sources: [], created_at: "2026-12-31T00:00:00Z" },
  read: vi.fn(), stored: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ getNode: async () => film, listNodesBySession: async () => ({ rows: [film], next_cursor: null }), listNodesByParent: async () => [] }));
vi.mock("@/lib/env", () => ({ readServerEnv: () => ({ MONGODB_URI: "mock", MONGODB_DB: "mock", R2_PUBLIC_BASE_URL: "https://images.test" }) }));
vi.mock("@/lib/world-access", () => ({ requireWorldRead: read }));
vi.mock("@/lib/r2", () => ({ getStoredBytes: stored }));
vi.mock("@/components/fork-button", () => ({ default: () => null }));
vi.mock("@/components/tour-button", () => ({ default: () => null }));
vi.mock("@/components/permalink-image", () => ({ default: () => "a picture" }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); } }));

import { GET as openFilm } from "@/app/api/nodes/[id]/loop/route";
import { GET as getSession } from "@/app/api/sessions/[id]/route";
import PermalinkPage from "@/app/n/[id]/page";
import { nodeToPage } from "@/lib/session-pages";

const at = (id: string) => ({ params: Promise.resolve({ id }) });
const open = async (range?: string) => {
  const res = await openFilm(new Request("http://localhost/x", range ? { headers: { range } } : {}), at(film.id));
  return [res.status, await res.text()];
};
beforeEach(() => {
  read.mockReset().mockResolvedValue(undefined);
  stored.mockReset().mockResolvedValue({ bytes: Buffer.from("the film"), contentType: "video/mp4" });
});

it("comes from the store, beside its first picture, whole or in parts", async () => {
  expect(await open()).toEqual([200, "the film"]);
  expect(stored.mock.lastCall![0]).toBe("world/city/city_1/film-1.mp4");
  expect(await open("bytes=4-7")).toEqual([206, "film"]);
  stored.mockResolvedValue(null);
  expect((await open())[0]).toBe(404);
});

it("stays closed in a private world", async () => {
  read.mockRejectedValue(new CreatorError("Not owner", 403));
  expect(await open()).toEqual([403, JSON.stringify({ error: "Not owner" })]);
  expect(stored).not.toHaveBeenCalled();
});

it("is still a film when Play opens the world again", async () => {
  const { nodes } = await (await getSession(new Request("http://localhost/x"), at("world"))).json();
  expect(nodeToPage(nodes[0]).film).toBe(true);
});

it("plays on the shared page, and starts with its first picture", async () => {
  const page = renderToStaticMarkup(await PermalinkPage(at(film.id)));
  expect(page).toMatch(/<video[^>]* src="\/api\/nodes\/city_1_film-1\/loop"/);
  expect(page).toContain('poster="https://images.test/world/city/city_1/film-1.jpg"');
  expect(page).not.toContain("a picture");
});
