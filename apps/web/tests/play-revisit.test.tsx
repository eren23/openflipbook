import type { Entity, SceneView, WorldEntityGeo } from "@openflipbook/config";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { createElement, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UsePlayImageInteractionsOptions } from "@/app/play/_hooks/usePlayImageInteractions";
import type { ClientGenerateBody } from "@/app/play/_lib/play-helpers";
import type { Page } from "@/lib/session-pages";

const place = (id: string, x: number): WorldEntityGeo => ({
  id, entity_id: null, kind: "place", label: id, pos: { x, y: 30 }, footprint: { w: 6, d: 10 }, height: 4,
  visual: "stone", state: {}, confidence: 1, source: "user", updated_at: "2026-09-06T00:00:00.000Z",
});
const page = (nodeId: string, extra: Partial<Page> = {}): Page => ({
  nodeId, sessionId: "world", query: nodeId, title: nodeId, imageDataUrl: "data:image/png;base64,AA==", parentId: "map", ...extra,
});
const view = (level: SceneView["level"], closeup = false): SceneView =>
  ({ node_id: "", level, focus_id: "tower", observer: null, map_crop: null, ...(closeup ? { closeup } : {}) });
const map = page("map", { parentId: null });
const door = { ...place("door", 50), entity_id: "door", parent_id: "tower" };
/** In a street view, only a detected box says where a place is. */
const seen = { id: "door", appearance_bboxes: { street: { x_pct: 0.4, y_pct: 0.4, w_pct: 0.2, h_pct: 0.2 } } } as unknown as Entity;

/** Click on the open picture. Return the saved page that opens, or the paid request. */
async function click(items: Page[], options: { on?: Page; at?: number; enter?: string } = {}) {
  const { usePlayImageInteractions } = await import("@/app/play/_hooks/usePlayImageInteractions");
  const open = vi.fn();
  const pay = vi.fn();
  const known: Partial<UsePlayImageInteractionsOptions> = {
    page: options.on ?? map, phase: "ready", sessionId: "world", worldEnabled: true, worldAutonomy: "auto",
    history: { items, trail: [], trailIdx: 0 }, geoEntities: [place("tower", 50), place("inn", 56), door], worldEntities: [seen],
    geoBounds: { x: 0, y: 0, w: 100, h: 60 }, loopWire: {}, selectFromMap: open, openSpot: () => false, generate: pay,
    placeIntentRef: { current: options.enter ? { id: options.enter, newView: false } : null },
    prefetchCacheRef: { current: new Map() }, prefetchInflightRef: { current: new Map() }, prefetchPerPageCountRef: { current: new Map() },
  };
  function Picture() {
    const imgRef = useRef<HTMLImageElement>(null);
    // Every other option is a setter or an empty ref.
    usePlayImageInteractions(new Proxy({ ...known, imgRef } as UsePlayImageInteractionsOptions, {
      get: (target, key: string) => key in target ? target[key as keyof typeof target] : key.endsWith("Ref") ? { current: null } : key.startsWith("set") ? vi.fn() : undefined,
    }));
    return createElement("img", { alt: "world", ref: imgRef });
  }
  const { getByAltText, unmount } = render(<Picture />);
  const img = getByAltText("world");
  Object.defineProperties(img, { naturalWidth: { value: 1000 }, naturalHeight: { value: 600 } });
  img.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 600 }) as DOMRect;
  fireEvent.click(img, { clientX: (options.at ?? 0.5) * 1000, clientY: 300 });
  await waitFor(() => expect(open.mock.calls.length + pay.mock.calls.length).toBe(1));
  unmount();
  return { opened: open.mock.calls[0]?.[0] as string | undefined, paid: pay.mock.calls[0]?.[0] as ClientGenerateBody | undefined };
}

describe("a tap on a landmark", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("reopens the view that was made before the landmark had a name", async () => {
    const early = page("early", { clickInParent: { xPct: 0.48, yPct: 0.5 } });
    expect((await click([map, early])).opened).toBe("early");
  });

  it("does not open the unnamed view of the building next to it", async () => {
    const neighbor = page("neighbor", { clickInParent: { xPct: 0.55, yPct: 0.5 } });
    expect((await click([map, neighbor], { at: 0.52 })).paid).toBeDefined();
  });

  it("stays on the open view when Enter names the place that it shows", async () => {
    const street = page("street", { sceneView: view("eye") });
    expect((await click([map, street], { on: street, enter: "tower" })).opened).toBe("street");
    const edited = page("edited", { parentId: "street", relation: "edit", sceneView: view("eye") });
    expect((await click([map, street, edited], { on: edited, enter: "tower" })).opened).toBe("edited");
  });

  const frame = { x: 20, y: 12, w: 60, h: 36 };
  const eye = { pos: { x: 50, y: 40 }, height: 1.6, heading: 0, fov: 60, pitch: 0 } as unknown as SceneView["observer"];
  describe.each([["enters directly", "1"], ["zooms first", "0"]])("that %s", (_mode, direct) => {
    it.each<[string, Page]>([
      ["a first map without a saved frame", map],
      ["a part of the map", page("part", { sceneView: { ...view("map"), focus_id: null, map_crop: frame } })],
      ["a zoom on the landmark", page("zoom", { sceneView: { ...view("map", true), map_crop: frame } })],
      ["a street view", page("street", { sceneView: { ...view("eye"), observer: eye } })],
    ])("opens on the second tap what the first tap paid for, from %s", async (_name, on) => {
      vi.stubEnv("NEXT_PUBLIC_TAP_ENTER_DIRECT", direct);
      const { paid } = await click([map, on], { on });
      expect(paid?.scene_view?.focus_id).toBe(on.nodeId === "street" ? "door" : "tower");
      const made = page("made", { parentId: on.nodeId, clickInParent: { xPct: 0.5, yPct: 0.5 }, sceneView: paid!.scene_view ?? null });
      expect((await click([map, on, made], { on })).opened).toBe("made");
    });
  });
});
