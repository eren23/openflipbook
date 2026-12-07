import { describe, expect, it } from "vitest";
import { emptyPlaceScene, gardenScene, newComponent } from "@/lib/place-scene";
import {
  buildComponentForAdd,
  buildDemoLoadResult,
  buildLoadedHandoff,
  buildNewWorldContext,
  buildTemplateDefinition,
  deriveAssetBases,
  deriveSceneFlags,
  deriveSceneSelectionState,
  extractBindableShapes,
  findOutdoorGroundRelocation,
  findOutdoorMeshPlacement,
  prepareInitialScene,
  resolveLoadedViewMode,
  shouldDisableWalkTab,
  type Context,
} from "./world-editor-helpers";

describe("world-editor-helpers", () => {
  it("builds garden and ankh demo contexts with view overrides", () => {
    const garden = buildDemoLoadResult(new URLSearchParams("demo=garden"));
    expect(garden.ankh).toBe(false);
    expect(garden.template).toBe("garden");
    expect(garden.mode).toBeNull();
    expect(garden.context.place_id).toBe("garden");

    const ankh = buildDemoLoadResult(new URLSearchParams("demo=ankh"));
    expect(ankh.ankh).toBe(true);
    expect(ankh.mode).toBe("reference");

    const split = buildDemoLoadResult(new URLSearchParams("demo=ankh&view=split"));
    expect(split.mode).toBe("split");
  });

  it("builds an empty new-world context and prepares drum templates", () => {
    const fresh = buildNewWorldContext();
    expect(fresh.context.place_id).toBe("place_root");
    expect(fresh.initial.objects).toHaveLength(0);

    const plain = prepareInitialScene(fresh.context, new URLSearchParams());
    expect(plain.templateUpdate).toBe("empty");

    const drum = prepareInitialScene(
      { ...fresh.context },
      new URLSearchParams("template=drum&profile=vertical_only&roof=teal"),
    );
    expect(drum.templateUpdate).toBe("ankh");
    expect(drum.initial.material_pack).toBe("ankh-street-v1");
    expect(drum.initial.objects.find((o) => o.kind === "tavern")?.roof_material).toBe("teal");
  });

  it("resolves loaded view modes respecting reference and walk guards", () => {
    expect(
      resolveLoadedViewMode({
        requestedMode: "reference",
        sourceUrl: null,
        connectedFailed: false,
        hasMaterialPack: true,
      }),
    ).toBe("orbit");
    expect(
      resolveLoadedViewMode({
        requestedMode: "reference",
        sourceUrl: "/ref.png",
        connectedFailed: false,
        hasMaterialPack: false,
      }),
    ).toBe("reference");
    expect(
      resolveLoadedViewMode({
        requestedMode: "walk",
        sourceUrl: null,
        connectedFailed: true,
        hasMaterialPack: false,
      }),
    ).toBe("plan");
    expect(
      resolveLoadedViewMode({
        requestedMode: "walk",
        sourceUrl: null,
        connectedFailed: false,
        hasMaterialPack: false,
      }),
    ).toBe("walk");
  });

  it("builds loaded handoff and clears route query outside illustrated-walk", () => {
    const def = gardenScene();
    const ctx: Context = {
      session_id: "s1",
      place_id: "p1",
      source_node_id: null,
      source_url: null,
      initial: def,
      scene: {
        id: "sc1",
        session_id: "s1",
        place_id: "p1",
        revision: 1,
        definition: def,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
      history: [],
      drawing: null,
    };
    const res = buildLoadedHandoff({
      data: ctx,
      query: new URLSearchParams("workflow=illustrated-walk&walk_views=v1,v2"),
      requestedMode: "walk",
      connected: null,
      connectedFailed: false,
    });
    expect(res.imageLed).toBe(true);
    expect(res.walkFirstView).toBe("v1");
    expect(res.tour).toBe(false);
  });

  it("relocates outdoor objects and places outdoor meshes without overlap", () => {
    const def = emptyPlaceScene();
    const obj = newComponent("tree", 4, 4);
    const withObj = { ...def, objects: [obj] };
    const relocated = findOutdoorGroundRelocation(withObj, obj);
    expect(relocated).not.toBeNull();

    const mesh = newComponent("bench", 2, 2);
    const placed = findOutdoorMeshPlacement(withObj, mesh);
    expect(placed).not.toBeNull();
    expect(placed?.objects).toHaveLength(2);
  });

  it("filters bindable sketch shapes and maps drawn bounds to components", () => {
    const drawing = {
      version: 1 as const,
      frame: { width: 100, height: 100 },
      scene: {
        elements: [
          { id: "ofb-bg", type: "rectangle", x: 0, y: 0, width: 10, height: 10 },
          { id: "mask-1", type: "rectangle", x: 0, y: 0, width: 10, height: 10, customData: { role: "mask" } },
          { id: "del-1", type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: true },
          { id: "txt-1", type: "text", x: 0, y: 0, width: 10, height: 10 },
          { id: "shape-1", type: "rectangle", x: 10, y: 20, width: 30, height: 40, angle: 0.5 },
        ],
      },
    } as Parameters<typeof extractBindableShapes>[0];
    const shapes = extractBindableShapes(drawing);
    expect(shapes.map((s) => s.id)).toEqual(["shape-1"]);

    const def = emptyPlaceScene();
    const added = buildComponentForAdd("house", def, shapes[0], drawing);
    expect(added.drawing_element_id).toBe("shape-1");
    expect(added.heading).toBe(0.5);
    expect(buildComponentForAdd("house", def, undefined, null).drawing_element_id).toBeUndefined();
  });

  it("derives templates, asset bases, walk tab state, selection, and scene flags", () => {
    const def = gardenScene();
    expect(buildTemplateDefinition("garden", false, def).objects.length).toBeGreaterThan(0);
    expect(buildTemplateDefinition("empty", false, def).objects).toHaveLength(0);
    expect(buildTemplateDefinition("ankh", true, def)).toBe(def);

    const ctx = buildNewWorldContext().context;
    expect(deriveAssetBases(ctx, false)).toEqual({ meshBase: undefined, materialBase: undefined });
    expect(deriveAssetBases({ ...ctx, session_id: "s 1" }, false)).toEqual({
      meshBase: "/api/world/s%201/meshes",
      materialBase: "/api/world/s%201/materials",
    });
    expect(
      shouldDisableWalkTab({
        positionReady: true,
        networkError: "",
        dirty: false,
        network: null,
        definition: def,
      }),
    ).toBe(false);
    expect(
      shouldDisableWalkTab({
        positionReady: false,
        networkError: "",
        dirty: false,
        network: null,
        definition: def,
      }),
    ).toBe(true);

    const sel = deriveSceneSelectionState(def, def.objects[0]?.id ?? null, "missing");
    expect(sel.object?.id).toBe(def.objects[0]?.id);
    expect(sel.activeFloor).toBeUndefined();

    const flags = deriveSceneFlags({
      context: { ...ctx, session_id: "s1" },
      definition: def,
      demo: false,
      ankhDemo: false,
      template: "garden",
    });
    expect(flags.endpoint).toBe("/api/world/s1/places/place_root/scene");
    expect(flags.walkSessionId).toBeNull();
  });
});
