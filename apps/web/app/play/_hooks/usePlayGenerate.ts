import { useCallback, useEffect } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type {
  Citation,
  GenerateEvent,
  GenerateFinalEvent,
  GenerateProgressEvent,
  GenerateStage,
  GenerateStatusEvent,
  SceneView,
} from "@openflipbook/config";
import type { MorphFx } from "@/hooks/useImageMorph";
import type { SpatialFrame } from "@/lib/spatial-transition";
import { SPATIAL_TRANSITIONS_ENABLED, spatialPage } from "@/lib/spatial-mode";
import { formatEditVerdict } from "@/lib/edit-verdict";
import { buildPersistPayload, checkStrictFinal, fetchGenerateStream } from "../_lib/generate-stream";
import { playNodeUrl } from "@/lib/play-url";
import { foldSceneViewStamp, isFailedCheckPage, withEstimatedView, type Page } from "@/lib/session-pages";
import { sseData } from "@/lib/sse";
import { TRACE_HEADER, emit as hudEmit, newTraceId, nowMs } from "@/lib/trace";
import {
  persistNode,
  triggerExtraction,
  type ClientGenerateBody,
  type PersistedNodeResult,
  type Phase,
} from "@/app/play/_lib/play-helpers";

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

export interface UsePlayGenerateOptions {
  abortRef: MutableRefObject<AbortController | null>;
  lastGenerateRef: MutableRefObject<ClientGenerateBody | null>;
  erroredWhileHiddenRef: MutableRefObject<boolean>;
  pageRef: MutableRefObject<Page | null>;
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

function buildPersistedPage(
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
  opts.setHistory((prev) => {
    const existingIdx = prev.items.findIndex((p) => p.nodeId === savedId);
    const items =
      existingIdx >= 0
        ? prev.items.map((p, i) => (i === existingIdx ? persisted : p))
        : [...prev.items, persisted];
    const trail = [...prev.trail.slice(0, prev.trailIdx + 1), savedId];
    return { items, trail, trailIdx: trail.length - 1 };
  });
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

async function processSseEvent(
  evt: GenerateEvent,
  body: ClientGenerateBody,
  strict: boolean,
  traceId: string,
  signal: AbortSignal,
  spatialSource: SpatialFrame,
  state: StreamRunState,
  opts: UsePlayGenerateOptions,
): Promise<void> {
  if (evt.type === "status") {
    hudEmit("sse:status", {
      stage: evt.stage,
      page_title: evt.page_title,
      subject: evt.subject,
      trace_id: traceId,
      t: nowMs(),
    });
    const msg = formatStatusMessage(evt, body, strict);
    if (msg) opts.setStatusMsg(msg);
    if (evt.stage === "painting_place") {
      state.planned = true;
      state.lastTitle = evt.page_title ?? state.lastTitle;
    }
    return;
  }
  if (evt.type === "progress") {
    showDraft(evt, body, strict, traceId, state, opts);
    return;
  }
  if (evt.type === "final") {
    state.completed = true;
    state.lastTitle = evt.page_title;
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

async function executeGenerateRequest(
  body: ClientGenerateBody,
  opts: UsePlayGenerateOptions,
): Promise<void> {
  const sourcePage = opts.pageRef.current;
  const { ac, traceId, strict, spatialSource } = prepareGenerateRequest(body, opts);
  const runState: StreamRunState = {
    completed: false,
    errorReported: false,
    lastTitle: body.query,
    planned: false,
  };
  const isStale = () => ac.signal.aborted || opts.abortRef.current !== ac;
  try {
    const stream = await fetchGenerateStream(body, traceId, ac.signal);
    for await (const payload of sseData(stream)) {
      if (isStale()) return;
      const evt = keepFailedMark(JSON.parse(payload) as GenerateEvent, body, sourcePage);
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
  }
}

export function usePlayGenerate(opts: UsePlayGenerateOptions) {
  const {
    abortRef,
    lastGenerateRef,
    erroredWhileHiddenRef,
    pageRef,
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
  } = opts;

  const generate = useCallback(
    (body: ClientGenerateBody) =>
      executeGenerateRequest(body, {
        abortRef,
        lastGenerateRef,
        erroredWhileHiddenRef,
        pageRef,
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
      }),
    [
      abortRef,
      lastGenerateRef,
      erroredWhileHiddenRef,
      pageRef,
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
