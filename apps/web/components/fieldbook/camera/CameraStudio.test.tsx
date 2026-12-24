import { act, fireEvent, screen } from "@testing-library/react";
import type * as Three from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  button, city, click, drag, harbor, openStudio, picture, service, studioBrowser, title, type,
} from "@/tests/fixtures/studio";
import { branch, makeBook, MAX_PAGES, type Book } from "../book";
import { localPage } from "../workflow";
import { MAX_BUILDINGS } from "./plan";
import { DEG, initialTrack, panoramaTrack } from "./track";

// Keep all of three.js except the part that needs a graphics card.
const stage = vi.hoisted(() => ({ open: 0 }) as { open: number; scene?: Three.Scene; camera?: Three.PerspectiveCamera });
vi.mock("three", async (original) => ({
  ...(await original<typeof Three>()),
  WebGLRenderer: class {
    shadowMap = {};
    capabilities = { maxTextureSize: 8192 };
    domElement: HTMLCanvasElement;
    ratio = 1;
    constructor({ canvas }: { canvas: HTMLCanvasElement }) {
      this.domElement = canvas;
      stage.open++;
    }
    setPixelRatio(ratio: number) {
      this.ratio = ratio;
    }
    getPixelRatio() {
      return this.ratio;
    }
    setSize() {}
    setClearColor() {}
    render(scene: Three.Scene, camera: Three.PerspectiveCamera) {
      Object.assign(stage, { scene, camera });
    }
    dispose() {
      stage.open--;
    }
  },
}));

/** The camera of the last frame: metres in the scene and degrees. */
function shot() {
  const { position, rotation, fov } = stage.camera!;
  const round = (n: number) => Math.round(n * 100) / 100 + 0;
  return {
    x: round(position.x), z: round(position.z), height: round(position.y),
    yaw: round(-rotation.y / DEG), tilt: round(rotation.x / DEG), fov: round(fov),
  };
}
const ready = () => screen.findByRole("complementary", { name: "Camera settings" });
const slide = (name: string, value: number) =>
  fireEvent.change(screen.getByRole("slider", { name }), { target: { value: String(value) } });
const list = (name: string) => screen.getByRole<HTMLSelectElement>("combobox", { name });
const pick = (name: string, value: string | number) => fireEvent.change(list(name), { target: { value: String(value) } });
/** Moves the clock of the animation frames. Other timers stay real. */
const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  studioBrowser();
  stage.open = 0;
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the glasshouse", () => {
  const enter = async (props?: Parameters<typeof openStudio>[0]) => {
    const view = openStudio(props);
    await click("Enter glasshouse");
    await ready();
    return view;
  };

  it("keeps a camera, a recorded walk and a snapshot with the page", async () => {
    await enter();
    expect(shot()).toEqual({ x: -0.5, z: 4.7, height: 1.65, yaw: 6, tilt: 7, fov: 60 });
    await click("Add camera");
    type("Camera name", "My view");
    slide("Height", 2);
    slide("Field of view", 70);
    await click("Save view");
    expect(button("Save view").disabled).toBe(true);
    const start = shot();
    await click("Record path");
    fireEvent.keyDown(window, { key: "a" });
    await wait(700);
    fireEvent.keyUp(window, { key: "a" });
    const end = shot();
    expect(end.x).toBeLessThan(start.x - 1);
    await click("Stop path recording");
    expect(list("Camera path").value).toBe("0");
    slide("Path position", 0.4);
    expect(shot().x).toBeLessThan(start.x);
    slide("Path position", 0);
    expect(shot()).toEqual(start);
    await click("Play path");
    await wait(300);
    await click("Pause path");
    const middle = shot();
    expect(middle.x).toBeLessThan(start.x);
    expect(middle.x).toBeGreaterThan(end.x);
    await click("Play path");
    await wait(2000);
    expect(shot()).toEqual(end);
    expect(button("Play path")).toBeTruthy();
    await click("Snapshot");
    await title("My view");
    expect(stage.open).toBe(0);
    await click("Back one page");
    await click("Enter glasshouse");
    await ready();
    expect(screen.getByLabelText<HTMLInputElement>("Camera name").value).toBe("My view");
    pick("Camera path", 0);
    await click("Delete path");
    expect(list("Camera path").options).toHaveLength(1);
    await click("Delete camera");
    expect(list("Active camera").options).toHaveLength(3);
  });

  it("stops a recording after 45 seconds", async () => {
    await enter();
    await click("Record path");
    await wait(46_000);
    expect(list("Camera path").value).toBe("0");
    expect(button("Record path")).toBeTruthy();
  });

  it("keeps a path that is still recording when a person goes back to the page", async () => {
    await enter();
    await click("Record path");
    expect(button("Snapshot").disabled).toBe(true);
    await wait(700);
    await click("Back to page");
    await click("Enter glasshouse");
    await ready();
    expect(list("Camera path").options).toHaveLength(2);
    expect(button("Snapshot").disabled).toBe(false);
  });

  it("aims by dragging the view and moves with the buttons and the plan", async () => {
    await enter();
    await drag(screen.getByLabelText("Camera view"), [0.5, 0.5], [0.6, 0.6]);
    expect(shot()).toMatchObject({ yaw: 28, tilt: -4 });
    await click("Aim at orrery");
    expect(shot()).toMatchObject({ yaw: 6.07, tilt: 5.08 });
    await click("Move backward");
    expect(shot().z).toBeGreaterThan(4.7);
    const forward = button("Move forward");
    fireEvent.pointerDown(forward, { pointerId: 1 });
    await wait(1000);
    fireEvent.lostPointerCapture(forward, { pointerId: 1 });
    const stopped = shot();
    expect(stopped.z).toBeLessThan(3.5);
    await wait(500);
    expect(shot()).toEqual(stopped);
    await click("Reset view");
    expect(shot()).toMatchObject({ x: -0.5, z: 4.7 });
    const plan = screen.getByLabelText("Camera map");
    await drag(plan, [0.5, 0.6], [0.5, 0.64]);
    expect(shot()).toMatchObject({ x: 0, z: 3.13 });
    await drag(plan, [0.5, 0.5], [0.5, 0.5]);
    expect(shot()).toMatchObject({ x: 0, z: 3.13 });
    fireEvent.pointerDown(screen.getByText("Planets", { selector: "title" }));
    expect(shot()).toMatchObject({ x: 1.45, z: 2.45, yaw: -30 });
    pick("Active camera", 2);
    expect(shot()).toMatchObject({ x: 3.65, z: 0.85 });
  });

  it("ignores the movement keys in a text field and with a shortcut", async () => {
    await enter();
    const before = shot();
    fireEvent.keyDown(screen.getByLabelText("Camera name"), { key: "w" });
    fireEvent.keyDown(window, { key: "s", metaKey: true });
    fireEvent.keyDown(window, { key: "x" });
    await wait(200);
    expect(shot()).toEqual(before);
    fireEvent.keyDown(window, { key: "w" });
    fireEvent.blur(window);
    const after = shot();
    expect(after).not.toEqual(before);
    await wait(200);
    expect(shot()).toEqual(after);
  });

  it("changes the light and the model, and keeps the trees away from a camera", async () => {
    await enter();
    const sun = () => {
      const lights: Three.DirectionalLight[] = [];
      stage.scene!.traverse((child) => {
        if ((child as Three.DirectionalLight).isDirectionalLight) lights.push(child as Three.DirectionalLight);
      });
      return lights[0]!.color.getHexString();
    };
    const day = sun();
    fireEvent.click(screen.getByLabelText("Sunset"));
    expect(sun()).not.toBe(day);
    pick("Orrery angle", 90);
    const trees = screen.getByLabelText<HTMLInputElement>("Citrus trees");
    fireEvent.click(trees);
    // The place of a pot, on a plan of 290 by 192 that fills a box of 1000 by 500.
    const place = (x: number, z: number) => [0.5 + (x * 8.6 * 500) / 192 / 1000, 0.5 + (z * 8.6) / 192] as const;
    await drag(screen.getByLabelText("Camera map"), place(-3.65, 3.1), place(-3.65, 3.1));
    expect(trees.disabled).toBe(true);
    expect(screen.getByText(/Move cameras and paths away from the pots/)).toBeTruthy();
    await click("Reset view");
    expect(trees.disabled).toBe(false);
    fireEvent.click(trees);
    await click("Back to page");
    await click("Enter glasshouse");
    await ready();
    expect(screen.getByLabelText<HTMLInputElement>("Sunset").checked).toBe(true);
    expect(list("Orrery angle").value).toBe("90");
  });

  it("asks for a new picture from this camera", async () => {
    const client = service();
    await enter({ client });
    await click("Generate from this camera");
    expect(screen.getByRole("dialog", { name: "Generate a view" })).toBeTruthy();
    await click("Generate this view");
    expect(vi.mocked(client.generate).mock.calls[0]![0]).toMatchObject({
      intent: "view", frame: expect.stringMatching(/^data:image\/png/),
    });
    expect(screen.getByText("Before · Your camera frame")).toBeTruthy();
  });

  it("offers the snapshot as a file when the project is full", async () => {
    let book: Book = harbor();
    const first = book.active;
    while (book.pages.length < MAX_PAGES) book = branch(book, localPage(city, "Copy"), first);
    await enter({ initial: { ...book, active: first } });
    await click("Snapshot");
    expect(screen.getByRole("alert").textContent).toContain("60 pages");
    expect(screen.getByRole("link", { name: "Download PNG" }).getAttribute("download")).toBe("snapshot.png");
    await click("Dismiss");
    expect(screen.queryByRole("alert")).toBeNull();
    await click("Back to page");
    await title("Port of Tides");
  });

  it("says why it has no view or no snapshot", async () => {
    const view = await enter();
    vi.mocked(HTMLCanvasElement.prototype.toDataURL).mockImplementation(() => {
      throw new Error("blocked");
    });
    await click("Snapshot");
    expect(screen.getByRole("alert").textContent).toContain("Could not save this view");
    act(() => void fireEvent(screen.getByLabelText("Camera view"), new Event("webglcontextlost")));
    expect(screen.getByRole("status").textContent).toContain("The camera view could not open");
    view.unmount();
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    openStudio();
    await click("Enter glasshouse");
    expect((await screen.findByRole("status")).textContent).toContain("a browser with WebGL 2");
  });
});

/** Stands in for the browser worker that runs the local models. */
type Answer = (input: { kind: string; width: number; height: number }) => object;
function models(answer: Answer) {
  const started: string[] = [];
  const fetched = vi.fn(async (_url: string) => new Response("file"));
  vi.stubGlobal("fetch", fetched);
  vi.stubGlobal(
    "Worker",
    class {
      onmessage?: (event: { data: object }) => void;
      postMessage(input: Parameters<Answer>[0]) {
        started.push(input.kind);
        queueMicrotask(() => this.onmessage?.({ data: answer(input) }));
      }
      terminate() {}
    },
  );
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:model");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  return { started, fetched };
}

describe("a panorama", () => {
  const square = () => {
    const start = makeBook(localPage(city, "Town"));
    const room = (name: string) => ({
      ...localPage(picture(name, 256, 128), name), intent: "view" as const, tracks: { panorama: panoramaTrack() },
    });
    return branch(branch(start, room("Square"), start.active), room("Tower"), start.active);
  };
  const sharper: Answer = ({ width, height }) => ({
    kind: "panorama", width: 3 * width, height: 3 * height, luma: new Uint8Array(9 * width * height),
  });

  it("turns in place, moves to the next room and returns to the map", async () => {
    models(sharper);
    openStudio({ initial: square() });
    await click("Look around in 360°");
    await ready();
    expect(shot()).toEqual({ x: 0, z: 0, height: 0, yaw: 0, tilt: 0, fov: 66 });
    await click("Turn right");
    expect(shot().yaw).toBe(9);
    await click("Look down");
    expect(shot().tilt).toBe(-9);
    await drag(screen.getByLabelText("Panorama directions"), [0.5, 0.5], [0.75, 0.25]);
    expect(shot()).toMatchObject({ yaw: 90, tilt: 45 });
    await click("Aim at focus");
    expect(shot()).toMatchObject({ yaw: 0, tilt: 0, fov: 48 });
    pick("Change location", list("Change location").options[0]!.value);
    await screen.findByRole("heading", { level: 1, name: "Square" });
    await ready();
    await click("Town");
    await title("Town");
    expect(stage.open).toBe(0);
  });

  it("sharpens the picture on this device and shows the original again", async () => {
    const { started } = models(sharper);
    openStudio({ initial: square() });
    await click("Look around in 360°");
    await ready();
    expect(screen.getByText("Enhancing locally…")).toBeTruthy();
    await wait(20);
    const clarity = await screen.findByRole("button", { name: "Enhance panorama" });
    expect(clarity.textContent).toBe("AI 3× · 768px");
    fireEvent.click(clarity);
    expect(clarity.textContent).toBe("Original · 256px");
    expect(started).toEqual(["panorama"]);
  });

  it("shows the original when the local model is missing", async () => {
    models(sharper).fetched.mockResolvedValue(new Response("", { status: 404 }));
    const other = makeBook({ ...localPage(picture("Plain", 200, 100), "Plain"), tracks: { panorama: panoramaTrack() } });
    openStudio({ initial: other });
    await click("Look around in 360°");
    await ready();
    await wait(20);
    await screen.findByText("Original · 200px");
  });
});

describe("depth from one picture", () => {
  const near: Answer = ({ width, height }) => ({
    kind: "depth", width, height, depth: Float32Array.from({ length: width * height }, (_, i) => i % width),
  });
  const place = async () => {
    await click("Place a camera");
    return ready();
  };

  it("estimates the depth once and lets a person move a little", async () => {
    const { started } = models(near);
    openStudio();
    await place();
    expect(shot()).toEqual({ x: 0, z: 0, height: 0, yaw: 0, tilt: 0, fov: 50 });
    await click("Aim at focus");
    expect(shot().fov).toBe(36);
    pick("Active camera", 1);
    expect(shot()).toMatchObject({ x: -0.06, fov: 42 });
    await click("Snapshot");
    await title("Drift");
    await click("Back one page");
    await place();
    expect(started).toEqual(["depth"]);
  });

  it("can stop the estimate", async () => {
    models(near).fetched.mockReturnValue(new Promise(() => {}));
    openStudio();
    await click("Place a camera");
    expect(screen.getByRole("dialog", { name: "Estimating depth on this device…" })).toBeTruthy();
    await click("Cancel");
  });

  it("names the command that installs a missing model", async () => {
    models(near).fetched.mockResolvedValue(new Response("", { status: 404 }));
    openStudio();
    await click("Place a camera");
    expect((await screen.findByRole("alert")).textContent).toContain("pnpm run fieldbook:setup");
  });

  it.each<[string, Answer, RegExp]>([
    ["a flat picture", ({ width, height }) => ({ kind: "depth", width, height, depth: new Float32Array(width * height) }), /too little depth/],
    ["a broken model", () => ({ kind: "error", error: "Cannot run this model." }), /Cannot run this model/],
  ])("explains %s", async (_, answer, text) => {
    models(answer);
    openStudio();
    await click("Place a camera");
    expect((await screen.findByRole("alert")).textContent).toMatch(text);
  });
});

describe("buildings from a map", () => {
  /** White paper with three brown roofs, 240 by 160 pixels. */
  const terrace = (width: number, height: number) => {
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (const left of [24, 96, 168])
      for (let y = 16; y < 48; y++)
        for (let x = left; x < left + 36; x++) data.set([152, 82, 46], (y * width + x) * 4);
    return data;
  };
  const paper = picture("Terrace", 240, 160);
  const footprints = () => [...document.querySelectorAll<SVGRectElement>(".fc-plan rect")];
  const width = () => Number(footprints()[0]!.getAttribute("width"));
  const map = () => screen.getByLabelText("Layout map");
  /** The plan is 48 by 32 units. */
  const onMap = (from: readonly [number, number], to = from) => drag(map(), from, to, [48, 32]);
  const roof = [0.175, 0.2] as const;
  const build = async () => {
    vi.restoreAllMocks();
    studioBrowser(terrace);
    openStudio({ initial: makeBook(localPage(paper, "Terrace")) });
    await click("Build from map");
    await ready();
    await screen.findByRole("button", { name: "Add 3 buildings" });
  };

  it("finds roofs and adds only the chosen ones", async () => {
    await build();
    await click("Clear");
    expect(button("Add 0 buildings").disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Roof 1" }));
    fireEvent.keyDown(screen.getByRole("checkbox", { name: "Roof 2" }), { key: " " });
    fireEvent.keyDown(screen.getByRole("checkbox", { name: "Roof 2" }), { key: "Enter" });
    expect(screen.getByText("Preview")).toBeTruthy();
    await click("Add 1 building");
    expect(footprints()).toHaveLength(1);
    await click("Undo");
    expect(footprints()).toHaveLength(0);
    await click("Find roofs");
    await click("Clear");
    await click("Select all");
    pick("Building floors", 2);
    await click("Add 3 buildings");
    await click("Back to page");
    await click("Edit 3D layout");
    await ready();
    expect(screen.getByText("3 buildings")).toBeTruthy();
    fireEvent.click(button("Find roofs"));
    await screen.findByText(/No new rectangles found/);
    await click("Draw by hand");
    expect(footprints()).toHaveLength(3);
  });

  it("finds roofs of one color", async () => {
    await build();
    await click("Pick color");
    const map = screen.getByLabelText("Roof suggestions");
    fireEvent.click(map, { clientX: 500, clientY: 20 });
    fireEvent.click(map, { clientX: 40, clientY: 30 });
    expect(button("Add 3 buildings")).toBeTruthy();
    await click("All colors");
    await click("Expand map");
    expect(document.querySelector(".fc-layout")!.getAttribute("data-expanded")).toBe("true");
    await click("Cancel");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.querySelector(".fc-layout")!.getAttribute("data-expanded")).toBe("false");
    expect(footprints()).toHaveLength(0);
  });

  it("changes, copies and deletes a building, one step back at a time", async () => {
    await build();
    await click("Clear");
    fireEvent.click(screen.getByRole("checkbox", { name: "Roof 1" }));
    await click("Add 1 building");
    const before = width();
    await onMap(roof);
    fireEvent.keyDown(screen.getByLabelText("Resize building"), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByLabelText("Resize building"), { key: "Tab" });
    expect(width()).toBeGreaterThan(before);
    await click("Undo");
    expect(width()).toBe(before);
    await onMap(roof);
    await drag(screen.getByLabelText("Resize building"), [0.25, 0.3], [0.35, 0.4], [48, 32]);
    expect(width()).toBeGreaterThan(before);
    await click("Undo");
    await onMap(roof, [0.275, 0.4]);
    expect(Number(footprints()[0]!.getAttribute("x"))).toBeCloseTo(0.2 * 48, 1);
    await click("Undo");
    await onMap(roof);
    pick("Roof shape", "flat");
    slide("Building height", 9);
    fireEvent.keyUp(screen.getByRole("slider", { name: "Building height" }), { key: "ArrowRight" });
    const color = screen.getByLabelText<HTMLInputElement>("Roof color");
    color.value = "#336699";
    act(() => void color.dispatchEvent(new Event("change")));
    expect(footprints()[0]!.getAttribute("fill")).toBe("#336699");
    await click("Match this roof");
    await click("Add 2 buildings");
    expect(footprints()).toHaveLength(3);
    await onMap(roof);
    await click("Delete building");
    expect(footprints()).toHaveLength(2);
  });

  it("selects a building from the keyboard", async () => {
    await build();
    await click("Add 3 buildings");
    const second = screen.getByRole("button", { name: "Building 2" });
    fireEvent.keyDown(second, { key: "Tab" });
    expect(screen.queryByRole("slider", { name: "Building height" })).toBeNull();
    fireEvent.keyDown(second, { key: "Enter" });
    expect(second.getAttribute("aria-pressed")).toBe("true");
    await click("Delete building");
    expect(footprints()).toHaveLength(2);
    fireEvent.keyDown(screen.getByRole("button", { name: "Building 1" }), { key: " " });
    expect(screen.getByRole("slider", { name: "Building height" })).toBeTruthy();
  });

  it("draws a building by hand and stands in the street", async () => {
    await build();
    await click("Cancel");
    await onMap([0.1, 0.5], [0.3, 0.8]);
    await onMap([0.8, 0.8], [0.801, 0.801]);
    expect(footprints()).toHaveLength(1);
    await click("Place camera");
    await onMap([0.5, 0.75], [0.5, 0.25]);
    expect(shot()).toMatchObject({ x: 0, z: 8, yaw: 0 });
    await click("Eye level");
    expect(shot()).toMatchObject({ x: 0, z: 8, height: 1.6, tilt: -8 });
    await click("Aim at focus");
    expect(shot().tilt).toBeLessThan(-8);
    await click("Aerial");
    expect(shot()).toMatchObject({ z: 24, height: 38, tilt: -63 });
    await click("Draw");
    expect(screen.getByText(/Drag the corner to resize/)).toBeTruthy();
  });

  it("holds 80 buildings", async () => {
    const buildings = Array.from({ length: MAX_BUILDINGS }, (_, i) => ({
      x: (i % 10) * 100, y: Math.floor(i / 10) * 100, w: 60, h: 60, height: 4,
      wall: "#f0c797", roof: "#b75333", shape: (["gable", "hip", "flat"] as const)[i % 3]!,
    }));
    const layout = { ...initialTrack("layout"), edits: { buildings } } as ReturnType<typeof initialTrack>;
    openStudio({ initial: makeBook({ ...localPage(paper, "City"), tracks: { layout } }) });
    await click("Edit 3D layout");
    await ready();
    expect(screen.getByText(/This plan has 80 buildings/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Find roofs" })).toBeNull();
    await onMap([0.05, 0.95], [0.5, 0.99]);
    expect(footprints()).toHaveLength(80);
  });
});
