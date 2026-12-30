import { describe, expect, it } from "vitest";
import type { MapCrop, WorldEntityGeo } from "@openflipbook/config";
import type { Page } from "@/lib/session-pages";
import {
  buildLessonTapBody,
  buildTapGenerateBody,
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

describe("zoom in here", () => {
  const street = page({
    parentId: "n0",
    sceneView: { node_id: "n1", level: "street", observer: null, map_crop: null },
  });
  // What the tap routing adds for a street picture before the zoom is pinned.
  const streetTap = {
    kind: "scene",
    focus_id: "geo_dome",
    surroundings_pov: true,
    expected_layout: [{ label: "Glass Conservatory" }],
    scene_view: { node_id: "", level: "eye", observer: null, map_crop: null },
  } as unknown as NonNullable<Parameters<typeof buildTapGenerateBody>[0]["worldTap"]>;

  function body(from: Page, pinnedRenderMode: "place_submap" | "place_closeup") {
    return buildTapGenerateBody({
      page: from,
      click: { x_pct: 0.5, y_pct: 0.5 } as Parameters<typeof buildTapGenerateBody>[0]["click"],
      annotated: "data:,",
      imageTier: "balanced",
      loopWire: {},
      devModel: null,
      outputLocale: "en",
      condition: { urls: [], roles: [] },
      hint: "",
      cached: undefined,
      wandering: false,
      worldResolved: null,
      worldEnabled: true,
      worldAutonomy: "semi",
      worldDomLabels: false,
      worldTap: streetTap,
      layoutControl: null,
      sceneCloseup: null,
      wideCut: null,
      pinnedRenderMode,
      styleAnchorStyle: null,
      worldEntities: [],
      geoEntities: [],
    });
  }

  it("does not turn a street view into a map", () => {
    const sent = body(street, "place_closeup");
    expect(sent.scene_view).toMatchObject({ level: "street", map_crop: null, closeup: true });
    expect(sent.expected_layout).toEqual([]);
    expect(sent.layout_legend).toEqual([]);
    expect(sent.surroundings_pov).toBe(false);
  });

  it("sends no frame for a child page that has none", () => {
    expect(body(page({ parentId: "n0" }), "place_closeup").scene_view).toBeUndefined();
  });

  it("still cuts a map from a map", () => {
    const sent = body(page(), "place_submap");
    expect(sent.scene_view).toMatchObject({ level: "map", map_crop: expect.objectContaining({ w: 42 }) });
    expect(sent.expected_layout).toEqual([]);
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

describe("a tap on a page that explains", () => {
  const lesson = { text: "Fire turns water into steam.", labels: ["Piston"], style: "Ink" };
  const book = page({ query: "How does a steam engine work?", title: "Steam Engines", lesson });
  const common = { page: book, imageTier: "balanced" as const, loopWire: {}, devModel: null, outputLocale: "en" as const, styleAnchorStyle: null };

  it("never counts as the map of a world", () => {
    expect(isRootMapPage(book)).toBe(false);
  });

  it("asks for a tapped word without a picture", () => {
    const body = buildLessonTapBody({ ...common, word: "Piston" });
    expect(body).toMatchObject({ mode: "tap", prefetched_subject: "Piston", current_node_id: "n1", parent_title: "Steam Engines" });
    // Also a page that could not be saved, whose words the server cannot look up, leads to an explanation.
    expect(body).toMatchObject({ render_mode: "explainer", world_mode: false });
    for (const key of ["image", "click", "condition_image_urls", "scene_view", "transitionSeed"]) expect(body).not.toHaveProperty(key);
  });

  it("sends the marked picture for a tapped spot, and the word when it is known", () => {
    const spot = { ...common, click: { x_pct: 0.4, y_pct: 0.5 }, annotated: "data:marked" };
    expect(buildLessonTapBody(spot)).toMatchObject({ image: "data:marked", click: { x_pct: 0.4, y_pct: 0.5 } });
    expect(buildLessonTapBody(spot)).not.toHaveProperty("prefetched_subject");
    expect(buildLessonTapBody({ ...spot, word: "Piston" })).toMatchObject({ prefetched_subject: "Piston", click: { x_pct: 0.4, y_pct: 0.5 } });
  });
});
