import { describe, expect, it } from "vitest";
import type { SceneView, ViewVerdict, WorldEntityGeo } from "@openflipbook/config";
import { cleanGrounding, isVerifiedView, parsePlaceUpdate, preservePlaceIdentity, validReferenceBox } from "./place-identity";
import { findRevisitTarget } from "./world-mode";
import { placeCandidates } from "./place-selection";

const box = { x_pct: .1, y_pct: .2, w_pct: .3, h_pct: .4 };
const version = "2026-09-06T00:00:00.000Z";
const geo = (id: string, x = 50): WorldEntityGeo => ({ id, entity_id: null, kind: "place", label: id, pos: { x, y: 30 }, footprint: { w: 10, d: 10 }, height: 4, visual: "stone tower", state: {}, confidence: 1, source: "user", updated_at: version });
const view = (id: string, closeup = false): SceneView => ({ node_id: "saved", level: closeup ? "map" : "building", observer: null, map_crop: null, focus_id: id, closeup });

describe("place identity validation", () => {
  it("accepts a bounded same-world reference request without accepting a storage key", () => {
    expect(parsePlaceUpdate({ expected_updated_at: version, reference: { node_id: "node1", bbox: box }, identity_locked: true })).not.toBeNull();
    expect(parsePlaceUpdate({ expected_updated_at: version, reference: { node_id: "node1", image_key: "another/world", bbox: box } })).toBeNull();
  });
  it.each([null, [], {}, { expected_updated_at: "yesterday" }, { expected_updated_at: version, label: " " }, { expected_updated_at: version, identity_locked: "yes" }, { expected_updated_at: version, visual: "x".repeat(2001) }, { expected_updated_at: version, pos: { x: 1, y: 2 } }, { expected_updated_at: version, reference: 2 }])("rejects malformed updates %#", value => expect(parsePlaceUpdate(value)).toBeNull());
  it.each([NaN, Infinity, -.1, 1.1])("rejects invalid crop coordinates %s", x_pct => expect(validReferenceBox({ ...box, x_pct })).toBe(false));
  it("rejects zero-sized and overflowing crops", () => {
    expect(validReferenceBox({ ...box, w_pct: 0 })).toBe(false);
    expect(validReferenceBox({ ...box, h_pct: .9 })).toBe(false);
  });
  it("keeps curated identity across extraction but allows geometric updates", () => {
    const previous = { ...geo("tower"), identity_locked: true, identity_anchor: { node_id: "n1", image_key: "old.png", bbox: box } };
    const next = preservePlaceIdentity(previous, { ...geo("tower", 60), label: "invented", visual: "new" });
    expect(next.label).toBe("tower"); expect(next.visual).toBe("stone tower");
    expect(next.pos.x).toBe(60); expect(next.identity_anchor).toEqual(previous.identity_anchor);
  });
  it("does not treat missing or nonfinite critics as verified", () => {
    const receipt: ViewVerdict = { accepted: true, attempts: 1, same_place: 8, medium: 8, conformance: 8, detail: 8, interior: null };
    expect(isVerifiedView(receipt)).toBe(true);
    for (const value of [null, NaN, Infinity, 11]) expect(isVerifiedView({ ...receipt, medium: value })).toBe(false);
    expect(isVerifiedView({ ...receipt, accepted: false })).toBe(false);
    expect(isVerifiedView({ ...receipt, same_place: null, interior: 8 }, { interior: true })).toBe(true);
    expect(isVerifiedView({ ...receipt, detail: null }, { outward: true })).toBe(true);
    expect(isVerifiedView(receipt, { exterior: true })).toBe(false);
    const arrival = { status: "pass", checks: { near_target: "pass", exterior: "pass", single_target: "pass", scene_not_map: "pass" }, rationale: "verified" } as const;
    expect(isVerifiedView({ ...receipt, arrival }, { exterior: true })).toBe(true);
    expect(isVerifiedView({ ...receipt, arrival: { ...arrival, checks: { ...arrival.checks, near_target: "unknown" } } })).toBe(false);
    expect(isVerifiedView({ ...receipt, arrival: { status: "pass" } as never })).toBe(false);
  });
});

describe("place-aware navigation", () => {
  it("reopens the same ID and view kind from a different parent", () => {
    const items = [{ nodeId: "close", parentId: "elsewhere", sceneView: view("tower", true) }, { nodeId: "inside", parentId: "elsewhere", sceneView: view("tower") }];
    expect(findRevisitTarget(items, "root", { x_pct: .9, y_pct: .9 }, .07, { geoId: "tower", kind: "scene" })).toBe("inside");
  });
  it("never substitutes a nearby known place", () => {
    const items = [{ nodeId: "wrong", parentId: "root", sceneView: view("other"), clickInParent: { xPct: .5, yPct: .5 } }];
    expect(findRevisitTarget(items, "root", { x_pct: .5, y_pct: .5 }, .07, { geoId: "tower", kind: "scene" })).toBeNull();
  });
  it("retains proximity fallback for genuinely legacy nodes", () => {
    expect(findRevisitTarget([{ nodeId: "old", parentId: "root", clickInParent: { xPct: .5, yPct: .5 } }], "root", { x_pct: .51, y_pct: .5 })).toBe("old");
  });
  it("returns both overlapping places, including imported roots without scene_view", () => {
    expect(placeCandidates([geo("a"), geo("b", 53)], [], "root", null, { x_pct: .52, y_pct: .5 }).map(e => e.id)).toEqual(["a", "b"]);
  });
  it("a child wins containment without hiding sibling ambiguity", () => {
    const parent = { ...geo("region"), footprint: { w: 100, d: 60 } };
    const child = { ...geo("tower"), parent_id: "region", pos: { x: 0, y: 0 } };
    expect(placeCandidates([parent, child], [], "root", null, { x_pct: .5, y_pct: .5 }).map(e => e.id)).toEqual(["tower"]);
  });
  it("the innermost place wins when saved places lie inside each other", () => {
    // A saved castle: keep, bailey and walls share one point and have no parent.
    const boxes = { walls: [.26, .206, .492, .552], bailey: [.32, .25, .37, .45], keep: [.429, .37, .144, .25] };
    const places = Object.keys(boxes).map(id => ({ ...geo(id), entity_id: id }));
    const entities = Object.entries(boxes).map(([id, [x_pct, y_pct, w_pct, h_pct]]) => ({ id, appearance_bboxes: { root: { x_pct, y_pct, w_pct, h_pct } } })) as never;
    const at = (x_pct: number, y_pct: number) => placeCandidates(places, entities, "root", null, { x_pct, y_pct }).map(e => e.id);
    expect(at(.5, .49)).toEqual(["keep"]);
    expect(at(.35, .3)).toEqual(["bailey"]);
    expect(at(.27, .22)).toEqual(["walls"]);
  });
  it("still asks when two places share one box", () => {
    expect(placeCandidates([geo("a"), geo("b")], [], "root", null, { x_pct: .5, y_pct: .5 }).map(e => e.id)).toEqual(["a", "b"]);
  });
  it("a zoomed-out painted place still hits, and the 3D editor's scene copy never does", () => {
    const quarter = { ...geo("quarter"), footprint: { w: 100, d: 60 }, scale: 0.005 };
    const inn = { ...geo("inn"), parent_id: "quarter", pos: { x: -2600, y: -180 }, footprint: { w: 3240, d: 2661 } };
    const scene = { ...geo("scene", 40), pos: { x: 40, y: 40 }, footprint: { w: 80, d: 80 }, scene_id: "s1" };
    const copy = { ...geo("inn-copy"), parent_id: "scene", pos: { x: -3, y: -10.9 }, scene_id: "s1" };
    // (0.37, 0.485) is the painted inn at absolute (37, 29.1); the copy sits there too.
    expect(placeCandidates([quarter, inn, scene, copy], [], "root", null, { x_pct: .37, y_pct: .485 }).map(e => e.id)).toEqual(["inn"]);
  });
  it("a detection box covering most of the image does not claim every tap", () => {
    // Live: "River Leven" was drawn over a whole lake (92%x50% of the image),
    // so every tap in the top half resolved to the river.
    const lake = { ...geo("river", 90), entity_id: "river" };
    const inn = { ...geo("inn"), entity_id: "inn" };
    const entities = [
      { id: "river", appearance_bboxes: { root: { x_pct: 0, y_pct: 0, w_pct: 0.92, h_pct: 0.5 } } },
      { id: "inn", appearance_bboxes: { root: { x_pct: 0.45, y_pct: 0.4, w_pct: 0.1, h_pct: 0.2 } } },
    ] as never;
    expect(placeCandidates([lake, inn], entities, "root", null, { x_pct: 0.5, y_pct: 0.45 }).map(e => e.id)).toEqual(["inn"]);
  });
  it("keeps a frame-filling box in a perspective view, where it is the only signal", () => {
    const river = { ...geo("river"), entity_id: "river", parent_id: "tower" };
    const entities = [{ id: "river", appearance_bboxes: { inside: { x_pct: 0, y_pct: 0, w_pct: 0.92, h_pct: 0.5 } } }] as never;
    expect(placeCandidates([river], entities, "inside", view("tower"), { x_pct: 0.5, y_pct: 0.2 }).map(e => e.id)).toEqual(["river"]);
  });
  it("does not treat world coordinates as perspective-image detections", () => {
    expect(placeCandidates([{ ...geo("child"), parent_id: "tower" }], [], "inside", view("tower"), { x_pct: .5, y_pct: .5 })).toEqual([]);
    expect(placeCandidates([geo("tower")], [], "street", { ...view("tower"), focus_id: null, level: "street" }, { x_pct: .5, y_pct: .5 })).toEqual([]);
  });
});

describe("cleanGrounding", () => {
  it("keeps a well-formed summary and bounds its lists", () => {
    const g = cleanGrounding({ score: 0.8, mean_iou: 0.5, matched: ["inn", 3, "x".repeat(200)], missing: [], extra: ["tree"], repaired: "yes", iterations: 99 });
    expect(g).toEqual({ score: 0.8, mean_iou: 0.5, matched: ["inn", "x".repeat(120)], missing: [], extra: ["tree"], repaired: false, iterations: 10 });
  });
  it.each([null, "0.9", { score: 2, mean_iou: 0.5 }, { score: 0.5 }])("drops a malformed summary %#", g => expect(cleanGrounding(g)).toBeNull());
});
