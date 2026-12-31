import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import { getStrings } from "@/lib/i18n";
import type { Page } from "@/lib/session-pages";

import { ClipTools } from "./ClipTools";

const t = getStrings("en");
const page: Page = { nodeId: "n1", parentId: "root", sessionId: "s", query: "steam engine", title: "Steam Engines", imageDataUrl: "data:image/png;base64,AA" };
const parent: Page = { ...page, nodeId: "root", parentId: null, title: "Harbor" };
const lesson = { text: "Fire turns water into steam.", labels: ["Boiler"], style: "Ink" };

function props(change: Partial<ComponentProps<typeof ClipTools>> = {}): ComponentProps<typeof ClipTools> {
  return {
    quiet: false, clipStatus: "off", videoTier: "balanced", setVideoTier: vi.fn(), page, t,
    clipPrompt: "", setClipPrompt: vi.fn(), setClipState: vi.fn(), clipState: { status: "off", cachedUrl: null },
    moving: { isMaking: () => false, move: vi.fn() } as unknown as ComponentProps<typeof ClipTools>["moving"],
    replayVideo: vi.fn(), connectStream: vi.fn(), disconnectStream: vi.fn(),
    descentParentImage: undefined, descendClip: vi.fn(), spatialPending: false, phase: "ready",
    history: { items: [parent, page] }, spatialNavigate: vi.fn(async () => true),
    lifeMode: false, setLife: vi.fn(), lifeModeRef: { current: false },
    ...change,
  };
}

beforeEach(() => vi.clearAllMocks());

it("picks a video quality and marks the one in use", () => {
  const p = props();
  render(<ClipTools {...p} />);
  expect(screen.getByRole("button", { name: "balanced" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "pro" }));
  expect(p.setVideoTier).toHaveBeenCalledWith("pro");
});

it("hides the quality, the prompt and the bring to life button from a quiet reader", () => {
  render(<ClipTools {...props({ quiet: true })} />);
  expect(screen.queryByRole("group", { name: "Video quality tier" })).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: /Bring to life/ })).toBeNull();
});

it("drops the old clip when the reader writes a new prompt", () => {
  const p = props();
  render(<ClipTools {...p} />);
  fireEvent.change(screen.getByRole("textbox", { name: t.animatePrompt }), { target: { value: "the wheel turns" } });
  expect(p.setClipPrompt).toHaveBeenCalledWith("the wheel turns");
  expect(p.setClipState).toHaveBeenCalledWith({ status: "off", cachedUrl: null });
});

it("makes a clip when there is none and replays the clip that is there", () => {
  const p = props();
  const { rerender } = render(<ClipTools {...p} />);
  fireEvent.click(screen.getByRole("button", { name: t.animateClip }));
  expect(p.connectStream).toHaveBeenCalledTimes(1);
  rerender(<ClipTools {...p} clipState={{ status: "off", cachedUrl: "clip.mp4" }} />);
  fireEvent.click(screen.getByRole("button", { name: "▶ Replay clip" }));
  expect(p.replayVideo).toHaveBeenCalledTimes(1);
});

it("stops a clip that plays and says what a clip that is not ready does", () => {
  const p = props({ clipStatus: "playing", clipState: { status: "playing", url: "clip.mp4" } });
  const { rerender } = render(<ClipTools {...p} />);
  fireEvent.click(screen.getByRole("button", { name: t.animateStop }));
  expect(p.disconnectStream).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("textbox")).toBeNull();
  rerender(<ClipTools {...p} clipStatus="loading" clipState={{ status: "loading", cachedUrl: null }} />);
  expect(screen.getByRole("button", { name: t.generatingClip })).toBeTruthy();
  rerender(<ClipTools {...p} clipStatus="error" clipState={{ status: "error", cachedUrl: null } as never} />);
  expect(screen.getByRole("button", { name: "… error" })).toBeTruthy();
});

it("moves the drawing of a page of a book and offers no prompt for it", () => {
  const p = props({ page: { ...page, lesson } });
  render(<ClipTools {...p} />);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: t.animateClip })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: new RegExp(t.moveIt) }));
  expect(p.moving.move).toHaveBeenCalledWith("n1", false);
});

it("asks for another clip when the page has one", () => {
  const p = props({ page: { ...page, lesson: { ...lesson, loop: "loop.mp4" } } });
  render(<ClipTools {...p} />);
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`↻ ${t.moveIt}`) }));
  expect(p.moving.move).toHaveBeenCalledWith("n1", true);
});

it("waits while the clip of a page of a book is made, and shows no button before the page is saved", () => {
  const p = props({ page: { ...page, lesson }, moving: { isMaking: () => true, move: vi.fn() } as never });
  const { rerender } = render(<ClipTools {...p} />);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: t.generatingClip }).disabled).toBe(true);
  rerender(<ClipTools {...p} page={{ ...page, nodeId: null, lesson }} />);
  expect(screen.queryByRole("button", { name: t.generatingClip })).toBeNull();
});

it("replays the arrival from the parent page, and not while a page is made", async () => {
  const p = props({ descentParentImage: parent.imageDataUrl! });
  const { rerender } = render(<ClipTools {...p} />);
  fireEvent.click(screen.getByRole("button", { name: "Replay arrival" }));
  expect(p.spatialNavigate).toHaveBeenCalledWith(expect.objectContaining({ id: "root" }), expect.objectContaining({ id: "n1" }), expect.any(Function));
  vi.mocked(p.spatialNavigate).mock.calls[0]![2]();
  rerender(<ClipTools {...p} phase="generating" />);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Replay arrival" }).disabled).toBe(true);
  rerender(<ClipTools {...p} history={{ items: [page] }} />);
  fireEvent.click(screen.getByRole("button", { name: "Replay arrival" }));
  expect(p.spatialNavigate).toHaveBeenCalledTimes(1);
});

it("makes the travel clip, or plays the one that is saved", () => {
  const p = props({ descentParentImage: parent.imageDataUrl! });
  const { rerender } = render(<ClipTools {...p} />);
  fireEvent.click(screen.getByRole("button", { name: "Make travel clip" }));
  expect(p.descendClip).toHaveBeenCalledTimes(1);
  rerender(<ClipTools {...p} page={{ ...page, descentVideoUrl: "travel.mp4" }} />);
  expect(screen.getByRole("button", { name: "Generated clip" })).toBeTruthy();
});

it("turns bring to life on and off", () => {
  const p = props();
  const { rerender } = render(<ClipTools {...p} />);
  fireEvent.click(screen.getByRole("button", { name: "✨ Bring to life" }));
  expect(p.setLife).toHaveBeenLastCalledWith(true);
  rerender(<ClipTools {...p} lifeMode lifeModeRef={{ current: true }} />);
  fireEvent.click(screen.getByRole("button", { name: "Tap what should move…" }));
  expect(p.setLife).toHaveBeenLastCalledWith(false);
});

it("has no camera travel on a page that explains", () => {
  render(<ClipTools {...props({ page: { ...page, lesson }, descentParentImage: "data:image/png;base64,AA" })} />);
  expect(screen.queryByRole("button", { name: "Replay arrival" })).toBeNull();
  expect(screen.queryByRole("button", { name: /travel clip|descend/i })).toBeNull();
});
