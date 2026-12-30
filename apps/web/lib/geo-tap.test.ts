import { describe, expect, it } from "vitest";

import type { MapCrop, SceneView, WorldEntityGeo } from "@openflipbook/config";

import {
  compactNeighborFeature,
  degradedSubmapTap,
  describeSurroundings,
  describeVisibleSurroundings,
  frameCropToImageBox,
  geoTapForEntity,
  geoTapRequest,
  isMapFrame,
  regionBoxFor,
  storedPlaceBox,
  wideRegionCut,
} from "./geo-tap";

function geo(
  id: string,
  label: string,
  x: number,
  y: number,
  opts: Partial<WorldEntityGeo> = {},
): WorldEntityGeo {
  return {
    id,
    entity_id: id,
    kind: "place",
    label,
    pos: { x, y },
    height: 4,
    footprint: { w: 8, d: 8 },
    visual: "",
    state: {},
    confidence: 1,
    source: "user",
    updated_at: "t",
    ...opts,
  };
}

const CROP: MapCrop = { x: 0, y: 0, w: 100, h: 80 };

// The descent ladder: a plain map tap on a place now yields a CLOSEUP; the
// scene route fires on the TRANSITION tap (the tap on the place whose
// closeup you are already on). These helpers build that context.
const closeupViewOf = (
  focusId: string,
  crop: { x: number; y: number; w: number; h: number },
): SceneView => ({
  node_id: "n-close",
  level: "map",
  observer: null,
  map_crop: crop,
  focus_id: focusId,
  closeup: true,
});


describe("geoTapRequest (close the geometric tap loop)", () => {
  it("defers an uncalibrated street image to image classification", () => {
    expect(geoTapRequest({ entities: [geo("drum", "Drum", 50, 30)], bounds: CROP }, "street", { x_pct: .5, y_pct: .5 }, 16 / 9, undefined, { node_id: "street", level: "street", observer: null, map_crop: null })).toBeNull();
  });

  it("rejects a viewless non-root page instead of routing against the city map", () => {
    const map = { entities: [geo("dome", "Glass Dome", 50, 30)], bounds: CROP };
    expect(isMapFrame(null)).toBe(false);
    expect(isMapFrame(undefined, { isRoot: false })).toBe(false);
    expect(isMapFrame(undefined, { isRoot: true })).toBe(true);
    expect(geoTapRequest(map, "n-inside", { x_pct: 0.5, y_pct: 0.5 }, 16 / 9)).toBeNull();
    expect(geoTapRequest(map, "n-inside", { x_pct: 0.5, y_pct: 0.5 }, 16 / 9, undefined, null, { isRoot: false })).toBeNull();
    expect(degradedSubmapTap(map, "n-inside", { x_pct: 0.5, y_pct: 0.5 }, 16 / 9, null)).toBeNull();
    expect(wideRegionCut(map, "n-inside", { x_pct: 0.5, y_pct: 0.5 }, 16 / 9, null)).toBeNull();
  });
  it("tapping a place → scene_view (observer); a FIRST enter steers by nothing", () => {
    const map = {
      entities: [
        geo("clock", "clock tower", 60, 30, {
          height: 18,
          visual: "an ancient brass clock tower",
        }),
        geo("lh", "lighthouse", 45, 15, { height: 25 }),
      ],
      bounds: CROP,
    };
    // The ladder: entering happens on the TRANSITION tap — from the clock's
    // own closeup frame (centred on it; click coords live in that crop).
    const t = geoTapRequest(
      map,
      "n1",
      { x_pct: 0.5, y_pct: 0.5 },
      16 / 9,
      undefined,
      closeupViewOf("clock", { x: 51, y: 21, w: 18, h: 18 }),
    );
    expect(t).not.toBeNull();
    expect(t!.focus_id).toBe("clock");
    expect(t!.focus_label).toBe("clock tower"); // drives the entered subject
    expect(t!.focus_visual).toBe("an ancient brass clock tower"); // identity anchor
    expect(t!.scene_view.level).toBe("building"); // tall → building
    expect(t!.scene_view.observer).not.toBeNull();
    // First enter — no saved interior → steer by NOTHING, so the OTHER city
    // landmark (the lighthouse) is NOT dragged into the clock-tower scene. The
    // child frame seeds from this scene's own extraction instead.
    expect(t!.expected_layout).toEqual([]);
  });

  it("P7b — scene_view carries the focus geo id (anchors the child frame)", () => {
    const map = {
      entities: [geo("clock", "clock tower", 60, 30, { height: 18 })],
      bounds: CROP,
    };
    const t = geoTapRequest(map, "n1", { x_pct: 60 / 100, y_pct: 30 / 60 }, 16 / 9, undefined, null, { isRoot: true });
    expect(t!.scene_view.focus_id).toBe("clock");
  });

  it("describeSurroundings names frame-mates with map directions + appearances", () => {
    const entities = [
      geo("sq", "Market Square", 50, 30, { visual: "a cobbled plaza" }),
      geo("cit", "The Citadel", 80, 15, { visual: "square-towered keep" }), // NE
      geo("dock", "The Docks", 50, 55, { visual: "masted ships" }), // due south
    ];
    const s = describeSurroundings("sq", entities);
    expect(s).toMatch(/north-east, The Citadel \(square-towered keep\)/);
    expect(s).toMatch(/south, The Docks \(masted ships\)/);
  });

  it("describeSurroundings keeps up to six whole concise entries without mid-word cuts", () => {
    const longVisual =
      "A dense block of timber-framed buildings with orange terracotta roofs, distinguished by glowing purple and green magical signs and oversized glass vials mounted on the facades.";
    expect(compactNeighborFeature(longVisual).length).toBeLessThanOrEqual(64);
    expect(compactNeighborFeature(longVisual)).not.toMatch(/[,:;-]$/);
    const entities = [
      geo("center", "Center", 50, 30),
      ...Array.from({ length: 8 }, (_, i) =>
        geo(`n${i}`, `Place ${i}`, 50 + (i + 1) * 5, 30, { visual: longVisual }),
      ),
    ];
    const s = describeSurroundings("center", entities);
    const entries = s.slice(0, -1).split("; ");
    expect(entries).toHaveLength(6);
    for (const entry of entries) {
      expect(entry).toMatch(/\([^)]+\)$/);
    }
  });

  it("describeSurroundings is empty for a lone focus (cold start)", () => {
    expect(describeSurroundings("only", [geo("only", "Alone", 0, 0)])).toBe("");
    expect(describeSurroundings("missing", [geo("a", "A", 0, 0)])).toBe("");
  });

  it("a scene tap carries the geo-derived surroundings", () => {
    const map = {
      entities: [
        geo("clock", "clock tower", 60, 30, { height: 18 }),
        geo("lh", "lighthouse", 30, 30, { visual: "white-and-red tower" }),
      ],
      bounds: CROP,
    };
    const t = geoTapRequest(map, "n1", { x_pct: 60 / 100, y_pct: 30 / 60 }, 16 / 9, undefined, null, { isRoot: true });
    expect(t!.surroundings).toContain("lighthouse");
  });

  it("D — DEEPER stamps the child rung (one finer than the frame you tapped from)", () => {
    const map = {
      entities: [geo("clock", "clock tower", 60, 30, { height: 18 })],
      bounds: CROP,
    };
    const cityView: SceneView = {
      node_id: "n0",
      level: "map",
      observer: null,
      map_crop: { x: 0, y: 0, w: 100, h: 60 },
      scale_tier: "city",
    };
    const t = geoTapRequest(
      map,
      "n1",
      { x_pct: 60 / 100, y_pct: 30 / 60 },
      16 / 9,
      undefined,
      cityView,
    );
    expect(t!.scene_view.scale_tier).toBe("district"); // finerTier("city")
  });

  it("D — no rung stamped when the source frame has none (back-compat)", () => {
    const map = {
      entities: [geo("clock", "clock tower", 60, 30, { height: 18 })],
      bounds: CROP,
    };
    const t = geoTapRequest(map, "n1", { x_pct: 60 / 100, y_pct: 30 / 60 }, 16 / 9, undefined, null, { isRoot: true });
    expect(t!.scene_view.scale_tier).toBeUndefined();
  });

  it("P7c — a place with a saved interior steers by its sub-entities, not the city", () => {
    const map = {
      entities: [
        geo("uu", "Unseen University", 30, 18, { height: 15 }),
        // children carry parent_id + a LOCAL pos; (0,0) sits at the parent.
        geo("tower", "Tower of Art", 0, 0, { parent_id: "uu", height: 14 }),
        geo("lib", "Library", 4, 2, { parent_id: "uu", height: 7 }),
        geo("palace", "Palace", 80, 70), // unrelated city entity
      ],
      bounds: CROP,
    };
    const t = geoTapRequest(
      map,
      "n1",
      { x_pct: 0.5, y_pct: 0.5 },
      16 / 9,
      undefined,
      closeupViewOf("uu", { x: 21, y: 9, w: 18, h: 18 }),
    );
    expect(t).not.toBeNull();
    expect(t!.scene_view.focus_id).toBe("uu");
    const ids = t!.expected_layout.map((p) => p.id);
    // The interior (children) drives the layout…
    expect(ids).toContain("tower");
    // …the parent isn't part of its own interior, and unrelated city entities
    // (the Palace) don't leak in.
    expect(ids).not.toContain("uu");
    expect(ids).not.toContain("palace");
  });

  it("an observer/level override (from the detail popover) wins + re-projects", () => {
    const map = {
      entities: [
        geo("uu", "Unseen University", 30, 18, { height: 15 }),
        geo("tower", "Tower of Art", 0, 0, { parent_id: "uu", height: 14 }),
        geo("lib", "Library", 4, 2, { parent_id: "uu", height: 7 }),
      ],
      bounds: CROP,
    };
    const click = { x_pct: 0.5, y_pct: 0.5 };
    const transition = closeupViewOf("uu", { x: 21, y: 9, w: 18, h: 18 });
    const def = geoTapRequest(map, "n1", click, 16 / 9, undefined, transition)!;
    const custom = {
      ...def.scene_view.observer!,
      pos: { x: 31, y: 25 },
      gaze: -Math.PI / 2,
      pitch: 0.3,
    };
    const t = geoTapRequest(
      map,
      "n1",
      click,
      16 / 9,
      { observer: custom, level: "eye" },
      transition,
    )!;
    // the popover's adjusted pose + level win over the synthesized ones
    expect(t.scene_view.observer).toEqual(custom);
    expect(t.scene_view.level).toBe("eye");
    // and the layout is re-projected from the overridden pose
    expect(t.expected_layout).not.toEqual(def.expected_layout);
  });

  it("tap on an empty cluster → submap (stay in map, crop the region)", () => {
    const map = {
      entities: [geo("a", "market", 45, 40), geo("b", "well", 58, 45)],
      bounds: { x: 0, y: 0, w: 100, h: 80 },
    };
    // (51,42) is empty (between the two) but the 40% window holds both → submap
    const t = geoTapRequest(map, "n1", { x_pct: 51 / 100, y_pct: 42 / 60 }, 16 / 9, undefined, null, { isRoot: true });
    expect(t).not.toBeNull();
    expect(t!.kind).toBe("submap");
    expect(t!.scene_view.level).toBe("map");
    expect(t!.scene_view.observer).toBeNull();
    expect(t!.scene_view.map_crop).not.toBeNull();
    // the cropped region carries its in-frame entities (for the minimap + steer)
    expect(t!.layout_entities.length).toBeGreaterThanOrEqual(2);
  });

  it("the ladder: plain place tap → closeup; transition tap → scene", () => {
    const map = {
      entities: [geo("clock", "clock tower", 60, 30, { height: 18 })],
      bounds: CROP,
    };
    const first = geoTapRequest(map, "n1", { x_pct: 60 / 100, y_pct: 30 / 60 }, 16 / 9, undefined, null, { isRoot: true });
    expect(first!.kind).toBe("closeup");
    expect(first!.scene_view.closeup).toBe(true);
    expect(first!.focus_id).toBe("clock");
    const second = geoTapRequest(
      map,
      "n1",
      { x_pct: 0.5, y_pct: 0.5 },
      16 / 9,
      undefined,
      closeupViewOf("clock", { x: 51, y: 21, w: 18, h: 18 }),
    );
    expect(second!.kind).toBe("scene");
  });

  it("enterDirect: the FIRST place tap already enters — no closeup rung", () => {
    const map = {
      entities: [geo("clock", "clock tower", 60, 30, { height: 18 })],
      bounds: CROP,
    };
    const t = geoTapRequest(
      map,
      "n1",
      { x_pct: 60 / 100, y_pct: 30 / 60 },
      16 / 9,
      undefined,
      undefined,
      { enterDirect: true, isRoot: true },
    );
    expect(t!.kind).toBe("scene");
    expect(t!.focus_id).toBe("clock");
    expect(t!.focus_label).toBe("clock tower");
  });

  it("P4 nest_inside: a tap on a nested sub-frame child routes back to THAT child", () => {
    // Solver-shaped nested pair (WORLD_NEST_INSIDE): the child's pos/footprint
    // are LOCAL to the manor's interior frame (scale 0.2) — absolute (55, 26),
    // 3×3. The tap hit-tests through toAbsoluteEntities, so the child must win
    // at its absolute spot even though the manor's footprint also contains it.
    const map = {
      entities: [
        geo("geo_plan_manor", "Manor", 50, 30, {
          footprint: { w: 20, d: 16 },
          scale: 0.2,
          height: 12,
        }),
        geo("geo_plan_well", "Old Well", 25, -20, {
          parent_id: "geo_plan_manor",
          footprint: { w: 15, d: 15 },
        }),
      ],
      bounds: CROP,
    };
    const t = geoTapRequest(
      map,
      "n1",
      { x_pct: 55 / 100, y_pct: 26 / 60 },
      16 / 9,
      undefined,
      undefined,
      { enterDirect: true, isRoot: true },
    );
    expect(t!.kind).toBe("scene");
    expect(t!.focus_id).toBe("geo_plan_well");
    expect(t!.focus_label).toBe("Old Well");
  });

  it("routes a tap through the image frame, not the entities' tight bounds (live-bug regression)", () => {
    // Entities cluster in a sub-range of the 100×60 image frame, so their tight
    // bounding box differs from the frame the tap maps through. Tapping a place's
    // image position must still land on it — using the tight bounds shifts the
    // click off the footprint (the live "tap misses the place" bug).
    const map = {
      entities: [
        geo("uni", "University", 54.5, 21.5, { height: 25 }),
        geo("spire", "Spire", 64, 14, { height: 16 }),
        geo("market", "Market", 75, 44, { height: 14 }),
      ],
      bounds: { x: 54, y: 14, w: 21, h: 30 }, // the TIGHT bbox, deliberately != frame
    };
    // tap the University's image position: 54.5% across, 21.5/60 down
    const t = geoTapRequest(map, "n1", { x_pct: 0.545, y_pct: 21.5 / 60 }, 16 / 9, undefined, null, { isRoot: true });
    expect(t).not.toBeNull();
    expect(t!.kind).toBe("closeup"); // the ladder's first rung
    expect(t!.focus_id).toBe("uni"); // would miss if routed via bounds
  });

  it("a tap INSIDE an entered place routes to its CHILD, not a city landmark", () => {
    // The core nesting fix: when currentView is an entered place, the tap routes
    // over THAT place's children (in their local MAP_IMAGE_FRAME), so it drills
    // one level deeper — not back to a city entity.
    const map = {
      entities: [
        geo("uu", "Unseen University", 30, 18, { height: 15 }),
        // UU's interior, LOCAL pos in the same {0,0,100,60} frame as the city.
        geo("tower", "Tower of Art", 20, 20, { parent_id: "uu", height: 14 }),
        geo("lib", "Library", 70, 40, { parent_id: "uu", height: 7 }),
        geo("palace", "Palace", 80, 70), // unrelated city entity
      ],
      bounds: CROP,
    };
    const insideUU: SceneView = {
      node_id: "n2",
      level: "building",
      observer: {
        pos: { x: 30, y: 30 },
        eye_height: 1.7,
        gaze: -Math.PI / 2,
        fov: Math.PI / 2,
        pitch: 0,
      },
      map_crop: null,
      focus_id: "uu",
    };
    // tap the Tower's local image position (20% across, 20/60 down)
    const t = geoTapRequest(
      map,
      "n2",
      { x_pct: 20 / 100, y_pct: 20 / 60 },
      16 / 9,
      undefined,
      insideUU,
    );
    expect(t).not.toBeNull();
    expect(t!.focus_id).toBe("tower"); // nested deeper, NOT "uu"/"palace"
    expect(t!.scene_view.focus_id).toBe("tower");
  });

  it("inside a place with no interior yet → null (nothing to nest into)", () => {
    const map = {
      entities: [geo("uu", "Unseen University", 30, 18, { height: 15 })],
      bounds: CROP,
    };
    const insideUU: SceneView = {
      node_id: "n2",
      level: "building",
      observer: null,
      map_crop: null,
      focus_id: "uu",
    };
    expect(
      geoTapRequest(map, "n2", { x_pct: 0.3, y_pct: 0.3 }, 16 / 9, undefined, insideUU),
    ).toBeNull();
  });

  it("empty world → null (caller keeps the existing World Mode path)", () => {
    expect(
      geoTapRequest({ entities: [], bounds: CROP }, "n1", { x_pct: 0.5, y_pct: 0.5 }, 16 / 9),
    ).toBeNull();
  });

  it("tap of empty area with no cluster → null (not an enterable scene)", () => {
    const map = { entities: [geo("a", "a", 90, 70)], bounds: CROP };
    expect(geoTapRequest(map, "n1", { x_pct: 0.05, y_pct: 0.05 }, 16 / 9)).toBeNull();
  });

  it("a projection-pill override lands on scene_view.view (the pinned camera)", () => {
    const map = {
      entities: [geo("clock", "clock tower", 60, 30, { height: 18 })],
      bounds: CROP,
    };
    const pinned = {
      projection: "top_down",
      pitch_deg: -90,
      camera_height: "aerial",
      source: "user",
    } as const;
    const t = geoTapRequest(map, "n1", { x_pct: 0.6, y_pct: 0.5 }, 16 / 9, {
      view: pinned,
    }, null, { isRoot: true })!;
    expect(t.scene_view.view).toMatchObject({ projection: "top_down", source: "user" });
    // no pill pressed -> no view key at all (auto: the backend policy decides)
    const auto = geoTapRequest(map, "n1", { x_pct: 0.6, y_pct: 0.5 }, 16 / 9, undefined, null, { isRoot: true })!;
    expect(auto.scene_view.view).toBeUndefined();
  });

});

describe("wideRegionCut (world-off coherence net)", () => {
  const river = geo("river", "The River Ankh", 50, 30, {
    footprint: { w: 90, d: 8 },
    visual: "a wide silty brown river",
  });
  const palace = geo("palace", "The Patrician's Palace", 20, 10, {
    height: 14,
  });
  const map = { entities: [river, palace], bounds: CROP };

  it("a tap on a frame-spanning region answers with the zoom-cut subject", () => {
    const cut = wideRegionCut(map, "n1", { x_pct: 0.5, y_pct: 0.5 }, 16 / 9, null, 0.5, { isRoot: true });
    expect(cut).not.toBeNull();
    expect(cut!.focus_label).toBe("The River Ankh");
    expect(cut!.focus_visual).toBe("a wide silty brown river");
  });

  it("a narrow entity keeps the classic topical tap", () => {
    const cut = wideRegionCut(
      map,
      "n1",
      { x_pct: 20 / 100, y_pct: 10 / 60 },
      16 / 9,
      null,
      0.5,
      { isRoot: true },
    );
    expect(cut).toBeNull();
  });

  it("inside an entered place the cut never fires", () => {
    const inside: SceneView = {
      node_id: "n2",
      level: "street",
      observer: {
        pos: { x: 0, y: 0 },
        eye_height: 1.7,
        gaze: 0,
        pitch: 0,
        fov: 1.2,
      },
      map_crop: null,
    };
    const cut = wideRegionCut(
      map,
      "n2",
      { x_pct: 0.5, y_pct: 0.5 },
      16 / 9,
      inside,
    );
    expect(cut).toBeNull();
  });

  it("nested geos (a child frame's wide floor) never claim the city map", () => {
    const nestedWide = geo("hall", "The Great Hall", 50, 30, {
      footprint: { w: 90, d: 8 },
      parent_id: "palace",
    });
    const cut = wideRegionCut(
      { entities: [nestedWide, palace], bounds: CROP },
      "n1",
      { x_pct: 0.5, y_pct: 0.5 },
      16 / 9,
    );
    expect(cut).toBeNull();
  });
});

describe("degradedSubmapTap (W1: anchor the un-routable tap)", () => {
  // One far-away place: a tap elsewhere misses every footprint AND leaves the
  // submap window under MIN_SUBMAP_ENTITIES — geoTapRequest returns null and
  // (without the degrade) the request would ride the fresh path.
  const map = {
    entities: [geo("uni", "Unseen University", 90, 50)],
    bounds: CROP,
  };

  it("the fell-through tap becomes a faithful submap of the clicked region", () => {
    const click = { x_pct: 0.2, y_pct: 0.3 };
    expect(geoTapRequest(map, "n1", click, 16 / 9, undefined, null, { isRoot: true })).toBeNull(); // the bug path
    const t = degradedSubmapTap(map, "n1", click, 16 / 9, null, { isRoot: true });
    expect(t).not.toBeNull();
    expect(t!.kind).toBe("submap");
    expect(t!.scene_view.level).toBe("map");
    expect(t!.scene_view.observer).toBeNull();
    // The crop is centred on the TAP (in the seeded 100×60 frame).
    const crop = t!.scene_view.map_crop!;
    expect(crop.x + crop.w / 2).toBeCloseTo(20, 5);
    expect(crop.y + crop.h / 2).toBeCloseTo(18, 5);
  });

  it("inside an entered place → null (its frame isn't the map to cut)", () => {
    const inside: SceneView = {
      node_id: "n2",
      level: "eye",
      observer: {
        pos: { x: 0, y: 0 },
        eye_height: 1.7,
        gaze: 0,
        pitch: 0,
        fov: 1.2,
      },
      map_crop: null,
    };
    expect(
      degradedSubmapTap(map, "n2", { x_pct: 0.5, y_pct: 0.5 }, 16 / 9, inside),
    ).toBeNull();
  });

  it("empty world → null (nothing to anchor against)", () => {
    expect(
      degradedSubmapTap(
        { entities: [], bounds: CROP },
        "n1",
        { x_pct: 0.5, y_pct: 0.5 },
        16 / 9,
      ),
    ).toBeNull();
  });
});

describe("geoTapForEntity (W2: enter the place the lettering names)", () => {
  it("matches the scene tap a footprint hit would produce", () => {
    const tower = geo("tower", "Tower of Art", 60, 30, {
      height: 18,
      visual: "an 800-foot stone tower",
    });
    const map = { entities: [tower], bounds: CROP };
    // The footprint hit's SCENE form fires on the transition tap (the
    // closeup frame of this same focus) — compare against that.
    const byHit = geoTapRequest(
      map,
      "n1",
      { x_pct: 0.5, y_pct: 0.5 },
      16 / 9,
      undefined,
      closeupViewOf("tower", { x: 51, y: 21, w: 18, h: 18 }),
    );
    const byName = geoTapForEntity(map, "n1", tower, 16 / 9);
    expect(byName.kind).toBe("scene");
    expect(byName.focus_id).toBe("tower");
    expect(byName.focus_label).toBe("Tower of Art"); // drives the subject
    expect(byName.focus_visual).toBe("an 800-foot stone tower");
    expect(byName.scene_view.level).toBe(byHit!.scene_view.level);
    expect(byName.scene_view.focus_id).toBe(byHit!.scene_view.focus_id);
    expect(byName.scene_view.observer).not.toBeNull();
    // First enter steers by nothing, same as the footprint hit.
    expect(byName.expected_layout).toEqual([]);
  });

  it("carries the focus's frame-mates as surroundings", () => {
    const tower = geo("tower", "Tower of Art", 60, 30, { height: 18 });
    // Beyond the tower, in front of the camera that now frames it from the west.
    const bridge = geo("bridge", "Brass Bridge", 80, 32, {
      visual: "an iron bridge with hippo statues",
    });
    const t = geoTapForEntity(
      { entities: [tower, bridge], bounds: CROP },
      "n1",
      tower,
      16 / 9,
    );
    expect(t.surroundings).toContain("Brass Bridge");
  });
});

describe("submap click register (the displayed frame, not the seeded frame)", () => {
  // A submap node displays only its crop window. Before the fix, taps were
  // routed through the full MAP_IMAGE_FRAME — a click at image centre meant
  // frame centre (50,30), not the crop's centre.
  const submapView = (crop: { x: number; y: number; w: number; h: number }): SceneView => ({
    node_id: "n-sub",
    level: "map",
    observer: null,
    map_crop: crop,
  });

  it("a centre click on a submap resolves the entity at the CROP centre", () => {
    const inCrop = geo("palace", "Patrician's Palace", 55, 25); // crop centre
    const atFrameCentre = geo("decoy", "Frame Centre Decoy", 50, 30);
    const map = { entities: [inCrop, atFrameCentre], bounds: CROP };
    const t = geoTapRequest(
      map,
      "n-sub",
      { x_pct: 0.5, y_pct: 0.5 },
      16 / 9,
      undefined,
      submapView({ x: 40, y: 15, w: 30, h: 20 }), // centre = (55, 25)
    );
    expect(t).not.toBeNull();
    expect(t!.focus_id).toBe("palace");
  });

  it("submap-of-submap windows shrink geometrically with the crop", () => {
    // Empty-area tap inside a submap → the next window is a fraction of the
    // CROP, not of the full frame.
    // Two small-footprint entities NEAR the tap (inside the next window)
    // but not under it — an empty-area tap that still warrants a submap.
    const map = {
      entities: [
        geo("a", "A", 64, 31, { footprint: { w: 2, d: 2 } }),
        geo("b", "B", 70, 35, { footprint: { w: 2, d: 2 } }),
      ],
      bounds: CROP,
    };
    const t = geoTapRequest(
      map,
      "n-sub",
      { x_pct: 0.9, y_pct: 0.9 }, // world (67, 33) in the crop below
      16 / 9,
      undefined,
      submapView({ x: 40, y: 15, w: 30, h: 20 }),
    );
    expect(t).not.toBeNull();
    expect(t!.kind).toBe("submap");
    expect(t!.scene_view.map_crop!.w).toBeCloseTo(30 * 0.4, 5);
    expect(t!.scene_view.map_crop!.h).toBeCloseTo(20 * 0.4, 5);
  });

  it("degradedSubmapTap centres its window in the displayed crop", () => {
    const map = { entities: [geo("far", "Far Away", 5, 5)], bounds: CROP };
    const t = degradedSubmapTap(
      map,
      "n-sub",
      { x_pct: 0.5, y_pct: 0.5 },
      16 / 9,
      submapView({ x: 40, y: 15, w: 30, h: 20 }),
    );
    expect(t).not.toBeNull();
    const win = t!.scene_view.map_crop!;
    expect(win.x + win.w / 2).toBeCloseTo(55, 5);
    expect(win.y + win.h / 2).toBeCloseTo(25, 5);
  });

  it("children with frame-LOCAL coords cannot shadow top-level entities", () => {
    // A child of the palace sits at LOCAL (50,30) — before the fix it was
    // hit-tested as world coords and could steal a tap at frame centre.
    const topLevel = geo("plaza", "Sator Square", 50, 30);
    const child = geo("hall", "The Great Hall", 50, 30, {
      parent_id: "palace",
      footprint: { w: 30, d: 30 },
    });
    const map = { entities: [topLevel, child, geo("palace", "Palace", 80, 50)], bounds: CROP };
    const t = geoTapRequest(map, "n1", { x_pct: 0.5, y_pct: 0.5 }, 16 / 9, undefined, null, { isRoot: true });
    expect(t!.focus_id).toBe("plaza");
  });
});

describe("conditioning crop alignment (the reference IS the promise)", () => {
  it("frameCropToImageBox maps a frame crop to displayed-image fractions", () => {
    const frame = { x: 0, y: 0, w: 100, h: 60 };
    expect(frameCropToImageBox({ x: 25, y: 15, w: 50, h: 30 }, frame)).toEqual({
      x: 0.25,
      y: 0.25,
      w: 0.5,
      h: 0.5,
    });
    // through a submap frame (nested register)
    const sub = { x: 40, y: 15, w: 30, h: 20 };
    expect(frameCropToImageBox({ x: 47.5, y: 20, w: 15, h: 10 }, sub)).toEqual({
      x: 0.25,
      y: 0.25,
      w: 0.5,
      h: 0.5,
    });
    // windows poking past the frame edge clamp
    const edge = frameCropToImageBox({ x: 90, y: 50, w: 20, h: 20 }, frame);
    expect(edge.x + edge.w).toBeLessThanOrEqual(1);
    expect(edge.y + edge.h).toBeLessThanOrEqual(1);
  });

  it("regionBoxFor: closeup/submap use the routing window", () => {
    const tap = {
      kind: "closeup" as const,
      focus_id: "palace",
      scene_view: {
        node_id: "n",
        level: "map" as const,
        observer: null,
        map_crop: { x: 25, y: 15, w: 50, h: 30 },
        focus_id: "palace",
        closeup: true,
      },
    };
    const spec = regionBoxFor(tap, null);
    expect(spec).toEqual({ box: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } });
  });

  it("regionBoxFor: a submap page measures both boxes in its own crop", () => {
    const submap: SceneView = { node_id: "s", level: "map", observer: null, map_crop: { x: 25, y: 15, w: 50, h: 30 } };
    const view = { node_id: "n", level: "map" as const, observer: null, map_crop: { x: 37.5, y: 22.5, w: 25, h: 15 } };
    expect(regionBoxFor({ kind: "submap", focus_id: null, scene_view: view }, submap)).toEqual({
      box: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
    });
    const dome = geo("dome", "Glass Dome", 50, 30, { footprint: { w: 10, d: 9 } });
    const scene = { kind: "scene" as const, focus_id: "dome", scene_view: { ...view, level: "building" as const, map_crop: null } };
    expect(regionBoxFor(scene, submap, [dome])).toEqual({
      box: storedPlaceBox("dome", [dome], { x: 25, y: 15, w: 50, h: 30 }),
    });
  });

  it("regionBoxFor: the transition tap uses the WHOLE image as the region", () => {
    const closeupView: SceneView = {
      node_id: "n-close",
      level: "map",
      observer: null,
      map_crop: { x: 41, y: 41, w: 18, h: 18 },
      focus_id: "palace",
      closeup: true,
    };
    const tap = {
      kind: "scene" as const,
      focus_id: "palace",
      scene_view: { node_id: "n", level: "building" as const, observer: null, map_crop: null },
    };
    expect(regionBoxFor(tap, closeupView)).toEqual({ whole: true });
    // entering some OTHER place from this closeup keeps the classic crop
    expect(regionBoxFor({ ...tap, focus_id: "other" }, closeupView)).toBeNull();
    // entering without a closeup context and no entities keeps the classic crop
    expect(regionBoxFor(tap, null)).toBeNull();
  });

  it("regionBoxFor: direct map scene enter uses the stored place box with margin", () => {
    const dome = geo("dome", "Glass Dome", 50, 30, { footprint: { w: 20, d: 18 } });
    const tap = {
      kind: "scene" as const,
      focus_id: "dome",
      scene_view: { node_id: "n", level: "building" as const, observer: null, map_crop: null },
    };
    const spec = regionBoxFor(tap, null, [dome]);
    expect(spec).not.toBeNull();
    expect(spec && "box" in spec).toBe(true);
    if (spec && "box" in spec) {
      // 20/100 * 1.5 = 0.30 wide; 18/60 * 1.5 = 0.45 tall, centered at (0.5, 0.5).
      expect(spec.box.w).toBeCloseTo(0.3, 5);
      expect(spec.box.h).toBeCloseTo(0.45, 5);
      expect(spec.box.x + spec.box.w / 2).toBeCloseTo(0.5, 5);
      expect(spec.box.y + spec.box.h / 2).toBeCloseTo(0.5, 5);
    }
    // Small buildings clamp up to minFrac (0.22) so immediate context stays visible.
    const tiny = geo("tiny", "Shrine", 10, 10, { footprint: { w: 4, d: 4 } });
    const tinyBox = storedPlaceBox("tiny", [tiny], { x: 0, y: 0, w: 100, h: 60 });
    expect(tinyBox?.w).toBeCloseTo(0.22, 5);
    expect(tinyBox?.h).toBeCloseTo(0.22, 5);
    expect(tinyBox?.x).toBeGreaterThanOrEqual(0);
    expect(tinyBox?.y).toBeGreaterThanOrEqual(0);
  });
});

describe("describeVisibleSurroundings (the sightline cull)", () => {
  // The lighthouse failure, reconstructed: tower on the west point, observer
  // approaches from the south looking NORTH (gaze -PI/2, y grows down), the
  // docks and town lie east — BEHIND the camera's frustum, where the old
  // bearing wording still painted them into the backdrop.
  const lighthouse = geo("lh", "The Lighthouse", 20, 30, {
    footprint: { w: 6, d: 6 },
  });
  const docks = geo("dk", "The Docks", 60, 32);
  const town = geo("tw", "Town Houses", 70, 22);
  const seaRock = geo("sr", "Gull Rock", 15, 8, { visual: "a bare sea stack" });
  const observer = {
    pos: { x: 20, y: 42 },
    eye_height: 1.7,
    gaze: -Math.PI / 2,
    pitch: 0,
    fov: Math.PI / 2,
  };

  it("culls out-of-frustum landmarks into `behind`, keeps in-view ones", () => {
    const r = describeVisibleSurroundings(
      "lh",
      [lighthouse, docks, town, seaRock],
      observer,
    );
    expect(r.visible).toContain("Gull Rock (a bare sea stack)");
    expect(r.visible).not.toContain("Docks");
    expect(r.visible).not.toContain("Town Houses");
    expect(r.behind).toContain("The Docks");
    expect(r.behind).toContain("Town Houses");
  });

  it("nothing in the frustum → empty visible, everything in behind", () => {
    const r = describeVisibleSurroundings("lh", [lighthouse, docks, town], observer);
    expect(r.visible).toBe("");
    expect(r.behind).toBe("The Docks; Town Houses");
  });

  it("orders in-view mates left to right and words the frame side", () => {
    // Looking EAST (gaze 0): north neighbour = left of frame, south = right.
    const east = { ...observer, pos: { x: 20, y: 30 }, gaze: 0 };
    const north = geo("n", "North Tower", 50, 12);
    const south = geo("s", "South Gate", 50, 48);
    const r = describeVisibleSurroundings("lh", [lighthouse, south, north], east);
    const iN = r.visible.indexOf("North Tower");
    const iS = r.visible.indexOf("South Gate");
    expect(iN).toBeGreaterThanOrEqual(0);
    expect(iS).toBeGreaterThan(iN);
    expect(r.visible.slice(0, iN)).toContain("left");
    expect(r.visible.slice(iN, iS + 10)).toContain("right");
  });

  it("a near side building whose footprint enters the frame is in sight", () => {
    // Looking east from the origin. The house's centre sits at about -1.03 rad,
    // past the half-FOV, but its south-east corner is at about -0.53 rad.
    const east = { ...observer, pos: { x: 0, y: 0 }, gaze: 0 };
    const house = geo("h", "Side House", 6, -10, { footprint: { w: 12, d: 6 } });
    const back = geo("b", "Back Barn", -20, 0);
    const r = describeVisibleSurroundings("lh", [lighthouse, house, back], east);
    expect(r.visible).toContain("at the far left of frame close by, Side House");
    expect(r.behind).not.toContain("Side House");
    // A footprint wholly behind the camera stays behind.
    expect(r.behind).toBe("Back Barn");
    expect(r.visible).not.toContain("Back Barn");
  });

  it("keeps the nearest mates when it caps the list", () => {
    const east = { ...observer, pos: { x: 0, y: 0 }, gaze: 0 };
    const far = geo("f", "Far Spire", 80, -40);
    const near = geo("n", "Near Shed", 20, 10);
    const r = describeVisibleSurroundings("lh", [lighthouse, far, near], east, 1);
    expect(r.visible).toContain("Near Shed");
    expect(r.visible).not.toContain("Far Spire");
  });

  it("unknown focus → empty", () => {
    expect(describeVisibleSurroundings("ghost", [lighthouse], observer)).toEqual({
      visible: "",
      behind: "",
    });
  });

  it("T1 Lantern Quay enter: the houses in the layout render are not behind", () => {
    // Live receipt (2026-10-02, consistency t1): after a zoom-out the town sits
    // under a synthesized quarter at scale 0.005, so the stored numbers are
    // parent-local, while the enter camera stands in the absolute map frame.
    const quarter = geo("q", "The Riverward Quarter", 50.60240963855421, 28.723404255319153, {
      scale: 0.005,
    });
    const inQuarter = (id: string, label: string, x: number, y: number, w: number, d: number) =>
      geo(id, label, x, y, { parent_id: "q", footprint: { w, d } });
    const apothecary = inQuarter("ta", "Tideglass Apothecary", -1040.4819277108402, -2036.6808510638307, 2140, 1757.7827423645977);
    const entities = [
      quarter,
      apothecary,
      inQuarter("mh", "Mapmaker House", 1659.5180722891585, -1940.6808510638307, 2760, 2267.0469013674224),
      inQuarter("cw", "Candleworks", -3180.4819277108422, -1946.6808510638302, 2160, 1567.0156230382072),
      inQuarter("bs", "Blue Shutter Bakery", 4259.518072289157, -1484.6808510638311, 2680, 2201.3353969799646),
    ];
    const pose = {
      pos: { x: 54.65723778301974, y: 6.746386731168661 },
      eye_height: 1.7,
      gaze: 2.2362844939406745,
      pitch: 0,
      fov: Math.PI / 2,
    };
    const map = { entities, bounds: CROP };
    const taps = [
      geoTapForEntity(map, "n", apothecary, 16 / 9, null, { observer: pose }),
      // The receipt's click, on the apothecary's absolute footprint.
      geoTapRequest(map, "n", { x_pct: 0.4494949494949495, y_pct: 0.3367003367003367 }, 16 / 9, { observer: pose }, null, { enterDirect: true, isRoot: true }),
    ];
    for (const tap of taps) {
      expect(tap?.kind).toBe("scene");
      expect(tap?.surroundings_behind).not.toContain("Mapmaker House");
      expect(tap?.surroundings_behind).not.toContain("Candleworks");
      expect(tap?.surroundings).toContain("Mapmaker House");
      expect(tap?.surroundings).toContain("Candleworks");
      // Its whole footprint is out of the frustum.
      expect(tap?.surroundings_behind).toBe("Blue Shutter Bakery");
    }
  });
});

describe("surroundings within the size limit of the request", () => {
  const long = "weathered granite walls with narrow green shutters and a slate roof";
  const focus = geo("f", "Focus", 0, 0, { footprint: { w: 8, d: 8 } });
  // Listed far first; the far ones are on the left of the view.
  const mates = Array.from({ length: 6 }, (_, i) =>
    geo(`m${i}`, `Landmark number ${i} of the long harbour quarter`, 60 - i * 8, (i - 3) * 6, { visual: long }),
  );

  it.each([
    ["by compass", () => describeSurroundings("f", [focus, ...mates])],
    ["by view", () => describeVisibleSurroundings("f", [focus, ...mates], { pos: { x: -20, y: 0 }, gaze: 0, fov: 1.6, eye_height: 2, pitch: 0 }).visible],
  ])("keeps the nearest whole entries, %s", (_name, run) => {
    const text = run();
    expect(text.length).toBeLessThanOrEqual(640);
    expect(text).toContain("Landmark number 5");
    expect(text).not.toContain("Landmark number 0");
    for (const entry of text.slice(0, -1).split("; ")) expect(entry.endsWith(")")).toBe(true);
  });
});

describe("the crop of a tall place", () => {
  const tower = geo("t", "Tower", 50, 40, { footprint: { w: 10, d: 6 } });
  const seen = { x_pct: 0.45, y_pct: 0.1, w_pct: 0.1, h_pct: 0.62 };

  it("covers the footprint and the detected box of the same page", () => {
    const box = storedPlaceBox("t", [tower], { x: 0, y: 0, w: 100, h: 60 }, 0.25, 0.22, seen)!;
    expect(box.y).toBeLessThanOrEqual(0.1);
    expect(box.y + box.h).toBeGreaterThanOrEqual(0.72);
  });
});
