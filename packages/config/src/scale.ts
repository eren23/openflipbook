export type AspectRatio = "16:9" | "9:16" | "1:1" | "4:3" | "3:4";

export type ScaleKind = "component" | "peer" | "container";

export const SCALE_LADDER = [
  "universe", "galaxy", "star_system", "planet",
  "world", "region", "city", "district", "place", "room", "object",
] as const;
export type ScaleTier = (typeof SCALE_LADDER)[number];

export const SCALE_TIER_METERS: Record<ScaleTier, number> = {
  universe: 8.8e26, galaxy: 9.5e20, star_system: 1.5e13, planet: 1.3e7,
  world: 1.3e7, region: 3e5, city: 1.5e4, district: 1.5e3,
  place: 1.2e2, room: 1.0e1, object: 1.0e0,
};

export function tierIndex(t: ScaleTier): number {
  return SCALE_LADDER.indexOf(t);
}

export function tierStep(from: ScaleTier, to: ScaleTier): number {
  return tierIndex(to) - tierIndex(from);
}

export function tierMetricMultiplier(from: ScaleTier, to: ScaleTier): number {
  return SCALE_TIER_METERS[to] / SCALE_TIER_METERS[from];
}

export function tierTransitionValid(from: ScaleTier, to: ScaleTier): boolean {
  const step = tierStep(from, to);
  if (step === 0) return true;
  const m = tierMetricMultiplier(from, to);
  return step > 0 ? m <= 1 : m >= 1;
}

export function finerTier(t: ScaleTier): ScaleTier {
  const i = tierIndex(t);
  return SCALE_LADDER[Math.min(i + 1, SCALE_LADDER.length - 1)] ?? t;
}

export type NodeRelation = "descend" | "expand" | "ascend" | "edit";

export type ImageTier = "fast" | "balanced" | "pro";

export type VideoTier = "fast" | "balanced" | "pro";

export type Autonomy = "auto" | "semi";

export type RenderMode =
  | "place_scene"
  | "place_submap"
  | "place_closeup"
  | "explainer";

export type EnterAs = "scene" | "submap" | "explainer";
