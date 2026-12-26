import * as THREE from "three";
import type { UnifiedLandmark } from "../unified-world";

export type TimePreset = "morning" | "golden" | "twilight" | "night";

export interface LightPresetValues {
  sunDir: [number, number, number];
  sunColor: [number, number, number];
  ambColor: [number, number, number];
  fogColor: [number, number, number];
  skyHex: string;
}

export const TIME_PRESETS: Record<TimePreset, LightPresetValues> = {
  morning: {
    sunDir: [0.55, 0.58, 0.6],
    sunColor: [1.15, 1.05, 0.92],
    ambColor: [0.52, 0.6, 0.72],
    fogColor: [0.76, 0.82, 0.88],
    skyHex: "#9fc3de",
  },
  golden: {
    sunDir: [-0.62, 0.34, 0.71],
    sunColor: [1.32, 0.86, 0.52],
    ambColor: [0.46, 0.48, 0.6],
    fogColor: [0.78, 0.68, 0.58],
    skyHex: "#d69f74",
  },
  twilight: {
    sunDir: [-0.74, 0.16, 0.65],
    sunColor: [1.02, 0.54, 0.42],
    ambColor: [0.32, 0.35, 0.52],
    fogColor: [0.44, 0.38, 0.52],
    skyHex: "#4d4366",
  },
  night: {
    sunDir: [0.3, 0.6, -0.74],
    sunColor: [0.24, 0.32, 0.52],
    ambColor: [0.16, 0.2, 0.32],
    fogColor: [0.1, 0.13, 0.22],
    skyHex: "#151c30",
  },
};

export interface WalkPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  aerial: boolean;
}

export interface WalkCollider {
  x: number;
  z: number;
  yaw?: number;
  hw: number;
  hd: number;
}

function readMoveAxes(keys: ReadonlySet<string>): { fwd: number; strafe: number } {
  const fwd = Number(keys.has("KeyW") || keys.has("ArrowUp")) - Number(keys.has("KeyS") || keys.has("ArrowDown"));
  const strafe = Number(keys.has("KeyD") || keys.has("ArrowRight")) - Number(keys.has("KeyA") || keys.has("ArrowLeft"));
  return { fwd, strafe };
}

function resolveGroundCollisions(
  x: number,
  z: number,
  colliders: readonly WalkCollider[],
): { x: number; z: number } {
  let nx = x;
  let nz = z;
  for (const c of colliders) {
    const cos = Math.cos(c.yaw ?? 0), sin = Math.sin(c.yaw ?? 0);
    const xLocal = (nx-c.x)*cos - (nz-c.z)*sin;
    const zLocal = (nx-c.x)*sin + (nz-c.z)*cos;
    const px = c.hw - Math.abs(xLocal);
    const pz = c.hd - Math.abs(zLocal);
    if (px <= 0 || pz <= 0) continue;
    const dx = px < pz ? Math.sign(xLocal || 1) * px : 0;
    const dz = px < pz ? 0 : Math.sign(zLocal || 1) * pz;
    nx += dx*cos + dz*sin;
    nz += dz*cos - dx*sin;
  }
  return { x: nx, z: nz };
}

export function stepWalkPose(
  pose: WalkPose,
  keys: ReadonlySet<string>,
  dt: number,
  colliders: readonly WalkCollider[],
): WalkPose {
  const { fwd, strafe } = readMoveAxes(keys);
  const mag = Math.hypot(fwd, strafe);
  if (mag === 0) return pose;
  const speed = pose.aerial ? 58 : 11;
  const step = (speed * Math.min(dt, 0.1)) / mag;
  const sin = Math.sin(pose.yaw);
  const cos = Math.cos(pose.yaw);
  const nextX = pose.x + (-sin * fwd + cos * strafe) * step;
  const nextZ = pose.z + (-cos * fwd - sin * strafe) * step;
  if (pose.aerial) return { ...pose, x: nextX, z: nextZ };
  const resolved = resolveGroundCollisions(nextX, nextZ, colliders);
  return { ...pose, x: resolved.x, z: resolved.z };
}

export function toggleAerialPose(pose: WalkPose, wallRadiusM: number): WalkPose {
  if (pose.aerial) {
    return { ...pose, y: 1.7, pitch: 0.04, aerial: false };
  }
  return {
    ...pose,
    y: Math.max(85, wallRadiusM * 0.72),
    pitch: -0.95,
    aerial: true,
  };
}

export function poseForLandmark(lm: UnifiedLandmark): WalkPose {
  return {
    x: lm.arrival.x,
    y: lm.arrival.y,
    z: lm.arrival.z,
    yaw: lm.arrival.yaw,
    pitch: lm.scene ? 0 : Math.min(0.27, lm.height / 95),
    aerial: false,
  };
}

export function applyCameraPose(camera: THREE.PerspectiveCamera, pose: WalkPose): void {
  camera.position.set(pose.x, pose.y, pose.z);
  camera.rotation.set(pose.pitch, pose.yaw, 0, "YXZ");
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

export function applyLightPreset(
  material: THREE.ShaderMaterial,
  scene: THREE.Scene,
  preset: TimePreset,
  rain: boolean,
): void {
  const p = TIME_PRESETS[preset];
  (material.uniforms.uSunDir!.value as THREE.Vector3).set(...p.sunDir).normalize();
  (material.uniforms.uSunColor!.value as THREE.Vector3).set(...p.sunColor);
  (material.uniforms.uAmbColor!.value as THREE.Vector3).set(...p.ambColor);
  (material.uniforms.uFogColor!.value as THREE.Vector3).set(...p.fogColor);
  material.uniforms.uRain!.value = rain ? 1 : 0;
  scene.background = new THREE.Color(p.skyHex);
}
