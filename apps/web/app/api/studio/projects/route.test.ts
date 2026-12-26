import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as StudioProjectsServer from "@/lib/studio-projects-server";
import { GET as listProjects, POST as saveProject } from "./route";
import { DELETE as deleteProject, GET as getProject } from "./[id]/route";

const mockConfigured = vi.fn(() => true);
const mockGetExisting = vi.fn();
const mockGetOrCreate = vi.fn();
const mockList = vi.fn();
const mockSave = vi.fn();
const mockLoad = vi.fn();
const mockDelete = vi.fn();

vi.mock("@/lib/session-owner", () => ({
  getExistingOwnerToken: () => mockGetExisting(),
  getOrCreateOwnerToken: () => mockGetOrCreate(),
}));

vi.mock("@/lib/studio-projects-server", async () => {
  const actual = await vi.importActual<typeof StudioProjectsServer>(
    "@/lib/studio-projects-server",
  );
  return {
    ...actual,
    studioPersistenceConfigured: () => mockConfigured(),
    listStudioProjects: (...args: unknown[]) => mockList(...args),
    saveStudioProject: (...args: unknown[]) => mockSave(...args),
    loadStudioProject: (...args: unknown[]) => mockLoad(...args),
    deleteStudioProject: (...args: unknown[]) => mockDelete(...args),
  };
});

const URL_ = "http://test/api/studio/projects";
const json = { "content-type": "application/json" };
const post = (body: string, headers: Record<string, string> = json) => new Request(URL_, { method: "POST", body, headers });

describe("studio projects API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfigured.mockReturnValue(true);
  });

  it("lists projects for current owner or returns empty when unconfigured/anonymous", async () => {
    mockConfigured.mockReturnValueOnce(false);
    const unconf = await listProjects();
    expect(await unconf.json()).toEqual({ projects: [], persisted: false });

    mockGetExisting.mockResolvedValueOnce(null);
    const anon = await listProjects();
    expect(await anon.json()).toEqual({ projects: [], persisted: true });

    mockGetExisting.mockResolvedValueOnce("owner-1");
    mockList.mockResolvedValueOnce([{ id: "b1", name: "Meridian", count: 2, time: 10 }]);
    const res = await listProjects();
    expect(await res.json()).toEqual({
      projects: [{ id: "b1", name: "Meridian", count: 2, time: 10 }],
      persisted: true,
    });
  });

  it("saves valid projects and rejects invalid or forbidden payloads", async () => {
    mockConfigured.mockReturnValueOnce(false);
    const unconf = await saveProject(post("{}"));
    expect(unconf.status).toBe(503);

    const bad = await saveProject(post("{}"));
    expect(bad.status).toBe(400);

    mockGetOrCreate.mockResolvedValueOnce("owner-1");
    mockSave.mockResolvedValueOnce({ id: "b1", name: "Harbor", count: 1, time: 20 });
    const ok = await saveProject(
      post(JSON.stringify({ id: "b1", active: "p1", pages: [{ id: "p1", title: "Harbor" }] })),
    );
    expect(ok.status).toBe(200);

    mockGetOrCreate.mockResolvedValueOnce("owner-2");
    mockSave.mockRejectedValueOnce(new Error("forbidden"));
    const forb = await saveProject(
      post(JSON.stringify({ id: "b1", active: "p1", pages: [{ id: "p1", title: "Harbor" }] })),
    );
    expect(forb.status).toBe(403);
  });

  it("loads a single project by id with owner checks", async () => {
    mockConfigured.mockReturnValueOnce(false);
    const unconf = await getProject(new Request("http://test"), { params: Promise.resolve({ id: "b1" }) });
    expect(unconf.status).toBe(503);

    const badId = await getProject(new Request("http://test"), { params: Promise.resolve({ id: "../bad" }) });
    expect(badId.status).toBe(400);

    mockGetExisting.mockResolvedValueOnce(null);
    const noOwner = await getProject(new Request("http://test"), { params: Promise.resolve({ id: "b1" }) });
    expect(noOwner.status).toBe(404);

    mockGetExisting.mockResolvedValueOnce("owner-1");
    mockLoad.mockResolvedValueOnce(null);
    const missing = await getProject(new Request("http://test"), { params: Promise.resolve({ id: "b1" }) });
    expect(missing.status).toBe(404);

    mockGetExisting.mockResolvedValueOnce("owner-1");
    mockLoad.mockResolvedValueOnce({ id: "b1", active: "p1", pages: [{ id: "p1", title: "Harbor" }] });
    const found = await getProject(new Request("http://test"), { params: Promise.resolve({ id: "b1" }) });
    expect(found.status).toBe(200);
    expect((await found.json()).project.id).toBe("b1");
  });

  it("answers 413 from Content-Length before it reads the body", async () => {
    const req = {
      url: URL_,
      headers: new Headers({ ...json, "content-length": String(151 * 1024 * 1024) }),
      get body(): never {
        throw new Error("read");
      },
    } as unknown as Request;
    expect((await saveProject(req)).status).toBe(413);
    expect(mockSave).not.toHaveBeenCalled();
  });

  it("refuses a write from another origin or without JSON", async () => {
    // A test Request drops the Origin header, so give the headers on their own.
    const foreign = { url: URL_, headers: new Headers({ ...json, origin: "http://evil" }) } as Request;
    expect((await saveProject(foreign)).status).toBe(403);
    expect((await saveProject(post("{}", { "content-type": "text/plain" }))).status).toBe(415);
  });

  it.each([
    ["limit", 409, /50/],
    ["full", 422, /60 pages/],
  ])("answers a clear error for %s", async (cause, status, text) => {
    mockSave.mockRejectedValueOnce(new Error(cause));
    const res = await saveProject(post(JSON.stringify({ id: "b1", active: "p1", pages: [{ id: "p1" }] })));
    expect(res.status).toBe(status);
    expect((await res.json()).error).toMatch(text);
  });

  it("deletes one project of the owner only", async () => {
    const context = { params: Promise.resolve({ id: "b1" }) };
    const request = () => new Request(URL_ + "/b1", { method: "DELETE", headers: json });
    mockGetExisting.mockResolvedValueOnce(null);
    expect((await deleteProject(request(), context)).status).toBe(404);
    mockGetExisting.mockResolvedValueOnce("owner-1");
    mockDelete.mockResolvedValueOnce(true);
    expect((await deleteProject(request(), context)).status).toBe(200);
    expect(mockDelete).toHaveBeenCalledWith("owner-1", "b1");
  });
});
