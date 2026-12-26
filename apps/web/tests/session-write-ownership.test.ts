import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Two routes wrote into a session without asking who was writing. A session id
// is in every /play?continue= link and every published session, so anyone who
// could see a world could change it.

const mocks = vi.hoisted(() => ({
  requireOwner: vi.fn(),
  verifyOwnerReadonly: vi.fn(),
  getNode: vi.fn(),
  setNodeWalk: vi.fn(),
  applyEntityEdits: vi.fn(),
  getWorldMap: vi.fn(),
  getWorldState: vi.fn(),
  inlineStoredImage: vi.fn(),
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

// The walk route measures where each clip stops moving; no ffmpeg or network here.
const video = vi.hoisted(() => ({ download: vi.fn(), legMotion: vi.fn() }));
vi.mock("@/lib/motion-execution", () => ({ download: video.download }));
vi.mock("@/lib/motion-video", async (importOriginal) => ({ ...(await importOriginal<object>()), legMotion: video.legMotion }));

import { POST as editEntities } from "@/app/api/world/[sessionId]/edit-entities/route";
import { POST as entity } from "@/app/api/world/[sessionId]/entity/route";
import { POST as walk } from "@/app/api/world/[sessionId]/walk/route";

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
  mocks.verifyOwnerReadonly.mockResolvedValue({ ok: true });
  mocks.getWorldMap.mockResolvedValue({ entities: [], bounds: { x: 0, y: 0, w: 0, h: 0 } });
  mocks.getWorldState.mockResolvedValue({ entities: [] });
  mocks.getNode.mockResolvedValue({ id: "n1", session_id: "s1" });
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

describe("keeping a painted walk", () => {
  const painted = { clips: [{ from_shot: 0, to_shot: 1, video_url: "https://v/c.mp4", model: "m", seconds: 5 }], spent_usd: 0.6 };
  const body = { node_id: "n1", shots: [{ index: 0, distance: 0, sees: [["Hall", 0.3]] }] };

  beforeEach(() => {
    upstream.mockResolvedValue(new Response(JSON.stringify(painted), { status: 200 }));
  });

  it("keeps it on the owner's own node", async () => {
    await walk(post(body), inSession("s1"));
    expect(mocks.setNodeWalk).toHaveBeenCalledTimes(1);
    expect(mocks.setNodeWalk.mock.calls[0]![0]).toBe("n1");
  });

  it("does not write into a session the caller does not own", async () => {
    mocks.verifyOwnerReadonly.mockResolvedValue(forbidden());
    await walk(post(body), inSession("s1"));
    expect(mocks.setNodeWalk).not.toHaveBeenCalled();
  });

  it("does not write a node that belongs to a different session than the url names", async () => {
    // the caller owns s1 and names somebody else's node in the body
    mocks.getNode.mockResolvedValue({ id: "n1", session_id: "someone-else" });
    await walk(post(body), inSession("s1"));
    expect(mocks.setNodeWalk).not.toHaveBeenCalled();
  });

  it("still hands back the walk it painted, kept or not", async () => {
    mocks.verifyOwnerReadonly.mockResolvedValue(forbidden());
    const res = await walk(post(body), inSession("s1"));
    expect(res.status).toBe(200);
    expect((await res.json()).clips).toHaveLength(1);
  });
});

describe("marking where each painted clip stops moving", () => {
  it("sets play_until from the clip's own motion, and leaves it unset when that fails", async () => {
    const clip = (name: string) => ({ from_shot: 0, to_shot: 1, video_url: `https://v3.fal.media/${name}.mp4`, model: "m", seconds: 5 });
    upstream.mockResolvedValue(new Response(JSON.stringify({ clips: [clip("moving"), clip("still"), clip("gone")], spent_usd: 1.2 }), { status: 200 }));
    video.download.mockImplementation(async (url: string) => {
      if (url.includes("gone")) throw new Error("expired");
      return Buffer.from(url);
    });
    // 2 fps: the moving clip changes for four frames, then holds still.
    video.legMotion.mockImplementation(async (bytes: Buffer) => ({ fps: 2, frames: [], deltas: String(bytes).includes("moving") ? [1, 1, 1, 1, 0, 0] : [0, 0, 0, 0] }));
    const res = await walk(post({ node_id: "n1", shots: [] }), inSession("s1"));
    expect(res.status).toBe(200);
    const clips = (await res.json()).clips as { play_until?: number }[];
    expect(clips[0]!.play_until).toBe(2.5);
    expect(clips[1]).not.toHaveProperty("play_until"); // never moved: no cut point
    expect(clips[2]).not.toHaveProperty("play_until"); // download failed: plays to its end
    expect(mocks.setNodeWalk.mock.calls[0]![1].clips[0].play_until).toBe(2.5);
  });
});
