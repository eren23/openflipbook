import { beforeEach, describe, expect, it, vi } from "vitest";

// A page that explains keeps its words, and the next page knows what was read.

const mocks = vi.hoisted(() => ({
  getNode: vi.fn(),
  insertNode: vi.fn(),
  setCheckWaived: vi.fn(),
  setNodeDescentClip: vi.fn(),
  recordError: vi.fn(),
  requireOwner: vi.fn(),
  verifyOwnerReadonly: vi.fn(),
  inlineStoredImage: vi.fn(),
  inlineStoredKey: vi.fn(),
  uploadJpeg: vi.fn(),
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
vi.mock("@/lib/env", () => ({
  readServerEnv: () => ({ MONGODB_URI: "mongodb://test", MONGODB_DB: "test", R2_BUCKET: "test" }),
}));

import { POST as generate } from "@/app/api/generate-page/route";
import { POST as save } from "@/app/api/nodes/route";
import { cleanLesson } from "@/lib/lesson";

const lesson = { text: "Fire turns water into steam.", labels: ["Boiler", "Piston"], style: "Ink on cream paper" };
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
    one: { id: "one", session_id: "s1", parent_id: null, page_title: "Steam Engines", lesson, image_key: "s1/one.jpg" },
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

  it.each([undefined, null, "text", {}, { text: "  " }, { text: 7, labels: [] }])("are no words: %j", async (value) => {
    await save(post({ ...page, lesson: value }));
    expect(mocks.insertNode.mock.calls[0]![0]).not.toHaveProperty("lesson");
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
