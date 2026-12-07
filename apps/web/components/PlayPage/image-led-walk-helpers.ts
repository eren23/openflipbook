import type { KeyboardEvent, PointerEvent } from "react";
import type {
  ImageLedPoint,
  ImageLedWalkCreate,
  ImageLedWalkDetail,
  ImageLedWalkQuote,
  ImageLedWalkWire,
} from "@/lib/image-led-walk";

export interface SourceContext {
  node_id: string;
  map_frame: ImageLedWalkCreate["map_frame"];
  image: { sha256: string; width: number; height: number; bytes: number };
  image_url: string;
  landmarks: {
    id: string;
    entity_id: string | null;
    label: string;
    visual: string;
    crop_available: boolean;
  }[];
  seeds?: {
    view_id: string;
    asset_id: string;
    sha256: string;
    label: string;
    image_url: string;
  }[];
}

export type Pending =
  | { kind: "create"; body: ImageLedWalkCreate }
  | {
      kind: "schedule";
      walk_id: string;
      body: {
        action: "schedule";
        id: string;
        kind: "still" | "video";
        index: number;
        quote: ImageLedWalkQuote;
        confirmed: true;
      };
    }
  | {
      kind: "fork";
      walk_id: string;
      source_sha256: string;
      route_sha256: string;
      prefix_sha256: string[];
      body: { action: "fork"; id: string; index: number; revision: number };
    };

export interface CropDraft {
  start: ImageLedPoint;
  end: ImageLedPoint;
}

export type LandmarkCrop = NonNullable<ImageLedWalkCreate["landmark_crops"]>[number];
export type WalkFrame = ImageLedWalkWire["frames"][number];
export type WalkLeg = ImageLedWalkWire["legs"][number];

const ACTIVE_STATUSES = new Set(["scheduled", "submitting", "queued", "running"]);
const TERMINAL_STATUSES = new Set(["empty", "ready", "failed"]);
const FOCUSABLE_SELECTOR =
  "button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex='0']";

export class RejectedRequest extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

export function storageKey(session: string, node: string): string {
  return `ofb:image-led:${session}:${node}`;
}

export function isFrameReviewed(frame: WalkFrame): boolean {
  return (
    frame.status === "ready" &&
    !!frame.image &&
    frame.review.sha256 === frame.image.sha256 &&
    frame.review.identity === "approved" &&
    frame.review.route === "approved"
  );
}

export function hasActiveWalkWork(walk: ImageLedWalkWire | null): boolean {
  if (!walk) return false;
  return (
    walk.frames.some((frame) => ACTIVE_STATUSES.has(frame.status)) ||
    walk.legs.some((leg) => ACTIVE_STATUSES.has(leg.status))
  );
}

export function readStoredPending(key: string): Pending | null {
  const value = localStorage.getItem(`${key}:pending`);
  if (!value) return null;
  const parsed = JSON.parse(value) as Pending;
  if (!["create", "schedule", "fork"].includes(parsed.kind)) {
    throw new Error("Invalid retained request");
  }
  return parsed;
}

export function wantedWalkId(
  retained: Pending | null,
  selectedId: string | null
): string | null {
  if (retained?.kind === "create" || retained?.kind === "fork") {
    return retained.body.id;
  }
  return retained?.walk_id ?? selectedId;
}

function validateCreateMatch(
  request: Extract<Pending, { kind: "create" }>,
  saved: ImageLedWalkWire
): "ignore" | "matched" {
  if (saved.id !== request.body.id) return "ignore";
  const sameNode = saved.source.node_id === request.body.source_node_id;
  const samePoints =
    JSON.stringify(saved.route.points) === JSON.stringify(request.body.points);
  if (!sameNode || !samePoints) {
    throw new Error(
      "Saved request does not match the retained route. No replacement was selected."
    );
  }
  return "matched";
}

function validateForkMatch(
  request: Extract<Pending, { kind: "fork" }>,
  saved: ImageLedWalkWire
): "ignore" | "matched-fork" {
  if (saved.id !== request.body.id) return "ignore";
  const validPrefix =
    Array.isArray(request.prefix_sha256) &&
    request.prefix_sha256.length === request.body.index &&
    saved.source.image.sha256 === request.source_sha256 &&
    saved.route.sha256 === request.route_sha256;
  const prefixMatches =
    validPrefix &&
    request.prefix_sha256.every((hash, i) => {
      const frame = saved.frames[i];
      return frame?.image?.sha256 === hash && isFrameReviewed(frame);
    });
  if (!prefixMatches) {
    throw new Error("Saved fork does not match the retained reviewed prefix.");
  }
  return "matched-fork";
}

function validateScheduleMatch(
  request: Extract<Pending, { kind: "schedule" }>,
  saved: ImageLedWalkWire
): "ignore" | "matched" {
  if (saved.id !== request.walk_id) return "ignore";
  const slot =
    request.body.kind === "still"
      ? saved.frames[request.body.index]
      : saved.legs[request.body.index];
  return slot?.job_id === request.body.id ? "matched" : "ignore";
}

export function matchPendingReceipt(
  request: Pending | null,
  saved: ImageLedWalkWire
): "ignore" | "matched" | "matched-fork" {
  if (!request) return "ignore";
  if (request.kind === "create") return validateCreateMatch(request, saved);
  if (request.kind === "fork") return validateForkMatch(request, saved);
  return validateScheduleMatch(request, saved);
}

function quoteHashesMatch(
  quote: ImageLedWalkQuote,
  walk: ImageLedWalkWire
): boolean {
  return (
    quote.source_sha256 === walk.source.image.sha256 &&
    quote.binding_sha256 === walk.source.binding_sha256 &&
    quote.route_sha256 === walk.route.sha256
  );
}

function quoteTermsMatch(
  quote: ImageLedWalkQuote,
  mode?: "copy_first"
): boolean {
  return (
    quote.retry_allowance === 0 &&
    quote.spatial_validation === "unmeasured" &&
    Number.isFinite(quote.reservation) &&
    quote.reservation > 0 &&
    Boolean(quote.copy_first) === (mode === "copy_first")
  );
}

export function assertValidQuote(
  quote: ImageLedWalkQuote | null,
  walk: ImageLedWalkWire,
  requestedKind: "still" | "video",
  requestedIndex: number,
  mode?: "copy_first"
): void {
  if (!quote) return;
  const slotMatches =
    quote.kind === requestedKind &&
    quote.index === requestedIndex &&
    quote.profile === "image-led-v1";
  if (
    !slotMatches ||
    !quoteHashesMatch(quote, walk) ||
    !quoteTermsMatch(quote, mode)
  ) {
    throw new Error("Quote does not match this source and route.");
  }
}

export async function postImageLed(
  path: string,
  body: unknown
): Promise<ImageLedWalkWire> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = (await response.json()) as {
    walk?: ImageLedWalkWire;
    error?: string;
  };
  if (!response.ok && response.status >= 400 && response.status < 500) {
    throw new RejectedRequest(
      result.error || "Request rejected; check source references.",
      response.status
    );
  }
  if (!response.ok || !result.walk) {
    throw new Error(
      result.error ||
        "Acknowledgement unresolved. Check saved progress before continuing."
    );
  }
  return result.walk;
}

export function buildCreateWalkBody(params: {
  nodeId: string;
  source: SourceContext;
  points: ImageLedPoint[];
  selection: string[];
  seedId: string;
  prompt: string;
  crops: LandmarkCrop[];
}): { body?: ImageLedWalkCreate; error?: string } {
  const { nodeId, source, points, selection, seedId, prompt, crops } = params;
  const missing = selection.filter(
    (id) =>
      !source.landmarks.find((l) => l.id === id)?.crop_available &&
      !crops.some((c) => c.id === id)
  );
  if (missing.length) {
    return {
      error:
        "Mark and confirm a source-image reference for each selected place first.",
    };
  }
  const seed = source.seeds?.find((s) => s.asset_id === seedId);
  if (seedId && !seed) {
    return {
      error:
        "The selected starting painting is no longer eligible. Choose a current reviewed image.",
    };
  }
  const selectedCrops = crops.filter((c) => selection.includes(c.id));
  const trimmedPrompt = prompt.trim();
  return {
    body: {
      id: crypto.randomUUID(),
      source_node_id: nodeId,
      map_frame: source.map_frame,
      points,
      landmark_ids: selection,
      ...(seed
        ? {
            seed: {
              view_id: seed.view_id,
              asset_id: seed.asset_id,
              sha256: seed.sha256,
            },
          }
        : {}),
      ...(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
      ...(crops.length ? { landmark_crops: selectedCrops } : {}),
    },
  };
}

export function buildReviewPayload(params: {
  kind: "still" | "video";
  index: number;
  sha256: string;
  approved: boolean;
  notes: string;
}) {
  const verdict = params.approved ? "approved" : "rejected";
  const decision =
    params.kind === "still"
      ? { identity: verdict, route: verdict }
      : { temporal: verdict };
  const trimmed = params.notes.trim();
  return {
    action: "review" as const,
    kind: params.kind,
    index: params.index,
    sha256: params.sha256,
    ...decision,
    ...(trimmed ? { notes: trimmed } : {}),
  };
}

export function isApprovalReady(params: {
  kind: "still" | "video";
  identity: boolean;
  placement: boolean;
  photoLoaded: boolean;
  temporal: boolean;
  inspectedCount: number;
}): boolean {
  if (params.kind === "still") {
    return params.identity && params.placement && params.photoLoaded;
  }
  return params.temporal && params.inspectedCount >= 3;
}

export function handleDialogKeyDown(
  event: KeyboardEvent<HTMLElement>,
  onClose: () => void
): void {
  if (event.key === "Escape") {
    event.preventDefault();
    onClose();
    return;
  }
  if (event.key !== "Tab") return;
  const controls = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  );
  const first = controls[0];
  const last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}

export function pointFromPointerEvent(
  event: PointerEvent<HTMLDivElement>
): ImageLedPoint {
  const rect = event.currentTarget.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
  };
}

export function markerLabelX(x: number, index: number): number {
  return Math.max(0.06, Math.min(0.94, x + (index % 2 === 0 ? -0.07 : 0.07)));
}

export function isCropLargeEnough(
  draft: CropDraft | null,
  source: SourceContext | null
): boolean {
  if (!draft || !source) return false;
  const widthPx = Math.abs(draft.end.x - draft.start.x) * source.image.width;
  const heightPx = Math.abs(draft.end.y - draft.start.y) * source.image.height;
  return widthPx >= 32 && heightPx >= 32;
}

export function cropFromDraft(id: string, draft: CropDraft): LandmarkCrop {
  return {
    id,
    x: Math.min(draft.start.x, draft.end.x),
    y: Math.min(draft.start.y, draft.end.y),
    w: Math.abs(draft.end.x - draft.start.x),
    h: Math.abs(draft.end.y - draft.start.y),
    confirmed: true as const,
  };
}

export function describeStillFrame(
  walk: ImageLedWalkWire,
  frame: WalkFrame,
  index: number
): string {
  if (walk.seed && index === 0) {
    return "Exact reviewed starting painting reused";
  }
  if (frame.copy_first) {
    const seam = frame.copy_first.bg_filled_pixels
      ? ` (${frame.copy_first.bg_filled_pixels} background-copied seam pixels)`
      : "";
    return `Copied view: view ${index} moved forward with a depth map (image-plane turn ${frame.copy_first.yaw_degrees.toFixed(1)}°); every pixel comes from that reviewed view${seam}`;
  }
  return "Generated interpretation of the original map";
}

export function describeQuote(
  quote: ImageLedWalkQuote,
  kind: "still" | "video",
  index: number
): string {
  if (quote.copy_first) {
    return `One copied view: moves view ${index} forward with a depth map, image-plane turn ${quote.copy_first.yaw_degrees.toFixed(1)}° from the drawn route (not a measured camera). No painted pixels; it fails if any pixel is not in view ${index}`;
  }
  return kind === "still" ? "One street painting" : "One walking clip";
}

export function shouldShowForkAction(
  kind: "still" | "video",
  walk: ImageLedWalkWire,
  frame: WalkFrame | undefined
): boolean {
  if (kind !== "still" || !frame || walk.status === "archived") return false;
  return (
    frame.status === "failed" ||
    frame.review.identity === "rejected" ||
    frame.review.route === "rejected"
  );
}

export function isForkDisabled(
  walk: ImageLedWalkWire,
  index: number,
  disabled: boolean
): boolean {
  if (disabled) return true;
  const prefixReviewed = walk.frames.slice(0, index).every(isFrameReviewed);
  if (!prefixReviewed) return true;
  return [...walk.frames, ...walk.legs].some(
    (slot) => !TERMINAL_STATUSES.has(slot.status)
  );
}

export function formatError(failure: unknown): string {
  if (failure instanceof Error) return failure.message;
  return String(failure);
}

export async function fetchWalkList(
  base: string,
  nodeId: string
): Promise<{ walks: ImageLedWalkWire[]; source: SourceContext | null }> {
  const response = await fetch(
    `${base}?source_node_id=${encodeURIComponent(nodeId)}`
  );
  const body = (await response.json()) as {
    walks?: ImageLedWalkWire[];
    source?: SourceContext;
    error?: string;
  };
  if (!response.ok || !body.walks) {
    throw new Error(body.error || "Saved illustrated walks are unavailable.");
  }
  return { walks: body.walks, source: body.source ?? null };
}

export async function fetchWalkQuote(params: {
  base: string;
  walkId: string;
  kind: "still" | "video";
  index: number;
  mode?: "copy_first" | undefined;
}): Promise<ImageLedWalkDetail & { reason: string }> {
  const { base, walkId, kind, index, mode } = params;
  const query = `kind=${kind}&index=${index}${mode ? `&mode=${mode}` : ""}`;
  const response = await fetch(`${base}/${encodeURIComponent(walkId)}?${query}`);
  const body = (await response.json()) as ImageLedWalkDetail & {
    error?: string;
  };
  if (!response.ok || !body.walk) {
    throw new Error(body.error || "Quote unavailable.");
  }
  if (body.walk.id !== walkId) {
    throw new Error("Quote returned another walk.");
  }
  assertValidQuote(body.quote, body.walk, kind, index, mode);
  return {
    ...body,
    reason: body.reason || "This step is not ready to generate.",
  };
}

export function defaultLandmarkSelection(
  source: SourceContext | null
): string[] {
  if (!source) return [];
  return source.landmarks
    .filter((landmark) => landmark.crop_available)
    .slice(0, 4)
    .map((landmark) => landmark.id);
}

export function isSelectionUnchanged(
  current: { id: string | undefined; kind: "still" | "video"; index: number },
  requested: { id: string; kind: "still" | "video"; index: number }
): boolean {
  return (
    current.id === requested.id &&
    current.kind === requested.kind &&
    current.index === requested.index
  );
}

export function resolveShownHash(
  kind: "still" | "video",
  frame: WalkFrame | undefined,
  leg: WalkLeg | undefined
): string | undefined {
  return kind === "still" ? frame?.image?.sha256 : leg?.video?.sha256;
}

export function isWalkInteractionDisabled(params: {
  busy: boolean;
  pending: Pending | null;
  writing: boolean;
  walk: ImageLedWalkWire | null;
}): boolean {
  return (
    params.busy ||
    !!params.pending ||
    params.writing ||
    params.walk?.status === "archived"
  );
}

export function deriveWalkUiState(params: {
  walk: ImageLedWalkWire | null;
  source: SourceContext | null;
  points: ImageLedPoint[];
  sourceImageUrl: string | null;
  kind: "still" | "video";
  index: number;
  busy: boolean;
  pending: Pending | null;
  writing: boolean;
}) {
  const { walk, source, points, sourceImageUrl, kind, index } = params;
  const frame = walk?.frames[index];
  const leg = walk?.legs[index];
  return {
    frame,
    leg,
    shownHash: resolveShownHash(kind, frame, leg),
    sourcePoints: walk?.route.points ?? points,
    mapUrl: walk?.source.image_url ?? source?.image_url ?? sourceImageUrl,
    disabled: isWalkInteractionDisabled(params),
  };
}

export function canApproveButton(params: {
  disabled: boolean;
  kind: "still" | "video";
  identity: boolean;
  placement: boolean;
  photoLoaded: boolean;
  temporal: boolean;
  inspectedCount: number;
  leg: WalkLeg | undefined;
}): boolean {
  if (params.disabled) return false;
  if (params.kind === "still") {
    return params.identity && params.placement && params.photoLoaded;
  }
  const enoughInspected =
    params.inspectedCount >= 3 || params.leg?.review.temporal === "approved";
  return params.temporal && enoughInspected;
}

export function areAllStillsReviewed(walk: ImageLedWalkWire): boolean {
  return walk.frames.length > 1 && walk.frames.every(isFrameReviewed);
}

export function canOfferCopyFirst(
  copyFirstEnabled: boolean,
  kind: "still" | "video",
  index: number,
  walk: ImageLedWalkWire
): boolean {
  if (!copyFirstEnabled || kind !== "still" || index <= 0) return false;
  const previous = walk.frames[index - 1];
  return !!previous && isFrameReviewed(previous);
}

export function quoteGenerateLabel(
  quote: ImageLedWalkQuote,
  kind: "still" | "video"
): string {
  if (quote.copy_first) return "copied view";
  return kind === "still" ? "painting" : "clip";
}

