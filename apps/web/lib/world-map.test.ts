import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EntityGeoEdit, SceneView, WorldEntityGeo } from "@openflipbook/config";
import { resolveAbsoluteFrame } from "./world-geometry";
import { reparentRoots } from "./scale-tree";

// In-memory Mongo stand-in so the optimistic read-modify-write wrappers run for
// real (findOne / insertOne-with-dup / replaceOne-filtered-on-updated_at)
// without a database. recordError calls are captured for the INV-4 assertion.
const mongo = vi.hoisted(() => {
  const docs = new Map<string, { _id: string; updated_at: Date } & Record<string, unknown>>();
  const errors: Record<string, unknown>[] = [];
  const col = {
    async findOne(filter: { _id: string }) {
      return docs.get(filter._id) ?? null;
    },
    async insertOne(doc: { _id: string; updated_at: Date }) {
      if (docs.has(doc._id)) {
        const err = new Error("dup") as Error & { code?: number };
        err.code = 11000;
        throw err;
      }
      docs.set(doc._id, doc);
      return { acknowledged: true };
    },
    async replaceOne(filter: { _id: string; updated_at: Date }, next: { _id: string; updated_at: Date }) {
      const cur = docs.get(filter._id);
      if (!cur || cur.updated_at.getTime() !== filter.updated_at.getTime()) {
        return { matchedCount: 0 };
      }
      docs.set(filter._id, next);
      return { matchedCount: 1 };
    },
  };
  // Pages and codex entries that a test needs beside the map.
  const others = new Map<string, unknown>();
  return { docs, errors, col, others };
});

vi.mock("./db", () => ({
  getDb: async () => ({ collection: (name: string) => mongo.others.has(name) ? { findOne: async () => mongo.others.get(name) } : mongo.col }),
  recordError: async (input: Record<string, unknown>) => {
    mongo.errors.push(input);
  },
}));

import {
  __test,
  applyEntityEdits,
  deriveGeoFromExtraction,
  extractionSeedTarget,
  geosTouchedByRemoval,
  getWorldMap,
  ladderDisagreement,
  registerPlanToImage,
  removeEntityGeos,
  upsertEntityGeos,
  registerFrames,
  repointGeos,
  restoreMovedPlaces,
  sizeHint,
} from "./world-map";

const { applyGeoUpsert, removeAndReroot, recomputeBounds, applyEntityEdit, blastRadius, buildGeoReferences } =
  __test;

function geo(
  id: string,
  source: WorldEntityGeo["source"],
  x = 0,
  y = 0,
): WorldEntityGeo {
  return {
    id,
    entity_id: id,
    kind: "place",
    label: id,
    pos: { x, y },
    height: 4,
    footprint: { w: 6, d: 6 },
    visual: "",
    state: {},
    confidence: 0.5,
    source,
    updated_at: "t0",
  };
}

describe("world-map merge core", () => {
  it("applyGeoUpsert is truly idempotent (no-op re-apply keeps updated_at)", () => {
    const a = applyGeoUpsert([], [geo("a", "derived")], "t1");
    const b = applyGeoUpsert(a, [geo("a", "derived")], "t2");
    expect(b).toHaveLength(1);
    expect(b[0]!.pos).toEqual({ x: 0, y: 0 });
    expect(b[0]!.updated_at).toBe("t1"); // unchanged data → no dirty write
  });

  it("equal-rank re-apply with CHANGED data does write (+ new updated_at)", () => {
    const a = applyGeoUpsert([], [geo("a", "derived", 0, 0)], "t1");
    const b = applyGeoUpsert(a, [geo("a", "derived", 5, 5)], "t2");
    expect(b[0]!.pos).toEqual({ x: 5, y: 5 });
    expect(b[0]!.updated_at).toBe("t2");
  });

  it("source authority: derived never clobbers user; user clobbers derived", () => {
    const keepUser = applyGeoUpsert(
      [geo("a", "user", 10, 10)],
      [geo("a", "derived", 99, 99)],
      "t",
    );
    expect(keepUser[0]!.pos).toEqual({ x: 10, y: 10 }); // derived rejected
    const userWins = applyGeoUpsert(
      [geo("a", "derived", 5, 5)],
      [geo("a", "user", 20, 20)],
      "t",
    );
    expect(userWins[0]!.pos).toEqual({ x: 20, y: 20 });
  });

  it("extracted overwrites derived but not user", () => {
    expect(
      applyGeoUpsert([geo("a", "derived", 1, 1)], [geo("a", "extracted", 2, 2)], "t")[0]!.pos,
    ).toEqual({ x: 2, y: 2 });
    expect(
      applyGeoUpsert([geo("a", "user", 1, 1)], [geo("a", "extracted", 2, 2)], "t")[0]!.pos,
    ).toEqual({ x: 1, y: 1 });
  });

  it("equal rank → the newer write wins", () => {
    expect(
      applyGeoUpsert([geo("a", "derived", 1, 1)], [geo("a", "derived", 9, 9)], "t")[0]!.pos,
    ).toEqual({ x: 9, y: 9 });
  });

  it("recomputeBounds covers every footprint", () => {
    // two 6×6 footprints (half-extent 3) at (0,0) and (10,4).
    const b = recomputeBounds([geo("a", "user", 0, 0), geo("b", "user", 10, 4)]);
    expect(b.x).toBeCloseTo(-3);
    expect(b.y).toBeCloseTo(-3);
    expect(b.w).toBeCloseTo(16); // -3 → 13
    expect(b.h).toBeCloseTo(10); // -3 → 7
  });

  it("empty map → zero bounds", () =>
    expect(recomputeBounds([])).toEqual({ x: 0, y: 0, w: 0, h: 0 }));

  it("a scaled child resolves INSIDE its parent footprint (not flung flat)", () => {
    // Unseen University at (30,18), footprint 10×10, interior scale 0.1. A child
    // at LOCAL (50,50) resolves to absolute (35,23) — inside UU's box — NOT the
    // (80,68) a scaleless translation would give. So world bounds stay tight.
    const uu: WorldEntityGeo = {
      ...geo("geo_uu", "derived", 30, 18),
      footprint: { w: 10, d: 10 },
      scale: 0.1,
    };
    const child: WorldEntityGeo = {
      ...geo("geo_tower", "derived", 50, 50),
      parent_id: "geo_uu",
      footprint: { w: 2, d: 2 },
    };
    const b = recomputeBounds([uu, child]);
    // child reached (36,24) at most — far from a scaleless (81,69).
    expect(b.x + b.w).toBeLessThanOrEqual(37);
    expect(b.y + b.h).toBeLessThanOrEqual(25);
  });

  it("post-ascend re-expressed roots keep the bounds sane (the 8000×6828 blowup)", () => {
    // The OUTWARD reparent shape: P at frame centre with scale=pScale; the old
    // root re-expressed to parent-local pos AND footprint (÷0.005 = ×200). The
    // resolved footprint (×unit) recovers the absolute 40×34 — bounds must be
    // frame-sized, not 8000 wide (the raw-footprint bug the minimap exposed).
    const p: WorldEntityGeo = {
      ...geo("geo_p", "user", 50, 30),
      footprint: { w: 100, d: 60 },
      scale: 0.005,
    };
    const oldRoot: WorldEntityGeo = {
      ...geo("geo_city", "user", -2000, 1000), // resolves to (40, 35)
      parent_id: "geo_p",
      footprint: { w: 8000, d: 6828 }, // 40×34.14 ÷ 0.005
    };
    const b = recomputeBounds([p, oldRoot]);
    expect(b.w).toBeLessThanOrEqual(110); // P's own 100-wide footprint dominates
    expect(b.h).toBeLessThanOrEqual(70);
  });
});

describe("applyEntityEdit (P5 structured geo edits)", () => {
  const base = () => [geo("geo_a", "derived", 10, 10)];

  it("move shifts pos by (dx,dy), stamps updated_at, claims user authority", () => {
    const edit: EntityGeoEdit = { op: "move", target: "geo_a", dx: 5, dy: -3 };
    const out = applyEntityEdit(base(), edit, "t9");
    expect(out[0]!.pos).toEqual({ x: 15, y: 7 });
    expect(out[0]!.updated_at).toBe("t9");
    expect(out[0]!.source).toBe("user"); // a deliberate edit outranks re-seeds
  });

  it("set_height and set_appearance change only their field", () => {
    expect(applyEntityEdit(base(), { op: "set_height", target: "geo_a", height: 30 }, "t")[0]!.height).toBe(30);
    expect(
      applyEntityEdit(base(), { op: "set_appearance", target: "geo_a", visual: "red brick" }, "t")[0]!.visual,
    ).toBe("red brick");
  });

  it("remove drops the target", () => {
    expect(applyEntityEdit(base(), { op: "remove", target: "geo_a" }, "t")).toEqual([]);
  });

  it("remove re-roots orphaned children instead of leaving a dangling parent_id", () => {
    const parent = geo("geo_uu", "derived", 10, 10);
    const child = { ...geo("geo_tower", "derived", 1, 2), parent_id: "geo_uu" };
    const sibling = { ...geo("geo_lib", "derived", 3, 4), parent_id: "geo_uu" };
    const out = applyEntityEdit([parent, child, sibling], { op: "remove", target: "geo_uu" }, "t");
    expect(out.map((e) => e.id).sort()).toEqual(["geo_lib", "geo_tower"]);
    // Children must NOT keep pointing at the removed parent — else
    // resolveAbsolutePos mis-places them as roots in their own local frame.
    expect(out.every((e) => (e.parent_id ?? null) === null)).toBe(true);
    expect(out.find((e) => e.id === child.id)!.pos).toEqual({ x: 11, y: 12 });
    expect(out.find((e) => e.id === sibling.id)!.pos).toEqual({ x: 13, y: 14 });
  });

  it("removing a scaled nested container preserves surviving descendants' positions and extents", () => {
    const ancestor = { ...geo("ancestor", "user", 10, 20), scale: 0.5 };
    const parent = { ...geo("parent", "user", 4, 8), parent_id: "ancestor", scale: 0.2 };
    const child = { ...geo("child", "user", 5, 15), parent_id: "parent", scale: 2, border: [{ x: 3, y: 12 }, { x: 7, y: 12 }, { x: 7, y: 18 }, { x: 3, y: 18 }] };
    const grandchild = { ...geo("grandchild", "user", 1, 3), parent_id: "child" };
    const original = [ancestor, parent, child, grandchild];
    const out = applyEntityEdit(original, { op: "remove", target: "parent" }, "t");
    const beforeById = new Map(original.map((e) => [e.id, e]));
    const afterById = new Map(out.map((e) => [e.id, e]));
    for (const entity of out) {
      const before = resolveAbsoluteFrame(entity.id, beforeById)!;
      const after = resolveAbsoluteFrame(entity.id, afterById)!;
      expect(after.pos.x).toBeCloseTo(before.pos.x);
      expect(after.pos.y).toBeCloseTo(before.pos.y);
      expect(entity.footprint.w * after.unit).toBeCloseTo(beforeById.get(entity.id)!.footprint.w * before.unit);
    }
    expect(afterById.get("child")!.scale).toBeCloseTo(0.2);
    child.border.forEach((p, i) => {
      expect(afterById.get("child")!.border![i]!.x).toBeCloseTo(12 + p.x * 0.1);
      expect(afterById.get("child")!.border![i]!.y).toBeCloseTo(24 + p.y * 0.1);
    });
    expect(afterById.get("grandchild")!.parent_id).toBe("child");
  });

  it("add appends a user entity with defaults + deterministic id", () => {
    const out = applyEntityEdit(base(), { op: "add", label: "Well", pos: { x: 2, y: 4 } }, "t");
    expect(out).toHaveLength(2);
    const added = out.find((e) => e.label === "Well")!;
    expect(added.id).toBe("geo_user_well");
    expect(added.pos).toEqual({ x: 2, y: 4 });
    expect(added.source).toBe("user");
    expect(added.entity_id).toBeNull();
    expect(added.height).toBeGreaterThan(0);
  });

  it("add gives a unique id on slug collision so no user entity is dropped", () => {
    // applyGeoUpsert / getWorldMap key entities by id (Map), so two adds that
    // slug to the same base id used to collapse to one — silently dropping a
    // source:"user" placement. Each add must now get a distinct id.
    const a = applyEntityEdit([], { op: "add", label: "North Gate", pos: { x: 0, y: 0 } }, "t");
    const b = applyEntityEdit(a, { op: "add", label: "north-gate", pos: { x: 9, y: 9 } }, "t");
    const ids = b.map((e) => e.id);
    expect(ids).toEqual(["geo_user_north_gate", "geo_user_north_gate_2"]);
    expect(new Set(ids).size).toBe(2);
    // Both survive the Map-by-id merge that used to drop one.
    expect(applyGeoUpsert([], b, "t2")).toHaveLength(2);
  });

  it("an edit targeting an unknown id is a no-op (never throws)", () => {
    const before = base();
    expect(applyEntityEdit(before, { op: "move", target: "nope", dx: 1, dy: 1 }, "t")).toEqual(before);
  });
});

describe("blastRadius (which saved scenes go stale)", () => {
  it("unions + sorts + dedupes node refs across edited targets", () => {
    const refs = { geo_a: ["n3", "n1"], geo_b: ["n1", "n2"] };
    const edits: EntityGeoEdit[] = [
      { op: "move", target: "geo_a", dx: 1, dy: 0 },
      { op: "set_height", target: "geo_b", height: 5 },
    ];
    expect(blastRadius(edits, refs)).toEqual(["n1", "n2", "n3"]);
  });

  it("add (no target) contributes nothing; unknown target → empty", () => {
    expect(blastRadius([{ op: "add", label: "x", pos: { x: 0, y: 0 } }], {})).toEqual([]);
    expect(blastRadius([{ op: "remove", target: "ghost" }], { geo_a: ["n1"] })).toEqual([]);
  });

  it("P7d — with geos, an edit ripples to the target's frame-siblings", () => {
    // Tower + Library + Hall all live inside Unseen University; Palace is city-level.
    const geos = [
      { id: "geo_uu", parent_id: null },
      { id: "geo_tower", parent_id: "geo_uu" },
      { id: "geo_lib", parent_id: "geo_uu" },
      { id: "geo_palace", parent_id: null },
    ];
    const refs = {
      geo_tower: ["n_tower"],
      geo_lib: ["n_lib"],
      geo_palace: ["n_palace"],
    };
    const edits: EntityGeoEdit[] = [{ op: "move", target: "geo_tower", dx: 1, dy: 0 }];
    // Without geos: only the tower's own scenes.
    expect(blastRadius(edits, refs)).toEqual(["n_tower"]);
    // With geos: the Library (its University frame-mate) is stale too — but the
    // unrelated Palace stays untouched.
    expect(blastRadius(edits, refs, geos)).toEqual(["n_lib", "n_tower"]);
  });
});

describe("buildGeoReferences (geo id → node refs)", () => {
  it("maps geo entities to their codex appears_on_node_ids", () => {
    const geos = [
      { id: "geo_a", entity_id: "e1" },
      { id: "geo_b", entity_id: "e2" }, // linked but no appearances → omitted
      { id: "geo_c", entity_id: null }, // map-only prop → omitted
    ];
    const codex = [
      { id: "e1", appears_on_node_ids: ["n1", "n2"] },
      { id: "e2", appears_on_node_ids: [] },
    ];
    expect(buildGeoReferences(geos, codex)).toEqual({ geo_a: ["n1", "n2"] });
  });
});

describe("ladderDisagreement (INV-4: one ladder)", () => {
  it("flags a DEEPER seed whose learned scale magnifies instead of shrinking", () => {
    // child rung finer than parent (DEEPER) but scale > 1 → the interior is bigger
    // than the parent footprint, contradicting the rung.
    expect(ladderDisagreement("city", "district", 3)).toMatch(/DEEPER/);
  });

  it("is silent when the learned scale agrees with the rung step", () => {
    expect(ladderDisagreement("city", "district", 0.2)).toBeNull(); // DEEPER, shrinks ✓
    expect(ladderDisagreement("district", "city", 5)).toBeNull(); // OUTWARD, grows ✓
  });

  it("flags an OUTWARD seed that shrinks instead of growing", () => {
    expect(ladderDisagreement("district", "city", 0.2)).toMatch(/OUTWARD/);
  });

  it("never fires when a rung is unknown (back-compat)", () => {
    expect(ladderDisagreement(null, "city", 99)).toBeNull();
    expect(ladderDisagreement("city", undefined, 99)).toBeNull();
  });
});

describe("registerPlanToImage (plan plane → image register)", () => {
  // Plan geos (solver output): geo_plan_* ids, no codex link. Image seeds:
  // extraction-derived, entity-linked. Labels are the join key.
  const plan = (ref: string, label: string, x: number, y: number): WorldEntityGeo => ({
    ...geo(`geo_plan_${ref}`, "derived", x, y),
    label,
    entity_id: null,
  });
  const img = (id: string, label: string, x: number, y: number): WorldEntityGeo => ({
    ...geo(id, "derived", x, y),
    label,
  });

  it("registers an offset+scaled plan onto its label-matched seeds", () => {
    // True transform: scale 1.5, translate (+10, +10). Two anchors + one
    // unmatched plan entity that must ride along on the fitted transform.
    const geos = [
      plan("tower", "The Tower", 10, 10),
      plan("harbor", "Harbor", 30, 20),
      plan("wood", "Dark Wood", 50, 40),
      img("geo_tower", "the tower", 25, 25),
      img("geo_harbor", "The old Harbor docks", 55, 40), // fuzzy label match
    ];
    const reg = registerPlanToImage(geos, "t9")!;
    expect(reg.fit.scale).toBeCloseTo(1.5);
    expect(reg.fit.tx).toBeCloseTo(10);
    expect(reg.fit.ty).toBeCloseTo(10);
    expect(reg.fit.flipX).toBe(false);
    expect(reg.fit.matched).toBe(2);
    expect(reg.updated).toHaveLength(3); // ALL plans move, matched or not
    const wood = reg.updated.find((g) => g.id === "geo_plan_wood")!;
    expect(wood.pos.x).toBeCloseTo(85); // 1.5·50 + 10
    expect(wood.pos.y).toBeCloseTo(70);
    expect(wood.footprint.w).toBeCloseTo(9); // 6 × 1.5 — sizes scale too
    expect(wood.height).toBeCloseTo(6); // 4 × 1.5
    expect(wood.updated_at).toBe("t9");
  });

  it("anchors renamed painted labels via shared tokens (live fishing-village fixture)", () => {
    // Verbatim from the 2026-07-05 live run (session_1abbb3ba…): the painter
    // renamed every plan feature, substring matching found only Market Square
    // (1 anchor < 2), and the registration silently never fired.
    const geos = [
      plan("crescent_bay", "Crescent Bay", 50, 30),
      plan("market_square", "Market Square", 50, 38),
      plan("pine_forest", "Dark Pine Forest", 42, 38),
      plan("white_lighthouse", "White Lighthouse", 42, 30),
      plan("wooden_harbor", "Wooden Harbor", 58, 30),
      img("geo_a", "North Point Lighthouse", 55.7, 11.52),
      img("geo_b", "Old Harbor Piers", 85.4, 11.34),
      img("geo_c", "Central Market Square", 41.4, 35.64),
      img("geo_d", "Whispering Pines Ridge", 10.6, 37.86),
      img("geo_e", "Crescent Basin", 68.8, 38.28),
      img("geo_f", "Fisherman's Wharf", 89.4, 48.36),
    ];
    const reg = registerPlanToImage(geos, "t9")!;
    expect(reg).not.toBeNull();
    // lighthouse/harbor/pine/crescent anchor through token overlap; the
    // generic halves (north/old/white/dark/ridge) don't create false pairs.
    expect(reg.fit.matched).toBeGreaterThanOrEqual(4);
    // The painted spread is much wider than the solver cluster — the fit
    // must scale UP, and every plan (matched or not) rides the transform.
    expect(reg.fit.scale).toBeGreaterThan(1);
    expect(reg.updated).toHaveLength(5);
    expect(reg.updated.every((g) => g.updated_at === "t9")).toBe(true);
  });

  it("null when fewer than 2 label matches (nothing to anchor)", () => {
    expect(
      registerPlanToImage(
        [plan("a", "Tower", 10, 10), plan("b", "Harbor", 30, 20), img("geo_x", "Tower", 40, 40)],
        "t",
      ),
    ).toBeNull();
  });

  it("null when already in register (idempotent write path)", () => {
    expect(
      registerPlanToImage(
        [plan("a", "Tower", 10, 10), plan("b", "Harbor", 30, 20),
         img("geo_a", "Tower", 10, 10), img("geo_b", "Harbor", 30, 20)],
        "t",
      ),
    ).toBeNull();
  });

  it("null without plans, and unlinked map props are not anchors", () => {
    expect(registerPlanToImage([img("geo_a", "Tower", 1, 1)], "t")).toBeNull();
    const prop = { ...img("geo_p", "Tower", 40, 40), entity_id: null };
    expect(
      registerPlanToImage(
        [plan("a", "Tower", 10, 10), plan("b", "Harbor", 30, 20), prop],
        "t",
      ),
    ).toBeNull();
  });

  // §4 fit-health gate (WORLD_REGISTER_GATE, default on): skip untrustworthy fits.
  it("gate on: a clamped-scale fit skips instead of corrupting the world", () => {
    // True scale 3.0 saturates fitSimilarity at 2.0 — applying it re-expresses
    // every plan through a bad transform (phase-1: doubles error).
    const geos = [
      plan("tower", "The Tower", 10, 10),
      plan("harbor", "Harbor", 30, 20),
      plan("wood", "Dark Wood", 50, 40),
      img("geo_tower", "Tower", 35, 35),
      img("geo_harbor", "Harbor", 95, 65),
      img("geo_wood", "Dark Wood", 155, 125),
    ];
    expect(registerPlanToImage(geos, "t9", { gate: true })).toBeNull();
    // Legacy (gate off) STILL applies the bad fit — the behaviour we're fixing.
    expect(registerPlanToImage(geos, "t9")).not.toBeNull();
  });

  it("gate on: a healthy fit (≥3 anchors, in-clamp, low residual) still fires", () => {
    const geos = [
      plan("tower", "The Tower", 10, 10),
      plan("harbor", "Harbor", 30, 20),
      plan("wood", "Dark Wood", 50, 40),
      plan("mill", "Old Mill", 20, 30), // unmatched rider still moves
      img("geo_tower", "Tower", 22, 22), // clean 1.4× + 8 register
      img("geo_harbor", "Harbor", 50, 36),
      img("geo_wood", "Dark Wood", 78, 64),
    ];
    const reg = registerPlanToImage(geos, "t9", { gate: true })!;
    expect(reg).not.toBeNull();
    expect(reg.fit.matched).toBe(3);
    expect(reg.fit.scale).toBeCloseTo(1.4);
    expect(reg.updated).toHaveLength(4);
  });

  it("gate on: a 2-anchor fit skips (under-determined — legacy applied it)", () => {
    const geos = [
      plan("tower", "The Tower", 10, 10),
      plan("harbor", "Harbor", 30, 20),
      img("geo_tower", "the tower", 25, 25),
      img("geo_harbor", "Harbor", 55, 40),
    ];
    expect(registerPlanToImage(geos, "t9", { gate: true })).toBeNull();
    expect(registerPlanToImage(geos, "t9")).not.toBeNull();
  });

  it("gate on: rescues a coherent deep compression (scale 0.45) via the recovery floor", () => {
    // The painter drew the 3 features at 0.45× the planned spread — a clean
    // compression. Legacy's 0.5 floor clamps to a wrong scale; the gated register
    // fits down to 0.40, recovers the true 0.45, and (low residual) applies it.
    const geos = [
      plan("tower", "The Tower", 10, 10),
      plan("harbor", "Harbor", 30, 20),
      plan("wood", "Dark Wood", 50, 40),
      img("geo_tower", "Tower", 9.5, 9.5), // 0.45·pos + 5
      img("geo_harbor", "Harbor", 18.5, 14),
      img("geo_wood", "Dark Wood", 27.5, 23),
    ];
    const reg = registerPlanToImage(geos, "t9", { gate: true })!;
    expect(reg).not.toBeNull();
    expect(reg.fit.scale).toBeCloseTo(0.45); // recovered below the 0.5 clamp
  });
});

// ── Mongo wrappers + the extraction seeding bridge (fake collection) ────────

const mapView = (crop = { x: 0, y: 0, w: 100, h: 60 }): SceneView => ({
  node_id: "n1",
  level: "map",
  observer: null,
  map_crop: crop,
});

describe("world-map Mongo wrappers (optimistic read-modify-write)", () => {
  beforeEach(() => {
    mongo.docs.clear();
    mongo.errors.length = 0;
  });

  it("getWorldMap on an unknown session → empty snapshot at epoch", async () => {
    const snap = await getWorldMap("s_missing");
    expect(snap.session_id).toBe("s_missing");
    expect(snap.entities).toEqual([]);
    expect(snap.bounds).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(snap.updated_at).toBe(new Date(0).toISOString());
  });

  it("upsertEntityGeos inserts then replaces, recomputing bounds each write", async () => {
    const first = await upsertEntityGeos("s1", [geo("a", "derived", 0, 0)]);
    expect(first.entities).toHaveLength(1);
    expect(first.bounds.w).toBeCloseTo(6); // one 6×6 footprint
    // Second write goes down the replaceOne path (doc now exists).
    const second = await upsertEntityGeos("s1", [geo("b", "derived", 10, 0)]);
    expect(second.entities.map((e) => e.id).sort()).toEqual(["a", "b"]);
    expect(second.bounds.w).toBeCloseTo(16); // -3 → 13
    // Round-trips through getWorldMap (snapshotFromDoc path).
    const read = await getWorldMap("s1");
    expect(read.entities).toHaveLength(2);
    expect(read.updated_at).toBe(second.updated_at);
  });

  it("applyEntityEdits([]) reads without writing; edits run through the pure core", async () => {
    await upsertEntityGeos("s2", [geo("geo_a", "derived", 10, 10)]);
    const before = await applyEntityEdits("s2", []);
    expect(before.entities[0]!.pos).toEqual({ x: 10, y: 10 });
    const after = await applyEntityEdits("s2", [
      { op: "move", target: "geo_a", dx: 5, dy: -3 },
      { op: "set_height", target: "geo_a", height: 9 },
    ]);
    expect(after.entities[0]!.pos).toEqual({ x: 15, y: 7 });
    expect(after.entities[0]!.height).toBe(9);
    expect(after.entities[0]!.source).toBe("user");
  });

  it("removeEntityGeos drops ids + re-roots orphans; empty ids is a read", async () => {
    const parent = geo("geo_p", "user", 10, 10);
    const child = { ...geo("geo_c", "derived", 1, 1), parent_id: "geo_p" };
    await upsertEntityGeos("s3", [parent, child]);
    const noop = await removeEntityGeos("s3", []);
    expect(noop.entities).toHaveLength(2);
    const after = await removeEntityGeos("s3", ["geo_p"]);
    expect(after.entities.map((e) => e.id)).toEqual(["geo_c"]);
    expect(after.entities[0]!.parent_id ?? null).toBeNull();
    expect(after.entities[0]!.pos).toEqual({ x: 11, y: 11 });
  });

  it("rolling back an OUTWARD container restores original geometry", async () => {
    const originals = [
      { ...geo("town", "user", 20, 30), scale_tier: "city" as const, scale: 0.5 },
      { ...geo("tavern", "user", 4, 8), parent_id: "town" },
    ];
    const parent = { ...geo("container", "user", 50, 28), scale_tier: "region" as const };
    const reparented = reparentRoots(originals, parent, "t1");
    await upsertEntityGeos("rollback", reparented.geos);
    const restored = await removeEntityGeos("rollback", [parent.id]);
    expect(restored.entities.map((e) => e.id)).toEqual(originals.map((e) => e.id));
    for (const original of originals) {
      const actual = restored.entities.find((e) => e.id === original.id)!;
      expect(actual.parent_id ?? null).toBe(original.parent_id ?? null);
      expect(actual.pos.x).toBeCloseTo(original.pos.x);
      expect(actual.pos.y).toBeCloseTo(original.pos.y);
      expect(actual.footprint.w).toBeCloseTo(original.footprint.w);
      expect(actual.footprint.d).toBeCloseTo(original.footprint.d);
      expect(actual.scale ?? 1).toBeCloseTo(original.scale ?? 1);
    }
  });

  it("removing multiple ancestors resolves survivors against the complete original tree", async () => {
    const original = [
      { ...geo("outer", "user", 10, 20), scale: 0.5 },
      { ...geo("inner", "user", 4, 8), parent_id: "outer", scale: 0.2 },
      { ...geo("survivor", "user", 5, 15), parent_id: "inner" },
    ];
    await upsertEntityGeos("multi-remove", original);
    const out = await removeEntityGeos("multi-remove", ["outer", "inner"]);
    expect(out.entities).toHaveLength(1);
    expect(out.entities[0]!.pos).toEqual({ x: 12.5, y: 25.5 });
    expect(out.entities[0]!.footprint.w).toBeCloseTo(0.6);
  });
});

describe("deriveGeoFromExtraction (extraction → derived map geometry)", () => {
  beforeEach(() => {
    mongo.docs.clear();
    mongo.errors.length = 0;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const item = (id: string, over: Record<string, unknown> = {}) => ({
    entity_id: id,
    kind: "place" as const,
    label: id,
    bbox: { x_pct: 0.4, y_pct: 0.4, w_pct: 0.2, h_pct: 0.2 },
    ...over,
  });

  it("no items → current snapshot, no write", async () => {
    const snap = await deriveGeoFromExtraction("s4", mapView(), 16 / 9, []);
    expect(snap.entities).toEqual([]);
    expect(mongo.docs.size).toBe(0);
  });

  it("seeds discounted derived geos from top-down map bboxes (+ rung stamp)", async () => {
    const snap = await deriveGeoFromExtraction(
      "s5",
      mapView(),
      16 / 9,
      [item("e1", { confidence: 0.8, visual: "tall" })],
      "top_down",
      -90,
      null,
      "city",
    );
    expect(snap.entities).toHaveLength(1);
    const g = snap.entities[0]!;
    expect(g.id).toBe("geo_e1");
    expect(g.entity_id).toBe("e1");
    expect(g.parent_id).toBeNull();
    expect(g.source).toBe("derived");
    expect(g.confidence).toBeCloseTo(0.48); // 0.8 × 0.6 discount
    expect(g.scale_tier).toBe("city");
    expect(g.visual).toBe("tall");
    // bbox centre (0.5, 0.5) into the 100×60 crop.
    expect(g.pos).toEqual({ x: 50, y: 30 });
    expect(g.footprint).toEqual({ w: 20, d: 12 });
  });

  it("defaults confidence to 0.5 (→ 0.3 stored) and omits the rung when absent", async () => {
    const snap = await deriveGeoFromExtraction("s6", mapView(), 16 / 9, [item("e2")]);
    expect(snap.entities[0]!.confidence).toBeCloseTo(0.3);
    expect(snap.entities[0]!.scale_tier).toBeUndefined();
  });

  it("seeding into a parent learns its scale; INV-4 disagreement hits recordError", async () => {
    // Parent claims the OUTWARD direction (district→city should GROW) but its
    // 10-wide footprint over a 20-wide interior learns scale 0.5 → warn, keep.
    await upsertEntityGeos("s7", [
      { ...geo("geo_parent", "user", 30, 18), footprint: { w: 10, d: 10 }, scale_tier: "district" },
    ]);
    const snap = await deriveGeoFromExtraction(
      "s7",
      mapView(),
      16 / 9,
      [item("e3")],
      "top_down",
      -90,
      "geo_parent",
      "city",
    );
    const child = snap.entities.find((e) => e.id === "geo_e3")!;
    expect(child.parent_id).toBe("geo_parent");
    const parent = snap.entities.find((e) => e.id === "geo_parent")!;
    // footprint extent 10 ÷ interior extent 20 (one 20×12 child) = 0.5.
    expect(parent.scale).toBeCloseTo(0.5);
    expect(parent.source).toBe("user"); // scale-only write keeps authority
    expect(mongo.errors).toHaveLength(1);
    expect(mongo.errors[0]!.kind).toBe("world-map.inv4");
    expect(String(mongo.errors[0]!.message)).toMatch(/OUTWARD/);
  });

  it("a closer page adds places, but never moves one that the city page placed", async () => {
    await deriveGeoFromExtraction("s13", mapView(), 16 / 9, [item("keep")]);
    const closer = { ...mapView(), map_crop: { x: 30, y: 20, w: 30, h: 18 } };
    const snap = await deriveGeoFromExtraction("s13", closer, 16 / 9, [
      item("keep", { bbox: { x_pct: 0, y_pct: 0, w_pct: 1, h_pct: 1 } }), item("well"),
    ]);
    const of = (id: string) => snap.entities.find((e) => e.id === `geo_${id}`)!;
    expect(of("keep").pos).toEqual({ x: 50, y: 30 });
    expect(of("keep").footprint).toEqual({ w: 20, d: 12 });
    expect(of("well").pos).toEqual({ x: 45, y: 29 });
    // The same frame again (an edited city picture) may move it.
    const edited = await deriveGeoFromExtraction("s13", mapView(), 16 / 9, [item("keep", { bbox: { x_pct: 0.1, y_pct: 0.4, w_pct: 0.2, h_pct: 0.2 } })]);
    expect(edited.entities.find((e) => e.id === "geo_keep")!.pos).toEqual({ x: 20, y: 30 });
  });

  it("does not seed a place that already stands there under another codex id", async () => {
    // Live, 2026-09-20: a scene editor minted a second codex entry per building,
    // a re-extraction of the town map matched those, and every building got a
    // second box at the root beside the one in the district frame.
    await upsertEntityGeos("s12", [
      { ...geo("geo_district", "user", 50, 30), scale: 0.005 },
      { ...geo("geo_bell", "user", 3600, 771), parent_id: "geo_district",
        label: "Bellfounder Hall", footprint: { w: 3960, d: 3253 } },
    ]);
    const bbox = { x_pct: 0.58, y_pct: 0.38, w_pct: 0.2, h_pct: 0.2 };
    const snap = await deriveGeoFromExtraction("s12", mapView(), 16 / 9, [
      item("gen_9", { label: "bellfounder hall ", bbox }),
      item("inn", { label: "The Inn", bbox }),
      item("far", { label: "Bellfounder Hall", bbox: { ...bbox, x_pct: 0.01 } }),
    ]);
    // Same place -> skipped; a different name there, or the same name
    // elsewhere, is a different place and still seeds.
    expect(snap.entities.map((e) => e.id).sort()).toEqual(["geo_bell", "geo_district", "geo_far", "geo_inn"]);
    // Re-seeding a place's OWN geo is an update, never a duplicate.
    const again = await deriveGeoFromExtraction("s12", mapView(), 16 / 9, [
      item("inn", { label: "The Inn", bbox }),
    ]);
    expect(again.entities.filter((e) => e.id === "geo_inn")).toHaveLength(1);
  });

  it("a missing parent id seeds children without learning any scale", async () => {
    const snap = await deriveGeoFromExtraction(
      "s8",
      mapView(),
      16 / 9,
      [item("e4")],
      "top_down",
      -90,
      "geo_ghost",
    );
    expect(snap.entities.map((e) => e.id)).toEqual(["geo_e4"]);
    expect(mongo.errors).toHaveLength(0);
  });

  it("persists borders + height_m only behind WORLD_SEGMENT_BORDERS", async () => {
    const border = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
    ];
    vi.stubEnv("WORLD_SEGMENT_BORDERS", "");
    const off = await deriveGeoFromExtraction("s9", mapView(), 16 / 9, [
      item("e5", { border, height_m: 12 }),
    ]);
    expect(off.entities[0]!.border).toBeUndefined();
    expect(off.entities[0]!.height_m).toBeUndefined();

    vi.stubEnv("WORLD_SEGMENT_BORDERS", "1");
    const on = await deriveGeoFromExtraction("s10", mapView(), 16 / 9, [
      item("e6", { border, height_m: 12 }),
      item("e7", { border: border.slice(0, 2), height_m: 0 }), // <3 pts, no height
    ]);
    const g6 = on.entities.find((e) => e.id === "geo_e6")!;
    // Image-normalized polygon mapped linearly into the 100×60 crop.
    expect(g6.border).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 60 },
    ]);
    expect(g6.height_m).toBe(12);
    const g7 = on.entities.find((e) => e.id === "geo_e7")!;
    expect(g7.border).toBeUndefined();
    expect(g7.height_m).toBeUndefined();
  });
});

describe("restoreMovedPlaces (worlds saved before closer pages stopped moving places)", () => {
  const city = { x_pct: 0.12, y_pct: 0.15, w_pct: 0.06, h_pct: 0.3 };
  const closer = { x_pct: 0.3, y_pct: 0.1, w_pct: 0.4, h_pct: 0.5 };
  const codex = (id: string, boxes: object) => ({ id, appearance_bboxes: boxes }) as never;
  const moved = (over: Partial<WorldEntityGeo> = {}) => ({ ...geo("tower", "derived", 50, 21), ...over });
  const root = { _id: "root" };

  it("puts a place back where the city page shows it", () => {
    const [g] = restoreMovedPlaces([moved()], [codex("tower", { root: city, close: closer })], root);
    expect(g!.pos.x).toBeCloseTo(15); expect(g!.pos.y).toBeCloseTo(18);
    expect(g!.footprint.w).toBeCloseTo(6); expect(g!.footprint.d).toBeCloseTo(18);
  });

  it.each([
    ["a person placed it", { source: "user" as const }],
    ["it stands inside another place", { parent_id: "geo_city" }],
    ["its position comes from no other page", { pos: { x: 70, y: 40 } }],
  ])("leaves a place alone when %s", (_why, over) => {
    const g = moved(over);
    expect(restoreMovedPlaces([g], [codex("tower", { root: city, close: closer })], root)[0]).toBe(g);
  });

  it("answers every reader of the map with the restored place", async () => {
    mongo.docs.clear();
    await upsertEntityGeos("old", [moved({ id: "geo_tower" })]);
    mongo.others.set("world_state", { entities: [codex("tower", { root: city, close: closer })] });
    mongo.others.set("nodes", root);
    const snap = await getWorldMap("old");
    mongo.others.clear();
    expect(snap.entities[0]!.pos.x).toBeCloseTo(15);
    expect(snap.bounds.x).toBeCloseTo(12);
  });
});

describe("extractionSeedTarget (where a page's detections seed geometry)", () => {
  const view = (over: Partial<SceneView>): SceneView =>
    ({ node_id: "n", level: "street", observer: null, map_crop: null, focus_id: "geo_kettle", ...over }) as SceneView;

  it("seeds a map page into the city map", () => {
    expect(extractionSeedTarget(null, "map")).toEqual({ frame: "map" });
    expect(extractionSeedTarget(view({ level: "map", focus_id: null }), "map")).toEqual({ frame: "map" });
  });

  it("seeds nothing from a closer page that does not say which part of the city it shows", () => {
    expect(extractionSeedTarget(view({ level: "map", closeup: true }), "map")).toBeNull();
    const map_crop = { x: 30, y: 20, w: 30, h: 18 };
    expect(extractionSeedTarget(view({ level: "map", closeup: true, map_crop }), "map")).toEqual({ frame: "map" });
  });

  it("seeds an entered interior into the place's child frame", () => {
    expect(extractionSeedTarget(view({ place_form: "interior" }), "map")).toEqual({ frame: "child", parentId: "geo_kettle" });
  });

  it("seeds nothing from an exterior street arrival, even when the camera estimate says map", () => {
    expect(extractionSeedTarget(view({}), "map")).toBeNull();
    expect(extractionSeedTarget(view({ level: "building" }), "street")).toBeNull();
  });

  it("seeds nothing when an unviewed page reads as a perspective scene", () => {
    expect(extractionSeedTarget(null, "street")).toBeNull();
  });
});

// Deleting a place removed its geometry for good, while the codex's Undo only
// cleared the tombstone -- so an undone delete came back in the list with no
// footprint: gone from the overlay and the bounds, and walked straight through
// by a route. Its interior, lifted into the root frame by the removal, stayed
// there. What a removal touches is now kept so an undo can put it all back.
describe("undoing a removal", () => {
  const geo = (id: string, parent: string | null, x: number, y: number, extra: Partial<WorldEntityGeo> = {}): WorldEntityGeo =>
    ({ id, entity_id: id.replace(/^geo_/, ""), parent_id: parent, kind: "place", label: id, pos: { x, y },
       height: 6, footprint: { w: 8, d: 6 }, visual: "", state: {}, confidence: 1, source: "extracted",
       updated_at: "2026-09-01T00:00:00Z", ...extra }) as WorldEntityGeo;
  // an inn in the city, with two rooms nested in its own local frame
  const world = [
    geo("geo_inn", null, 30, 20, { scale: 0.5 }),
    geo("geo_bar", "geo_inn", 4, 2, { footprint: { w: 3, d: 2 } }),
    geo("geo_kitchen", "geo_inn", -4, 2, { footprint: { w: 2, d: 2 } }),
    geo("geo_well", null, 60, 40),
  ];

  it("keeps the removed place and every child the removal lifts out", () => {
    const touched = geosTouchedByRemoval(world, ["geo_inn"]).map((e) => e.id).sort();
    expect(touched).toEqual(["geo_bar", "geo_inn", "geo_kitchen"]);
  });

  it("puts back exactly what was there: the place, and its interior nested again", () => {
    const touched = geosTouchedByRemoval(world, ["geo_inn"]);
    const removed = removeAndReroot(world, ["geo_inn"]);
    // the removal really does lift the rooms out and drop the inn
    expect(removed.find((e) => e.id === "geo_inn")).toBeUndefined();
    expect(removed.find((e) => e.id === "geo_bar")!.parent_id).toBeNull();

    const restored = applyGeoUpsert(removed, touched, "2026-09-23T00:00:00Z");
    const byId = new Map(restored.map((e) => [e.id, e]));
    for (const before of world) {
      const after = byId.get(before.id)!;
      expect(after, before.id).toBeDefined();
      expect(after.parent_id, before.id).toBe(before.parent_id);
      expect(after.pos, before.id).toEqual(before.pos);
      expect(after.footprint, before.id).toEqual(before.footprint);
      expect(after.scale, before.id).toBe(before.scale);
    }
    expect(restored).toHaveLength(world.length);
  });

  it("touches nothing when the place is not there", () => {
    expect(geosTouchedByRemoval(world, ["geo_missing"])).toEqual([]);
  });
});

// A redrawn map seeds its places into a frame of its own and nothing folds
// the two together, so a live world held The Copper Kettle twice -- 14x11 in
// the quarter's frame and 10x12 in the scene's -- and the geometry a viewer
// saw never moved to match the picture under it.
describe("registerFrames", () => {
  const g = (id: string, parent: string | null, label: string, x: number, y: number, w = 10): WorldEntityGeo =>
    ({ id, entity_id: id, parent_id: parent, kind: "place", label, pos: { x, y },
       footprint: { w, d: w }, height: 6, visual: "", state: {}, confidence: 1,
       source: "extracted", updated_at: "" }) as unknown as WorldEntityGeo;
  // the same four places, the second frame drawn at half scale and shifted
  const world = [
    g("a1", "old", "The Copper Kettle", 20, 20),
    g("a2", "old", "Bellfounder Hall", 40, 20),
    g("a3", "old", "Ropewalk Store", 20, 40),
    g("a4", "old", "Lantern Watch", 40, 40),
    g("b1", "new", "The Copper Kettle", 10, 10, 5),
    g("b2", "new", "Bellfounder Hall", 20, 10, 5),
    g("b3", "new", "Ropewalk Store", 10, 20, 5),
    g("b4", "new", "Lantern Watch", 20, 20, 5),
  ];

  it("moves the older frame onto the newer image", () => {
    const r = registerFrames(world, "old", "new", "2026-09-20T00:00:00Z", { gate: true });
    expect(r).not.toBeNull();
    expect(r!.fit.scale).toBeCloseTo(0.5, 2);
    expect(r!.updated).toHaveLength(4);
    const kettle = r!.updated.find((e) => e.label === "The Copper Kettle")!;
    expect(kettle.pos.x).toBeCloseTo(10, 1);
    expect(kettle.pos.y).toBeCloseTo(10, 1);
    // footprint and height ride the same scale, or the place changes size
    expect(kettle.footprint.w).toBeCloseTo(5, 2);
    expect(kettle.height).toBeCloseTo(3, 2);
  });

  it("does nothing when the frames already agree", () => {
    const same = world.filter((e) => e.parent_id === "old")
      .map((e) => ({ ...e, id: `c${e.id}`, parent_id: "new" }));
    expect(registerFrames([...world.filter((e) => e.parent_id === "old"), ...same],
      "old", "new", "2026-09-20T00:00:00Z", { gate: true })).toBeNull();
  });

  it("refuses a frame it cannot match, and itself", () => {
    expect(registerFrames(world, "old", "missing", "x", { gate: true })).toBeNull();
    expect(registerFrames(world, "old", "old", "x", { gate: true })).toBeNull();
  });
});

describe("merged and guessed geometry", () => {
  const geo = (entity_id: string) => ({
    id: `geo_${entity_id}`, entity_id, kind: "place" as const, label: "Tower", pos: { x: 1, y: 1 }, height: 22,
    footprint: { w: 10, d: 10 }, visual: "", state: {}, confidence: 1, source: "derived" as const, updated_at: "t",
  });

  it("moves the geometry of a merged record to the survivor and keeps its id", () => {
    expect(repointGeos([geo("new")], [{ from: "new", into: "old" }])).toEqual([{ ...geo("new"), entity_id: "old" }]);
  });

  it("does not send a guessed height as a fact", () => {
    expect(sizeHint(geo("a"))).toEqual({ footprint: { w: 10, d: 10 }, height: 22 });
    expect(sizeHint({ ...geo("a"), height_guessed: true })).toEqual({ footprint: { w: 10, d: 10 } });
  });
});
