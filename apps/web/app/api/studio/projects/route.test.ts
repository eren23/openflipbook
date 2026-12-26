import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as StudioProjectsServer from "@/lib/studio-projects-server";
import { GET as listProjects, POST as saveProject } from "./route";
import { GET as getProject } from "./[id]/route";

const mockConfigured = vi.fn(() => true);
const mockGetExisting = vi.fn();
const mockGetOrCreate = vi.fn();
const mockList = vi.fn();
const mockSave = vi.fn();
const mockLoad = vi.fn();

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
  };
});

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
    const unconf = await saveProject(new Request("http://test/api/studio/projects", { method: "POST", body: "{}" }));
    expect(unconf.status).toBe(503);

    const bad = await saveProject(new Request("http://test/api/studio/projects", { method: "POST", body: "{}" }));
    expect(bad.status).toBe(400);

    mockGetOrCreate.mockResolvedValueOnce("owner-1");
    mockSave.mockResolvedValueOnce({ id: "b1", name: "Harbor", count: 1, time: 20 });
    const ok = await saveProject(
      new Request("http://test/api/studio/projects", {
        method: "POST",
        body: JSON.stringify({ id: "b1", active: "p1", pages: [{ id: "p1", title: "Harbor" }] }),
      }),
    );
    expect(ok.status).toBe(200);

    mockGetOrCreate.mockResolvedValueOnce("owner-2");
    mockSave.mockRejectedValueOnce(new Error("forbidden"));
    const forb = await saveProject(
      new Request("http://test/api/studio/projects", {
        method: "POST",
        body: JSON.stringify({ id: "b1", active: "p1", pages: [{ id: "p1", title: "Harbor" }] }),
      }),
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
});
