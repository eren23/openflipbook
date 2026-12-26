import { expect, it } from "vitest";
import { cityLife } from "./life";
import { gardenScene } from "../place-scene";
import { buildDemoCityInput, compileUnifiedWorld } from "../unified-world";
import { createPaintUniforms } from "./coat-shader";
import { buildUnifiedCityScene } from "./city-scene-builder";
import { poseForLandmark } from "./walk-controller";

it("keeps local metre positions, authored walls and the entrance across scene revisions", () => {
  const input = buildDemoCityInput();
  const geo = input.geoEntities[0]!;
  const definition = gardenScene();
  const scene = { id: "s", session_id: input.sessionId, source_node_id: null, source_image_key: null,
    updated_at: "t", place_id: geo.id, revision: 4, definition };
  const spec = compileUnifiedWorld({ ...input, geoEntities: [geo], placeScenes: [scene] });
  const lm = spec.landmarks[0]!;
  expect(lm.name).toBe(definition.label);
  expect(lm.scene?.revision).toBe(4);
  expect(lm.width).toBe(definition.width);
  expect(lm.arrival.z).toBeCloseTo(lm.z - definition.depth/2 + definition.entrance.z);
  expect(spec.houses).toHaveLength(0);
  const city = buildUnifiedCityScene(spec, createPaintUniforms());
  expect(city.doors).toHaveLength(0);
  expect(city.colliders.length).toBeGreaterThan(23);
  city.dispose();
});

it("moves walkers independently of the plate scene and follows the observer with rain", () => {
  const spec = compileUnifiedWorld(buildDemoCityInput());
  const life = cityLife(spec);
  const pose = poseForLandmark(spec.landmarks[0]!);
  life.frame(1, pose, false);
  const start = life.root.children[1]!.position.clone();
  expect(life.root.children.at(-1)?.visible).toBe(false);
  life.frame(3, pose, true);
  expect(start.distanceTo(life.root.children[1]!.position)).toBeCloseTo(2.5);
  expect(life.root.children.at(-1)?.visible).toBe(true);
  life.dispose();
});
