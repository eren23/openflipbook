import { expect, it } from "vitest";
import { DRUM_CAMERA, environmentCamera } from "./drum-environment";

it("uses a repeatable 16:9 camera at its authored position", () => {
  const camera = environmentCamera();
  expect(camera.aspect).toBe(16 / 9);
  expect(camera.position.toArray()).toEqual(DRUM_CAMERA.position);
});
