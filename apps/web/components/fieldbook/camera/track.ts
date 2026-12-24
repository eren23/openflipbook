import { mapSize, validBuildings, type Building } from "./plan";

export type SceneKind = "garden" | "depth" | "layout" | "panorama";
export type Pose = { x: number; z: number; height: number; yaw: number; tilt: number; fov: number };
export type Station = { name: string; pose: Pose };
export type Frame = { at: number; pose: Pose };
export type Take = { name: string; frames: Frame[] };
export type Edits = { angle: number; citrus: boolean; sunset: boolean };
export type LayoutEdits = { buildings: Building[] };
export type CameraTrack = {
  version: 1;
  cameras: Station[];
  selected: number;
  takes: Take[];
} & ({ scene: "garden" | "depth" | "panorama"; edits: Edits } | { scene: "layout"; edits: LayoutEdits });

export const MAX_CAMERAS = 24;
export const MAX_TAKES = 6;
export const MAX_TIME = 45;
export const DEG = Math.PI / 180;
export const pots = [-1, 1].flatMap(side => [-3.1, 0, 3.1].map(z => ({ x: side * (z ? 3.65 : 4.9), z })));
export const limits = {
  panorama: { x: 0, z: 0, height: [0,0], yaw: 180, tilt: 75, fov: [24,86] },
  layout: { x: 32, z: 32, height: [0.4, 60], yaw: 180, tilt: 90, fov: [25, 95] },
  garden: { x: 10, z: 10, height: [0.55, 3.4], yaw: 180, tilt: 78, fov: [25, 90] },
  depth: { x: 0.075, z: 0.12, height: [-0.07, 0.07], yaw: 10, tilt: 9, fov: [32, 50] },
} as const;

export function layoutViews(): Station[] {
  return [
    { name:"Aerial", pose:{ x:0, z:24, height:38, yaw:0, tilt:-63, fov:64 } },
    { name:"Eye level", pose:{ x:0, z:5, height:1.6, yaw:0, tilt:-8, fov:64 } },
  ];
}

export function eyeLevel(pose: Pose, aspect: number) {
  const { width, depth } = mapSize(aspect);
  const inside = Math.abs(pose.x) < width / 2 && Math.abs(pose.z) < depth / 2;
  const point = inside ? { x:pose.x, z:pose.z } : { x:0, z:depth * 0.35 };
  return { ...layoutViews()[1]!.pose, ...point, yaw:pose.yaw };
}

export function initialTrack(scene: SceneKind): CameraTrack {
  if (scene === "layout") return { version:1, scene, cameras:layoutViews(), selected:0, takes:[], edits:{ buildings:[] } };
  if (scene === "panorama") return panoramaTrack();
  const home = { x: 0, z: 0, height: 0, yaw: 0, tilt: 0, fov: 50 };
  const cameras = scene === "garden" ? [
    { name: "Glasshouse", pose: { x: -0.5, z: 4.7, height: 1.65, yaw: 6, tilt: 7, fov: 60 } },
    { name: "Planets", pose: { x: 1.45, z: 2.45, height: 1.95, yaw: -30, tilt: -5, fov: 43 } },
    { name: "West window", pose: { x: 3.65, z: 0.85, height: 1.55, yaw: -77, tilt: 5, fov: 57 } },
  ] : [
    { name: "Original", pose: home },
    { name: "Drift", pose: { ...home, x: -0.06, z: -0.045, yaw: 1.6, fov: 42 } },
    { name: "Detail", pose: { ...home, x: 0.048, z: -0.1, height: 0.036, yaw: -1.5, fov: 36 } },
  ];
  return { version: 1, scene, cameras, selected: 0, takes: [], edits: { angle: 0, citrus: true, sunset: false } };
}

export function panoramaTrack(names = ["Forward", "Right", "Behind", "Left"]): CameraTrack {
  const cameras = [0, 90, 179, -90].map((yaw, i) => ({
    name: names[i]!,
    pose: { x: 0, z: 0, height: 0, yaw, tilt: 0, fov: 66 },
  }));
  return {
    version: 1,
    scene: "panorama",
    cameras,
    selected: 0,
    takes: [],
    edits: { angle: 0, citrus: false, sunset: false },
  };
}

export function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

export function turn(yaw: number) {
  return ((yaw + 180) % 360 + 360) % 360 - 180;
}

export function canStand(x: number, z: number, citrus: boolean) {
  const r = Math.hypot(x, z);
  if (r < 1.24 || r > 10) return false;
  if (Math.abs(r - 6) < 0.3 && Math.abs(x) > 1.32) return false;
  return !citrus || pots.every(p => Math.hypot(x - p.x, z - p.z) > 0.72);
}

export function constrain(scene: SceneKind, pose: Pose, update: Partial<Pose>, citrus: boolean): Pose {
  const next = { ...pose, ...update };
  const bounds = limits[scene];
  if (scene === "garden" && !canStand(next.x, next.z, citrus)) {
    next.x = pose.x;
    next.z = pose.z;
  }
  return {
    x: clamp(next.x, -bounds.x, bounds.x), z: clamp(next.z, -bounds.z, bounds.z),
    height: clamp(next.height, bounds.height[0], bounds.height[1]), fov: clamp(next.fov, bounds.fov[0], bounds.fov[1]),
    yaw: scene === "depth" ? clamp(next.yaw, -bounds.yaw, bounds.yaw) : turn(next.yaw),
    tilt: clamp(next.tilt, -bounds.tilt, bounds.tilt),
  };
}

export function step(pose: Pose, sideways: number, forward: number) {
  const angle = pose.yaw * DEG;
  return {
    x: pose.x + Math.cos(angle) * sideways + Math.sin(angle) * forward,
    z: pose.z + Math.sin(angle) * sideways - Math.cos(angle) * forward,
  };
}

export function connect(cameras: Station[]): Frame[] {
  return cameras.map(({ pose }, index) => ({ pose, at: 3 * index }));
}

export function sample(frames: Frame[], at: number): Pose {
  const first = frames[0]!;
  if (at <= 0) return first.pose;
  const index = frames.findIndex(frame => frame.at >= at);
  if (index < 0) return frames.at(-1)!.pose;
  const a = frames[index - 1]!, b = frames[index]!;
  const t = (at - a.at) / (b.at - a.at);
  const lerp = (key: keyof Pose) => a.pose[key] + (b.pose[key] - a.pose[key]) * t;
  return {
    x: lerp("x"), z: lerp("z"), height: lerp("height"), fov: lerp("fov"), tilt: lerp("tilt"),
    yaw: turn(a.pose.yaw + turn(b.pose.yaw - a.pose.yaw) * t),
  };
}

function record(value: unknown, fields: string): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = fields.split(" ");
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function within(n: unknown, min: number, max: number): n is number {
  return typeof n === "number" && n >= min && n <= max;
}

function validName(value: unknown) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 40 && !/\p{Cc}/u.test(value);
}

function validPose(p: unknown, scene: SceneKind) {
  if (!record(p, "x z height yaw tilt fov")) return false;
  const b = limits[scene];
  return within(p.x, -b.x, b.x) && within(p.z, -b.z, b.z) && within(p.height, b.height[0], b.height[1])
    && within(p.yaw, -b.yaw, b.yaw) && within(p.tilt, -b.tilt, b.tilt) && within(p.fov, b.fov[0], b.fov[1]);
}

function validTake(take: unknown, scene: SceneKind) {
  if (!record(take, "name frames") || !validName(take.name)) return false;
  const frames = take.frames;
  if (!Array.isArray(frames) || frames.length < 2 || frames.length > 750) return false;
  let previous = -1;
  return frames.every((frame: unknown, i: number) => {
    if (!record(frame, "at pose") || !validPose(frame.pose, scene)) return false;
    if (!within(frame.at, 0, MAX_TIME) || frame.at <= previous || (!i && frame.at !== 0)) return false;
    previous = frame.at;
    return true;
  });
}

function validEdits(edits: unknown, scene: SceneKind) {
  if (scene === "layout") return record(edits, "buildings") && validBuildings(edits.buildings);
  return record(edits, "angle citrus sunset") && within(edits.angle, 0, 360)
    && typeof edits.citrus === "boolean" && typeof edits.sunset === "boolean";
}

function validStations(cameras: unknown, selected: unknown, scene: SceneKind) {
  if (!Array.isArray(cameras) || cameras.length > MAX_CAMERAS) return false;
  if (!Number.isInteger(selected) || !within(selected, 0, cameras.length - 1)) return false;
  return cameras.every((c: unknown) => record(c, "name pose") && validName(c.name) && validPose(c.pose, scene));
}

export function validPositions(track: CameraTrack, citrus?: boolean) {
  if (track.scene !== "garden") return true;
  const trees = citrus ?? track.edits.citrus;
  const valid = ({ pose }: Station | Frame) => canStand(pose.x,pose.z,trees);
  return track.cameras.every(valid) && track.takes.every(take => take.frames.every(valid));
}

export function parseCameraTrack(value: unknown, scene: SceneKind): CameraTrack | null {
  if (!record(value, "version scene cameras selected takes edits")) return null;
  if (value.version !== 1 || value.scene !== scene || !validEdits(value.edits,scene)) return null;
  if (!validStations(value.cameras, value.selected, scene)) return null;
  if (!Array.isArray(value.takes) || value.takes.length > MAX_TAKES) return null;
  if (!value.takes.every((take: unknown) => validTake(take, scene))) return null;
  const track = value as CameraTrack;
  if (!validPositions(track)) return null;
  return track;
}
