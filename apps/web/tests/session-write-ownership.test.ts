import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A route wrote into a session without asking who was writing. A session id
// is in every /play?continue= link and every published session, so anyone who
// could see a world could change it.

const mocks = vi.hoisted(() => ({
  requireOwner: vi.fn(),
  applyEntityEdits: vi.fn(),
  getWorldMap: vi.fn(),
  getWorldState: vi.fn(),
  markSessionScenesOutdated: vi.fn(),
  removeEntityGeos: vi.fn(),
  deleteEntity: vi.fn(),
  renameEntity: vi.fn(),
  geosTouchedByRemoval: vi.fn(),
}));

vi.mock("@/lib/session-owner", () => mocks);
vi.mock("@/lib/db", () => mocks);
vi.mock("@/lib/r2", () => mocks);
vi.mock("@/lib/world", () => mocks);
vi.mock("@/lib/world-map", () => ({
  ...mocks,
  blastRadius: () => [],
  buildGeoReferences: () => [],
}));
vi.mock("@/lib/env", () => ({
  readServerEnv: () => ({ MODAL_API_URL: "https://modal.test", MONGODB_URI: "mongodb://test", MONGODB_DB: "test" }),
}));
vi.mock("@/lib/env-flag", () => ({ envFlag: () => true }));
// Only the same-origin JSON check runs before requireOwner. The verify-only
// creator gate refuses a world with no owner record, so it must not guard
// these routes: requireOwner claims such a world instead.
const creator = vi.hoisted(() => ({ requireCreator: vi.fn() }));
vi.mock("@/lib/creator", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  checkCreatorWrite: () => {},
  requireCreator: creator.requireCreator,
}));

import { POST as editEntities } from "@/app/api/world/[sessionId]/edit-entities/route";
import { POST as entity } from "@/app/api/world/[sessionId]/entity/route";

const forbidden = () => ({
  ok: false,
  res: NextResponse.json({ error: "this session belongs to another browser" }, { status: 403 }),
});
const inSession = (sessionId: string) => ({ params: Promise.resolve({ sessionId }) });
const post = (body: unknown) =>
  new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const upstream = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  process.env.MODAL_API_URL = "https://modal.test";
  mocks.requireOwner.mockResolvedValue({ ok: true });
  mocks.getWorldMap.mockResolvedValue({ entities: [], bounds: { x: 0, y: 0, w: 0, h: 0 } });
  mocks.getWorldState.mockResolvedValue({ entities: [] });
  vi.stubGlobal("fetch", upstream);
});

describe("editing a world's map", () => {
  it("claims a world nobody owns yet instead of refusing it", async () => {
    // requireOwner claims the unowned world; the creator gate would have said 403.
    creator.requireCreator.mockRejectedValue(Object.assign(new Error("This world is not owned by this browser"), { status: 403 }));
    mocks.getWorldMap.mockResolvedValue({
      entities: [{ id: "geo_inn", entity_id: "inn", label: "Inn", pos: { x: 0, y: 0 }, height: 6, footprint: { w: 8, d: 6 }, visual: "" }],
      bounds: { x: 0, y: 0, w: 8, h: 6 },
    });
    upstream.mockResolvedValue(new Response(JSON.stringify({ edits: [] }), { status: 200 }));
    const res = await editEntities(post({ instruction: "move the inn north" }), inSession("s1"));
    expect(res.status).not.toBe(403);
    expect(mocks.requireOwner).toHaveBeenCalledWith("s1");
    expect(creator.requireCreator).not.toHaveBeenCalled();
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it("refuses someone who does not own the session, before spending or writing", async () => {
    mocks.requireOwner.mockResolvedValue(forbidden());
    const res = await editEntities(post({ instruction: "move the inn north" }), inSession("s1"));
    expect(res.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled(); // the paid planner
    expect(mocks.applyEntityEdits).not.toHaveBeenCalled();
  });

  it("lets the owner through", async () => {
    // an owner with something to edit -- an empty map is refused as 409
    mocks.getWorldMap.mockResolvedValue({
      entities: [{ id: "geo_inn", entity_id: "inn", label: "Inn", pos: { x: 0, y: 0 }, height: 6, footprint: { w: 8, d: 6 }, visual: "" }],
      bounds: { x: 0, y: 0, w: 8, h: 6 },
    });
    upstream.mockResolvedValue(new Response(JSON.stringify({ edits: [] }), { status: 200 }));
    await editEntities(post({ instruction: "move the inn north" }), inSession("s1"));
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});

describe("the outdated mark of saved pages", () => {
  const inn = { id: "geo_inn", entity_id: "inn", label: "Inn", pos: { x: 0, y: 0 }, height: 6, footprint: { w: 8, d: 6 }, visual: "" };

  it.each([
    [{ op: "move", target: "geo_inn", dx: 0, dy: -4 }, 1],
    [{ op: "set_height", target: "geo_inn", height: 9 }, 1],
    [{ op: "remove", target: "geo_inn" }, 1],
    [{ op: "add", label: "Well", pos: { x: 1, y: 1 } }, 1],
    [{ op: "set_appearance", target: "geo_inn", visual: "red door" }, 0],
  ])("is set by the server after a geometry edit only: %o", async (edit, times) => {
    mocks.getWorldMap.mockResolvedValue({ entities: [inn], bounds: { x: 0, y: 0, w: 8, h: 6 } });
    upstream.mockResolvedValue(new Response(JSON.stringify({ plan: { edits: [edit], blast_radius: [] } }), { status: 200 }));
    await editEntities(post({ instruction: "change the inn" }), inSession("s1"));
    expect(mocks.applyEntityEdits).toHaveBeenCalledTimes(1);
    expect(mocks.markSessionScenesOutdated).toHaveBeenCalledTimes(times);
  });

  it("is set by a delete in the codex, not by a rename", async () => {
    await entity(post({ op: "rename", id: "inn", name: "Old Inn" }), inSession("s1"));
    expect(mocks.markSessionScenesOutdated).not.toHaveBeenCalled();
    mocks.removeEntityGeos.mockResolvedValue({});
    mocks.geosTouchedByRemoval.mockReturnValue([inn]);
    await entity(post({ op: "delete", id: "inn" }), inSession("s1"));
    expect(mocks.markSessionScenesOutdated).toHaveBeenCalledWith("s1");
  });
});
