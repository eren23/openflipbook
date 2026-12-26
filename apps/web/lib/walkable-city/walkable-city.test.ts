import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildDemoCityInput, compileUnifiedWorld } from "../unified-world";
import {
  base64ToUint16,
  createPaintPlateSystem,
  createPaintUniforms,
  encodeHalfDepth,
  PAINT_PLATE_LIMIT,
  uint16ToBase64,
} from "./coat-shader";
import { buildUnifiedCityScene } from "./city-scene-builder";
import {
  applyCameraPose,
  applyLightPreset,
  poseForLandmark,
  stepWalkPose,
  toggleAerialPose,
} from "./walk-controller";

describe("walkable-city GPU paint plates, scene builder, and controller", () => {
  it("encodes half-float depth and manages nearest GPU paint plates cleanly", () => {
    const floats = new Float32Array([0.05, 10, 20, 1, 0.25, 0, 15, 1]);
    const half = encodeHalfDepth(floats);
    expect(half).toHaveLength(2);
    const roundtrip = base64ToUint16(uint16ToBase64(half));
    expect(Array.from(roundtrip)).toEqual(Array.from(half));

    const uniforms = createPaintUniforms();
    const sys = createPaintPlateSystem(uniforms);
    const w = 4;
    const h = 4;
    const mkPlate = (id: string, x: number, z: number) => ({
      id,
      at: [x, 1.7, z] as [number, number, number],
      focal: 200,
      matrix: new THREE.Matrix4().toArray(),
      width: w,
      height: h,
      rgba: new Uint8Array(w * h * 4).fill(180),
      halfDepth: new Uint16Array(w * h).fill(15360),
    });

    expect(sys.addPlate(mkPlate("p0", 0, 0))).toBe(0);
    expect(sys.addPlate(mkPlate("p1", 10, 0))).toBe(1);
    expect(sys.count).toBe(2);
    expect(() => sys.addPlate({ ...mkPlate("bad", 0, 0), width: 8 })).toThrow(/one resolution/);

    sys.selectNearest(9, 0);
    expect(uniforms.uPlateP.value[0]!.w).toBe(1);
    expect(uniforms.uPlateP.value[1]!.w).toBe(0);
    expect(uniforms.uPlateP.value[2]!.w).toBe(-1);
    expect(uniforms.uPlateP.value).toHaveLength(PAINT_PLATE_LIMIT);

    sys.clear();
    expect(sys.count).toBe(0);
    expect(uniforms.uPlateP.value[0]!.w).toBe(-1);
  });

  it("builds unified 3D city geometry with doors, colliders, lighting, and camera control", () => {
    const spec = compileUnifiedWorld(buildDemoCityInput());
    const uniforms = createPaintUniforms();
    const built = buildUnifiedCityScene(spec, uniforms);
    expect(built.doors.length).toBeGreaterThanOrEqual(3);
    expect(built.colliders.length).toBeGreaterThan(10);

    const scene = new THREE.Scene();
    applyLightPreset(built.solidMaterial, scene, "twilight", true);
    expect(built.solidMaterial.uniforms.uRain!.value).toBe(1);

    const cam = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 1000);
    const start = poseForLandmark(spec.landmarks[0]!);
    applyCameraPose(cam, start);
    expect(cam.position.y).toBeCloseTo(1.7);

    const walked = stepWalkPose(start, new Set(["KeyW"]), 0.05, built.colliders);
    expect(Math.hypot(walked.x - start.x, walked.z - start.z)).toBeGreaterThan(0.1);

    const flying = toggleAerialPose(walked, spec.wallRadiusM);
    expect(flying.aerial).toBe(true);
    expect(flying.y).toBeGreaterThan(80);

    const dropped = toggleAerialPose(flying, spec.wallRadiusM);
    expect(dropped.aerial).toBe(false);
    expect(dropped.y).toBe(1.7);

    built.dispose();
  });
});
