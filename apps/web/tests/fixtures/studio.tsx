import { act, fireEvent, render, screen, type RenderResult } from "@testing-library/react";
import { vi } from "vitest";
import Studio from "@/components/fieldbook/Studio";
import { makeBook, type Book } from "@/components/fieldbook/book";
import { examplePage } from "@/components/fieldbook/examples";
import { localPage, type Client, type Draft } from "@/components/fieldbook/workflow";

/** A picture for tests. Its data holds the name and the size, so a test can read them back. */
export const picture = (name: string, width = 1672, height = 941) =>
  "data:image/png;base64," + btoa([name, width, height].join(":"));
export const pictureFile = (name: string, width = 1672, height = 941) =>
  new File([[name, width, height].join(":")], name + ".webp", { type: "image/webp" });
export function describePicture(src: string) {
  const [name = "", width, height] = atob(src.split(",")[1] ?? "").split(":");
  return { name, width: Number(width) || 0, height: Number(height) || 0 };
}

type Pixels = (width: number, height: number) => Uint8ClampedArray<ArrayBuffer>;
const slope: Pixels = (width, height) =>
  Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i >> 2) % width));

/** The open database of the test before. The studio forgets it when its version changes. */
let opened: { onversionchange: (() => void) | undefined } | undefined;

/** happy-dom has no canvas, IndexedDB or pointer capture. This adds as much of them as the studio uses. */
export function studioBrowser(pixels: Pixels = slope) {
  opened?.onversionchange?.();
  opened = undefined;
  const captured = new WeakSet<Element>();
  vi.spyOn(Element.prototype, "setPointerCapture").mockImplementation(function (this: Element) {
    captured.add(this);
  });
  vi.spyOn(Element.prototype, "hasPointerCapture").mockImplementation(function (this: Element) {
    return captured.has(this);
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 500));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(500);
  for (const [key, side] of [
    ["width", "width"],
    ["naturalWidth", "width"],
    ["height", "height"],
    ["naturalHeight", "height"],
  ] as const)
    vi.spyOn(HTMLImageElement.prototype, key, "get").mockImplementation(function (this: HTMLImageElement) {
      return describePicture(this.src)[side];
    });
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
    return picture("canvas", this.width, this.height);
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    kind: string,
  ) {
    return (kind === "2d" ? brush(this, pixels) : {}) as never;
  });
  vi.stubGlobal("indexedDB", memoryDatabase());
  // No server. Not a stub: an upload that runs after a test must not reach a real server either.
  globalThis.fetch = () => Promise.reject(new TypeError("offline"));
}

function brush(canvas: HTMLCanvasElement, pixels: Pixels) {
  const gradient = () => ({ addColorStop() {} });
  const image = (width: number, height: number, data = new Uint8ClampedArray(width * height * 4)) => ({
    width,
    height,
    data,
  });
  const known: Record<PropertyKey, unknown> = {
    canvas,
    createLinearGradient: gradient,
    createRadialGradient: gradient,
    createImageData: (width: number, height: number) => image(width, height),
    getImageData: (_x: number, _y: number, width: number, height: number) =>
      image(width, height, pixels(width, height)),
  };
  return new Proxy(known, { get: (target, key) => (key in target ? target[key] : () => undefined) });
}

/** The part of IndexedDB that library.ts uses. */
export function memoryDatabase() {
  const stores = new Map<string, Map<string, unknown>>();
  const db = {
    onversionchange: undefined as (() => void) | undefined,
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string) => stores.set(name, new Map()),
    close() {},
    transaction() {
      // A transaction completes after its last request.
      let open = 1;
      const settle = () => {
        if (!--open) tx.oncomplete?.();
      };
      function request<T>(result: T) {
        const req = { result, onsuccess: null as (() => void) | null };
        open++;
        queueMicrotask(() => {
          req.onsuccess?.();
          settle();
        });
        return req;
      }
      const tx = {
        oncomplete: null as (() => void) | null,
        objectStore: (name: string) => ({
          put: (value: unknown, key: string) => stores.get(name)!.set(key, structuredClone(value)),
          get: (key: string) => request(structuredClone(stores.get(name)!.get(key))),
          getAll: () => request([...stores.get(name)!.values()].map((value) => structuredClone(value))),
        }),
      };
      queueMicrotask(settle);
      return tx;
    },
  };
  return {
    open() {
      const req = { result: db, onupgradeneeded: null, onsuccess: null } as {
        result: typeof db;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
      };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
        opened = db;
      });
      return req;
    },
  };
}

type Props = Omit<Parameters<typeof Studio>[0], "initial" | "city">;
export const city = picture("city");
export const harbor = () => makeBook(examplePage("harbor", city));
export const draft = (title = "New page"): Draft => ({
  page: { ...localPage(picture(title), title), intent: "explain" },
  save: vi.fn(async () => ({ session: "s1", node: "n1" })),
});
export function service(over: Partial<Client> = {}): Client {
  return {
    sketch: true,
    world: true,
    source: vi.fn(async () => localPage(city, "Saved page")),
    save: vi.fn(async () => ({ session: "s1", node: "n1" })),
    price: () => "$0.16",
    generate: vi.fn(async () => draft()),
    ...over,
  };
}

export const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
/** Waits for a button, clicks it and lets the work that it starts finish. */
export async function click(name: string | RegExp) {
  const el = await screen.findByRole("button", { name });
  await act(async () => {
    fireEvent.click(el);
  });
}
export const title = (name: string) => screen.findByRole("heading", { level: 1, name });
export const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
export async function choose(label: string, file: File) {
  await act(async () => {
    fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });
  });
}
type Spot = readonly [x: number, y: number];
/** Drags on an element. Positions are fractions of its box, which is 1000 by 500 in these tests. */
export async function drag(el: Element, from: Spot, to: Spot, [width, height]: Spot = [1000, 500]) {
  const at = ([x, y]: Spot) => ({
    clientX: x * width,
    clientY: y * height,
    button: 0,
    isPrimary: true,
    pointerId: 1,
  });
  await act(async () => {
    fireEvent.pointerDown(el, at(from));
    fireEvent.pointerMove(el, at(to));
    fireEvent.pointerUp(el, at(to));
    fireEvent.lostPointerCapture(el, at(to));
  });
}
export function openStudio({ initial = harbor(), ...props }: { initial?: Book } & Props = {}): RenderResult {
  return render(<Studio initial={initial} city={city} {...props} />);
}
