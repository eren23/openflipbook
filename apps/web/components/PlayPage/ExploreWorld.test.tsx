import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { markPlace, type City } from "@/lib/exploration";
import { MAP_IMAGE_FRAME } from "@/lib/geo-tap";
import type { Page } from "@/lib/session-pages";
import ExploreWorld from "./ExploreWorld";
import ExploreSession from "./ExploreSession";

const api = vi.hoisted(() => ({ load: vi.fn(), resume: vi.fn(), generate: vi.fn(), mark: vi.fn() }));
vi.mock("@/lib/creator-resume", () => ({ loadCreatorSession: api.load }));
vi.mock("@/app/play/_lib/explore-actions", () => ({ exploreActions: api }));
const root: Page = {
  nodeId: "root",
  parentId: null,
  sessionId: "world",
  title: "Harbor",
  query: "",
  imageDataUrl: "source.png",
};
const box = { x_pct: 0.15, y_pct: 0.15, w_pct: 0.3, h_pct: 0.3 };
const tower = markPlace("Clock tower", box, MAP_IMAGE_FRAME, "root", "map");
const gate = markPlace("Harbor gate", box, MAP_IMAGE_FRAME, "root", "map");
const view = { node_id: "street", level: "eye" as const, focus_id: tower.id, map_crop: null, observer: null };
const street: Page = { ...root, nodeId: "street", parentId: "root", title: "Tower street", sceneView: view };
const room: Page = {
  ...street,
  nodeId: "room",
  parentId: "street",
  title: "Tower room",
  sceneView: { ...view, place_form: "interior" },
};
const city: City = {
  pages: [root, street, room],
  places: [gate, tower],
  selected: "root",
  canGenerate: true,
  walks: {},
};
const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const canvas = () => screen.getByRole("region", { name: "Explore view" });
const visit = (node: string) => {
  history.pushState(null, "", "/explore/world?node=" + node);
  fireEvent(window, new PopStateEvent("popstate"));
};
/** True when the browser asks before it closes the page. */
const leaving = () => !fireEvent(window, new Event("beforeunload", { cancelable: true }));

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  history.replaceState(null, "", "/explore/world?node=root");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: (entries: { contentRect: DOMRect }[]) => void) {}
      observe() {
        this.callback([{ contentRect: new DOMRect(0, 0, 800, 450) }]);
      }
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

it("returns to the same map, zoom and exterior from a saved interior with no generation", async () => {
  render(<ExploreWorld initial={city} actions={api} />);
  press(/Locate Clock tower/);
  const position = sessionStorage.getItem("ofb.camera.world.root");
  press(/Open street view/);
  press(/Enter building/);
  expect(screen.getByRole("heading", { name: "Tower room" })).toBeTruthy();
  press(/Back to parent/);
  expect(screen.getByAltText("Tower street")).toBeTruthy();
  press(/^Harbor$/);
  expect(sessionStorage.getItem("ofb.camera.world.root")).toBe(position);
  expect(screen.getByRole("button", { name: /Open street view/ })).toBeTruthy();
  await waitFor(() => expect(api.resume).toHaveBeenLastCalledWith(root));
  expect(api.generate).not.toHaveBeenCalled();
});

it("hides pins, opens a saved entrance, returns, and searches landmarks", () => {
  const back = {
    ...street,
    nodeId: "s",
    title: "Side alley",
    sceneView: null,
    clickInParent: { xPct: 0.3, yPct: 0.4 },
  };
  render(<ExploreWorld initial={{ ...city, pages: [root, back] }} actions={api} />);
  press(/Hide pins/);
  expect(screen.queryByTitle("Side alley")).toBeNull();
  press(/Show pins/);
  press(/Open Side alley/);
  press(/Return to previous/);
  const search = screen.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "no match" } });
  expect(screen.getByText("No matching landmarks.")).toBeTruthy();
  fireEvent.change(search, { target: { value: "gate" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(within(screen.getByRole("region", { name: "Selected place" })).getByText("Harbor gate")).toBeTruthy();
  expect(api.generate).not.toHaveBeenCalled();
});

it("handles intersecting targets, pan, two pointers, keyboard, wheel and broken artwork", () => {
  render(<ExploreWorld initial={city} actions={api} />);
  const region = canvas();
  Object.assign(region, { setPointerCapture: vi.fn() });
  const pointer = { button: 0, pointerId: 1, clientX: 240, clientY: 135 };
  fireEvent.pointerDown(region, pointer);
  fireEvent.pointerUp(region, pointer);
  expect(screen.getByText("Choose a landmark")).toBeTruthy();
  press(/^Clock tower$/);
  expect(screen.getByRole("region", { name: "Selected place" })).toBeTruthy();
  press(/Zoom in/);
  press(/Zoom out/);
  const wheel = new MouseEvent("wheel", { clientX: 200, clientY: 100, bubbles: true, cancelable: true });
  Object.defineProperty(wheel, "deltaY", { value: -80 });
  fireEvent(region, wheel);
  expect(wheel.defaultPrevented).toBe(true);
  expect(region.querySelector("output")?.textContent).not.toContain("NaN");
  fireEvent.pointerDown(region, pointer);
  fireEvent.pointerDown(region, { ...pointer, pointerId: 2, clientX: 350 });
  fireEvent.pointerMove(region, { ...pointer, pointerId: 2, clientX: 480 });
  fireEvent.pointerCancel(region, { ...pointer, pointerId: 2 });
  fireEvent.pointerMove(region, { ...pointer, clientX: 310 });
  fireEvent.pointerUp(region, pointer);
  for (const key of ["ArrowRight", "=", "-", "0", "Escape"]) fireEvent.keyDown(region, { key });
  press(/Fit image/);
  expect(screen.getByText("100%")).toBeTruthy();
  fireEvent.error(screen.getByAltText("Harbor"));
  expect(screen.getByRole("alert").textContent).toContain("Could not load");
});

it("saves a named source box, recovers a failed generation and opens a new view", async () => {
  api.mark.mockResolvedValue({ id: tower.id, places: [tower] });
  api.generate.mockRejectedValueOnce(new Error("Service offline")).mockResolvedValueOnce(street);
  render(<ExploreWorld initial={{ ...city, places: [], pages: [root] }} actions={api} />);
  const region = canvas();
  Object.assign(region, { setPointerCapture: vi.fn() });
  press(/Mark a place/);
  press(/Cancel/);
  press(/Mark a place/);
  fireEvent.pointerDown(region, { pointerId: 1, button: 0, clientX: 120, clientY: 68 });
  fireEvent.pointerMove(region, { pointerId: 1, clientX: 360, clientY: 203 });
  fireEvent.pointerUp(region, { pointerId: 1 });
  fireEvent.change(screen.getByLabelText("Place name"), { target: { value: "Clock tower" } });
  press(/Save landmark/);
  await screen.findByRole("region", { name: "Selected place" });
  expect(api.mark).toHaveBeenCalledWith(root, expect.objectContaining({ x_pct: 0.15 }), "Clock tower");
  press(/Create street view/);
  await screen.findByText("Service offline");
  press(/Dismiss error/);
  press(/Create street view/);
  await screen.findByAltText("Tower street");
  expect(api.generate).toHaveBeenCalledTimes(2);
  visit("root");
  await screen.findByAltText("Harbor");
});

it("keeps a paid view when the person goes back while it is made", async () => {
  let finish = (_page: Page) => {};
  api.generate.mockReturnValue(new Promise<Page>(resolve => { finish = resolve; }));
  const alley = { ...street, nodeId: "alley", title: "Side alley", sceneView: null };
  render(<ExploreWorld initial={{ ...city, places: [tower], pages: [root, alley] }} actions={api} />);
  expect(leaving()).toBe(false);
  press(/Locate Clock tower/);
  press(/Create street view/);
  await screen.findByText(/Creating and checking/);
  expect(leaving()).toBe(true);
  visit("alley");
  await screen.findByAltText("Side alley");
  expect(api.generate.mock.calls[0]![3].aborted).toBe(false);
  await act(async () => finish(street));
  expect(screen.getByAltText("Side alley")).toBeTruthy();
  expect(leaving()).toBe(false);
  visit("root");
  press(/Open street view/);
  expect(screen.getByAltText("Tower street")).toBeTruthy();
  expect(api.generate).toHaveBeenCalledTimes(1);
});

it("works with the keyboard and leaves the shortcuts of the browser alone", async () => {
  api.mark.mockResolvedValue({ id: tower.id, places: [tower] });
  render(<ExploreWorld initial={{ ...city, places: [tower], pages: [root] }} actions={api} />);
  const region = canvas();
  for (const modifier of ["metaKey", "ctrlKey", "altKey"]) {
    expect(fireEvent.keyDown(region, { key: "+", [modifier]: true })).toBe(true);
    expect(fireEvent.keyDown(region, { key: "ArrowLeft", [modifier]: true })).toBe(true);
  }
  expect(region.querySelector("output")?.textContent).toBe("100%");
  // The list next to the map has the same landmarks, so the pins are not extra stops.
  expect(screen.getByRole("button", { name: /Locate Clock tower/ }).tabIndex).toBe(-1);
  expect(fireEvent.keyDown(region, { key: "Enter" })).toBe(true);
  press(/Mark a place/);
  expect(fireEvent.keyDown(screen.getByRole("button", { name: "Zoom in" }), { key: "Enter" })).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save landmark" }).disabled).toBe(true);
  expect(fireEvent.keyDown(region, { key: "Enter" })).toBe(false);
  fireEvent.change(screen.getByLabelText("Place name"), { target: { value: "Square" } });
  await act(async () => press(/Save landmark/));
  const marked = api.mark.mock.calls[0]![1];
  expect(marked.x_pct + marked.w_pct / 2).toBeCloseTo(0.5);
  expect(marked.y_pct + marked.h_pct / 2).toBeCloseTo(0.5);
  expect(marked.w_pct).toBeCloseTo(0.1);
});

it("recovers a missing node on resume and uses the selected revision on back navigation", async () => {
  api.load.mockResolvedValue({ history: { items: city.pages }, page: street });
  api.resume.mockRejectedValueOnce(new Error("Lost connection"));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ places: city.places, canGenerate: true, walks: { root: "city_1" } })),
  );
  history.replaceState(null, "", "/?node=missing");
  render(<ExploreSession sessionId="world" />);
  await screen.findByAltText("Harbor");
  expect(location.search).toContain("node=root");
  await screen.findByText(/Could not save your position/);
  press(/Tower street/);
  expect(screen.getByAltText("Tower street")).toBeTruthy();
  press(/Back to parent/);
  press(/Locate Clock tower/);
  expect(screen.getByRole("link", { name: "Walk here in 3D" })).toBeTruthy();
});

it("walks for free in the 3D place of the open map, and sells no street view there", () => {
  render(<ExploreWorld initial={{ ...city, pages: [root], places: [tower], walks: { root: "city_1" } }} actions={api} />);
  press(/Locate Clock tower/);
  expect(screen.getByRole("link", { name: "Walk here in 3D" }).getAttribute("href")).toBe("/walk/city_1?at=0.3,0.3");
  expect(screen.queryByRole("button", { name: /Create street view/ })).toBeNull();
  expect(screen.getByRole("button", { name: /Create district detail/ })).toBeTruthy();
});

it("keeps a saved street view next to the walk", () => {
  render(<ExploreWorld initial={{ ...city, canGenerate: false, walks: { root: "city_1" } }} actions={api} />);
  press(/Locate Clock tower/);
  expect(screen.getByRole("link", { name: "Walk here in 3D" })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Open street view/ })).toBeTruthy();
});

it("has no walk on a page without a 3D place of its own", () => {
  render(<ExploreWorld initial={{ ...city, pages: [root], places: [tower], walks: { other: "city_2" } }} actions={api} />);
  press(/Locate Clock tower/);
  expect(screen.queryByRole("link", { name: "Walk here in 3D" })).toBeNull();
  expect(screen.getByRole("button", { name: /Create street view/ })).toBeTruthy();
});

it("explains why a new view is not available", () => {
  const { rerender } = render(<ExploreWorld initial={{ ...city, pages: [root], places: [tower], canGenerate: false }} actions={api} />);
  press(/Locate Clock tower/);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: /Create street view/ }).disabled).toBe(true);
  expect(screen.getByText(/strict world identity/)).toBeTruthy();
  rerender(<ExploreWorld key="old" initial={{ ...city, pages: [{ ...root, sceneOutdated: true }], places: [tower] }} actions={api} />);
  expect(screen.getByText("Open a current view to generate.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Mark a place/ })).toBeNull();
});

it.each([
  [Response.json({ error: "This world is not owned by this browser" }, { status: 403 }), /not owned by this browser/],
  [new Response("Bad gateway", { status: 502 }), /Could not open this world/],
])("explains why a private map stays closed", async (response, message) => {
  api.load.mockRejectedValue(new Error("Could not load saved world"));
  vi.stubGlobal("fetch", vi.fn(async () => response));
  render(<ExploreSession sessionId="world" />);
  expect((await screen.findByRole("alert")).textContent).toMatch(message);
  expect(screen.queryByAltText("Harbor")).toBeNull();
});
