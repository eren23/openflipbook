import { describe, expect, it } from "vitest";
import { estimateArchitecturalHeight, estimateGeoFromBBox } from "./world-geometry";
import { orderedRefs } from "./image-condition";
import { buildPersistPayload } from "@/app/play/_lib/generate-stream";

describe("Group B improvements: architectural height, pinned identity refs, and provenance", () => {
  it("estimates distinct architectural heights on top-down maps instead of flat 4", () => {
    const view = {
      node_id: "root",
      level: "map" as const,
      observer: null,
      map_crop: { x: 0, y: 0, w: 100, h: 60 },
      scale_tier: "city" as const,
    };
    const box = { x_pct: 0.4, y_pct: 0.4, w_pct: 0.1, h_pct: 0.1 };
    const tower = estimateGeoFromBBox(box, view, 16 / 9, "top_down", -60, {
      label: "Clock Tower",
      visual: "tall stone spire",
    });
    const garden = estimateGeoFromBBox(box, view, 16 / 9, "top_down", -60, {
      label: "Botanical Garden",
      visual: "terraced green park",
    });
    const dome = estimateGeoFromBBox(box, view, 16 / 9, "top_down", -60, {
      label: "Grand Conservatory",
      visual: "glass dome",
    });
    expect(tower.height).toBeGreaterThan(dome.height);
    expect(dome.height).toBeGreaterThan(garden.height);
    expect(garden.height).toBeLessThan(4);
    expect(estimateArchitecturalHeight({ w: 8, d: 8 })).toBe(4);
  });

  it("includes identity reference role in orderedRefs between parent and anchor", () => {
    const refs = orderedRefs({
      region: "data:image/jpeg;base64,R",
      parent: "data:image/jpeg;base64,P",
      identity: "https://example.com/pinned.png",
      style: "data:image/jpeg;base64,S",
    });
    expect(refs.roles).toEqual(["region", "parent", "identity", "style"]);
    expect(refs.urls[2]).toBe("https://example.com/pinned.png");
  });

  it("carries sent_refs and rejected_attempts into persisted node payloads", () => {
    const payload = buildPersistPayload(
      {
        type: "final",
        image_data_url: "data:image/jpeg;base64,IMG",
        page_title: "Harbor Gate",
        image_model: "mock",
        prompt_author_model: "mock",
        session_id: "s1",
        final_prompt: "prompt",
        sent_refs: [{ role: "region", sha256: "0123456789abcdef", bytes: 420 }],
        rejected_attempts: [
          {
            attempt: 1,
            sha256: "fedcba9876543210",
            same_place: 4.5,
            conformance: 7.0,
            medium: 8.0,
            detail: 7.0,
            interior: null,
            rationale: "features failed: arch",
          },
        ],
      },
      {
        query: "Harbor Gate",
        aspect_ratio: "16:9",
        web_search: false,
        session_id: "s1",
        current_node_id: "root",
        mode: "tap",
      },
      [],
      null,
    );
    expect(payload.sent_refs).toHaveLength(1);
    expect(payload.rejected_attempts).toHaveLength(1);
    expect(payload.rejected_attempts?.[0]?.same_place).toBe(4.5);
  });
});

it("reserves four slots for the region, city, pin and style on later steps", () => {
  const refs = orderedRefs({ region: "r", parent: "p", cityCrop: "c", identity: "i", anchor: "a", style: "s" });
  expect(refs).toEqual({ urls: ["r", "c", "i", "s"], roles: ["region", "city_crop", "identity", "style"] });
});
