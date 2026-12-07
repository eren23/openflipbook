export type StreetDirection = "forward" | "left" | "right";

export interface StreetSegment {
  id: string;
  request_id?: string;
  request_ids?: string[];
  parent_id: string | null;
  direction: StreetDirection;
  status: string;
  video_url?: string | null;
  video_sha256?: string | null;
  source_sha256?: string | null;
  end_frame_url?: string | null;
  end_frame_sha256?: string | null;
  provider_request_id?: string | null;
  error?: string | null;
  reservation: number;
}

export interface StreetLibrary {
  segments: StreetSegment[];
  quote_ceiling_usd: number;
  duration_seconds: number;
}

export interface PendingStreetRequest {
  request_id: string;
  direction: StreetDirection;
  parent_id: string | null;
}

export interface EntryCrossing {
  id: string;
  position: "start" | "end";
  preserveHold: boolean;
}

export type WalkKeyAction =
  | { kind: "ignore"; preventDefault: boolean }
  | { kind: "pause"; preventDefault: true }
  | { kind: "release"; key: string; preventDefault: false }
  | {
      kind: "hold";
      key: string;
      direction: "forward" | "back";
      preventDefault: true;
    };

const MOTION_KEYS = new Set(["w", "arrowup", "s", "arrowdown"]);
const BACK_KEYS = new Set(["s", "arrowdown"]);
const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const DIRECTIONS = new Set(["forward", "left", "right"]);

export function pendingKey(nodeId: string): string {
  return `openflipbook.street-walk.pending.${nodeId}`;
}

export function matchesSegment(segment: StreetSegment, id: string): boolean {
  return (
    segment.id === id ||
    segment.request_id === id ||
    Boolean(segment.request_ids?.includes(id))
  );
}

export function isUnresolvedSegment(segment: StreetSegment): boolean {
  return !["ready", "failed"].includes(segment.status);
}

export function isRecoverableSegment(segment: StreetSegment | null): boolean {
  if (!segment) return false;
  if (segment.status === "storage_failed") return true;
  return segment.status === "submission_unknown" && !!segment.provider_request_id;
}

export function hasTerminalMatch(
  segments: StreetSegment[],
  activeWriteId: string | null
): boolean {
  if (!activeWriteId) return false;
  return segments.some(
    (segment) =>
      matchesSegment(segment, activeWriteId) && !isUnresolvedSegment(segment)
  );
}

export function readStoredPending(nodeId: string): PendingStreetRequest | null {
  const raw = window.sessionStorage.getItem(pendingKey(nodeId)) ?? "null";
  const stored = JSON.parse(raw) as PendingStreetRequest | null;
  if (!stored) return null;
  const validId = /^[0-9a-f-]{36}$/i.test(stored.request_id);
  const validDirection = DIRECTIONS.has(stored.direction);
  const validParent =
    stored.parent_id === null || typeof stored.parent_id === "string";
  if (!validId || !validDirection || !validParent) {
    throw new Error("Invalid receipt");
  }
  return stored;
}

export async function fetchStreetLibrary(
  base: string,
  signal: AbortSignal
): Promise<StreetLibrary> {
  const response = await fetch(base, { signal, cache: "no-store" });
  const body = (await response.json()) as StreetLibrary & { error?: string };
  if (!response.ok || !Array.isArray(body.segments)) {
    throw new Error(body.error || "Saved street steps could not load.");
  }
  return body;
}

export async function postStreetStep(
  path: string,
  request: PendingStreetRequest,
  signal: AbortSignal
): Promise<StreetSegment> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  const body = (await response.json()) as {
    segment?: StreetSegment;
    error?: string;
  };
  if (!response.ok || !body.segment || !matchesSegment(body.segment, request.request_id)) {
    throw new Error(
      body.error ||
        "The step acknowledgement is unresolved. Check saved steps; no new request will be sent."
    );
  }
  return body.segment;
}

export async function postStreetEndpointFrame(
  base: string,
  segmentId: string,
  payload: {
    image_data_url: string;
    time_seconds: number;
    duration_seconds: number;
    video_sha256: string;
  }
): Promise<{ end_frame_url: string; sha256: string }> {
  const response = await fetch(
    `${base}/${encodeURIComponent(segmentId)}/frame`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  const body = (await response.json()) as {
    end_frame_url?: string;
    sha256?: string;
    error?: string;
  };
  if (!response.ok || !body.end_frame_url || !body.sha256) {
    throw new Error(
      body.error ||
        "The endpoint was not saved. Check saved steps before continuing."
    );
  }
  return { end_frame_url: body.end_frame_url, sha256: body.sha256 };
}

export function findSavedChildSegment(
  library: StreetLibrary | null,
  parent: StreetSegment | null,
  direction: StreetDirection
): StreetSegment | null {
  if (!parent?.end_frame_url || !library) return null;
  return (
    library.segments.find((candidate) => {
      const sameLink =
        candidate.id !== parent.id &&
        candidate.parent_id === parent.id &&
        candidate.direction === direction;
      const playable = candidate.status === "ready" && Boolean(candidate.video_url);
      const hashMatches =
        !parent.end_frame_sha256 ||
        candidate.source_sha256 === parent.end_frame_sha256;
      return sameLink && playable && hashMatches;
    }) ?? null
  );
}

export function findSavedParentSegment(
  library: StreetLibrary | null,
  selected: StreetSegment | null
): StreetSegment | null {
  if (!library || !selected?.parent_id) return null;
  return (
    library.segments.find((candidate) => {
      const isParent = candidate.id === selected.parent_id;
      const playable =
        candidate.status === "ready" &&
        Boolean(candidate.video_url) &&
        Boolean(candidate.end_frame_url);
      const hashMatches =
        !candidate.end_frame_sha256 ||
        candidate.end_frame_sha256 === selected.source_sha256;
      return isParent && playable && hashMatches;
    }) ?? null
  );
}

function isStepGenerationBlocked(params: {
  disabled: boolean;
  receiptBlocked: boolean;
  writing: boolean;
  pending: PendingStreetRequest | null;
  hasUnresolved: boolean;
  savingFrame: boolean;
  moving: "forward" | "back" | null;
}): boolean {
  return (
    params.disabled ||
    params.receiptBlocked ||
    params.writing ||
    Boolean(params.pending) ||
    params.hasUnresolved ||
    params.savingFrame ||
    Boolean(params.moving)
  );
}

function isQuoteReady(library: StreetLibrary | null): boolean {
  return library?.quote_ceiling_usd === 0.4 && library.duration_seconds === 5;
}

function isAtSavedEndpoint(
  selected: StreetSegment | null,
  ready: boolean,
  atEnd: boolean
): boolean {
  return ready && atEnd && Boolean(selected?.end_frame_url);
}

export function resolveWalkPermissions(params: {
  disabled: boolean;
  receiptBlocked: boolean;
  writing: boolean;
  pending: PendingStreetRequest | null;
  hasUnresolved: boolean;
  savingFrame: boolean;
  library: StreetLibrary | null;
  selected: StreetSegment | null;
  ready: boolean;
  atEnd: boolean;
  moving: "forward" | "back" | null;
}): { mayStep: boolean; mayEnterSaved: boolean } {
  const { disabled, savingFrame, library, selected, ready, atEnd, moving } =
    params;
  const atSavedEndpoint = isAtSavedEndpoint(selected, ready, atEnd);
  const mayEnterSaved = !disabled && !savingFrame && !moving && atSavedEndpoint;
  const slotReady = selected ? atSavedEndpoint : library?.segments.length === 0;
  const mayStep =
    !isStepGenerationBlocked(params) && isQuoteReady(library) && slotReady;
  return { mayStep, mayEnterSaved };
}

function formatEndpointStatus(selected: StreetSegment | null): string {
  return selected?.end_frame_url
    ? "At the saved endpoint. Choose your next step."
    : "Endpoint needs to be saved before continuing.";
}

export function formatStreetWalkStatus(params: {
  pending: PendingStreetRequest | null;
  selected: StreetSegment | null;
  savingFrame: boolean;
  moving: "forward" | "back" | null;
  atEnd: boolean;
  ready: boolean;
}): string {
  const { pending, selected, savingFrame, moving, atEnd, ready } = params;
  if (pending) {
    return "Preparing your step. The request is retained; checking saved progress.";
  }
  if (selected && isUnresolvedSegment(selected)) {
    return `Step ${selected.status.replaceAll("_", " ")}. Check saved progress; no new step will be submitted.`;
  }
  if (savingFrame) return "Saving the last decoded frame…";
  if (moving === "back") return "Moving back through the saved step";
  if (moving) return "Walking forward";
  if (atEnd) return formatEndpointStatus(selected);
  return ready
    ? "Paused. Hold Forward to walk through this step."
    : "Ready to take your first step.";
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return element.isContentEditable || EDITABLE_TAGS.has(element.tagName);
}

function isWalkKeyBlocked(event: KeyboardEvent): boolean {
  return (
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    isEditableKeyboardTarget(event.target)
  );
}

export function resolveWalkKeyAction(event: KeyboardEvent): WalkKeyAction {
  const value = event.key.toLowerCase();
  // Release still applies if focus/modifiers changed while a key was held.
  if (event.type === "keyup" && MOTION_KEYS.has(value)) {
    return { kind: "release", key: value, preventDefault: false };
  }
  if (isWalkKeyBlocked(event)) return { kind: "ignore", preventDefault: false };
  if (value === " ") return { kind: "pause", preventDefault: true };
  if (!MOTION_KEYS.has(value)) return { kind: "ignore", preventDefault: false };
  if (event.repeat) return { kind: "ignore", preventDefault: true };
  return {
    kind: "hold",
    key: value,
    direction: BACK_KEYS.has(value) ? "back" : "forward",
    preventDefault: true,
  };
}

function isRecoverDisabled(params: {
  disabled: boolean;
  writing: boolean;
  pending: PendingStreetRequest | null;
  receiptBlocked: boolean;
}): boolean {
  return (
    params.disabled ||
    params.writing ||
    Boolean(params.pending) ||
    params.receiptBlocked
  );
}

export function deriveStreetWalkView(params: {
  library: StreetLibrary | null;
  selectedId: string | null;
  error: string | null;
  disabled: boolean;
  writing: boolean;
  pending: PendingStreetRequest | null;
  receiptBlocked: boolean;
}) {
  const segments = params.library?.segments ?? [];
  const selected =
    segments.find((segment) => segment.id === params.selectedId) ?? null;
  const hasUnresolved = segments.some(isUnresolvedSegment);
  const ready = selected?.status === "ready" && Boolean(selected.video_url);
  const displayError = params.error ?? selected?.error ?? null;
  return {
    selected,
    hasUnresolved,
    ready,
    displayError,
    recoverDisabled: isRecoverDisabled(params),
  };
}

export function canStartEndpointSave(
  segment: StreetSegment,
  frameBusy: boolean
): boolean {
  return !segment.end_frame_url && !frameBusy && Boolean(segment.video_sha256);
}

export function applyLoadedMetadataPosition(
  video: HTMLVideoElement,
  selected: StreetSegment,
  crossing: EntryCrossing | null
): { atEnd: boolean | null; resumeMotion: boolean } {
  video.pause();
  const hasDuration = Number.isFinite(video.duration);
  if (crossing) {
    video.currentTime =
      crossing.position === "end" && hasDuration
        ? Math.max(0, video.duration - 1 / 30)
        : 0;
    return {
      atEnd: crossing.position === "end" && Boolean(selected.end_frame_url),
      resumeMotion: crossing.preserveHold,
    };
  }
  if (selected.end_frame_url && hasDuration) {
    video.currentTime = Math.max(0, video.duration - 1 / 30);
    return { atEnd: true, resumeMotion: false };
  }
  return { atEnd: null, resumeMotion: false };
}

export function resolvePosterUrl(
  library: StreetLibrary | null,
  selected: StreetSegment | null,
  fallbackUrl: string
): string {
  if (!library || !selected?.parent_id) return fallbackUrl;
  const parent = library.segments.find((item) => item.id === selected.parent_id);
  return parent?.end_frame_url ?? fallbackUrl;
}

export function isVideoAtEnd(video: HTMLVideoElement): boolean {
  return (
    video.ended ||
    (Number.isFinite(video.duration) && video.currentTime >= video.duration)
  );
}

export function upsertSegment(
  previous: StreetLibrary | null,
  segment: StreetSegment
): StreetLibrary | null {
  if (!previous) return previous;
  return {
    ...previous,
    segments: [
      ...previous.segments.filter((item) => item.id !== segment.id),
      segment,
    ],
  };
}

export function attachEndpointToSegment(
  previous: StreetLibrary | null,
  segmentId: string,
  endFrameUrl: string,
  endFrameSha256: string
): StreetLibrary | null {
  if (!previous) return previous;
  return {
    ...previous,
    segments: previous.segments.map((item) =>
      item.id === segmentId
        ? {
            ...item,
            end_frame_url: endFrameUrl,
            end_frame_sha256: endFrameSha256,
          }
        : item
    ),
  };
}

export function formatError(failure: unknown, fallback: string): string {
  return failure instanceof Error ? failure.message : fallback;
}
