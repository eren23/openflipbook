import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXAMPLES } from "@/lib/examples";
import CreatorWorkspace from "./creator-workspace";
vi.mock("./creator-notebook", () => ({ default: ({ title, onClose }: { title: string; onClose: () => void }) => <div role="dialog" aria-label={title}><button onClick={onClose}>Close notebook</button></div> }));
const world = { id: "s1", title: "Harbor", image_url: "/saved.jpg", node_count: 2, pinned: false, archived: false, last_opened_at: "2026-09-09T00:00:00Z", resume_node_id: "n1" };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
describe("creator workspace", () => {
  it("shows artwork beside 3D Continue without changing either saved position or starting generation", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ worlds: [{ ...world, resume_place_id: "inn", resume_view: "walk", place_count: 2 }], next_cursor: null })));
    render(<CreatorWorkspace/>); await screen.findByRole("article");
    expect(screen.getByRole("link", { name: "Continue" }).getAttribute("href")).toBe("/sketch/world?world=s1&place=inn&view=walk");
    expect(screen.getByRole("link", { name: "Explore artwork" }).getAttribute("href")).toBe("/play?continue=s1&node=n1");
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });
  it("does not offer an artwork resume for a source-free world with no saved image nodes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ worlds: [{ ...world, node_count: 0, resume_node_id: null, resume_place_id: "inn", place_count: 1 }], next_cursor: null })));
    render(<CreatorWorkspace/>); await screen.findByRole("article");
    expect(screen.queryByRole("link", { name: "Explore artwork" })).toBeNull();
    expect(screen.getByRole("link", { name: "Continue" }).getAttribute("href")).toBe("/sketch/world?world=s1&place=inn");
  });
  it("loads saved artwork and resume links, opens notebook, and recovers missing previews", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(json({ worlds: [world], next_cursor: null }))));
    render(<CreatorWorkspace />); await screen.findByRole("article");
    expect(screen.getByRole("link", { name: "Continue" }).getAttribute("href")).toBe("/play?continue=s1&node=n1");
    fireEvent.error(screen.getByRole("img", { name: "Harbor" })); expect(screen.getByLabelText("Preview unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open notebook" })); expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close notebook" })); expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("pins, renames, archives and restores with metadata-only requests", async () => {
    let current = { ...world };
    const fetcher = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") { current = { ...current, ...JSON.parse(String(init.body)) }; return json({ saved: true }); }
      const archive = new URL(url, "http://local").searchParams.get("archived") === "true";
      return json({ worlds: current.archived === archive ? [current] : [], next_cursor: null });
    }); vi.stubGlobal("fetch", fetcher); render(<CreatorWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Pin world" })); await screen.findByRole("button", { name: "Unpin world" });
    fireEvent.click(screen.getByRole("button", { name: "Rename world" })); fireEvent.change(screen.getByRole("textbox", { name: "World title" }), { target: { value: "New harbor" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel rename" })); expect(screen.getByRole("heading", { name: "Harbor" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Rename world" })); fireEvent.change(screen.getByRole("textbox", { name: "World title" }), { target: { value: "New harbor" } }); fireEvent.click(screen.getByRole("button", { name: "Save title" })); await screen.findByRole("heading", { name: "New harbor" });
    fireEvent.click(screen.getByRole("button", { name: "Archive world" })); await screen.findByText("No saved worlds in this browser");
    fireEvent.click(screen.getByRole("tab", { name: "Archived" })); fireEvent.click(await screen.findByRole("button", { name: "Restore world" })); await screen.findByText("No archived worlds");
    expect(fetcher.mock.calls.every(([url]) => String(url).startsWith("/api/creator/"))).toBe(true);
  });
  it("paginates and resets the result set when search changes", async () => {
    const fetcher = vi.fn().mockImplementation(async (url: string) => {
      const params = new URL(url, "http://local").searchParams;
      if (params.get("q")) return json({ worlds: [], next_cursor: null });
      return params.get("cursor") ? json({ worlds: [{ ...world, id: "s2", title: "Tower", image_url: null, node_count: 1 }], next_cursor: null }) : json({ worlds: [world], next_cursor: "20" });
    }); vi.stubGlobal("fetch", fetcher); render(<CreatorWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more" })); await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(2));
    fireEvent.change(screen.getByRole("textbox", { name: "Search worlds" }), { target: { value: "unknown" } }); await screen.findByText("No matching worlds"); expect(screen.queryByRole("article")).toBeNull();
  });
  it("starts with a question and with finished pages, and the worlds come next", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ worlds: [world], next_cursor: null })));
    render(<CreatorWorkspace />); await screen.findByRole("article");
    const box = screen.getByRole("textbox", { name: "Ask anything, or describe a place…" });
    expect([box.closest("form")!.getAttribute("action"), box.getAttribute("name")]).toEqual(["/play", "q"]);
    const go = vi.spyOn(screen.getByRole<HTMLButtonElement>("button", { name: "Go" }), "click").mockImplementation(() => {});
    fireEvent.keyDown(box, { key: "Enter" });
    expect(go).toHaveBeenCalledTimes(1);
    const pages = within(screen.getByRole("list", { name: "Finished pages" })).getAllByRole("link");
    expect(pages.map(link => link.getAttribute("href"))).toEqual(EXAMPLES.map(page => `/play?example=${page.id}`));
    expect(pages[0]!.textContent).toBe(EXAMPLES[0]!.question);
    expect(screen.getAllByRole("heading").map(h => h.textContent).slice(0, 2)).toEqual(["What do you want to know?", "My Worlds"]);
  });
  it("offers the Create studio only when it is on, and carries an idea to it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ worlds: [world], next_cursor: null })));
    const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
    const view = render(<CreatorWorkspace />); await screen.findByRole("article");
    expect(screen.queryByRole("region", { name: "Create" })).toBeNull();
    view.unmount(); vi.stubEnv("NEXT_PUBLIC_CREATE_STUDIO", "1");
    render(<CreatorWorkspace />); await screen.findByRole("article");
    const studio = screen.getByRole("region", { name: "Create" });
    expect(screen.getByRole("region", { name: "My Worlds" }).compareDocumentPosition(studio)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const idea = screen.getByRole("textbox", { name: "Describe an idea" });
    fireEvent.change(idea, { target: { value: "  " } }); fireEvent.submit(idea.closest("form")!);
    expect(assign).not.toHaveBeenCalled();
    fireEvent.change(idea, { target: { value: "How do tides work?" } }); fireEvent.submit(idea.closest("form")!);
    expect(sessionStorage.getItem("ofb-idea")).toBe("How do tides work?");
    expect(assign).toHaveBeenCalledWith("/create?open=prompt");
    vi.spyOn(sessionStorage, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    fireEvent.submit(idea.closest("form")!);
    expect(assign).toHaveBeenLastCalledWith("/create?open=start");
  });
  describe("starter cities", () => {
    const button = () => screen.findByRole("button", { name: "Explore Meridian" });
    const list = (...worlds: object[]) => json({ worlds, next_cursor: null });
    it("stays hidden until the explorer is on", async () => {
      vi.stubEnv("NEXT_PUBLIC_CITY_EXPLORER", "");
      vi.stubGlobal("fetch", vi.fn(async () => list(world)));
      render(<CreatorWorkspace />); await screen.findByRole("article");
      expect(screen.queryByRole("region", { name: "Meridian" })).toBeNull();
    });
    it("copies the city once, opens it, and explains a failure", async () => {
      vi.stubEnv("NEXT_PUBLIC_CITY_EXPLORER", "1");
      const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
      const fetcher = vi.fn(async (url: string) => {
        if (url.includes("/worlds")) return list(world);
        return url.endsWith("/identity") ? json({ ready: true }) : json({ session_id: "copy", node: "street" });
      });
      vi.stubGlobal("fetch", fetcher); render(<CreatorWorkspace />);
      fetcher.mockImplementationOnce(async () => json({ error: "Persistence is not configured" }, 503));
      fireEvent.click(await button());
      expect((await screen.findByRole("alert")).textContent).toBe("Persistence is not configured");
      expect(assign).not.toHaveBeenCalled();
      fireEvent.click(await button());
      await waitFor(() => expect(assign).toHaveBeenCalledWith("/explore/copy?node=street"));
      expect(screen.queryByRole("alert")).toBeNull();
      expect(fetcher.mock.calls.slice(-2).map(([url]) => url)).toEqual(["/api/creator/identity", "/api/creator/starters/meridian"]);
    });
    it("resumes a saved city and leaves search results and the archive alone", async () => {
      vi.stubEnv("NEXT_PUBLIC_CITY_EXPLORER", "1");
      vi.stubGlobal("fetch", vi.fn(async () => list({ ...world, starter: "meridian" })));
      render(<CreatorWorkspace />); await screen.findByRole("article");
      expect(screen.getByRole("link", { name: "Resume Meridian" }).getAttribute("href")).toBe("/explore/s1?node=n1");
      expect(screen.getByRole("link", { name: "Continue" }).getAttribute("href")).toBe("/explore/s1?node=n1");
      expect(screen.getByRole("link", { name: "Explore artwork" }).getAttribute("href")).toBe("/play?continue=s1&node=n1");
      fireEvent.change(screen.getByRole("textbox", { name: "Search worlds" }), { target: { value: "harbor" } });
      expect(screen.queryByRole("region", { name: "Meridian" })).toBeNull();
      fireEvent.change(screen.getByRole("textbox", { name: "Search worlds" }), { target: { value: "" } });
      fireEvent.click(screen.getByRole("tab", { name: "Archived" }));
      expect(screen.queryByRole("region", { name: "Meridian" })).toBeNull();
    });
  });
  it("reports load, configuration and mutation errors with recovery", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(json({ error: "Unavailable" }, 503)).mockResolvedValueOnce(json({ worlds: [world], next_cursor: null })).mockResolvedValueOnce(json({ error: "Save failed" }, 503)); vi.stubGlobal("fetch", fetcher);
    const view = render(<CreatorWorkspace />); await screen.findByText("Unavailable"); fireEvent.click(screen.getByRole("button", { name: "Retry" })); fireEvent.click(await screen.findByRole("button", { name: "Pin world" })); await screen.findByText("Save failed");
    view.unmount(); fetcher.mockResolvedValue(json({ error: "Persistence is not configured" }, 503)); render(<CreatorWorkspace />); await screen.findByRole("link", { name: "Open status" });
  });
});
