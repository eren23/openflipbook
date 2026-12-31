import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type { MorphFx } from "@/hooks/useImageMorph";
import type { Page } from "@/lib/session-pages";

vi.mock("@/components/PlayPage/MovingPicture", () => ({ MovingPicture: ({ nodeId }: { nodeId: string }) => <span>moving drawing of {nodeId}</span> }));
vi.mock("@/components/SpatialTransitionLayer", () => ({ SpatialTransitionLayer: ({ motion }: { motion: unknown }) => (motion ? <span>travel</span> : null) }));

import { PictureLayers } from "./PictureLayers";

const page: Page = { nodeId: "n1", sessionId: "s", query: "steam engine", title: "Steam Engines", imageDataUrl: "data:image/png;base64,AA" };
const loop = { text: "Steam.", labels: [], style: "Ink", loop: "loop.mp4" };
const morph: MorphFx = { ox: 1, oy: 1, prevImg: null, nextImg: null, phase: "reveal", isFinal: true, startedAt: 0, reduceMotion: false };

function props(change: Partial<ComponentProps<typeof PictureLayers>> = {}): ComponentProps<typeof PictureLayers> {
  return {
    page, clipState: { status: "off", cachedUrl: null }, imgRef: { current: null }, morphFx: null, setImgFailed: vi.fn(),
    progressiveDraft: false, phase: "ready", clipStatus: "off", editMode: false, setMorphFx: vi.fn(), pending: null,
    spatialMotion: null, strokeState: null, editDragRect: null, editRegionDisplayRect: null,
    imageDataUrl: page.imageDataUrl!, making: null, ...change,
  };
}
const picture = () => screen.getByRole<HTMLImageElement>("img", { name: "Generated illustration for steam engine" });
/** happy-dom drops the property name of a made event, so it is set by hand. */
function ends(el: Element, propertyName: string) {
  const event = new Event("transitionend", { bubbles: true });
  Object.defineProperty(event, "propertyName", { value: propertyName });
  fireEvent(el, event);
}

beforeEach(() => vi.clearAllMocks());

it("shows the picture of the page and reports a picture that does not load", () => {
  const p = props();
  render(<PictureLayers {...p} />);
  expect(picture().getAttribute("src")).toBe(page.imageDataUrl);
  fireEvent.error(picture());
  expect(p.setImgFailed).toHaveBeenCalledWith(true);
});

it("shows the clip in place of the picture while it plays", () => {
  const { container } = render(<PictureLayers {...props({ clipState: { status: "playing", url: "clip.mp4" }, clipStatus: "playing" })} />);
  expect(container.querySelector("video")?.getAttribute("src")).toBe("clip.mp4");
  expect(screen.queryByRole("img")).toBeNull();
});

it("plays the film of a walk on its page, but not while the reader edits or another clip plays", () => {
  const p = props({ page: { ...page, film: true } });
  const { rerender } = render(<PictureLayers {...p} />);
  expect(screen.getByText("moving drawing of n1")).toBeTruthy();
  for (const other of [{ editMode: true }, { clipState: { status: "playing", url: "clip.mp4" } as const, clipStatus: "playing" as const }]) {
    rerender(<PictureLayers {...p} {...other} />);
    expect(screen.queryByText("moving drawing of n1")).toBeNull();
  }
});

it("shows what the pointer can do: nothing while a clip loads, a cross while a page is made", () => {
  const { rerender } = render(<PictureLayers {...props({ clipStatus: "loading" })} />);
  expect(picture().className).toContain("cursor-wait");
  rerender(<PictureLayers {...props({ phase: "generating", progressiveDraft: true, morphFx: morph })} />);
  expect(screen.getByRole("img", { name: /steam engine/ }).className).toMatch(/ec-morph-new .*ec-draft .*cursor-crosshair/);
});

it("ends the change of pictures only when the new one is fully there", () => {
  const p = props({ morphFx: morph });
  render(<PictureLayers {...p} />);
  ends(picture(), "color");
  expect(p.setMorphFx).not.toHaveBeenCalled();
  ends(picture(), "mask-size");
  const update = vi.mocked(p.setMorphFx).mock.lastCall![0] as (v: MorphFx | null) => MorphFx | null;
  expect(update(morph)).toBeNull();
  const waiting = { ...morph, phase: "wait" as const };
  expect(update(waiting)).toBe(waiting);
  expect(update(null)).toBeNull();
});

it("lays the moving drawing over a page that has one, but not while the reader edits", () => {
  const p = props({ page: { ...page, lesson: loop } });
  const { rerender } = render(<PictureLayers {...p} />);
  expect(screen.getByText("moving drawing of n1")).toBeTruthy();
  rerender(<PictureLayers {...p} editMode />);
  expect(screen.queryByText("moving drawing of n1")).toBeNull();
  rerender(<PictureLayers {...p} pending={{} as never} />);
  expect(screen.queryByText("moving drawing of n1")).toBeNull();
});

it("writes the names over the picture and its clip, but not while the reader edits or the next page is made", () => {
  const lesson = { ...loop, scene: "A boiler, cut open.", spots: [{ label: "Boiler", word: [0, 0, 0.2, 0.1], thing: [0.4, 0.4, 0.6, 0.6], point: [0.5, 0.5] }] } as Page["lesson"];
  const p = props({ page: { ...page, lesson } as Page });
  const { container, rerender } = render(<PictureLayers {...p} />);
  const names = () => container.querySelector(".picture-words");
  expect(screen.getByRole("img", { name: "Generated illustration: A boiler, cut open." })).toBeTruthy();
  expect(names()?.textContent).toContain("Boiler");
  expect(screen.getByText("moving drawing of n1").compareDocumentPosition(names()!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  for (const other of [{ editMode: true }, { pending: {} as never }, { clipState: { status: "playing", url: "clip.mp4" } as const, clipStatus: "playing" as const }]) {
    rerender(<PictureLayers {...p} {...other} />);
    expect(names()).toBeNull();
  }
});

it("says on the drawing that its clip is made, until the clip is there", () => {
  const p = props({ page: { ...page, lesson: { ...loop, loop: undefined } as never }, making: "Generating clip…" });
  const { rerender } = render(<PictureLayers {...p} />);
  expect(screen.getByRole("status").textContent).toBe("Generating clip…");
  rerender(<PictureLayers {...p} making={null} />);
  expect(screen.queryByRole("status")).toBeNull();
});

it("shows the travel, the scribble of the reader and the area that an edit changes", () => {
  const rect = { left: 4, top: 5, width: 30, height: 20 };
  const { container, rerender } = render(<PictureLayers {...props({ spatialMotion: {} as never, strokeState: { pxPoints: [{ x: 1, y: 1 }, { x: 9, y: 9 }] }, editRegionDisplayRect: rect })} />);
  expect(screen.getByText("travel")).toBeTruthy();
  expect(container.querySelector("polyline")?.getAttribute("points")).toBe("1,1 9,9");
  expect(screen.queryByTestId("region-marquee")).toBeNull();
  rerender(<PictureLayers {...props({ editMode: true, editRegionDisplayRect: rect })} />);
  expect(screen.getByTestId("region-marquee").style.width).toBe("30px");
  rerender(<PictureLayers {...props({ editMode: true, editRegionDisplayRect: rect, editDragRect: { ...rect, width: 50 } })} />);
  expect(screen.getByTestId("region-marquee").style.width).toBe("50px");
});
