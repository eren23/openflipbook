// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/world/[sessionId]/evidence/route";
import { CreatorError } from "./creator-error";
import { filterEvidence, prepareEvidence } from "./render-evidence";

const mock = vi.hoisted(() => ({ owner: vi.fn(), insertOne: vi.fn(), findOne: vi.fn(), find: vi.fn(), deleteMany: vi.fn() }));
vi.mock("./creator", async original => ({ ...await original<object>(), requireCreator: mock.owner }));
const session = { params: Promise.resolve({ sessionId: "city" }) };
const get = (query = "") => GET(new Request("http://localhost/api/world/city/evidence" + query), session);
const tap = JSON.stringify({ session_id: "city", mode: "tap" });
const picture = { type: "private_evidence", data_url: "data:image/jpeg;base64,YWJj", role: "region" };
const line = (body: object) => "data: " + JSON.stringify(body) + "\n\n";

beforeEach(() => {
  vi.resetAllMocks();
  mock.owner.mockResolvedValue({ collection: () => mock });
  stored([]);
  vi.unstubAllEnvs();
});
function stored(records: object[]) {
  mock.find.mockReturnValue({ sort: () => ({ limit: () => ({ toArray: async () => records }), toArray: async () => records }) });
}
const filtered = (text: string, writer: Parameters<typeof filterEvidence>[1]) =>
  new Response(filterEvidence(new Response(text).body!, writer)).text();

it("limits capture to the existing owner and strips the client flag", async () => {
  mock.owner.mockRejectedValue(new CreatorError("Denied", 403));
  const result = await prepareEvidence(JSON.stringify({ ...JSON.parse(tap), capture_evidence: true }), "id");
  expect(result).toEqual({ raw: tap });
  expect(await prepareEvidence("broken", "id")).toEqual({ raw: "broken" });
  expect(await prepareEvidence("null", "id")).toEqual({ raw: "null" });
  expect(await prepareEvidence("{}", "id")).toEqual({ raw: "{}" });
  expect((await get()).status).toBe(403);
  expect(mock.find).not.toHaveBeenCalled();
});

it("keeps the original bytes and removes private frames split on any byte boundary", async () => {
  const request = await prepareEvidence(tap, "trace");
  expect(JSON.parse(request.raw).capture_evidence).toBe(true);
  const event = line({ type: "status", title: "Lumière ⛵" });
  const result = line({ type: "error", reason: "changed door" });
  const text = event + line(picture) + line({ ...picture, role: "rejected", attempt: 2 }) + result;
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const response = await new Response(filterEvidence(stream, request.writer!)).text();
  expect(response.replace(/\n+/g,"\n")).toBe((event + result).replace(/\n+/g,"\n"));
  expect(mock.insertOne).toHaveBeenCalledTimes(2);
  expect(mock.insertOne.mock.calls[0]![0]).toMatchObject({
    session_id: "city", trace_id: "trace", role: "region", bytes: 3, data_url: picture.data_url,
    sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  });
  expect(mock.insertOne.mock.calls[1]![0]).toMatchObject({ role: "rejected", attempt: 2 });
});

it("never forwards invalid frames, incomplete private data or a failed write", async () => {
  const { writer } = await prepareEvidence(tap, "trace");
  mock.insertOne.mockRejectedValue(new Error("storage offline"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const bad = [{ role: "other" }, { role: "rejected" }, { data_url: "https://example.org" },
    { data_url: "data:image/png;base64,!" }, { data_url: null }, {}];
  const stream = new Response(bad.map(value => line({ ...picture, ...value })).join("") + ": heart\n" + line(picture).slice(0, -4));
  const result = await new Response(filterEvidence(stream.body!, writer!)).text();
  expect(result.trim()).toBe(": heart");
  expect(mock.insertOne).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledTimes(bad.length);
  warn.mockRestore();
});

it("limits each response to sixteen images", async () => {
  const { writer } = await prepareEvidence(tap, "trace");
  for (let i=0; i<16; i++) await writer!(picture);
  await expect(writer!(picture)).rejects.toThrow("format");
  expect(mock.insertOne).toHaveBeenCalledTimes(16);
});

it("lists private metadata and requires the same world to retrieve the image", async () => {
  const response = await get("?trace=abc");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ records: [] });
  expect(mock.find).toHaveBeenCalledWith({ session_id: "city", trace_id: "abc" }, { projection: { data_url: 0 } });
  expect((await get("?id=bad.id")).status).toBe(400);
  expect((await get("?id=other")).status).toBe(404);
  mock.findOne.mockResolvedValue(picture);
  expect(await (await get("?id=a")).json()).toEqual({ record: picture });
  expect(mock.findOne).toHaveBeenLastCalledWith({ _id: "a", session_id: "city" });
});

it("suppresses unexpected private frames when capture is off", async () => {
  const text = line(picture) + ': keepalive\n\ndata: {"type":"final"}';
  const filtered = await new Response(filterEvidence(new Response(text).body!)).text();
  expect(filtered.trim()).toBe(': keepalive\n\ndata: {"type":"final"}');
});

it.each(["0", "false"])("captures and stores nothing with RENDER_EVIDENCE=%s", async value => {
  vi.stubEnv("RENDER_EVIDENCE", value);
  const result = await prepareEvidence(tap, "trace");
  expect(result).toEqual({ raw: tap });
  expect(mock.owner).not.toHaveBeenCalled();
});

it("keeps one world under 200 MB, oldest first, with one query for each stream", async () => {
  const MB = 1024 * 1024;
  stored([{ _id: "new", bytes: 150 * MB }, { _id: "older", bytes: 60 * MB }, { _id: "oldest", bytes: 1 }]);
  const { writer } = await prepareEvidence(tap, "trace");
  await filtered(line(picture) + line(picture) + line(picture), writer);
  await vi.waitFor(() => expect(mock.deleteMany).toHaveBeenCalledWith({ session_id: "city", _id: { $in: ["older", "oldest"] } }));
  expect(mock.find).toHaveBeenCalledTimes(1);
  expect(mock.find).toHaveBeenCalledWith({ session_id: "city" }, { projection: { bytes: 1 } });
});

it("does not hold the final frame for a write that never ends", async () => {
  mock.insertOne.mockReturnValue(new Promise(() => {}));
  const { writer } = await prepareEvidence(tap, "trace");
  const final = line({ type: "final" });
  expect((await filtered(line(picture) + final, writer)).trim()).toBe(final.trim());
}, 1000);

it("parses only lines that can be private, and every unfinished line", async () => {
  const parse = vi.spyOn(JSON, "parse");
  const preview = line({ type: "progress", image: "x".repeat(1000) });
  expect(await filtered(preview, undefined)).toBe(preview);
  expect(parse).not.toHaveBeenCalled();
  parse.mockRestore();
  expect(await filtered(preview + 'data: {"type":"priv', undefined)).toBe(preview);
});
