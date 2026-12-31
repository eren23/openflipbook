import type { SceneView } from "@openflipbook/config";
import { describe, expect, it } from "vitest";

import {
  FAILED_CHECK_MSG,
  branchIds,
  withoutPages,
  failedCheckChip,
  foldSceneViewStamp,
  isFailedCheckPage,
  nodeToPage,
  type SessionNodeWire,
} from "./session-pages";

function wire(overrides: Partial<SessionNodeWire> = {}): SessionNodeWire {
  return {
    id: "n1",
    parent_id: null,
    session_id: "s1",
    query: "q",
    page_title: "t",
    image_url: "https://cdn/img.jpg",
    click_in_parent: null,
    ...overrides,
  };
}

describe("nodeToPage (?continue= hydration)", () => {
  it("maps the node row onto a Page (fields + click point)", () => {
    const p = nodeToPage(
      wire({
        parent_id: "n0",
        click_in_parent: { x_pct: 0.25, y_pct: 0.75 },
        sources: [{ url: "https://a", title: "A" }],
      }),
    );
    expect(p.nodeId).toBe("n1");
    expect(p.sessionId).toBe("s1");
    expect(p.title).toBe("t");
    expect(p.imageDataUrl).toBe("https://cdn/img.jpg");
    expect(p.parentId).toBe("n0");
    expect(p.clickInParent).toEqual({ xPct: 0.25, yPct: 0.75 });
    expect(p.sources).toEqual([{ url: "https://a", title: "A" }]);
  });

  it("brings the words of a page that explains", () => {
    const lesson = { text: "Fire turns water into steam.", labels: ["Boiler"], style: "Ink" };
    expect(nodeToPage(wire({ lesson })).lesson).toEqual(lesson);
    expect(nodeToPage(wire())).not.toHaveProperty("lesson");
  });

  it("rides relation from the node row — an expand-bloomed child hydrates as an expand Page", () => {
    expect(nodeToPage(wire({ relation: "expand" })).relation).toBe("expand");
    expect(nodeToPage(wire({ relation: "edit" })).relation).toBe("edit");
    expect(nodeToPage(wire({ relation: "ascend" })).relation).toBe("ascend");
  });

  it("keeps explicit descend (the atlas/layout key their nesting shrink on it)", () => {
    expect(nodeToPage(wire({ relation: "descend" })).relation).toBe("descend");
  });

  it("leaves relation absent when a pre-relation server omits it (descend semantics)", () => {
    expect("relation" in nodeToPage(wire())).toBe(false);
  });

  it("hydrates view_verdict onto Page and marks rejected views as failed", () => {
    const failed = nodeToPage(
      wire({
        view_verdict: {
          same_place: 0.3,
          conformance: 0.4,
          medium: 0.9,
          detail: 0.5,
          interior: null,
          attempts: 2,
          accepted: false,
        },
      }),
    );
    expect(failed.viewVerdict?.accepted).toBe(false);
    expect(isFailedCheckPage(failed)).toBe(true);

    const passed = nodeToPage(
      wire({
        view_verdict: {
          same_place: 0.9,
          conformance: 0.9,
          medium: 0.9,
          detail: 0.9,
          interior: null,
          attempts: 1,
          accepted: true,
        },
      }),
    );
    expect(isFailedCheckPage(passed)).toBe(false);
    expect(isFailedCheckPage(nodeToPage(wire()))).toBe(false);
    expect(isFailedCheckPage(null)).toBe(false);
  });
});

describe("foldSceneViewStamp (SSE final's interior arrival stamp)", () => {
  const prior: SceneView = {
    node_id: "n1",
    level: "street",
    observer: null,
    map_crop: null,
    focus_id: "geo_e1",
    scale_tier: "place",
  };

  it("stamp absent → prior unchanged (pre-stamp behavior byte-identical)", () => {
    expect(foldSceneViewStamp(prior, undefined)).toBe(prior);
    expect(foldSceneViewStamp(undefined, undefined)).toBeNull();
  });

  it("prior null + INTERIOR stamp → mints the minimal eye frame (live-caught: a ladder TRANSITION enter sends no scene_view, and the old null rule dropped the marker from state AND persistence)", () => {
    const minted = foldSceneViewStamp(null, {
      scale_tier: "room",
      place_form: "interior",
    });
    expect(minted).toEqual({
      node_id: "",
      level: "eye",
      observer: null,
      map_crop: null,
      scale_tier: "room",
      place_form: "interior",
    });
  });

  it("prior null + non-interior stamp → still null (nothing to anchor)", () => {
    expect(foldSceneViewStamp(null, { scale_tier: "place" })).toBeNull();
  });

  it("merges the stamp over the prior — stamp wins per-field, rest survives", () => {
    const folded = foldSceneViewStamp(prior, {
      scale_tier: "room",
      place_form: "interior",
    });
    expect(folded).toEqual({ ...prior, scale_tier: "room", place_form: "interior" });
    expect(folded?.place_form).toBe("interior");
    expect(folded?.focus_id).toBe("geo_e1"); // the frame the stamp anchors to
  });
});

describe("the mark of a failed check", () => {
  const failed = wire({ view_verdict: { accepted: false } as never, parent_id: "p" });

  it("gives the same short message for every use as a source", () => {
    expect(failedCheckChip(nodeToPage(failed))).toEqual({ text: FAILED_CHECK_MSG, revertTo: "p" });
  });

  it("is lifted when the owner chose to use the picture anyway", () => {
    const page = nodeToPage({ ...failed, check_waived: true });
    expect(isFailedCheckPage(page)).toBe(false);
    expect(failedCheckChip(page)).toBeNull();
  });
});

describe("the removal of a branch", () => {
  const page = (id: string, parent: string | null) => nodeToPage(wire({ id, parent_id: parent }));
  const items = [page("root", null), page("a", "root"), page("b", "a"), page("c", "root")];

  it("takes a page and all pages that came from it", () => {
    expect([...branchIds(items, "a")]).toEqual(["a", "b"]);
    expect([...branchIds(items, "c")]).toEqual(["c"]);
  });

  it("leaves the reader at the end of the trail that is left", () => {
    const left = withoutPages({ items, trail: ["root", "a", "b", "c"] }, branchIds(items, "a"));
    expect(left.items.map(p => p.nodeId)).toEqual(["root", "c"]);
    expect(left).toMatchObject({ trail: ["root", "c"], trailIdx: 1 });
  });
});
