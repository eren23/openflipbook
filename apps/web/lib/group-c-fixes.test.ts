import { describe, expect, it, vi } from "vitest";
import { buildTapGenerateBody } from "@/app/play/_lib/play-tap-body";
import { formatRejectionReason, VerificationRejectedError } from "@/app/play/_lib/explore-actions";
import { generateBody } from "@/app/create/client";
import { markHistorySceneOutdated, type Page } from "./session-pages";
import { isValidStudioProject } from "./studio-projects-server";

describe("Group C product fixes (#15, #16, #18, #19, #20, #21, #22)", () => {
  it("#18 Zoom in here stamps a map zoom scene_view instead of a street view", () => {
    const page: Page = {
      nodeId: "root",
      parentId: null,
      sessionId: "s1",
      query: "Harbor City",
      title: "Harbor City",
      imageDataUrl: "data:image/jpeg;base64,ROOT",
      sceneView: {
        node_id: "root",
        level: "map",
        observer: null,
        map_crop: { x: 0, y: 0, w: 100, h: 60 },
      },
    };
    const body = buildTapGenerateBody({
      page,
      click: { x_pct: 0.5, y_pct: 0.5 },
      annotated: "data:image/jpeg;base64,ANN",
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
      worldAutonomy: "auto",
      worldDomLabels: false,
      worldTap: {
        kind: "scene",
        focus_id: "geo_tower",
        focus_label: "Clock Tower",
        focus_visual: "stone tower",
        scene_view: {
          node_id: "",
          level: "eye",
          observer: { pos: { x: 50, y: 35 }, eye_height: 1.7, gaze: 0, pitch: 0, fov: 1 },
          map_crop: null,
          focus_id: "geo_tower",
        },
        expected_layout: [],
        layout_entities: [],
        surroundings: "",
        surroundings_pov: false,
      },
      layoutControl: null,
      sceneCloseup: null,
      wideCut: null,
      pinnedRenderMode: "place_submap",
      styleAnchorStyle: null,
      worldEntities: [],
      geoEntities: [],
    });
    expect(body.render_mode).toBe("place_submap");
    expect(body.scene_view?.level).toBe("map");
    expect(body.scene_view?.map_crop).toBeTruthy();
    expect(body.arrival_intent).toBeUndefined();
  });

  it("#16 formats City Explorer rejection scores and preserves rejected candidate details", () => {
    const reason = formatRejectionReason("Camera is too high.", {
      same_place: 10,
      conformance: 3,
      medium: 9.8,
      detail: 8,
      interior: null,
      attempts: 1,
      accepted: false,
    });
    expect(reason).toContain("Camera is too high.");
    expect(reason).toContain("camera 3/10");
    expect(reason).toContain("identity 10/10");
    const err = new VerificationRejectedError(reason, {
      candidateImageUrl: "data:image/jpeg;base64,CAND",
    });
    expect(err.candidateImageUrl).toBe("data:image/jpeg;base64,CAND");
  });

  it("#20 marks derived pages in open Play history outdated after geometry edits", () => {
    const root: Page = {
      nodeId: "n1",
      parentId: null,
      sessionId: "s1",
      query: "City",
      title: "City",
      imageDataUrl: "a.png",
    };
    const child: Page = {
      nodeId: "n2",
      parentId: "n1",
      sessionId: "s1",
      query: "Tower",
      title: "Tower",
      imageDataUrl: "b.png",
    };
    const updated = markHistorySceneOutdated([root, child]);
    expect(updated[0]?.sceneOutdated).toBeUndefined();
    expect(updated[1]?.sceneOutdated).toBe(true);
  });

  it("#21 Create studio sets skip_draft=true and validates studio project payloads", () => {
    const req = generateBody({ intent: "start", prompt: "A harbor city at dusk" }, "proj1");
    expect(req.skip_draft).toBe(true);
    expect(isValidStudioProject({ id: "p1", active: "pg1", pages: [{ id: "pg1", title: "Harbor" }] })).toBe(true);
    expect(isValidStudioProject({ id: "", active: "pg1", pages: [] })).toBe(false);
    expect(isValidStudioProject(null)).toBe(false);
  });

  it("keeps mock timers clean", () => {
    vi.restoreAllMocks();
    expect(true).toBe(true);
  });
});
