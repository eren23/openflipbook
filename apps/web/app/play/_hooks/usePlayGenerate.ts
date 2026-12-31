import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type {
  Citation,
  GenerateEvent,
  GenerateFinalEvent,
  GeneratePlannedEvent,
  GenerateProgressEvent,
  GenerateStage,
  GenerateStatusEvent,
  Lesson,
  PencilStroke,
  SceneView,
} from "@openflipbook/config";
import type { MorphFx } from "@/hooks/useImageMorph";
import { decodeSpatialImage } from "@/hooks/useSpatialNavigation";
import type { SpatialFrame } from "@/lib/spatial-transition";
import { SPATIAL_TRANSITIONS_ENABLED, spatialPage } from "@/lib/spatial-mode";
import { formatEditVerdict } from "@/lib/edit-verdict";
import { buildPersistPayload, checkStrictFinal, eventsOf, fetchGenerateStream, newLesson } from "../_lib/generate-stream";
import { playNodeUrl } from "@/lib/play-url";
import { foldSceneViewStamp, isFailedCheckPage, withEstimatedView, type Page } from "@/lib/session-pages";
import { holdPaper, paperIsFlat, turnPage, type Turn } from "@/lib/turn-page";
import { TRACE_HEADER, emit as hudEmit, newTraceId, nowMs } from "@/lib/trace";
import {
  persistNode,
  triggerExtraction,
  type ClientGenerateBody,
  type PersistedNodeResult,
  type Phase,
} from "@/app/play/_lib/play-helpers";

import type { Plans } from "./usePlans";

interface HistoryState {
  items: Page[];
  trail: string[];
  trailIdx: number;
}

interface EditVerdictChip {
  text: string;
  revertTo: string | null;
}

interface LocalizeStatus {
  nodeId: string;
  status: "running" | "failed";
}

/** The next page of a book while it is made: first an empty sheet, then its words, then its pencil plan line by line. */
export interface PendingSheet {
  title: string | null;
  lesson: Lesson | null;
  strokes: SheetStroke[];
}

/** A line of the plan, and how long it waits (ms): lines that come together are drawn one after the other. */
export type SheetStroke = PencilStroke & { after?: number };

export interface UsePlayGenerateOptions {
  abortRef: MutableRefObject<AbortController | null>;
  lastGenerateRef: MutableRefObject<ClientGenerateBody | null>;
  erroredWhileHiddenRef: MutableRefObject<boolean>;
  pageRef: MutableRefObject<Page | null>;
  /** The pages behind the words of the last pages, when they are written already. */
  plans: Plans;
  bindTrace: (traceId: string, opts?: { announce?: boolean }) => void;
  spatialNavigate: (
    from: SpatialFrame,
    to: SpatialFrame,
    commit: () => void,
  ) => Promise<boolean>;
  spatialCancel: () => void;
  setPhase: Dispatch<SetStateAction<Phase>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setFailedCandidate: Dispatch<SetStateAction<string | null>>;
  setEditVerdictChip: Dispatch<SetStateAction<EditVerdictChip | null>>;
  setStatusMsg: Dispatch<SetStateAction<string | null>>;
  setProgressiveDraft: Dispatch<SetStateAction<boolean>>;
  setSessionSpend: Dispatch<SetStateAction<number | null>>;
  setPage: Dispatch<SetStateAction<Page | null>>;
  setHistory: Dispatch<SetStateAction<HistoryState>>;
  setMorphFx: Dispatch<SetStateAction<MorphFx | null>>;
  setLocalizeStatus: Dispatch<SetStateAction<LocalizeStatus | null>>;
  setPending: Dispatch<SetStateAction<PendingSheet | null>>;
}

/** The hook adds what it keeps between two orders. */
interface GenerateOptions extends UsePlayGenerateOptions {
  /** The number of the last page of a book, as soon as it is saved. */
  savingRef: MutableRefObject<Promise<string | null>>;
}

/** A page that needs no new order: an example from the start page, or a page that is painted ahead. */
export interface Made {
  events: AsyncIterable<GenerateEvent> | Iterable<Promise<GenerateEvent>>;
  /** Somebody else saves the page. */
  saved?: Promise<PersistedNodeResult | null>;
}

const STAGE_TEXT: Partial<Record<GenerateStage, (title?: string) => string>> = {
  planning: () => "Planning page…",
  planning_place: (title = "your place") => `Planning "${title}" from above: land, streets and buildings. This takes about 90 seconds…`,
  painting_place: (title = "your place") => `This is the plan of "${title}" from straight above. Now it gets painted…`,
};

function formatStatusMessage(
  evt: GenerateStatusEvent,
  body: ClientGenerateBody,
  strict: boolean,
): string | null {
  if (evt.stage === "click_resolved" && evt.subject) {
    return `Exploring "${evt.subject}"…`;
  }
  const text = STAGE_TEXT[evt.stage];
  if (text) return text(evt.page_title);
  if (evt.stage === "generating_image") {
    const proNote =
      body.image_tier === "pro" ? " (pro model — usually 2–3 min)" : "";
    return evt.page_title
      ? `Drawing "${evt.page_title}"…${proNote}`
      : `Drawing image…${proNote}`;
  }
  if (evt.stage === "draft") {
    return strict || SPATIAL_TRANSITIONS_ENABLED
      ? "Finishing the full render…"
      : "Draft preview — the full render is refining…";
  }
  return null;
}

export function buildPersistedPage(
  saved: PersistedNodeResult,
  evt: GenerateFinalEvent,
  body: ClientGenerateBody,
  evtSources: Citation[],
  foldedSceneView: SceneView | null,
): Page {
  return {
    nodeId: saved.id,
    sessionId: evt.session_id,
    query: body.query,
    title: evt.page_title,
    imageDataUrl: evt.image_data_url,
    ...(saved.image_key ? { imageKey: saved.image_key } : {}),
    transitionContext: saved.transition_context ?? null,
    parentId: body.current_node_id || null,
    sources: evtSources,
    ...(body.mode === "edit" ? { relation: "edit" as const } : {}),
    sceneView: foldedSceneView ? { ...foldedSceneView, node_id: saved.id } : null,
    ...(evt.view_verdict ? { viewVerdict: evt.view_verdict } : {}),
    ...newLesson(evt, body),
    ...(evt.unpainted ? { unpainted: true } : {}),
    ...(body.mode === "tap" && body.click
      ? { clickInParent: { xPct: body.click.x_pct, yPct: body.click.y_pct } }
      : {}),
  };
}

function resolveVerdictChip(
  evt: GenerateFinalEvent,
  body: ClientGenerateBody,
): EditVerdictChip | null {
  if (evt.edit_verdict) {
    return {
      text: formatEditVerdict(evt.edit_verdict),
      revertTo: body.mode === "edit" ? body.current_node_id || null : null,
    };
  }
  if (evt.view_verdict && !evt.view_verdict.accepted) {
    return {
      text: "Consistency check failed. This view does not match the map.",
      revertTo: body.current_node_id || null,
    };
  }
  if (evt.render_unjudged) {
    return {
      text: "⚠ unverified render — critics were unavailable",
      revertTo: null,
    };
  }
  return null;
}

function emitFinalTelemetry(
  evt: GenerateFinalEvent,
  body: ClientGenerateBody,
  traceId: string,
  opts: UsePlayGenerateOptions,
): void {
  hudEmit("sse:final", {
    page_title: evt.page_title,
    image_model: evt.image_model,
    trace_id: traceId,
    t: nowMs(),
  });
  if (typeof evt.session_spend_estimate === "number") {
    opts.setSessionSpend(evt.session_spend_estimate);
  }
  const chip = resolveVerdictChip(evt, body);
  if (chip) opts.setEditVerdictChip(chip);
  if (evt.layout_suppressed) hudEmit("layout:suppressed", {});
  if (evt.view_verdict) {
    hudEmit("view:verdict", {
      accepted: evt.view_verdict.accepted,
      attempts: evt.view_verdict.attempts,
    });
  }
}

function applyCommittedPage(
  persisted: Page,
  savedId: string,
  evt: GenerateFinalEvent,
  foldedSceneView: SceneView | null,
  strict: boolean,
  traceId: string,
  signal: AbortSignal,
  opts: UsePlayGenerateOptions,
): void {
  if (signal.aborted) return;
  if (SPATIAL_TRANSITIONS_ENABLED || strict) {
    opts.setPage(persisted);
    if (!SPATIAL_TRANSITIONS_ENABLED) {
      opts.setMorphFx((prev) => (prev ? { ...prev, isFinal: true } : prev));
    }
  } else {
    opts.setPage((prev) =>
      prev
        ? {
            ...prev,
            ...persisted,
            sceneView: foldedSceneView
              ? { ...foldedSceneView, node_id: savedId }
              : null,
          }
        : prev,
    );
  }
  opts.setHistory((prev) => withPage(prev, persisted, savedId));
  window.history.replaceState({}, "", playNodeUrl(evt.session_id, savedId));
  void triggerExtraction({
    sessionId: evt.session_id,
    nodeId: savedId,
    imageDataUrl: evt.image_data_url,
    caption: evt.page_title,
    sceneDescription: evt.final_prompt ?? null,
    sceneView: foldedSceneView ? { ...foldedSceneView, node_id: savedId } : null,
    traceId,
  }).then((res) => {
    if (signal.aborted) return;
    if (!res || (res.added === 0 && res.updated === 0)) {
      opts.setLocalizeStatus({ nodeId: savedId, status: "failed" });
    }
    // An unframed query gets its level and frame from the estimator.
    const stamped = res?.estimatedSceneView;
    if (!stamped) return;
    opts.setPage((prev) => prev && withEstimatedView(prev, savedId, stamped));
    opts.setHistory((prev) => ({ ...prev, items: prev.items.map((p) => withEstimatedView(p, savedId, stamped)) }));
  });
}

/** An edit of a failed page keeps the mark until a check passes. */
export function keepFailedMark(
  evt: GenerateEvent,
  body: ClientGenerateBody,
  source: Page | null,
): GenerateEvent {
  if (evt.type !== "final" || body.mode !== "edit" || evt.view_verdict) return evt;
  return source?.viewVerdict && source.nodeId === body.current_node_id && isFailedCheckPage(source)
    ? { ...evt, view_verdict: source.viewVerdict }
    : evt;
}

/** An edited page of a book keeps its words. In the new picture they can stand at another place, and it does not move yet. */
function keepLesson(evt: GenerateEvent, body: ClientGenerateBody, source: Page | null): GenerateEvent {
  const edited = evt.type === "final" && body.mode === "edit" && source?.nodeId === body.current_node_id;
  if (!edited || !source?.lesson) return evt;
  const { word: _word, spots: _spots, loop: _loop, ...lesson } = source.lesson;
  return { ...evt, lesson };
}

/** All pages of the book with this one, once. */
export function withItem(items: Page[], page: Page): Page[] {
  const known = items.some((p) => p.nodeId === page.nodeId);
  return known ? items.map((p) => (p.nodeId === page.nodeId ? page : p)) : [...items, page];
}

/** Put a saved page behind the pages that were read. It takes the place of its own pencil drawing. */
function withPage(prev: HistoryState, page: Page, id: string): HistoryState {
  const read = prev.trail.slice(0, prev.trailIdx + 1);
  const last = prev.items.find((p) => p.nodeId === read.at(-1));
  if (last?.unpainted && last.lesson?.text === page.lesson?.text) read.pop();
  const trail = [...read, id];
  return { items: withItem(prev.items, page), trail, trailIdx: trail.length - 1 };
}

/** A page that explains shows at once and is saved after that, also when the reader is already on the way to the next one. */
async function showLessonPage(evt: GenerateFinalEvent, body: ClientGenerateBody, traceId: string, signal: AbortSignal, saved: Made["saved"], opts: GenerateOptions): Promise<void> {
  const sources: Citation[] = Array.isArray(evt.sources) ? evt.sources : [];
  emitFinalTelemetry(evt, body, traceId, opts);
  opts.setProgressiveDraft(false);
  if (evt.unpainted && evt.lesson) {
    opts.setError(`This page is still a pencil drawing. ${evt.unpainted}`);
    // "Try again" paints this plan. Nobody writes the page a second time.
    opts.lastGenerateRef.current = { ...body, plan: { page_title: evt.page_title, drawing: "", ...evt.lesson } };
  }
  const { nodeId: _none, ...unsaved } = buildPersistedPage({ id: "", image_url: "" }, evt, body, sources, null);
  // The browser reads the picture first. Without this, the sheet shows the old picture for a moment.
  const shown = decodeSpatialImage(evt.image_data_url).catch(() => null).then(() => turnPage("ink", () => {
    if (signal.aborted) return;
    opts.setPage({ ...unsaved, nodeId: null });
    opts.setPending(null);
  }));
  opts.savingRef.current = (saved ?? persistNode(buildPersistPayload(evt, body, sources, null), traceId)).then(async (saved) => {
    await shown;
    if (!saved) {
      opts.setError("This page is not saved. It stays here until you open another one.");
      return null;
    }
    const page = buildPersistedPage(saved, evt, body, sources, null);
    if (opts.pageRef.current?.imageDataUrl !== page.imageDataUrl) {
      // The reader went back meanwhile. The page is in the book, and nobody is moved.
      opts.setHistory((prev) => ({ ...prev, items: withItem(prev.items, page) }));
      return saved.id;
    }
    holdPaper(() => { // the row with "back" comes in above the first page
      opts.setPage(page);
      opts.setHistory((prev) => withPage(prev, page, saved.id));
    });
    window.history.replaceState({}, "", playNodeUrl(evt.session_id, saved.id));
    return saved.id;
  });
  await shown;
}

async function handleFinalEvent(
  evt: GenerateFinalEvent,
  body: ClientGenerateBody,
  strict: boolean,
  traceId: string,
  signal: AbortSignal,
  spatialSource: SpatialFrame,
  opts: UsePlayGenerateOptions,
): Promise<void> {
  if (strict && !checkStrictFinal(evt, body)) {
    opts.setFailedCandidate(evt.image_data_url);
    throw new Error("This view could not be verified. Your world is unchanged.");
  }
  const evtSources: Citation[] = Array.isArray(evt.sources) ? evt.sources : [];
  emitFinalTelemetry(evt, body, traceId, opts);
  opts.setProgressiveDraft(false);
  const immediateReveal = !strict && !SPATIAL_TRANSITIONS_ENABLED;
  if (immediateReveal) {
    opts.setPage({
      nodeId: null,
      sessionId: evt.session_id,
      query: body.query,
      title: evt.page_title,
      imageDataUrl: evt.image_data_url,
      parentId: body.current_node_id || null,
      sources: evtSources,
      ...(body.mode === "edit" ? { relation: "edit" as const } : {}),
      ...(evt.view_verdict ? { viewVerdict: evt.view_verdict } : {}),
    });
    opts.setMorphFx((prev) => (prev ? { ...prev, isFinal: true } : prev));
  }
  const foldedSceneView = foldSceneViewStamp(body.scene_view, evt.scene_view);
  const persistence = persistNode(
    buildPersistPayload(evt, body, evtSources, foldedSceneView),
    traceId,
    signal,
  ).then(async (saved) => {
    if (signal.aborted) return;
    if (!saved) {
      if (!immediateReveal) {
        opts.setFailedCandidate(evt.image_data_url);
        throw new Error(
          "The view could not be saved. Your current view is unchanged.",
        );
      }
      return;
    }
    const persisted = buildPersistedPage(
      saved,
      evt,
      body,
      evtSources,
      foldedSceneView,
    );
    const commitArrival = () =>
      applyCommittedPage(
        persisted,
        saved.id,
        evt,
        foldedSceneView,
        strict,
        traceId,
        signal,
        opts,
      );
    if (SPATIAL_TRANSITIONS_ENABLED) {
      await opts.spatialNavigate(
        spatialSource,
        spatialPage(persisted),
        commitArrival,
      );
    } else {
      commitArrival();
    }
  });
  if (!immediateReveal) await persistence;
}

function reportGenerateFailure(
  err: Error,
  strict: boolean,
  errorReported: boolean,
  traceId: string,
  opts: UsePlayGenerateOptions,
): void {
  if (err.name === "AbortError") {
    opts.setMorphFx(null);
    opts.setProgressiveDraft(false);
    return;
  }
  opts.setError(err.message);
  opts.setPhase("error");
  if (!errorReported) {
    hudEmit("sse:error", { message: err.message, trace_id: traceId, t: nowMs() });
  }
  opts.erroredWhileHiddenRef.current =
    !strict &&
    typeof document !== "undefined" &&
    document.visibilityState === "hidden";
  opts.setMorphFx(null);
  opts.setProgressiveDraft(false);
  void fetch("/api/errors", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [TRACE_HEADER]: traceId,
    },
    body: JSON.stringify({
      kind: "client.generate",
      message: err.message,
      stack: err.stack,
      trace_id: traceId,
      source: "client",
    }),
  }).catch(() => {});
}

interface StreamRunState {
  completed: boolean;
  errorReported: boolean;
  lastTitle: string;
  /** The map of a planned place is on the screen until its painting arrives. */
  planned: boolean;
  /** What the sheet shows, and the last turn of the paper. A line of the plan waits until the paper has turned. */
  sheet: PendingSheet;
  shown: boolean;
  /** How the next words come: on a new sheet of the open book, or on the sheet that lies there. */
  turn: Turn;
  turned: Promise<void>;
  saved: Made["saved"];
  /** So many next pages are written with this one. They come after it. */
  next: number;
  /** The id of the finished page, when it is saved. */
  id: Promise<string | null>;
}

function handleErrorEvent(
  evt: Extract<GenerateEvent, { type: "error" }>,
  strict: boolean,
  traceId: string,
  state: StreamRunState,
  opts: UsePlayGenerateOptions,
): never {
  if (strict && evt.candidate_image_data_url) {
    opts.setFailedCandidate(evt.candidate_image_data_url);
  }
  if (typeof evt.session_spend_estimate === "number") {
    opts.setSessionSpend(evt.session_spend_estimate);
  }
  hudEmit("sse:error", {
    message: evt.message,
    detail: evt.detail,
    trace_id: traceId,
    t: nowMs(),
  });
  state.errorReported = true;
  throw new Error(evt.message);
}

/** A draft while the picture is made. The map of a planned place is no blurred draft: it is sharp, and it is a page of its own. */
function showDraft(
  evt: GenerateProgressEvent,
  body: ClientGenerateBody,
  strict: boolean,
  traceId: string,
  state: StreamRunState,
  opts: UsePlayGenerateOptions,
): void {
  if (strict || (SPATIAL_TRANSITIONS_ENABLED && !state.planned)) return;
  opts.setProgressiveDraft(!state.planned);
  hudEmit("sse:progress", { trace_id: traceId, t: nowMs() });
  opts.setPage((prev) => ({
    nodeId: state.planned ? null : prev?.nodeId ?? null,
    sessionId: body.session_id,
    query: body.query,
    title: state.lastTitle,
    imageDataUrl: `data:image/jpeg;base64,${evt.jpeg_b64}`,
  }));
}

/** The words of a page come with a status event, long before its picture. */
function showStatus(
  evt: Extract<GenerateEvent, { type: "status" }>,
  body: ClientGenerateBody,
  strict: boolean,
  traceId: string,
  signal: AbortSignal,
  state: StreamRunState,
  opts: GenerateOptions,
): void {
  hudEmit("sse:status", {
    stage: evt.stage,
    page_title: evt.page_title,
    subject: evt.subject,
    trace_id: traceId,
    t: nowMs(),
  });
  const msg = formatStatusMessage(evt, body, strict);
  if (msg) opts.setStatusMsg(msg);
  showWords(evt, state, signal, opts);
  showStrokes(evt, state, signal, opts);
  if (evt.stage === "painting_place") {
    state.planned = true;
    state.lastTitle = evt.page_title ?? state.lastTitle;
  }
}

async function processSseEvent(
  evt: GenerateEvent,
  body: ClientGenerateBody,
  strict: boolean,
  traceId: string,
  signal: AbortSignal,
  spatialSource: SpatialFrame,
  state: StreamRunState,
  opts: GenerateOptions,
): Promise<void> {
  if (evt.type === "status") {
    showStatus(evt, body, strict, traceId, signal, state, opts);
    return;
  }
  if (evt.type === "progress") {
    showDraft(evt, body, strict, traceId, state, opts);
    return;
  }
  if (evt.type === "final") {
    state.completed = true;
    state.lastTitle = evt.page_title;
    if (evt.lesson) {
      await showLessonPage(evt, body, traceId, signal, state.saved, opts);
      if (!signal.aborted) endLessonPage(evt.lesson, state, opts);
      return;
    }
    await handleFinalEvent(
      evt,
      body,
      strict,
      traceId,
      signal,
      spatialSource,
      opts,
    );
    return;
  }
  if (evt.type === "error") {
    handleErrorEvent(evt, strict, traceId, state, opts);
  }
}

function prepareGenerateRequest(
  body: ClientGenerateBody,
  opts: UsePlayGenerateOptions,
): { ac: AbortController; traceId: string; strict: boolean; spatialSource: SpatialFrame } {
  opts.lastGenerateRef.current = body;
  const strict = body.strict_world === true;
  const spatialSource = spatialPage(opts.pageRef.current);
  opts.spatialCancel();
  if (SPATIAL_TRANSITIONS_ENABLED) opts.setMorphFx(null);
  opts.abortRef.current?.abort();
  const ac = new AbortController();
  opts.abortRef.current = ac;
  opts.setPhase("generating");
  opts.setError(null);
  opts.setFailedCandidate(null);
  opts.setEditVerdictChip(null);
  opts.setStatusMsg(
    body.mode === "tap" ? "Resolving what you tapped…" : "Planning page…",
  );
  const traceId = body.trace_id ?? newTraceId();
  opts.bindTrace(traceId, { announce: true });
  return { ac, traceId, strict, spatialSource };
}

/** A quick reader taps before the page is saved. The next page must know from which one it comes. */
async function fromSavedPage(body: ClientGenerateBody, source: Page | null, opts: GenerateOptions): Promise<ClientGenerateBody> {
  if (!source?.lesson || source.nodeId || body.mode === "query") return body;
  const id = await opts.savingRef.current;
  const saved = id ? { ...body, current_node_id: id } : body;
  opts.lastGenerateRef.current = saved;
  return saved;
}

/** A tap on a page of a book turns to the next sheet at once. A page that was written ahead has its words on it.
 *  Whatever stops the order takes the sheet away: the way back, an uploaded picture or the next order. */
function turnToSheet(body: ClientGenerateBody, source: Page | null, state: StreamRunState, signal: AbortSignal, opts: GenerateOptions): void {
  signal.addEventListener("abort", () => opts.setPending(null));
  if (!source?.lesson || body.mode !== "tap") return;
  const { plan } = body;
  state.sheet.title = plan?.page_title ?? body.prefetched_subject ?? null;
  if (plan) state.sheet.lesson = { text: plan.text, labels: plan.labels, style: plan.style };
  state.turned = turnPage("next", () => showSheet(state, signal, opts), true).then(paperIsFlat);
}

function showSheet(state: StreamRunState, signal: AbortSignal, opts: GenerateOptions): void {
  if (signal.aborted) return;
  state.shown = true;
  opts.setPending({ ...state.sheet });
}

/** The words come twice: while the plan is written, and again with the order for the picture. */
function showWords(evt: GenerateStatusEvent, state: StreamRunState, signal: AbortSignal, opts: GenerateOptions): void {
  const { lesson = null, page_title: title = null } = evt;
  const old = state.sheet;
  if (!lesson || (title === old.title && lesson.text === old.lesson?.text && lesson.labels.join() === old.lesson.labels.join())) return;
  state.sheet = { ...old, title, lesson };
  const { turn } = state;
  state.turn = "ink";
  const turned = turnPage(turn, () => showSheet(state, signal, opts), !state.shown);
  state.turned = turn === "ink" ? turned : turned.then(paperIsFlat);
}

/** A plan that is ready comes in one piece. It draws itself in about four seconds, line by line. */
const LINE_MS = 90, PLAN_MS = 4000;

function showStrokes({ strokes }: GenerateStatusEvent, state: StreamRunState, signal: AbortSignal, opts: GenerateOptions): void {
  if (!strokes?.length) return;
  const step = Math.min(LINE_MS, PLAN_MS / strokes.length);
  const drawn = strokes.map((stroke, i): SheetStroke => (i ? { ...stroke, after: Math.round(i * step) } : stroke));
  state.sheet = { ...state.sheet, strokes: [...state.sheet.strokes, ...drawn] };
  void state.turned.then(() => { if (!state.completed) showSheet(state, signal, opts); });
}

/** The page is there. Its next pages can still come: they go on when the reader taps, and nobody waits for them. */
function endLessonPage({ labels, drawing }: Lesson, state: StreamRunState, opts: GenerateOptions): void {
  opts.setPhase("ready");
  opts.setStatusMsg(null);
  opts.abortRef.current = null;
  state.id = opts.savingRef.current;
  // Without a pencil plan the next writer needs the painting. Then nobody writes ahead with this order.
  if (drawing) void state.id.then((id) => { if (id) opts.plans.start(id, labels.slice(0, state.next)); });
}

function keepPlan(evt: GeneratePlannedEvent, state: StreamRunState, opts: GenerateOptions): void {
  if (evt.session_spend_estimate) opts.setSessionSpend(evt.session_spend_estimate);
  void state.id.then((id) => { if (id) opts.plans.keep(id, evt); });
}

function newRun(asked: ClientGenerateBody, made: Partial<Made>, opts: GenerateOptions): StreamRunState {
  return {
    completed: false,
    errorReported: false,
    lastTitle: asked.query,
    planned: false,
    sheet: { title: null, lesson: null, strokes: [] },
    shown: false,
    // A typed question can also be about a place. Its sheet turns when the first words come.
    turn: opts.pageRef.current?.lesson && asked.mode === "query" ? "next" : "ink",
    turned: Promise.resolve(),
    saved: made.saved,
    next: made.events ? 0 : opts.plans.count,
    id: Promise.resolve(null),
  };
}

/** The events of a page that is made already, or of a new order. */
async function* pageEvents(
  body: ClientGenerateBody,
  made: Partial<Made>,
  traceId: string,
  signal: AbortSignal,
  state: StreamRunState,
  opts: GenerateOptions,
): AsyncGenerator<GenerateEvent> {
  const order = state.next ? { ...body, plan_next: state.next } : body;
  for await (const evt of made.events ?? eventsOf(fetchGenerateStream(order, traceId, signal))) {
    if (evt.type === "planned") keepPlan(evt, state, opts);
    else yield evt;
  }
}

async function executeGenerateRequest(
  asked: ClientGenerateBody,
  opts: GenerateOptions,
  made: Partial<Made>,
): Promise<void> {
  const sourcePage = opts.pageRef.current;
  const { ac, traceId, strict, spatialSource } = prepareGenerateRequest(asked, opts);
  const runState = newRun(asked, made, opts);
  turnToSheet(asked, sourcePage, runState, ac.signal, opts);
  const isStale = () => ac.signal.aborted || opts.abortRef.current !== ac;
  try {
    const body = await fromSavedPage(asked, sourcePage, opts);
    for await (const sent of pageEvents(body, made, traceId, ac.signal, runState, opts)) {
      if (isStale()) return;
      const evt = keepLesson(keepFailedMark(sent, body, sourcePage), body, sourcePage);
      await processSseEvent(
        evt,
        body,
        strict,
        traceId,
        ac.signal,
        spatialSource,
        runState,
        opts,
      );
    }
    if (isStale()) return;
    if ((strict || SPATIAL_TRANSITIONS_ENABLED) && !runState.completed) {
      throw new Error(
        "Generation ended before verification. Your world is unchanged.",
      );
    }
    opts.setPhase("ready");
    opts.setStatusMsg(null);
  } catch (err) {
    if (isStale()) return;
    if (runState.planned) opts.setPage(sourcePage);
    reportGenerateFailure(err as Error, strict, runState.errorReported, traceId, opts);
    void turnPage("back", () => opts.setPending(null));
  }
}

export function usePlayGenerate(opts: UsePlayGenerateOptions) {
  const {
    abortRef,
    lastGenerateRef,
    erroredWhileHiddenRef,
    pageRef,
    plans,
    bindTrace,
    spatialNavigate,
    spatialCancel,
    setPhase,
    setError,
    setFailedCandidate,
    setEditVerdictChip,
    setStatusMsg,
    setProgressiveDraft,
    setSessionSpend,
    setPage,
    setHistory,
    setMorphFx,
    setLocalizeStatus,
    setPending,
  } = opts;
  const savingRef = useRef<Promise<string | null>>(Promise.resolve(null));

  const generate = useCallback(
    (body: ClientGenerateBody, made: Partial<Made> = {}) =>
      executeGenerateRequest(body, {
        abortRef,
        lastGenerateRef,
        erroredWhileHiddenRef,
        pageRef,
        plans,
        bindTrace,
        spatialNavigate,
        spatialCancel,
        setPhase,
        setError,
        setFailedCandidate,
        setEditVerdictChip,
        setStatusMsg,
        setProgressiveDraft,
        setSessionSpend,
        setPage,
        setHistory,
        setMorphFx,
        setLocalizeStatus,
        setPending,
        savingRef,
      }, made),
    [
      abortRef,
      lastGenerateRef,
      erroredWhileHiddenRef,
      pageRef,
      plans,
      bindTrace,
      spatialNavigate,
      spatialCancel,
      setPhase,
      setError,
      setFailedCandidate,
      setEditVerdictChip,
      setStatusMsg,
      setProgressiveDraft,
      setSessionSpend,
      setPage,
      setHistory,
      setMorphFx,
      setLocalizeStatus,
      setPending,
    ],
  );

  const retryLast = useCallback(() => {
    const last = lastGenerateRef.current;
    if (!last) return;
    const { trace_id: _dropped, ...rest } = last;
    void generate(rest);
  }, [generate, lastGenerateRef]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (!erroredWhileHiddenRef.current) return;
      erroredWhileHiddenRef.current = false;
      if (lastGenerateRef.current) retryLast();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [retryLast, erroredWhileHiddenRef, lastGenerateRef]);

  return { generate, retryLast };
}
