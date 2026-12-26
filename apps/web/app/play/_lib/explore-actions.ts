import type {
  GenerateEvent,
  GenerateFinalEvent,
  GenerateRequestBody,
  SceneView,
  ViewVerdict,
} from "@openflipbook/config";
import { center, mapFrame, type Destination, type Landmark } from "@/lib/exploration";
import type { ExploreActions } from "@/components/PlayPage/ExploreWorld";
import type { Page } from "@/lib/session-pages";
import { placeViewKind } from "@/lib/place-identity";
import { sseData } from "@/lib/sse";
import { newTraceId } from "@/lib/trace";
import { persistNode } from "./play-helpers";
import { buildPersistPayload, checkStrictFinal, fetchGenerateStream } from "./generate-stream";

export class VerificationRejectedError extends Error {
  readonly verdict: ViewVerdict | undefined;
  readonly candidateImageUrl: string | undefined;

  constructor(
    message: string,
    opts?: { verdict?: ViewVerdict | undefined; candidateImageUrl?: string | undefined },
  ) {
    super(message);
    this.name = "VerificationRejectedError";
    this.verdict = opts?.verdict;
    this.candidateImageUrl = opts?.candidateImageUrl;
  }
}

export function formatRejectionReason(
  fallback: string,
  verdict?: ViewVerdict | null,
): string {
  if (!verdict) return fallback;
  const parts: string[] = [];
  if (typeof verdict.conformance === "number") parts.push(`camera ${verdict.conformance}/10`);
  if (typeof verdict.same_place === "number") parts.push(`identity ${verdict.same_place}/10`);
  if (typeof verdict.medium === "number") parts.push(`style ${verdict.medium}/10`);
  if (typeof verdict.detail === "number") parts.push(`detail ${verdict.detail}/10`);
  const scores = parts.length ? ` (${parts.join(", ")})` : "";
  return `${fallback}${scores}`;
}

function checkSource(page: Page, item: Landmark, entering: boolean) {
  if (!page.nodeId || page.sceneOutdated) throw new Error("Open a current saved view.");
  if (entering && (page.sceneView?.focus_id !== item.geo.id || placeViewKind(page.sceneView) !== "scene")) {
    throw new Error("Open the exterior of this building first.");
  }
  if (!entering && !mapFrame(page)) throw new Error("Choose a landmark on the map.");
}

export function placeRequest(page: Page, item: Landmark, kind: Destination): GenerateRequestBody {
  const entering = kind === "interior";
  checkSource(page, item, entering);
  // A map reference does not locate a door in a perspective image.
  const point = entering ? { x: 0.5, y: 0.5 } : center(item.box);
  const intent = entering ? "interior" : "exterior";
  return {
    session_id: page.sessionId, current_node_id: page.nodeId!, target_geo_id: item.geo.id,
    query: item.geo.label, parent_title: page.title, parent_query: page.query, mode: "tap",
    click: { x_pct: point.x, y_pct: point.y }, world_mode: true, strict_world: true, verify: true,
    render_mode: kind === "map" ? "place_submap" : "place_scene",
    ...(kind !== "map" ? { arrival_intent: intent } : {}),
    aspect_ratio: "16:9", web_search: false, max_attempts: 1, image_tier: "balanced",
  };
}

async function verifiedFinal(stream: ReadableStream<Uint8Array>, body: GenerateRequestBody, kind: Destination) {
  let final: GenerateFinalEvent | undefined;
  for await (const payload of sseData(stream)) {
    const event = JSON.parse(payload) as GenerateEvent;
    if (event.type === "error") {
      if (event.candidate_image_data_url || event.view_verdict) {
        throw new VerificationRejectedError(
          formatRejectionReason(event.message, event.view_verdict),
          { verdict: event.view_verdict, candidateImageUrl: event.candidate_image_data_url },
        );
      }
      throw new Error(event.message);
    }
    if (event.type !== "final") continue;
    if (final || event.session_id !== body.session_id || !checkStrictFinal(event, body)) {
      throw new VerificationRejectedError(
        formatRejectionReason("The view failed verification. Your world has not changed.", event.view_verdict),
        { verdict: event.view_verdict, candidateImageUrl: event.image_data_url },
      );
    }
    final = event;
  }
  return verifyDestination(final, body, kind);
}

function verifyDestination(final: GenerateFinalEvent | undefined, body: GenerateRequestBody, kind: Destination) {
  const view = final?.scene_view;
  if (!final || !view?.level || view.focus_id !== body.target_geo_id || placeViewKind(view as SceneView) !== kind) {
    throw new Error("Could not verify the destination. Your world has not changed.");
  }
  return { final, view: view as SceneView };
}

export async function generateView(page: Page, item: Landmark, kind: Destination, signal: AbortSignal): Promise<Page> {
  const body = placeRequest(page, item, kind);
  const trace = newTraceId();
  const stream = await fetchGenerateStream(body, trace, signal);
  const { final, view } = await verifiedFinal(stream, body, kind);
  signal.throwIfAborted();
  const payload = buildPersistPayload(final, body, final.sources ?? [], view);
  if (kind === "interior") payload.click_in_parent = null;
  const saved = await persistNode(payload, trace, signal);
  if (!saved) throw new Error("Could not save this view. Check saved views before you try again.");
  return {
    nodeId: saved.id, parentId: page.nodeId, sessionId: page.sessionId, query: body.query,
    title: final.page_title, imageDataUrl: saved.image_url, sceneView: { ...view, node_id: saved.id },
    ...(payload.click_in_parent ? { clickInParent: { xPct: payload.click_in_parent.x_pct, yPct: payload.click_in_parent.y_pct } } : {}),
  };
}

async function update(page: Page, path: string, method: string, body: object) {
  const res = await fetch("/api/creator/worlds/" + encodeURIComponent(page.sessionId) + path, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "Could not save the change.");
  return result;
}

export const exploreActions: ExploreActions = {
  resume: page => update(page, "", "PATCH", { resume_node_id: page.nodeId }),
  mark: (page, box, label) => update(page, "/explore", "POST", { node: page.nodeId, box, label }),
  generate: generateView,
};
