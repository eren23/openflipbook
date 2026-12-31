import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type { Page } from "@/lib/session-pages";

vi.mock("@/lib/image-export", () => ({ rasterToPngBlob: vi.fn(async () => new Blob(["png"], { type: "image/png" })) }));

import { PageContextMenu } from "./PageContextMenu";

const root: Page = { nodeId: "n1", parentId: null, sessionId: "s", query: "harbor", title: "Harbor", imageDataUrl: null };
const child: Page = { ...root, nodeId: "n2", parentId: "n1" };

function props(change: Partial<ComponentProps<typeof PageContextMenu>> = {}): ComponentProps<typeof PageContextMenu> {
  return {
    contextMenu: { xPx: 10, yPx: 20 }, contextExtraItems: [], beaconsHidden: false, page: root, history: { items: [root, child] },
    copyPermalink: vi.fn(async () => {}), setShareNote: vi.fn(), setContextMenu: vi.fn(), setHistory: vi.fn(), setBeaconsHidden: vi.fn(), ...change,
  };
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const press = (name: string) => act(async () => { fireEvent.click(button(name)); });
const write = vi.fn(async () => {});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, "open").mockImplementation(() => null);
  vi.stubGlobal("ClipboardItem", class { constructor(public items: unknown) {} });
  vi.stubGlobal("navigator", { clipboard: { write } });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, blob: async () => new Blob(["jpg"]) })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("copies the link, saves the postcard and downloads the picture, and closes each time", async () => {
  const p = props();
  render(<PageContextMenu {...p} />);
  await press("Copy permalink");
  expect(p.copyPermalink).toHaveBeenCalledWith("n1");
  await press("Save as postcard");
  expect(window.open).toHaveBeenLastCalledWith("/api/postcard/n1?download=1", "_blank");
  await press("Download image");
  expect(window.open).toHaveBeenLastCalledWith("/api/image/n1?download=1", "_blank");
  expect(p.setContextMenu).toHaveBeenCalledTimes(3);
});

it("copies the picture and says so", async () => {
  const p = props();
  render(<PageContextMenu {...p} />);
  await press("Copy image");
  expect(fetch).toHaveBeenCalledWith("/api/image/n1");
  expect(write).toHaveBeenCalledTimes(1);
  expect(p.setShareNote).toHaveBeenCalledWith("Image copied to clipboard");
});

it("says when the picture could not be copied", async () => {
  const p = props();
  render(<PageContextMenu {...p} />);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 })));
  await press("Copy image");
  vi.stubGlobal("navigator", {});
  await press("Copy image");
  expect(vi.mocked(p.setShareNote).mock.calls).toEqual([["Couldn't copy the image — use Download instead"], ["Couldn't copy the image — use Download instead"]]);
});

it("asks before it removes a branch with pages below it", async () => {
  const p = props();
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  render(<PageContextMenu {...p} />);
  await press("Prune branch from history");
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("1 child page(s)"));
  expect(p.setHistory).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  await press("Prune branch from history");
  const update = vi.mocked(p.setHistory).mock.lastCall![0] as (v: { items: Page[]; trail: string[]; trailIdx: number }) => { items: Page[]; trail: string[] };
  expect(update({ items: [root, child], trail: ["n1", "n2"], trailIdx: 1 })).toMatchObject({ items: [], trail: [] });
});

it("hides and shows the beacons, closes from outside, and lists the extra actions", async () => {
  const remove = vi.fn();
  const p = props({ contextExtraItems: [{ label: "Remove the crane", onClick: remove }] });
  const { container, rerender } = render(<PageContextMenu {...p} />);
  await press("Remove the crane");
  expect(remove).toHaveBeenCalledTimes(1);
  await press("Hide beacons");
  expect((vi.mocked(p.setBeaconsHidden).mock.lastCall![0] as (v: boolean) => boolean)(false)).toBe(true);
  fireEvent.click(container.firstElementChild!);
  expect(p.setContextMenu).toHaveBeenCalledTimes(2);
  rerender(<PageContextMenu {...p} beaconsHidden />);
  expect(button("Show beacons")).toBeTruthy();
});

it("offers no action on a page that is not saved", () => {
  render(<PageContextMenu {...props({ page: { ...root, nodeId: null } })} />);
  for (const name of ["Copy permalink", "Save as postcard", "Download image", "Copy image", "Prune branch from history"]) expect(button(name).disabled).toBe(true);
});
