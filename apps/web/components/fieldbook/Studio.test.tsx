import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  button, choose, city, click, describePicture, drag, draft, harbor, memoryDatabase, openStudio, picture, pictureFile, service,
  studioBrowser, title, type,
} from "@/tests/fixtures/studio";
import { branch, makeBook, MAX_PAGES, portable, readBook, type Book } from "./book";
import { panoramaTrack } from "./camera/track";
import * as images from "./images";
import { restore, saveBook, titles } from "./library";
import { localPage, type Draft } from "./workflow";

beforeEach(() => studioBrowser());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const escape = (el: HTMLElement) => fireEvent(el, new Event("cancel", { cancelable: true }));
function leaves() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return !event.defaultPrevented;
}
async function explain() {
  await click("More ways to explore");
  await click(/^Explain/);
  await click("Generate an explanation");
}

describe("a page that costs money", () => {
  it("does not close by accident while the service works on it", async () => {
    let finish!: (value: Draft) => void;
    const generate = vi.fn(() => new Promise<Draft>((resolve) => (finish = resolve)));
    openStudio({ client: service({ generate }) });
    expect(leaves()).toBe(true);
    await explain();
    const dialog = screen.getByRole("dialog", { name: "Generating one page…" });
    expect(within(dialog).queryByRole("button", { name: "Close" })).toBeNull();
    expect(dialog.textContent).toContain("The provider can charge for this page even if you stop.");
    escape(dialog);
    expect(leaves()).toBe(false);
    await act(async () => finish(draft()));
    expect(button("Keep on this device")).toBeTruthy();
  });

  it("stops only on request", async () => {
    let signal!: AbortSignal;
    const generate = vi.fn((_input: unknown, ac: AbortSignal) => {
      signal = ac;
      return new Promise<Draft>((_, reject) => ac.addEventListener("abort", () => reject(ac.reason)));
    });
    openStudio({ client: service({ generate }) });
    await explain();
    await click("Stop");
    expect(signal.aborted).toBe(true);
    expect(leaves()).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("waits for a decision after it arrives", async () => {
    openStudio({ client: service() });
    await explain();
    const dialog = screen.getByRole("dialog", { name: "Keep this page?" });
    expect(within(dialog).queryByRole("button", { name: "Close" })).toBeNull();
    escape(dialog);
    act(() => (dialog as HTMLDialogElement).close());
    expect((dialog as HTMLDialogElement).open).toBe(true);
    expect(leaves()).toBe(false);
    await click("Discard");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(leaves()).toBe(true);
    await title("Port of Tides");
  });

  it("returns to the result when a person closes the settings of the next view", async () => {
    openStudio({ client: service() });
    await click("Generate a view");
    await click("Generate this view");
    await click("Adjust view");
    expect(leaves()).toBe(false);
    await click("Close");
    expect(button("Keep on this device")).toBeTruthy();
  });

  it("is replaced only when a person says so", async () => {
    const generate = vi.fn().mockResolvedValueOnce(draft("First")).mockResolvedValueOnce(draft("Second"));
    openStudio({ client: service({ generate }) });
    await click("Generate a view");
    await click("Generate this view");
    await click("Adjust view");
    expect(screen.queryByRole("button", { name: "Generate this view" })).toBeNull();
    await click("Discard the result and generate again");
    expect(screen.getByText("After · Second")).toBeTruthy();
  });

  it("asks before the tab closes until the browser has saved the kept page", async () => {
    vi.stubGlobal("indexedDB", { open() { throw new Error("storage disabled"); } });
    openStudio({ client: service() });
    await explain();
    await click("Keep on this device");
    await screen.findByText("Storage unavailable · Download a copy");
    expect(leaves()).toBe(false);
    vi.stubGlobal("indexedDB", memoryDatabase());
    await click("Back one page");
    await screen.findByText("Saved on this device");
    expect(leaves()).toBe(true);
  });

  it("stays when the browser cannot save the open project and the person stays with it", async () => {
    vi.stubGlobal("indexedDB", { open() { throw new Error("storage disabled"); } });
    openStudio({ client: service() });
    await click("Waterwheel");
    await screen.findByText("Storage unavailable · Download a copy");
    await click("New");
    fireEvent.change(screen.getByLabelText("Your idea"), { target: { value: "How do tides work?" } });
    await click("Review idea");
    await click("Generate a page");
    await click("Keep on this device");
    expect(screen.getByRole("dialog", { name: "Keep a copy first" })).toBeTruthy();
    await click("Stay here");
    await click("Keep on this device");
    await click("Discard changes and switch");
    await title("New page");
  });
});

const art = () => describePicture(document.querySelector<HTMLImageElement>(".fb-art img")!.src);
const pages = () => within(screen.getByRole("navigation", { name: "All branches" })).getAllByRole("button");
const blob = async (spy: { mock: { calls: [Blob, string][] } }) => JSON.parse(await spy.mock.calls.at(-1)![0].text());
const downloads = () => vi.spyOn(images, "download").mockImplementation(() => {});
const file = (data: string) => new File([data], "book.json", { type: "application/json" });
const upload = (name: string, width?: number, height?: number) => {
  const size = [name, width ?? 1672, height ?? 941].join(":");
  return new File([size], name + ".png", { type: "image/png" });
};

describe("pages and branches", () => {
  it("follows a question from the waterwheel to the sketch, then compares two pages", async () => {
    openStudio();
    await click("Waterwheel");
    await click("Explain how it works");
    await title("From water to motion");
    await click("Explain how it works");
    await title("Why the small gear spins twice");
    await click("Find a related idea");
    await title("A solar system in brass");
    await click("See the sketch");
    await title("Sketch for an orrery");
    expect(pages()).toHaveLength(5);
    await click("Compare");
    const pair = () => [...document.querySelectorAll(".fb-pair figcaption")].map((el) => el.textContent);
    expect(pair()).toEqual(["Before · A solar system in brass", "After · Sketch for an orrery"]);
    fireEvent.change(screen.getByLabelText("Compare with"), {
      target: { value: screen.getByRole<HTMLOptionElement>("option", { name: "1 · Port of Tides" }).value },
    });
    expect(pair()[0]).toBe("Before · Port of Tides");
  });

  it("crops the original pixels and walks back and forward through the branch", async () => {
    openStudio();
    await click("Look closer");
    await title("Glasshouse");
    expect(art()).toEqual({ name: "canvas", width: 635, height: 461 });
    await click("Back one page");
    await title("Port of Tides");
    await click("Forward one page");
    await title("Glasshouse");
    fireEvent.click(pages()[0]!);
    await title("Port of Tides");
  });

  it("selects a tapped detail or a dragged box and names it", async () => {
    openStudio({ initial: makeBook(localPage(city, "City")) });
    const el = document.querySelector(".fb-art")!;
    await drag(el, [0.5, 0.5], [0.505, 0.5]);
    expect(screen.getByLabelText<HTMLInputElement>("Selection name").value).toBe("Selected detail");
    await drag(el, [0.2, 0.2], [0.6, 0.8]);
    type("Selection name", "Old bridge");
    const region = document.querySelector<HTMLElement>(".fb-region")!.style;
    expect([region.left, region.top, region.width, region.height].map(parseFloat).map(Math.round)).toEqual([20, 20, 40, 60]);
    fireEvent.pointerDown(el, { button: 0, isPrimary: true, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerCancel(el);
    fireEvent.pointerUp(el, { button: 0, isPrimary: true, pointerId: 1, clientX: 900, clientY: 400 });
    expect(screen.getByLabelText<HTMLInputElement>("Selection name").value).toBe("Old bridge");
  });

  it("keeps a note with its page", async () => {
    openStudio();
    await click("More ways to explore");
    await click("Write a note");
    const notes = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Page notes" });
    fireEvent.change(notes(), { target: { value: "Ask about the dome" } });
    await click("Save note");
    expect(screen.queryByRole("dialog")).toBeNull();
    await click("Ask about the dome");
    expect(notes().value).toBe("Ask about the dome");
  });

  it("does not lose a drawing when the project is full", async () => {
    let book: Book = harbor();
    const first = book.active;
    while (book.pages.length < MAX_PAGES) book = branch(book, localPage(city, "Copy"), first);
    openStudio({ initial: { ...book, active: first } });
    await click("More ways to explore");
    await click("Draw on picture");
    await drag(screen.getByLabelText("Drawing surface"), [0.2, 0.3], [0.7, 0.6]);
    await click("Keep drawing");
    expect(screen.getByRole("alert").textContent).toContain("60 pages");
    expect(button("Download PNG").disabled).toBe(false);
    await click("Dismiss");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("generated pages", () => {
  it("sends the picture, the selection and the instructions, and keeps the result as a branch", async () => {
    const client = service();
    openStudio({ client });
    await click("More ways to explore");
    await click(/^Look closer Imagine finer detail/);
    type("Generation instructions", "Show the brass hinges");
    expect(screen.getByText("Balanced · One attempt · Estimated $0.16")).toBeTruthy();
    await click("Generate a close-up");
    expect(client.generate).toHaveBeenCalledWith(
      expect.objectContaining({ intent: "closer", prompt: "Show the brass hinges" }),
      expect.any(AbortSignal),
      expect.any(String),
    );
    await click("Keep on this device");
    await title("New page");
    expect(pages()).toHaveLength(2);
  });

  it("shows why the service refused and keeps the instructions", async () => {
    const generate = vi.fn().mockRejectedValue(new Error("The spending limit is reached."));
    openStudio({ client: service({ generate }) });
    await explain();
    expect(screen.getByRole("alert").textContent).toContain("The spending limit is reached.");
    expect(screen.getByLabelText<HTMLTextAreaElement>("Generation instructions").value).toContain("Explain how");
  });

  it("keeps the result when My Worlds cannot save it", async () => {
    const result = draft();
    vi.mocked(result.save).mockRejectedValueOnce(new Error("Cannot save this page. Check My Worlds before you try again."));
    openStudio({ client: service({ generate: async () => result }) });
    await explain();
    await click("Keep in My Worlds");
    expect(screen.getByRole("alert").textContent).toContain("Cannot save this page");
    expect(screen.getByRole("link", { name: "Download picture" }).getAttribute("download")).toBe("picture.png");
    await click("Keep in My Worlds");
    await title("New page");
    await click("Open in editor");
    expect(screen.getByRole("link", { name: /Explore in Play/ }).getAttribute("href")).toBe("/play?continue=s1&node=n1");
    expect(screen.getByRole("link", { name: /Draw in Sketch/ }).getAttribute("href")).toBe("/sketch?source=n1");
    expect(screen.getByRole("link", { name: /Build a 3D world/ })).toBeTruthy();
  });

  it("uses one spending session for the retries of an idea and a new one for the next idea", async () => {
    const client = service();
    openStudio({ client });
    const idea = async (next: string) => {
      await click("New");
      type("Your idea", "How do tides work?");
      await click("Review idea");
      await click("Generate a page");
      await click(next);
    };
    await idea("Discard");
    await idea("Keep on this device");
    await title("New page");
    expect(pages()).toHaveLength(1);
    await idea("Discard");
    const sessions = vi.mocked(client.generate).mock.calls.map(([, , project]) => project);
    expect(sessions[0]).toBe(sessions[1]);
    expect(sessions[2]).not.toBe(sessions[1]);
  });

  it("saves a local picture to My Worlds before it offers the editors", async () => {
    const client = service({ sketch: false, world: false });
    openStudio({ client });
    await click("Open in editor");
    await click("Save picture to My Worlds");
    expect(client.save).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: /Explore in Play/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Sketch|3D/ })).toBeNull();
  });
});

describe("views from a place on the map", () => {
  const frame = () => document.querySelector(".fb-frame")!;

  it("sends the camera and its subject, and puts a pin on the source picture", async () => {
    const client = service();
    openStudio({ client });
    await click("Generate a view");
    fireEvent.change(screen.getByLabelText("View type"), { target: { value: "along" } });
    type("View instructions", "A rainy evening");
    await drag(frame(), [0.1, 0.9], [0.255, 0.73]);
    await click("Generate this view");
    const [request] = vi.mocked(client.generate).mock.calls[0]!;
    expect(request).toMatchObject({ intent: "view", angle: "along", cameraPin: { x: 0.1, y: 0.9 } });
    expect(request.source?.subject).toBe("Waterwheel");
    expect(request.prompt).toContain("A rainy evening");
    await click("Adjust view");
    expect(screen.getByLabelText<HTMLTextAreaElement>("View instructions").value).toBe("A rainy evening");
    await click("Reset position");
    expect(screen.queryByRole("button", { name: "Reset position" })).toBeNull();
    await click("Back to result");
    await click("Keep on this device");
    await title("New page");
  });

  it("asks for shorter instructions before it sends anything", async () => {
    const client = service();
    openStudio({ client });
    await click("Generate a view");
    fireEvent.change(screen.getByLabelText("View type"), { target: { value: "panorama" } });
    expect(screen.getByText(/can return another shape, miss the wrap/)).toBeTruthy();
    type("View instructions", "x".repeat(1000));
    expect(screen.getByRole("alert").textContent).toMatch(/Remove \d+ characters/);
    expect(button("Generate this view").disabled).toBe(true);
  });

  const town = () => {
    const start = makeBook(localPage(city, "Town"));
    const pin = { cameraPin: { x: 0.1, y: 0.6 }, cameraAim: { x: 0.3, y: 0.3 } };
    const street = branch(start, { ...localPage(picture("street"), "Canal street"), intent: "view", ...pin });
    const shop = branch(street, { ...localPage(picture("shop"), "Workshop"), intent: "view" }, start.active);
    return { ...shop, active: start.active };
  };

  it("reopens a saved view from its pin, zooms, and moves to another view", async () => {
    const client = service();
    openStudio({ initial: town(), client });
    await click("Reopen view 2 · Canal street");
    await title("Canal street");
    fireEvent.load(document.querySelector(".fp-stage img")!);
    expect(screen.getByText("Perspective · 1672 × 941")).toBeTruthy();
    const stage = document.querySelector(".fp-stage")!;
    const scroll = vi.spyOn(stage, "scrollTo");
    await drag(stage, [0.5, 0.5], [0.4, 0.5]);
    expect(scroll).not.toHaveBeenCalled();
    await click("Detail");
    await drag(stage, [0.5, 0.5], [0.4, 0.5]);
    expect(scroll).toHaveBeenCalledWith(100, 0);
    await click("Fit");
    fireEvent.change(screen.getByLabelText("Change location"), {
      target: { value: screen.getByRole<HTMLOptionElement>("option", { name: "Workshop" }).value },
    });
    await title("Workshop");
    fireEvent.keyDown(window, { key: "Escape" });
    await click("Open full view");
    await click("Town");
    await title("Town");
  });

  it("aims again from the source picture", async () => {
    const client = service();
    openStudio({ initial: town(), client });
    await click("Canal street");
    await click("Generate another angle");
    await title("Town");
    await click("Generate this view");
    expect(vi.mocked(client.generate).mock.calls[0]![0]).toMatchObject({
      cameraPin: { x: 0.1, y: 0.6 }, source: { title: "Town", subject: "Selected detail" },
    });
    await click("Discard");
    await click("Canal street");
    await click("Show camera on source");
    await title("Town");
  });
});

describe("projects", () => {
  it("saves each change in this browser, and opens a project from the list, a file or a picture", async () => {
    const save = downloads();
    openStudio();
    await click("Waterwheel");
    await screen.findByText("Saved on this device");
    await click("Projects");
    await click("Download project");
    const project = await blob(save);
    expect(project.pages[0].subject).toBe("Waterwheel");
    await click("Close");
    await choose("Upload picture", upload("My town"));
    await title("My town");
    await drag(document.querySelector(".fb-art")!, [0.2, 0.2], [0.6, 0.8]);
    await screen.findByText("Saved on this device");
    await click("Projects");
    const saved = await screen.findByRole("button", { name: /^Port of Tides 1 page · / });
    fireEvent.click(saved);
    await title("Port of Tides");
    await choose("Open book", file(JSON.stringify(project)));
    await title("Port of Tides");
    expect(screen.getByLabelText<HTMLInputElement>("Selection name").value).toBe("Waterwheel");
  });

  it("explains a file that it cannot open and leaves the project alone", async () => {
    openStudio();
    await choose("Open book", file('{"version":2}'));
    await screen.findByText(/Choose a valid OpenFlipbook project file/);
    await choose("Upload picture", new File(["x"], "notes.txt", { type: "text/plain" }));
    await screen.findByText(/Choose a PNG, JPEG or WebP up to 12 MiB/);
    await choose("Upload picture", upload("tiny", 8, 8));
    await screen.findByText(/at least 16 pixels/);
    await choose("Upload picture", upload("long", 5000, 1000));
    await screen.findByText(/up to 4096 pixels per side/);
    await title("Port of Tides");
  });

  it("offers a copy before it replaces a project that the browser cannot save", async () => {
    vi.stubGlobal("indexedDB", { open() { throw new Error("storage disabled"); } });
    const save = downloads();
    openStudio();
    await click("Look closer");
    await screen.findByText("Storage unavailable · Download a copy");
    await choose("Upload picture", upload("Other"));
    await click("Download project");
    expect((await blob(save)).pages).toHaveLength(2);
    await click("Stay here");
    await title("Glasshouse");
    await choose("Upload picture", upload("Other"));
    await click("Discard changes and switch");
    await title("Other");
  });

  it("saves again as soon as the browser storage works again", async () => {
    vi.stubGlobal("indexedDB", { open() { throw new Error("storage disabled"); } });
    openStudio();
    await click("Waterwheel");
    await screen.findByText("Storage unavailable · Download a copy");
    vi.stubGlobal("indexedDB", memoryDatabase());
    await click("Glasshouse");
    await screen.findByText("Saved on this device");
  });

  it("keeps the pages that another tab adds to the same project", async () => {
    const start = harbor();
    await saveBook(branch(start, localPage(city, "Here")));
    await saveBook(branch(start, localPage(picture("there"), "There")));
    const { pages } = await restore(start.id);
    expect(pages.map((p) => p.title)).toEqual(["Port of Tides", "There", "Here"]);
    expect(pages.map((p) => describePicture(p.image).name)).toEqual(["city", "there", "city"]);
    expect(await titles()).toMatchObject([{ id: start.id, count: 3 }]);
  });

  it("starts from a drawing", async () => {
    const save = downloads();
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["png"])));
    openStudio();
    await click("New");
    type("Your idea", "Moon harbor");
    await click("Sketch idea");
    const surface = screen.getByLabelText("Drawing surface");
    await click("Rust");
    await drag(surface, [0.2, 0.3], [0.7, 0.6]);
    await click("Undo");
    expect(button("Keep drawing").disabled).toBe(true);
    await drag(surface, [0.2, 0.3], [0.7, 0.6]);
    await click("Download PNG");
    expect(save).toHaveBeenCalledWith(expect.any(Blob), "drawing.png");
    await click("Keep drawing");
    await title("Moon harbor");
    expect(art()).toEqual({ name: "canvas", width: 1280, height: 720 });
  });

  it.each([
    [/^Port of Tides/, "Port of Tides"],
    [/^How water turns/, "From water to motion"],
    [/^Sketch to brass/, "Sketch for an orrery"],
    [/^Saffron Quay/, "Saffron Quay"],
  ])("opens the example %s", async (name, heading) => {
    openStudio();
    await click("New");
    await click(name);
    await title(heading);
  });

  it("opens the two city examples that load pictures", async () => {
    vi.stubGlobal("fetch", async (url: string) => new Response(pictureFile(url)));
    openStudio();
    await click("New");
    await click(/^Bellwater/);
    await title("Bellwater");
    await click("Try a city map");
    await title("Guild Quarter");
    expect(art()).toEqual({ name: "canvas", width: 336, height: 288 });
    expect(pages()).toHaveLength(2);
  });
});

describe("tools for a page", () => {
  it("prepares the inputs of a model test without a request", async () => {
    const save = downloads();
    openStudio();
    await click("More ways to explore");
    await click("Plan a model test");
    fireEvent.change(screen.getByRole("slider"), { target: { value: "90" } });
    await click("Download test inputs");
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith(expect.any(Blob), "model-test-reframe.json"));
    fireEvent.change(screen.getByLabelText("Model test"), { target: { value: "edit" } });
    type("Test instructions", "Paint the door");
    await click("Download test inputs");
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    const packet = await blob(save);
    expect(packet).toMatchObject({ dryRun: true, goal: "edit", sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(describePicture(packet.files["local:selection-mask"])).toMatchObject({ width: 1672, height: 941 });
    fireEvent.change(screen.getByLabelText("Model test"), { target: { value: "object" } });
    await click("Download test inputs");
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    expect((await blob(save)).files["local:crop"]).toBeTruthy();
    const result = screen.getByLabelText("Comparison picture");
    fireEvent(result, new Event("cancel", { bubbles: true }));
    expect(screen.getByLabelText<HTMLSelectElement>("Model test").value).toBe("object");
    await choose("Comparison picture", upload("Result"));
    expect(await screen.findByRole("dialog", { name: "Compare pages" })).toBeTruthy();
    expect(screen.getByText("After · Result")).toBeTruthy();
  });

  it("opens the route planner on this picture and returns", async () => {
    openStudio();
    await click("Plan a route");
    expect(await screen.findByRole("heading", { name: "Plan a route" })).toBeTruthy();
    expect(await screen.findByText(/A project does not contain them/)).toBeTruthy();
    await click("Back to project");
    await title("Port of Tides");
  });

  it("says that a map without a size cannot hold a route", async () => {
    openStudio({ initial: makeBook(localPage(picture("tiny", 8, 8), "Tiny")) });
    await click("Plan a route");
    expect((await screen.findByRole("alert")).textContent).toContain("at least 16 pixels");
  });

  it("explains the camera, with the paid steps only when the service is there", async () => {
    const view = openStudio();
    await click("Guide");
    expect(screen.queryByRole("heading", { name: "Generate a view" })).toBeNull();
    view.unmount();
    openStudio({ client: service() });
    await click("Guide");
    expect(screen.getByRole("heading", { name: "Generate a view" })).toBeTruthy();
  });

  it("offers a panorama and a map layout on the pages that have one", async () => {
    const pan = { ...localPage(city, "Square"), tracks: { panorama: panoramaTrack() } };
    const view = openStudio({ initial: makeBook(pan), client: service() });
    expect(button("Look around in 360°")).toBeTruthy();
    view.unmount();
    openStudio({ initial: readBook(JSON.parse(portable(makeBook(localPage(city, "Plain"))))) });
    expect(button("Try in 3D")).toBeTruthy();
    expect(button("Build from map")).toBeTruthy();
    expect(button("Draw on picture")).toBeTruthy();
  });
});
