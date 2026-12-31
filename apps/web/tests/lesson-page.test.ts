import { beforeEach, describe, expect, it, vi } from "vitest";

// A page that explains keeps its words, and the next page knows what was read.

const mocks = vi.hoisted(() => ({
  getNode: vi.fn(),
  insertNode: vi.fn(),
  setCheckWaived: vi.fn(),
  setLessonSpots: vi.fn(),
  setLessonLoop: vi.fn(),
  downloadDescentVideo: vi.fn(),
  worldReadResponse: vi.fn(),
  setNodeDescentClip: vi.fn(),
  recordError: vi.fn(),
  requireOwner: vi.fn(),
  verifyOwnerReadonly: vi.fn(),
  inlineStoredImage: vi.fn(),
  inlineStoredKey: vi.fn(),
  uploadJpeg: vi.fn(),
  getStoredBytes: vi.fn(),
  decodeDataUrl: vi.fn(),
  getIdempotentResult: vi.fn(),
  saveIdempotentResult: vi.fn(),
  claimIdempotencyKey: vi.fn(),
  releaseIdempotencyKey: vi.fn(),
  resolveEntitiesForPrompt: vi.fn(),
  getWorldMap: vi.fn(),
  spendOverCap: vi.fn(),
  recordSpend: vi.fn(),
  estimateGenerationCost: vi.fn(),
}));

vi.mock("@/lib/db", () => mocks);
vi.mock("@/lib/r2", () => mocks);
vi.mock("@/lib/session-owner", () => mocks);
vi.mock("@/lib/idempotency", () => mocks);
vi.mock("@/lib/world", () => mocks);
vi.mock("@/lib/world-map", () => mocks);
vi.mock("@/lib/spend-ledger", () => mocks);
vi.mock("@/lib/world-read-response", () => ({ worldReadResponse: mocks.worldReadResponse, worldReadHeaders: {} }));
vi.mock("@/lib/descent-video-store", async (real) => ({ ...(await real<object>()), downloadDescentVideo: mocks.downloadDescentVideo }));
vi.mock("@/lib/env", () => ({
  readServerEnv: () => ({ MONGODB_URI: "mongodb://test", MONGODB_DB: "test", R2_BUCKET: "test" }),
}));

import { POST as generate } from "@/app/api/generate-page/route";
import { GET as openLoop, POST as makeLoop } from "@/app/api/nodes/[id]/loop/route";
import { POST as findSpots } from "@/app/api/nodes/[id]/spots/route";
import { POST as save } from "@/app/api/nodes/route";
import { cleanLesson } from "@/lib/lesson";

const lesson = { text: "Fire turns water into steam.", labels: ["Boiler", "Piston"], style: "Ink on cream paper" };
const scene = "A boiler, cut open: fire below, water and steam above it.";
const inside = { text: "Hot steam pushes a metal disk.", labels: ["Cylinder"], style: "Ink on cream paper" };
const upstream = vi.fn();
const post = (body: unknown) =>
  new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("MODAL_API_URL", "https://modal.test");
  vi.stubGlobal("fetch", upstream);
  upstream.mockImplementation(async () => new Response("", { status: 200 }));
  mocks.requireOwner.mockResolvedValue({ ok: true });
  mocks.verifyOwnerReadonly.mockResolvedValue({ ok: true });
  mocks.resolveEntitiesForPrompt.mockResolvedValue([]);
  mocks.insertNode.mockResolvedValue({ id: "saved", created_at: "2026-12-30" });
  mocks.decodeDataUrl.mockReturnValue({ bytes: Buffer.from("a"), contentType: "image/jpeg" });
  mocks.uploadJpeg.mockResolvedValue({ key: "image.jpg", url: "https://images.test/image.jpg" });
  const saved: Record<string, object> = {
    one: { id: "one", session_id: "s1", parent_id: null, page_title: "Steam Engines", lesson: { ...lesson, scene }, image_key: "s1/one.jpg" },
    two: { id: "two", session_id: "s1", parent_id: "one", page_title: "Inside the Piston", lesson: inside, image_key: "s1/two.jpg" },
    town: { id: "town", session_id: "s1", parent_id: null, page_title: "Harbor Town" },
    alien: { id: "alien", session_id: "s2", parent_id: null, page_title: "Not yours", lesson },
  };
  mocks.getNode.mockImplementation(async (id: string) => saved[id] ?? null);
});

describe("the words of a page", () => {
  const page = { session_id: "s1", query: "How does a steam engine work?", page_title: "Steam Engines", image_data_url: "data:image/jpeg;base64,YQ==" };

  it("are saved, with only the known fields and within limits", async () => {
    const labels = ["Boiler", "Piston", "Piston", "", 5, "Valve", "Crank", "Flywheel", "Chimney", "Ash pan"];
    expect((await save(post({ ...page, lesson: { ...lesson, labels, extra: "no" } }))).status).toBe(200);
    expect(mocks.insertNode).toHaveBeenCalledWith(
      expect.objectContaining({ lesson: { ...lesson, labels: ["Boiler", "Piston", "Valve", "Crank", "Flywheel", "Chimney"] } }),
    );
    expect(cleanLesson({ ...lesson, text: "a".repeat(5000) })?.text).toHaveLength(600);
  });

  it("keep what the picture shows", () => {
    expect(cleanLesson({ ...lesson, scene: ` ${scene} ` })?.scene).toBe(scene);
    expect(cleanLesson({ ...lesson, scene: "a".repeat(50_000) })?.scene).toHaveLength(2400);
    expect(cleanLesson({ ...lesson, scene: [scene] })).not.toHaveProperty("scene");
  });

  it.each([undefined, null, "text", {}, { text: "  " }, { text: 7, labels: [] }])("are no words: %j", async (value) => {
    await save(post({ ...page, lesson: value }));
    expect(mocks.insertNode.mock.calls[0]![0]).not.toHaveProperty("lesson");
  });
});

describe("the place of the names on the picture", () => {
  const boiler = { label: "Boiler", word: [0.1, 0.05, 0.3, 0.1], thing: [0.1, 0.2, 0.6, 0.9], point: [0.3, 0.5], light: true };
  const ask = (id: string) => findSpots(post({}), { params: Promise.resolve({ id }) });
  beforeEach(() => {
    mocks.inlineStoredKey.mockImplementation(async (key: string) => `data:image/jpeg;base64,${key}`);
    upstream.mockImplementation(async () => Response.json({
      spots: [boiler, { ...boiler, label: "Moon" }, { ...boiler, label: "Piston", word: [0.5, 0.5, 0.4, 0.9] }],
    }));
  });

  it("is looked up in the saved picture, cleaned, and saved with the page", async () => {
    expect(await (await ask("one")).json()).toEqual({ spots: [boiler] });
    expect(upstream.mock.lastCall![0]).toBe("https://modal.test/find-labels");
    expect(JSON.parse(upstream.mock.lastCall![1].body)).toEqual({ image_data_url: "data:image/jpeg;base64,s1/one.jpg", labels: lesson.labels, text: lesson.text, scene, session_id: "s1" });
    expect(mocks.setLessonSpots).toHaveBeenCalledWith("one", [boiler]);
  });

  it("is never looked up twice", async () => {
    mocks.getNode.mockResolvedValue({ id: "one", session_id: "s1", image_key: "k", lesson: { ...lesson, spots: [boiler] } });
    expect(await (await ask("one")).json()).toEqual({ spots: [boiler] });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("is not looked up in an older picture: the painter has written the names on it", async () => {
    expect(await (await ask("two")).json()).toEqual({ spots: [] });
    expect(upstream).not.toHaveBeenCalled();
    expect(mocks.setLessonSpots).not.toHaveBeenCalled();
  });

  it("costs nothing on a page without words, and for a reader who does not own the book", async () => {
    expect((await ask("town")).status).toBe(404);
    mocks.requireOwner.mockResolvedValue({ ok: false, res: new Response("", { status: 403 }) });
    expect((await ask("one")).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("passes the limit on, and saves nothing", async () => {
    upstream.mockResolvedValue(new Response("{}", { status: 429 }));
    expect((await ask("one")).status).toBe(429);
    upstream.mockRejectedValue(new Error("gone"));
    expect((await ask("one")).status).toBe(502);
    expect(mocks.setLessonSpots).not.toHaveBeenCalled();
  });

  it("stays with the page, and so does the word that opened it", () => {
    const kept = { ...lesson, word: "Fire box", spots: [boiler] };
    expect(cleanLesson(kept)).toEqual(kept);
    expect(cleanLesson({ ...lesson, word: 7, spots: "no" })).toEqual(lesson);
    const { point: _point, light: _light, ...plain } = boiler; // the name of an older picture, or an end that is no point
    expect(cleanLesson({ ...lesson, spots: [{ ...boiler, point: [0.3, 1.5] }] })?.spots).toEqual([plain]);
    expect(cleanLesson({ ...lesson, spots: [{ ...boiler, light: "yes" }] })?.spots).toEqual([{ ...plain, point: boiler.point }]);
  });
});

describe("a page that moves", () => {
  const at = (id: string) => ({ params: Promise.resolve({ id }) });
  const move = (id: string, how = "") => makeLoop(new Request("http://localhost/x" + how, { method: "POST" }), at(id));
  const clip = expect.stringMatching(/^s1\/loops\/one-\d+\.mp4$/);
  beforeEach(() => {
    mocks.inlineStoredKey.mockImplementation(async (key: string) => `data:image/jpeg;base64,${key}`);
    mocks.downloadDescentVideo.mockResolvedValue(Buffer.from("clip"));
    mocks.claimIdempotencyKey.mockResolvedValue("fresh");
    upstream.mockImplementation(async () => Response.json({ video_url: "https://v3b.fal.media/loop.mp4", session_spend_estimate: 0.29 }));
  });

  it("shows what its text explains, and the clip is kept with the page", async () => {
    expect(await (await move("one")).json()).toEqual({ loop: clip, session_spend_estimate: 0.29 });
    expect(upstream.mock.lastCall![0]).toBe("https://modal.test/animate");
    expect(JSON.parse(upstream.mock.lastCall![1].body)).toEqual({ image_data_url: "data:image/jpeg;base64,s1/one.jpg", prompt: lesson.text, loop: true, session_id: "s1" });
    expect(mocks.downloadDescentVideo).toHaveBeenCalledWith("https://v3b.fal.media/loop.mp4");
    expect(mocks.uploadJpeg.mock.lastCall!.slice(0, 3)).toEqual([clip, Buffer.from("clip"), "video/mp4"]);
    expect(mocks.setLessonLoop).toHaveBeenCalledWith("one", clip);
    expect(mocks.recordSpend).toHaveBeenCalledWith("s1", 0.2);
    expect(mocks.releaseIdempotencyKey).not.toHaveBeenCalled();
  });

  it("orders nothing while the first order runs, and nothing when a money limit is full", async () => {
    mocks.claimIdempotencyKey.mockResolvedValue("duplicate"); // press, reload, press again
    expect((await move("one")).status).toBe(409);
    mocks.claimIdempotencyKey.mockResolvedValue("fresh");
    mocks.spendOverCap.mockResolvedValue("daily cap reached");
    expect((await move("one")).status).toBe(429);
    expect(upstream).not.toHaveBeenCalled();
    expect(mocks.recordSpend).not.toHaveBeenCalled();
  });

  it("is ordered once, and every reader of the book sees it", async () => {
    mocks.getNode.mockResolvedValue({ id: "one", session_id: "s1", image_key: "k", lesson: { ...lesson, loop: "s1/loops/one.mp4" } });
    expect(await (await move("one")).json()).toEqual({ loop: "s1/loops/one.mp4" });
    expect(upstream).not.toHaveBeenCalled();
    mocks.getStoredBytes.mockResolvedValue({ bytes: Buffer.from("the clip"), contentType: "video/mp4" });
    const open = async (range?: string) => {
      const res = await openLoop(new Request("http://localhost/x", range ? { headers: { range } } : {}), at("one"));
      return [res.status, await res.text()];
    };
    expect(await open()).toEqual([200, "the clip"]);
    expect(mocks.getStoredBytes.mock.lastCall![0]).toBe("s1/loops/one.mp4");
    expect(await open("bytes=0-1")).toEqual([206, "th"]); // Safari plays only what comes in parts
    mocks.worldReadResponse.mockResolvedValue(new Response("closed", { status: 403 }));
    expect(await open()).toEqual([403, "closed"]);
  });

  it("is made again when the reader asks, and the old clip stays until then", async () => {
    const old = "s1/loops/one-5.mp4";
    mocks.getNode.mockResolvedValue({ id: "one", session_id: "s1", image_key: "k", lesson: { ...lesson, loop: old } });
    upstream.mockResolvedValueOnce(Response.json({ error: "busy" }, { status: 502 }));
    expect((await move("one", "?again=1")).ok).toBe(false);
    expect(mocks.setLessonLoop).not.toHaveBeenCalled();
    const { loop } = await (await move("one", "?again=1")).json();
    expect(loop).toEqual(clip);
    expect(loop).not.toBe(old); // a copy of the book keeps the old clip
    expect(mocks.setLessonLoop).toHaveBeenCalledWith("one", loop);
    // One order for each clip: a second press on the same clip is the same order.
    const orders = mocks.claimIdempotencyKey.mock.calls.map(([key]) => String(key)).slice(-2);
    expect(orders[0]).toBe(orders[1]);
    expect(orders[0]).toContain(old);
  });

  it("costs nothing on a place, on a page that rests, and for a reader who does not own the book", async () => {
    expect((await move("town")).status).toBe(404);
    expect((await openLoop(new Request("http://localhost/x"), at("one"))).status).toBe(404);
    mocks.requireOwner.mockResolvedValue({ ok: false, res: new Response("", { status: 403 }) });
    expect((await move("one")).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("says why it does not move, and saves nothing", async () => {
    upstream.mockResolvedValue(Response.json({ error: "daily spend cap reached" }, { status: 502 }));
    expect(await (await move("one")).json()).toEqual({ error: "daily spend cap reached" });
    upstream.mockResolvedValue(Response.json({ video_url: "https://v3b.fal.media/loop.mp4" }));
    mocks.downloadDescentVideo.mockRejectedValue(new Error("gone"));
    expect((await move("one")).status).toBe(502);
    expect(mocks.setLessonLoop).not.toHaveBeenCalled();
    expect(mocks.releaseIdempotencyKey).toHaveBeenCalledTimes(2); // the reader can try again
    expect(mocks.releaseIdempotencyKey.mock.lastCall).toEqual(mocks.claimIdempotencyKey.mock.lastCall);
  });

  it("cannot be claimed by a page that a client saves", () => {
    expect(cleanLesson({ ...lesson, loop: "someone/else.mp4" })).toEqual(lesson);
  });
});

describe("the order for the next page", () => {
  const order = async (body: object) => {
    await generate(post({ session_id: "s1", query: "How does a steam engine work?", mode: "tap", ...body }));
    return JSON.parse(upstream.mock.lastCall![1].body as string);
  };

  it("tells what the reader has read, the first page first, and keeps the look of the book", async () => {
    const sent = await order({ current_node_id: "two" });
    expect(sent.trail).toEqual([
      { title: "Steam Engines", text: lesson.text, labels: lesson.labels },
      { title: "Inside the Piston", text: inside.text, labels: inside.labels },
    ]);
    expect(sent.session_style_anchor).toBe("Ink on cream paper");
    expect(mocks.resolveEntitiesForPrompt).not.toHaveBeenCalled();
    expect((await order({ current_node_id: "two", session_style_anchor: "Pixel art" })).session_style_anchor).toBe("Pixel art");
  });

  it("tells what the last picture shows, and only this one: the next page shows the same things", async () => {
    const saved = { id: "three", session_id: "s1", parent_id: "one", page_title: "The Valve", lesson: { ...inside, scene: "A valve." }, image_key: "s1/three.jpg" };
    const known = mocks.getNode.getMockImplementation() as (id: string) => Promise<object | null>;
    mocks.getNode.mockImplementation(async (id: string) => (id === "three" ? saved : known(id)));
    const { trail } = await order({ current_node_id: "three" });
    expect(trail.map((page: { scene?: string }) => page.scene)).toEqual([undefined, "A valve."]);
  });

  it("carries the picture of the last page, so that the next page shows the same thing", async () => {
    mocks.inlineStoredKey.mockImplementation(async (key: string) => `data:image/jpeg;base64,${key}`);
    const sent = await order({ current_node_id: "two" });
    expect(sent.condition_image_urls).toEqual(["data:image/jpeg;base64,s1/two.jpg"]);
    expect(sent.condition_roles).toEqual(["page"]);
    mocks.inlineStoredKey.mockResolvedValue(null);
    const without = await order({ current_node_id: "two" });
    expect(without.trail).toHaveLength(2);
    expect(without).not.toHaveProperty("condition_image_urls");
  });

  it("never takes that list from the browser, nor from the page of somebody else", async () => {
    const trail = [{ title: "Forged", text: "Forged", labels: [] }];
    expect(await order({ current_node_id: "town", trail })).not.toHaveProperty("trail");
    expect(await order({ current_node_id: "alien", trail })).not.toHaveProperty("trail");
    expect(mocks.resolveEntitiesForPrompt).toHaveBeenCalled();
  });

  it("starts a new book for a typed question", async () => {
    expect(await order({ mode: "query", current_node_id: "two" })).not.toHaveProperty("trail");
  });
});
