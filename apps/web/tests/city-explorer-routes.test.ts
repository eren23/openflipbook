// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import type * as Creator from "@/lib/creator";

const mocks = vi.hoisted(() => ({
  read: vi.fn(), inspect: vi.fn(), apply: vi.fn(),
  owner: vi.fn(), saved: vi.fn(), map: vi.fn(), save: vi.fn(), node: vi.fn(), walks: vi.fn(),
}));
vi.mock("@/lib/world-import", () => ({ readWorldImport: mocks.read, inspectWorldImport: mocks.inspect, applyWorldImport: mocks.apply }));
vi.mock("@/lib/creator", async original => ({ ...(await original<typeof Creator>()), requireCreator: mocks.owner }));
vi.mock("@/lib/world-map", () => ({ getWorldMap: mocks.map, upsertEntityGeos: mocks.save }));
vi.mock("@/lib/db", () => ({ getNode: mocks.node, getDb: vi.fn() }));
vi.mock("@/lib/city-build", () => ({ readyPlaces: mocks.walks }));
import { GET, POST as mark } from "@/app/api/creator/worlds/[sessionId]/explore/route";
import { POST as open } from "@/app/api/creator/starters/[id]/route";
import { CreatorError } from "@/lib/creator-error";
import { STARTERS } from "@/lib/starters";
import { archiveHash } from "@/lib/world-import-archive";

const request = (body: unknown = {}, headers: Record<string, string> = {}) => new Request("http://localhost/api", {
  method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const city = (id: string) => ({ params: Promise.resolve({ id }) });
const world = { params: Promise.resolve({ sessionId: "world" }) };
const box = { x_pct: .1, y_pct: .2, w_pct: .1, h_pct: .2 };
const { digest } = STARTERS.meridian;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_CITY_EXPLORER", "1");
  mocks.read.mockRejectedValue(new CreatorError("Import preview not found", 404));
  mocks.apply.mockResolvedValue({ session_id: "session_copy", status: "applied" });
  mocks.owner.mockResolvedValue({ collection: () => ({ findOne: mocks.saved }) });
  mocks.saved.mockResolvedValue({ resume_node_id: "map" });
  mocks.map.mockResolvedValue({ entities: [{ id: "tower" }] });
  mocks.walks.mockResolvedValue({ map: "city_1" });
  mocks.save.mockImplementation(async (_: string, geos: unknown[]) => ({ entities: geos }));
  mocks.node.mockResolvedValue({ id: "map", session_id: "world", parent_id: null, scene_view: null, image_key: "map.png" });
});

it("keeps both routes closed until the switch is on", async () => {
  vi.stubEnv("NEXT_PUBLIC_CITY_EXPLORER", "");
  for (const response of [await open(request(), city("meridian")), await GET(new Request("http://localhost"), world), await mark(request({ node: "map", box, label: "Quay" }), world)]) {
    expect(response.status).toBe(404);
  }
  expect(mocks.inspect).not.toHaveBeenCalled();
  expect(mocks.owner).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});

it("imports the shipped archive once and opens the private copy again later", async () => {
  const first = await open(request(), city("meridian"));
  expect(await first.json()).toEqual({ session_id: "session_copy", node: "map" });
  const [requestId, bytes] = mocks.inspect.mock.calls[0]!;
  expect([requestId, archiveHash(bytes)]).toEqual(["starter_meridian_v1", digest]);
  expect(mocks.apply).toHaveBeenCalledWith("starter_meridian_v1", digest);
  mocks.read.mockResolvedValue({ status: "applied" });
  mocks.saved.mockResolvedValue({ resume_node_id: null, artwork_node_id: "street" });
  expect(await (await open(request(), city("meridian"))).json()).toEqual({ session_id: "session_copy", node: "street" });
  expect(mocks.inspect).toHaveBeenCalledTimes(1);
  expect(mocks.owner).toHaveBeenCalledWith("session_copy");
});

it("continues an import that stopped after the preview", async () => {
  mocks.read.mockResolvedValue({ status: "preview" });
  expect((await open(request(), city("meridian"))).status).toBe(200);
  expect(mocks.inspect).toHaveBeenCalledTimes(1);
});

it("refuses unknown cities, other origins and a missing owner cookie", async () => {
  for (const id of ["atlantis", "toString", "../secret"]) expect((await open(request(), city(id))).status).toBe(404);
  expect((await open(request({}, { origin: "https://elsewhere.test" }), city("meridian"))).status).toBe(403);
  expect(mocks.inspect).not.toHaveBeenCalled();
  mocks.read.mockRejectedValue(new CreatorError("Initialize this browser's workspace before importing", 409));
  expect((await open(request(), city("meridian"))).status).toBe(409);
  expect(mocks.apply).not.toHaveBeenCalled();
});

it("shows landmarks to the owner and offers generation only with strict identity and a backend", async () => {
  vi.stubEnv("MODAL_API_URL", "http://backend");
  vi.stubEnv("WORLD_IDENTITY_STRICT", "");
  const read = async () => (await GET(new Request("http://localhost"), world)).json();
  expect(await read()).toEqual({ places: [{ id: "tower" }], canGenerate: false, walks: { map: "city_1" } });
  expect(mocks.walks).toHaveBeenCalledWith("world");
  vi.stubEnv("WORLD_IDENTITY_STRICT", "true");
  expect(await read()).toMatchObject({ canGenerate: true });
  vi.stubEnv("MODAL_API_URL", "");
  expect(await read()).toMatchObject({ canGenerate: false });
  mocks.owner.mockRejectedValue(new CreatorError("This world is not owned by this browser", 403));
  expect((await GET(new Request("http://localhost"), world)).status).toBe(403);
});

it("saves a marked landmark with its place on the map", async () => {
  const response = await mark(request({ node: "map", box: { ...box, extra: "no" }, label: "  Quay  " }), world);
  const { id, places } = await response.json();
  expect(places).toEqual([expect.objectContaining({ id, label: "Quay", identity_anchor: { node_id: "map", image_key: "map.png", bbox: box } })]);
  expect(mocks.save).toHaveBeenCalledWith("world", [expect.objectContaining({ id })]);
});

it("refuses marks without a name, a region or a current map of this world", async () => {
  const send = async (body: unknown) => (await mark(request(body), world)).status;
  const good = { node: "map", box, label: "Quay" };
  for (const bad of [{ ...good, node: "../map" }, { ...good, box: { ...box, w_pct: 2 } }, { ...good, label: " " }, { ...good, label: "x".repeat(161) }, { ...good, label: 4 }, null]) {
    expect(await send(bad)).toBe(400);
  }
  for (const node of [null, { id: "map", session_id: "other" }, { id: "map", session_id: "world", scene_outdated: true }]) {
    mocks.node.mockResolvedValueOnce(node);
    expect(await send(good)).toBe(409);
  }
  mocks.node.mockResolvedValueOnce({ id: "street", session_id: "world", parent_id: "map", scene_view: { level: "eye" } });
  expect(await send(good)).toBe(422);
  expect(mocks.save).not.toHaveBeenCalled();
});
