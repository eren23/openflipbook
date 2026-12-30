import type { Citation, GenerateEvent, GenerateFinalEvent, Lesson, SceneView } from "@openflipbook/config";
import { isVerifiedView } from "@/lib/place-identity";
import { sseData } from "@/lib/sse";
import { TRACE_HEADER } from "@/lib/trace";
import type { ClientGenerateBody } from "./play-helpers";

export function checkStrictFinal(
  evt: GenerateFinalEvent,
  body: ClientGenerateBody,
): boolean {
  const exterior = body.arrival_intent === "exterior";
  const interior =
    !exterior &&
    (evt.scene_view?.place_form === "interior" ||
      body.scene_view?.place_form === "interior");
  return (
    isVerifiedView(evt.view_verdict, { exterior, interior }) &&
    !evt.render_unjudged &&
    !evt.layout_suppressed
  );
}

function provenanceFields(evt: GenerateFinalEvent) {
  return {
    ...(evt.sent_refs?.length ? { sent_refs: evt.sent_refs } : {}),
    ...(evt.rejected_attempts?.length ? { rejected_attempts: evt.rejected_attempts } : {}),
  };
}

/** The words of a new page, and the word of the last page that opened it. */
export function newLesson(evt: GenerateFinalEvent, body: ClientGenerateBody): { lesson?: Lesson } {
  if (!evt.lesson) return {};
  const word = body.mode === "tap" ? body.prefetched_subject : undefined;
  return { lesson: { ...evt.lesson, ...(word ? { word } : {}) } };
}

export function buildPersistPayload(
  evt: GenerateFinalEvent,
  body: ClientGenerateBody,
  evtSources: Citation[],
  foldedSceneView: SceneView | null,
) {
  return {
    parent_id: body.current_node_id || null,
    session_id: evt.session_id,
    query: body.query,
    page_title: evt.page_title,
    image_data_url: evt.image_data_url,
    image_model: evt.image_model,
    prompt_author_model: evt.prompt_author_model,
    aspect_ratio: body.aspect_ratio,
    final_prompt: evt.final_prompt,
    ...(body.mode === "edit" ? { relation: "edit" as const } : {}),
    click_in_parent:
      body.mode === "tap" && body.click
        ? { x_pct: body.click.x_pct, y_pct: body.click.y_pct }
        : null,
    sources: evtSources.map((s) => ({ url: s.url, title: s.title ?? null })),
    scene_view: foldedSceneView,
    ...(body.unframed ? { unframed: true } : {}),
    transition_context: body.transitionSeed,
    view_verdict: evt.view_verdict ?? null,
    ...provenanceFields(evt),
    grounding: evt.grounding ?? null,
    ...newLesson(evt, body),
  };
}

/** An order that the server refused. */
export type OrderError = Error & { status?: number };

/** What an order answers, while it comes. */
export async function* eventsOf(answer: ReadableStream<Uint8Array> | Promise<ReadableStream<Uint8Array>>): AsyncGenerator<GenerateEvent> {
  for await (const payload of sseData(await answer)) yield JSON.parse(payload) as GenerateEvent;
}

export async function fetchGenerateStream(
  body: ClientGenerateBody,
  traceId: string,
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const { transitionSeed: _seed, ...requestBody } = body;
  const response = await fetch("/api/generate-page", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [TRACE_HEADER]: traceId,
      "Idempotency-Key": traceId,
    },
    body: JSON.stringify({ ...requestBody, trace_id: traceId }),
    signal,
  });
  if (!response.ok || !response.body) {
    const failure = (await response.json().catch(() => null)) as {
      error?: unknown;
    } | null;
    const why = typeof failure?.error === "string" ? failure.error : `generation failed: HTTP ${response.status}`;
    throw Object.assign(new Error(why), { status: response.status }) satisfies OrderError;
  }
  return response.body;
}
