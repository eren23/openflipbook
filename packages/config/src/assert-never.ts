export function assertNever(value: never, context = "Unexpected value"): never {
  throw new Error(`${context}: ${JSON.stringify(value)}`);
}

// Strict discriminated union for /play clip playback (replaces tangled
// streamStatus + fallbackVideoUrl + showVideo booleans).
export type ClipPlaybackState =
  | { status: "off"; cachedUrl: string | null }
  | { status: "loading"; cachedUrl: string | null }
  | { status: "playing"; url: string }
  | { status: "error"; cachedUrl: string | null; message?: string };

// Strict discriminated union for /play interactive canvas modes.
export type PlayInteractionState =
  | { kind: "idle" }
  | { kind: "generating"; stage: string }
  | { kind: "region_edit" }
  | { kind: "route_draw" }
  | { kind: "walking" }
  | { kind: "life_pick" };
