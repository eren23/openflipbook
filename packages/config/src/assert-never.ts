// Strict discriminated union for /play clip playback (replaces tangled
// streamStatus + fallbackVideoUrl + showVideo booleans).
export type ClipPlaybackState =
  | { status: "off"; cachedUrl: string | null }
  | { status: "loading"; cachedUrl: string | null }
  | { status: "playing"; url: string }
  | { status: "error"; cachedUrl: string | null; message?: string };
