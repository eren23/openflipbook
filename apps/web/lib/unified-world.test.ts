import { describe, expect, it } from "vitest";
import {
  buildDemoCityInput,
  classifyArchetype,
  compileUnifiedWorld,
  extractColorsFromVisual,
  eyeLevelCameraForLandmark,
  toWalkableWorldJson,
} from "./unified-world";

describe("unified-world compiler", () => {
  it("classifies landmark archetypes and extracts visual colors", () => {
    expect(classifyArchetype("Grand Conservatory", "blue glass dome")).toBe("dome");
    expect(classifyArchetype("High Watch Spire", "obsidian tower")).toBe("tower");
    expect(classifyArchetype("North Citadel", "stone palace")).toBe("citadel");
    expect(classifyArchetype("River Bridge", "stone arch")).toBe("bridge");
    expect(classifyArchetype("South Gate", "limestone gatehouse")).toBe("gate");
    expect(classifyArchetype("Botanical Garden", "emerald terrace")).toBe("garden");
    expect(classifyArchetype("Saffron Market", "striped awnings")).toBe("market");
    expect(classifyArchetype("Guild Hall", "timber beams")).toBe("hall");

    const domeColors = extractColorsFromVisual("dome", "pale limestone walls with blue glass dome and cyan crystal glow");
    expect(domeColors.walls).toBe("#d8ccb4");
    expect(domeColors.roof).toBe("#356199");
    expect(domeColors.accent).toBe("#38c6d9");
  });

  it("compiles a complete walkable city spec with deterministic houses, streets, and 1.7m arrival poses", () => {
    const specA = compileUnifiedWorld(buildDemoCityInput());
    const specB = compileUnifiedWorld(buildDemoCityInput());
    expect(specA.landmarks).toHaveLength(5);
    expect(specA.streets.length).toBeGreaterThan(4);
    expect(specA.houses.length).toBeGreaterThan(10);
    expect(specA.houses).toEqual(specB.houses);
    expect(specA.start.y).toBe(1.7);

    const arrival = eyeLevelCameraForLandmark(specA.landmarks[0]!);
    expect(arrival.y).toBe(1.7);
    expect(Math.hypot(arrival.x - specA.landmarks[0]!.x, arrival.z - specA.landmarks[0]!.z)).toBeGreaterThanOrEqual(12);
  });

  it("exports walkable world.json compatible with the standalone city engine", () => {
    const spec = compileUnifiedWorld(buildDemoCityInput());
    const json = toWalkableWorldJson(spec) as { name: string; wall: number[][]; places: unknown[] };
    expect(json.name).toBe("Meridian Harbor");
    expect(json.wall).toHaveLength(24);
    expect(json.places).toHaveLength(5);
  });
});
