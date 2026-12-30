import type {
  GenerateRequestBody,
  GroundingSummary,
  Lesson,
  RejectedAttemptRecord,
  ScaleTier,
  SceneView,
  SentRefRecord,
  TransitionContextV1,
  TransitionSeed,
  ViewVerdict,
} from "@openflipbook/config";
import type { LayoutControl } from "@/lib/layout-control";
import type { PersistNeighbour } from "@/hooks/useExpandBloom";
import { TRACE_HEADER, emit as hudEmit, nowMs } from "@/lib/trace";

export type Phase = "idle" | "generating" | "ready" | "error";

export type ClientGenerateBody = GenerateRequestBody & {
  transitionSeed?: TransitionSeed | undefined;
};

const isFlagEnabled = (raw: string | undefined): boolean =>
  ["1", "true", "yes"].includes((raw ?? "").toLowerCase());

const isFlagNotDisabled = (raw: string | undefined): boolean =>
  !["0", "false", "no"].includes((raw ?? "").toLowerCase());

export const STRICT_WORLD_ENABLED = isFlagEnabled(
  process.env.NEXT_PUBLIC_WORLD_IDENTITY_STRICT,
);
export const WORLD_LAYOUT_CONTROL_ENABLED = isFlagEnabled(
  process.env.NEXT_PUBLIC_WORLD_LAYOUT_CONTROL,
);
export const WORLD_ROUTE_DRAW_ENABLED = isFlagEnabled(
  process.env.NEXT_PUBLIC_WORLD_ROUTE_DRAW,
);
export const EDIT_REGION_ENABLED = isFlagEnabled(
  process.env.NEXT_PUBLIC_EDIT_REGION,
);
export const WORLD_TAP_DEGRADE_ENABLED = isFlagNotDisabled(
  process.env.NEXT_PUBLIC_WORLD_TAP_DEGRADE,
);
export const TAP_ENTER_DIRECT_ENABLED = isFlagNotDisabled(
  process.env.NEXT_PUBLIC_TAP_ENTER_DIRECT,
);
export const ON_RAMP_COACH_ENABLED = isFlagEnabled(
  process.env.NEXT_PUBLIC_ON_RAMP_COACH,
);
export const ENTER_COACH_ENABLED = isFlagEnabled(
  process.env.NEXT_PUBLIC_ENTER_COACH,
);

export function layoutControlDataUrl(control: LayoutControl): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = control.width;
  canvas.height = control.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.putImageData(
    new ImageData(
      new Uint8ClampedArray(control.rgba),
      control.width,
      control.height,
    ),
    0,
    0,
  );
  return canvas.toDataURL("image/png");
}

export function newSessionId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `session_${crypto.randomUUID()}`;
  }
  return `session_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export function initialSessionId(): string {
  if (typeof window === "undefined") return newSessionId();
  const cont = new URLSearchParams(window.location.search).get("continue");
  return cont && cont.trim() ? cont.trim() : newSessionId();
}

export interface PersistBody {
  transition_context?: TransitionSeed | undefined;
  parent_id: string | null;
  session_id: string;
  query: string;
  page_title: string;
  image_data_url: string;
  image_model: string;
  prompt_author_model: string;
  aspect_ratio: string;
  final_prompt: string;
  click_in_parent?: { x_pct: number; y_pct: number } | null;
  sources?: { url: string; title: string | null }[] | null;
  relation?: "descend" | "expand" | "edit";
  unframed?: boolean;
  scale?: "component" | "peer" | "container";
  scale_tier?: ScaleTier;
  scene_view?: SceneView | null;
  view_verdict?: ViewVerdict | null;
  sent_refs?: SentRefRecord[] | null;
  rejected_attempts?: RejectedAttemptRecord[] | null;
  grounding?: GroundingSummary | null;
  lesson?: Lesson;
}

export interface PersistedNodeResult {
  id: string;
  image_url: string;
  image_key?: string;
  transition_context?: TransitionContextV1 | null;
}

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("file read failed"));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("unexpected file read result"));
        return;
      }
      resolve(result);
    };
    reader.readAsDataURL(file);
  });
}

export async function persistNode(
  body: PersistBody,
  traceId: string | null,
  signal?: AbortSignal,
  idempotencyKey?: string,
): Promise<PersistedNodeResult | null> {
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (traceId) {
      headers[TRACE_HEADER] = traceId;
      headers["Idempotency-Key"] = idempotencyKey ?? traceId;
    }
    const res = await fetch("/api/nodes", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export const persistNeighbour: PersistNeighbour = (body, traceId, key) =>
  persistNode(body, traceId, undefined, key);

export interface TriggerExtractionArgs {
  sessionId: string;
  nodeId: string;
  imageDataUrl: string;
  caption: string;
  sceneDescription?: string | null;
  sceneView?: SceneView | null;
  traceId: string | null;
}

export interface ExtractionSummary {
  added: number;
  updated: number;
  estimatedSceneView?: SceneView | null;
}

function emitExtractedPayload(
  args: TriggerExtractionArgs,
  payload: {
    added_ids?: string[];
    updated_ids?: string[];
    added_entities?: { id: string; name: string; kind: string }[];
    updated_entities?: { id: string; name: string; kind: string }[];
    estimated_scene_view?: SceneView | null;
  },
  startedMs: number,
): ExtractionSummary {
  const added = payload.added_ids?.length ?? 0;
  const updated = payload.updated_ids?.length ?? 0;
  hudEmit("world:extracted", {
    session_id: args.sessionId,
    node_id: args.nodeId,
    added,
    updated,
    added_entities: payload.added_entities ?? [],
    updated_entities: payload.updated_entities ?? [],
    dur_ms: Math.round(nowMs() - startedMs),
    trace_id: args.traceId,
    t: nowMs(),
  });
  return {
    added,
    updated,
    ...(payload.estimated_scene_view
      ? { estimatedSceneView: payload.estimated_scene_view }
      : {}),
  };
}

async function runExtractionAttempt(
  args: TriggerExtractionArgs,
  headers: Record<string, string>,
): Promise<ExtractionSummary | null> {
  const t0 = nowMs();
  try {
    const res = await fetch(
      `/api/world/${encodeURIComponent(args.sessionId)}/extract`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          node_id: args.nodeId,
          image_data_url: args.imageDataUrl,
          caption: args.caption,
          scene_description: args.sceneDescription ?? null,
          scene_view: args.sceneView ?? null,
        }),
      },
    );
    if (!res.ok) {
      hudEmit("world:extract_error", {
        status: res.status,
        trace_id: args.traceId,
        t: nowMs(),
      });
      return null;
    }
    return emitExtractedPayload(args, await res.json(), t0);
  } catch {
    return null;
  }
}

export async function triggerExtraction(
  args: TriggerExtractionArgs,
): Promise<ExtractionSummary | null> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (args.traceId) headers[TRACE_HEADER] = args.traceId;
  const first = await runExtractionAttempt(args, headers);
  if (first && first.added === 0 && first.updated === 0) {
    await new Promise((r) => setTimeout(r, 4000));
    return runExtractionAttempt(args, headers);
  }
  if (first === null) {
    await new Promise((r) => setTimeout(r, 8000));
    return runExtractionAttempt(args, headers);
  }
  return first;
}
