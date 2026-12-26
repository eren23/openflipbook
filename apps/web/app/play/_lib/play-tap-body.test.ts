import { describe, expect, it } from "vitest";
import type { MapCrop, WorldEntityGeo } from "@openflipbook/config";
import type { Page } from "@/lib/session-pages";
import {
  isHoverPointEnterable,
  isRootMapPage,
  resolveWorldTapRouting,
} from "./play-tap-body";

const BOUNDS: MapCrop = { x: 0, y: 0, w: 100, h: 60 };

function place(id: string, label: string, x: number, y: number): WorldEntityGeo {
  return {
    id,
    entity_id: id,
    kind: "place",
    label,
    pos: { x, y },
    height: 6,
    footprint: { w: 16, d: 16 },
    visual: "a domed stone hall",
    state: {},
    confidence: 0.9,
    source: "derived",
    updated_at: "t",
  };
}

function page(over: Partial<Page> = {}): Page {
  return {
    nodeId: "n1",
    sessionId: "s1",
    query: "a walled fantasy city",
    title: "Walled City",
    imageDataUrl: "data:image/jpeg;base64,abc",
    parentId: null,
    ...over,
  };
}

describe("map-root guard (PR 2)", () => {
  const entities = [place("geo_dome", "Glass Conservatory", 50, 30)];

  it("allows a generated root page without sceneView to route as the city map", () => {
    const root = page({ parentId: null, sceneView: null });
    expect(isRootMapPage(root)).toBe(true);
    expect(isHoverPointEnterable(true, entities, root, { x_pct: 0.5, y_pct: 0.5 })).toBe(true);
    const tap = resolveWorldTapRouting({
      worldEnabled: true,
      selectedPlace: undefined,
      placeIntent: null,
      geoEntities: entities,
      geoBounds: BOUNDS,
      page: root,
      click: { x_pct: 0.5, y_pct: 0.5 },
      geoOverride: undefined,
      worldResolved: null,
    });
    expect(tap?.focus_id).toBe("geo_dome");
  });

  it("never routes a non-root page with missing sceneView against the city map", () => {
    const insideWithoutView = page({
      nodeId: "n-room",
      parentId: "n-exterior",
    });
    expect(isRootMapPage(insideWithoutView)).toBe(false);
    expect(
      isHoverPointEnterable(true, entities, insideWithoutView, { x_pct: 0.5, y_pct: 0.5 }),
    ).toBe(false);
    expect(
      resolveWorldTapRouting({
        worldEnabled: true,
        selectedPlace: undefined,
        placeIntent: null,
        geoEntities: entities,
        geoBounds: BOUNDS,
        page: insideWithoutView,
        click: { x_pct: 0.5, y_pct: 0.5 },
        geoOverride: undefined,
        worldResolved: { subject: "Glass Conservatory" },
      }),
    ).toBeNull();
  });

  it("treats an uploaded root image as a map only after view estimation stamps level=map", () => {
    const unclassifiedUpload = page({
      parentId: null,
      query: "Uploaded image",
      title: "Uploaded image",
      sceneView: null,
    });
    expect(isRootMapPage(unclassifiedUpload, [])).toBe(false);
    expect(
      isHoverPointEnterable(true, [], unclassifiedUpload, { x_pct: 0.5, y_pct: 0.5 }),
    ).toBe(false);
    expect(
      resolveWorldTapRouting({
        worldEnabled: true,
        selectedPlace: undefined,
        placeIntent: null,
        geoEntities: [],
        geoBounds: BOUNDS,
        page: unclassifiedUpload,
        click: { x_pct: 0.5, y_pct: 0.5 },
        geoOverride: undefined,
        worldResolved: null,
      }),
    ).toBeNull();

    const classifiedMapUpload = page({
      parentId: null,
      query: "Uploaded image",
      title: "Uploaded image",
      sceneView: {
        node_id: "n1",
        level: "map",
        observer: null,
        map_crop: BOUNDS,
        view: { projection: "top_down", pitch_deg: -90, source: "estimated" },
      },
    });
    expect(
      isHoverPointEnterable(true, entities, classifiedMapUpload, { x_pct: 0.5, y_pct: 0.5 }),
    ).toBe(true);
    const tap = resolveWorldTapRouting({
      worldEnabled: true,
      selectedPlace: undefined,
      placeIntent: null,
      geoEntities: entities,
      geoBounds: BOUNDS,
      page: classifiedMapUpload,
      click: { x_pct: 0.5, y_pct: 0.5 },
      geoOverride: undefined,
      worldResolved: null,
    });
    expect(tap?.focus_id).toBe("geo_dome");
  });
});

describe("an old session with an uploaded map", () => {
  const upload = page({ query: "Uploaded image", title: "Uploaded image", sceneView: null });
  const route = (geoEntities: WorldEntityGeo[]) => resolveWorldTapRouting({
    worldEnabled: true, selectedPlace: undefined, placeIntent: null, geoEntities, geoBounds: BOUNDS,
    page: upload, click: { x_pct: 0.5, y_pct: 0.5 }, geoOverride: undefined, worldResolved: null,
  });

  it("routes taps as before when the map already has geometry", () => {
    const entities = [place("geo_dome", "Glass Conservatory", 50, 30)];
    expect(isRootMapPage(upload, entities)).toBe(true);
    expect(isHoverPointEnterable(true, entities, upload, { x_pct: 0.5, y_pct: 0.5 })).toBe(true);
    expect(route(entities)?.focus_id).toBe("geo_dome");
  });
});
