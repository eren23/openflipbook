import { useEffect, useRef } from "react";
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import type {
  Autonomy,
  ClipPlaybackState,
  Entity,
  EntityBBox,
  GenerateRequestBody,
  ImageTier,
  MapCrop,
  ObserverPose,
  ViewLevel,
  WorldEntityGeo,
} from "@openflipbook/config";
import type { ClickDetailResult } from "@/components/PlayPage/ClickDetailPopover";
import type { MorphFx } from "@/hooks/useImageMorph";
import {
  isHoverResolved,
  PREFETCH_LRU_MAX,
  PREFETCH_PER_PAGE,
  type PrefetchEntry,
} from "@/hooks/usePrefetchCache";
import { dragToRegion, type EditRegionBox } from "@/lib/edit-mask";
import { entityAtPoint } from "@/lib/entity-hit";
import {
  geoTapRequest,
  regionBoxFor,
  wideRegionCut,
  type GeoTap,
  type GeoTapOverride,
} from "@/lib/geo-tap";
import { resolveOutputLocale, type SupportedLocale } from "@/lib/i18n";
import {
  annotateClickPoint,
  annotateStroke,
  normalizeClickOnImage,
  objectContainRect,
  summarizeStroke,
  type NormalizedClick,
} from "@/lib/image-click";
import {
  CONDITION_REF_LIMIT,
  cropRegionRect,
  trimRefs,
  buildConditionRefs,
  diveOriginPx,
  orderedRefs,
  REGION_FRAC,
} from "@/lib/image-condition";
import { renderLayoutControl, type LayoutControl } from "@/lib/layout-control";
import { cityCropSource, pinnedReferenceSource } from "@/lib/place-refs";
import { placeCandidates } from "@/lib/place-selection";
import {
  EDIT_REGION_ENABLED,
  layoutControlDataUrl,
  TAP_ENTER_DIRECT_ENABLED,
  WORLD_LAYOUT_CONTROL_ENABLED,
  type ClientGenerateBody,
  type Phase,
} from "@/app/play/_lib/play-helpers";
import {
  buildLessonTapBody,
  buildTapGenerateBody,
  isHoverPointEnterable,
  isRootMapPage,
  sourceKindForPage,
  resolveWorldTapRouting,
  type PlaceIntent,
  type WorldResolvedClick,
} from "@/app/play/_lib/play-tap-body";
import { sceneCloseupSpec, type SceneCloseupSpec } from "@/lib/scene-closeup";
import { failedCheckChip, isFailedCheckPage, type Page } from "@/lib/session-pages";
import { SPATIAL_TRANSITIONS_ENABLED } from "@/lib/spatial-mode";
import { emit as hudEmit, nowMs } from "@/lib/trace";
import { toAbsoluteEntities } from "@/lib/world-geometry";
import { findRevisitTarget } from "@/lib/world-mode";

interface HistoryState {
  items: Page[];
  trail: string[];
  trailIdx: number;
}

interface StyleAnchor {
  nodeId: string;
  style: string;
}

interface ClickDetailPromptArgs {
  xPx: number;
  yPx: number;
  entities: WorldEntityGeo[];
  crop: MapCrop;
  initial: {
    observer: ObserverPose;
    level: ViewLevel;
    focusLabel: string;
    canSubmap: boolean;
    mode: "scene" | "submap";
  };
}

interface ObjectClipFocus {
  x_pct: number;
  y_pct: number;
  subject: string;
  action: string;
}

export interface UsePlayImageInteractionsOptions {
  imgRef: RefObject<HTMLImageElement | null>;
  page: Page | null;
  phase: Phase;
  sessionId: string;
  imageTier: ImageTier;
  loopWire: Partial<GenerateRequestBody>;
  devModel: string | null;
  editMode: boolean;
  outputLocale: SupportedLocale;
  clipStatus: ClipPlaybackState["status"];
  styleAnchor: StyleAnchor | null;
  worldEnabled: boolean;
  worldAutonomy: Autonomy;
  worldDomLabels: boolean;
  inspectMode: boolean;
  history: HistoryState;
  geoEntities: WorldEntityGeo[];
  geoBounds: MapCrop;
  worldEntities: Entity[];
  bucketKey: (nodeId: string | null, x: number, y: number) => string;
  generate: (body: ClientGenerateBody) => Promise<void>;
  selectFromMap: (nodeId: string) => void;
  /** Open the page of the word at this point of the drawing. False: no word is there. */
  openSpot: (at: NormalizedClick) => boolean;
  setLife: (on: boolean) => void;
  promptForHint: (xPx: number, yPx: number, question?: string) => Promise<string | null>;
  promptForClickDetail: (args: ClickDetailPromptArgs) => Promise<ClickDetailResult | null>;
  pinnedRenderModeRef: MutableRefObject<"place_submap" | "place_closeup" | null>;
  placeIntentRef: MutableRefObject<PlaceIntent | null>;
  spatialPendingRef: MutableRefObject<boolean>;
  clickInFlightRef: MutableRefObject<boolean>;
  strokeActiveRef: MutableRefObject<boolean>;
  strokePointsRef: MutableRefObject<NormalizedClick[]>;
  lifeModeRef: MutableRefObject<boolean>;
  noteDirtyRef: MutableRefObject<boolean>;
  wanderingRef: MutableRefObject<boolean>;
  startObjectClipRef: MutableRefObject<
    ((focus: ObjectClipFocus, image: string, title: string) => void) | null
  >;
  editDragStartRef: MutableRefObject<{ x: number; y: number } | null>;
  prefetchCacheRef: MutableRefObject<Map<string, PrefetchEntry>>;
  prefetchCurrentKeyRef: MutableRefObject<string | null>;
  prefetchInflightRef: MutableRefObject<Map<string, AbortController>>;
  prefetchPerPageCountRef: MutableRefObject<Map<string, number>>;
  prefetchTimerRef: MutableRefObject<number | null>;
  setSelectedPlaceId: Dispatch<SetStateAction<string | null>>;
  setInspectorOpen: Dispatch<SetStateAction<boolean>>;
  setPlaceChoice: Dispatch<
    SetStateAction<{ places: WorldEntityGeo[]; click: NormalizedClick } | null>
  >;
  setClickRipple: Dispatch<SetStateAction<{ xPx: number; yPx: number; key: number } | null>>;
  setBlankTap: Dispatch<SetStateAction<{ xPx: number; yPx: number; key: number } | null>>;
  setMorphFx: Dispatch<SetStateAction<MorphFx | null>>;
  setHoverPos: Dispatch<SetStateAction<{ xPx: number; yPx: number; enterable?: boolean } | null>>;
  setEditDragRect: Dispatch<
    SetStateAction<{ left: number; top: number; width: number; height: number } | null>
  >;
  setEditRegion: Dispatch<SetStateAction<EditRegionBox | null>>;
  setEditVerdictChip: Dispatch<
    SetStateAction<{ text: string; revertTo: string | null } | null>
  >;
  setStrokeState: Dispatch<
    SetStateAction<{ points: NormalizedClick[]; pxPoints: { x: number; y: number }[] } | null>
  >;
}

interface PrefetchPayload {
  subject?: string;
  style?: string;
  subject_context?: string;
  groundable?: boolean;
  confidence?: number;
  point?: { x: number; y: number } | null;
  bbox?: { x: number; y: number; w: number; h: number } | null;
  enter_as?: string;
  place_form?: string;
}

type ClickMetaResolution =
  | {
      cancelled: false;
      hint: string;
      geoOverride: GeoTapOverride | undefined;
      worldResolved: WorldResolvedClick | null;
    }
  | { cancelled: true };

type ResolveClickRemoteFn = (
  xPct: number,
  yPct: number,
) => Promise<WorldResolvedClick | null>;

function assignOptionalPrefetchMeta(
  target: PrefetchEntry,
  data: PrefetchPayload,
): void {
  if (data.point) target.point = data.point;
  if (data.bbox) target.bbox = data.bbox;
  if (typeof data.enter_as === "string") target.enter_as = data.enter_as;
  if (typeof data.place_form === "string" && data.place_form) {
    target.place_form = data.place_form;
  }
}

function mergePrefetchPayload(
  prior: PrefetchEntry | undefined,
  data: PrefetchPayload & { subject: string },
): PrefetchEntry {
  const next: PrefetchEntry = {
    ...(prior ?? {}),
    subject: data.subject,
    style: data.style ?? "",
    subject_context: data.subject_context ?? "",
  };
  if (typeof data.groundable === "boolean") next.groundable = data.groundable;
  if (typeof data.confidence === "number") next.confidence = data.confidence;
  assignOptionalPrefetchMeta(next, data);
  return next;
}

function evictPrefetchLru(cache: Map<string, PrefetchEntry>): void {
  while (cache.size > PREFETCH_LRU_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

async function fetchWorldMapFallback(
  sessionId: string,
  geoEntities: WorldEntityGeo[],
  geoBounds: MapCrop,
): Promise<{ entities: WorldEntityGeo[]; bounds: MapCrop }> {
  if (geoEntities.length > 0) return { entities: geoEntities, bounds: geoBounds };
  const fresh = (await fetch(`/api/world/${encodeURIComponent(sessionId)}/map`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)) as { entities?: WorldEntityGeo[]; bounds?: MapCrop } | null;
  if (fresh?.entities?.length && fresh.bounds) {
    return { entities: fresh.entities, bounds: fresh.bounds };
  }
  return { entities: geoEntities, bounds: geoBounds };
}

function resolveStyleRefUrl(
  styleAnchor: StyleAnchor | null,
  history: HistoryState,
): string | null {
  return (
    (styleAnchor
      ? history.items.find((p) => p.nodeId === styleAnchor.nodeId)?.imageDataUrl
      : null) ??
    history.items.find((p) => p.parentId == null)?.imageDataUrl ??
    null
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function beginTapMorphFx(
  opts: UsePlayImageInteractionsOptions,
  origin: { x: number; y: number },
  currentImage: string,
  dive?: boolean,
): void {
  if (!SPATIAL_TRANSITIONS_ENABLED) {
    opts.setMorphFx({
      ox: origin.x,
      oy: origin.y,
      prevImg: currentImage,
      nextImg: null,
      phase: "wait",
      isFinal: false,
      startedAt: nowMs(),
      reduceMotion: prefersReducedMotion(),
      ...(dive !== undefined ? { dive } : {}),
    });
  }
  hudEmit("morph:start", { ox: origin.x, oy: origin.y, t: nowMs() });
}

function computeDiveOrigin(
  img: HTMLImageElement,
  rect: DOMRect,
  px: number,
  py: number,
  click: NormalizedClick,
  willZoom: boolean,
): { x: number; y: number } {
  if (!willZoom) return { x: px, y: py };
  const content = objectContainRect(
    rect.width,
    rect.height,
    img.naturalWidth,
    img.naturalHeight,
  );
  if (!content) return { x: px, y: py };
  return diveOriginPx(click.x_pct, click.y_pct, REGION_FRAC, content);
}

function buildEditorCrop(
  previewTap: GeoTap,
  previewObserver: ObserverPose,
  geoEntities: WorldEntityGeo[],
): MapCrop {
  const focusEnt = geoEntities.find((e) => e.id === previewTap.focus_id);
  const fx = focusEnt?.pos.x ?? previewObserver.pos.x;
  const fy = focusEnt?.pos.y ?? previewObserver.pos.y;
  const cx = (previewObserver.pos.x + fx) / 2;
  const cy = (previewObserver.pos.y + fy) / 2;
  const span =
    Math.max(
      Math.abs(previewObserver.pos.x - fx),
      Math.abs(previewObserver.pos.y - fy),
      focusEnt?.footprint.w ?? 10,
    ) * 2.5;
  return { x: cx - span / 2, y: cy - span / 2, w: span, h: span };
}

async function resolveSemiAutoClick(args: {
  evt: MouseEvent;
  img: HTMLImageElement;
  click: NormalizedClick;
  hint: string;
  geoOverride: GeoTapOverride | undefined;
  opts: UsePlayImageInteractionsOptions;
  resolveClickRemote: ResolveClickRemoteFn;
}): Promise<ClickMetaResolution> {
  const { evt, img, click, opts, resolveClickRemote } = args;
  const worldResolved = await resolveClickRemote(click.x_pct, click.y_pct);
  const questions = (worldResolved?.clarifiers ?? []).join("  ·  ");
  if (!questions) {
    return {
      cancelled: false,
      hint: args.hint,
      geoOverride: args.geoOverride,
      worldResolved,
    };
  }
  const rect = img.getBoundingClientRect();
  const raw = await opts.promptForHint(
    evt.clientX - rect.left,
    evt.clientY - rect.top,
    questions,
  );
  if (raw === null) return { cancelled: true };
  return {
    cancelled: false,
    hint: raw,
    geoOverride: args.geoOverride,
    worldResolved,
  };
}

async function loadMetaPreviewTap(
  opts: UsePlayImageInteractionsOptions,
  page: Page,
  click: NormalizedClick,
): Promise<{ tap: GeoTap; observer: ObserverPose; entities: WorldEntityGeo[] } | null> {
  if (!opts.worldEnabled) return null;
  const mapData = await fetchWorldMapFallback(opts.sessionId, opts.geoEntities, opts.geoBounds);
  if (mapData.entities.length === 0) return null;
  const tap = geoTapRequest(
    mapData,
    page.nodeId ?? "",
    click,
    16 / 9,
    undefined,
    page.sceneView,
    { isRoot: isRootMapPage(page, mapData.entities) },
  );
  const observer = tap?.scene_view.observer ?? null;
  return tap && observer ? { tap, observer, entities: mapData.entities } : null;
}

async function resolveMetaClick(args: {
  evt: MouseEvent;
  img: HTMLImageElement;
  click: NormalizedClick;
  page: Page;
  geoOverride: GeoTapOverride | undefined;
  opts: UsePlayImageInteractionsOptions;
}): Promise<ClickMetaResolution> {
  const { evt, img, click, page, opts } = args;
  const rect = img.getBoundingClientRect();
  const px = evt.clientX - rect.left;
  const py = evt.clientY - rect.top;
  const preview = await loadMetaPreviewTap(opts, page, click);
  if (!preview) {
    const raw = await opts.promptForHint(px, py);
    if (raw === null) return { cancelled: true };
    return { cancelled: false, hint: raw, geoOverride: args.geoOverride, worldResolved: null };
  }
  const detail = await opts.promptForClickDetail({
    xPx: px,
    yPx: py,
    entities: preview.tap.layout_entities,
    crop: buildEditorCrop(preview.tap, preview.observer, preview.entities),
    initial: {
      observer: preview.observer,
      level: preview.tap.scene_view.level,
      focusLabel: preview.tap.focus_label ?? "here",
      canSubmap: false,
      mode: "scene",
    },
  });
  if (detail === null) return { cancelled: true };
  return {
    cancelled: false,
    hint: detail.note,
    geoOverride: {
      observer: detail.observer,
      level: detail.level,
      ...(detail.view ? { view: detail.view } : {}),
    },
    worldResolved: null,
  };
}

async function resolveMetaOrSemiClick(args: {
  evt: MouseEvent;
  img: HTMLImageElement;
  click: NormalizedClick;
  page: Page;
  selectedPlace: WorldEntityGeo | undefined;
  placeIntent: PlaceIntent | null;
  opts: UsePlayImageInteractionsOptions;
  resolveClickRemote: ResolveClickRemoteFn;
}): Promise<ClickMetaResolution> {
  const { evt, opts, placeIntent, selectedPlace } = args;
  const hint = placeIntent?.note ?? "";
  const geoOverride = placeIntent?.override;
  const isMeta = evt.metaKey || evt.ctrlKey;
  if (isMeta) {
    return resolveMetaClick({
      evt,
      img: args.img,
      click: args.click,
      page: args.page,
      geoOverride,
      opts,
    });
  }
  if (opts.worldEnabled && opts.worldAutonomy === "semi" && !selectedPlace) {
    return resolveSemiAutoClick({
      evt,
      img: args.img,
      click: args.click,
      hint,
      geoOverride,
      opts,
      resolveClickRemote: args.resolveClickRemote,
    });
  }
  return { cancelled: false, hint, geoOverride, worldResolved: null };
}

function maybeAttachLayoutControl(
  condition: { urls: string[]; roles: string[] },
  worldTap: GeoTap | null,
  geoEntities: WorldEntityGeo[],
): { condition: { urls: string[]; roles: string[] }; layoutControl: LayoutControl | null } {
  if (
    !WORLD_LAYOUT_CONTROL_ENABLED ||
    !condition.urls.length ||
    worldTap?.kind !== "scene" ||
    !worldTap.scene_view.observer
  ) {
    return { condition, layoutControl: null };
  }
  const frameParentId =
    geoEntities.find((e) => e.id === worldTap.focus_id)?.parent_id ?? null;
  const rendered = renderLayoutControl(
    toAbsoluteEntities(geoEntities, geoEntities),
    worldTap.scene_view.observer,
    480,
    270,
    frameParentId,
    0,
    true,
  );
  const url = rendered.visible.length ? layoutControlDataUrl(rendered) : null;
  if (!url) return { condition, layoutControl: null };
  const kept = trimRefs(condition, CONDITION_REF_LIMIT - 1);
  return {
    condition: {
      urls: [...kept.urls, url],
      roles: [...kept.roles, "layout"],
    },
    layoutControl: rendered,
  };
}

function capturePointerSafe(img: HTMLImageElement, pointerId: number): void {
  try {
    img.setPointerCapture(pointerId);
  } catch {
    /* no-op */
  }
}

function releasePointerSafe(img: HTMLImageElement, pointerId: number): void {
  try {
    img.releasePointerCapture(pointerId);
  } catch {
    /* no-op */
  }
}

async function annotateClickSafely(
  currentImage: string,
  click: NormalizedClick,
  nodeId: string | null,
): Promise<string> {
  try {
    return await annotateClickPoint(currentImage, click.x_pct, click.y_pct, nodeId);
  } catch {
    return currentImage;
  }
}

async function annotateStrokeSafely(
  currentImage: string,
  summary: NonNullable<ReturnType<typeof summarizeStroke>>,
  nodeId: string | null,
): Promise<string> {
  try {
    return await annotateStroke(currentImage, summary, nodeId);
  } catch {
    return currentImage;
  }
}

function warnIfFailedCheckPage(
  page: Page,
  opts: UsePlayImageInteractionsOptions,
): boolean {
  const chip = failedCheckChip(page);
  if (chip) opts.setEditVerdictChip(chip);
  return chip !== null;
}

export function buildStrokeTapBody(
  page: Page,
  annotated: string,
  click: NormalizedClick,
  currentImage: string,
  opts: UsePlayImageInteractionsOptions,
): ClientGenerateBody {
  const styleRefUrl = resolveStyleRefUrl(opts.styleAnchor, opts.history);
  const strokeCondition = orderedRefs({
    parent: currentImage,
    style: styleRefUrl !== currentImage ? styleRefUrl : null,
  });
  return {
    query: page.query,
    aspect_ratio: "16:9",
    web_search: true,
    session_id: page.sessionId,
    current_node_id: page.nodeId ?? "",
    mode: "tap",
    image: annotated,
    parent_query: page.query,
    parent_title: page.title,
    source_kind: sourceKindForPage(page),
    click,
    click_hint:
      "User circled / annotated this region with a freehand stroke. Treat the stroked area as the focus.",
    image_tier: opts.imageTier,
    ...opts.loopWire,
    ...(opts.devModel ? { image_model: opts.devModel } : {}),
    output_locale: resolveOutputLocale(opts.outputLocale),
    ...(strokeCondition.urls.length
      ? {
          condition_image_urls: strokeCondition.urls,
          condition_roles: strokeCondition.roles,
        }
      : {}),
    ...(opts.styleAnchor ? { session_style_anchor: opts.styleAnchor.style } : {}),
  };
}

async function commitStrokeTap(
  img: HTMLImageElement,
  page: Page,
  currentImage: string,
  opts: UsePlayImageInteractionsOptions,
): Promise<void> {
  const snapPoints = opts.strokePointsRef.current;
  const release = () => {
    opts.strokePointsRef.current = [];
    opts.setStrokeState(null);
  };
  const summary = snapPoints.length >= 4 ? summarizeStroke(snapPoints) : null;
  const blocked =
    !summary ||
    opts.clickInFlightRef.current ||
    opts.spatialPendingRef.current ||
    warnIfFailedCheckPage(page, opts);
  if (blocked) {
    opts.strokeActiveRef.current = false;
    release();
    return;
  }
  const click = summary.centroid;
  opts.clickInFlightRef.current = true;
  const rect = img.getBoundingClientRect();
  const px = click.x_pct * rect.width;
  const py = click.y_pct * rect.height;
  opts.setClickRipple({ xPx: px, yPx: py, key: Date.now() });
  beginTapMorphFx(opts, { x: px, y: py }, currentImage);
  const annotated = await annotateStrokeSafely(currentImage, summary, page.nodeId);
  release();
  void opts.generate(buildStrokeTapBody(page, annotated, click, currentImage, opts));
}

async function handleLifeModeClick(args: {
  evt: MouseEvent;
  img: HTMLImageElement;
  click: NormalizedClick;
  page: Page;
  currentImage: string;
  opts: UsePlayImageInteractionsOptions;
  resolveClickRemote: ResolveClickRemoteFn;
}): Promise<void> {
  const { evt, img, click, page, currentImage, opts, resolveClickRemote } = args;
  opts.setLife(false);
  const rect = img.getBoundingClientRect();
  const action = await opts.promptForHint(
    evt.clientX - rect.left,
    evt.clientY - rect.top,
    "What should it do? Enter lets it choose.",
  );
  if (action === null) return;
  const subject =
    entityAtPoint(opts.worldEntities, page.nodeId ?? null, click.x_pct, click.y_pct)?.entity.name ??
    (await resolveClickRemote(click.x_pct, click.y_pct))?.subject ??
    "";
  opts.startObjectClipRef.current?.(
    { x_pct: click.x_pct, y_pct: click.y_pct, subject, action: action.trim() },
    currentImage,
    page.title,
  );
}

function canRevisitClick(args: {
  evt: MouseEvent;
  placeIntent: PlaceIntent | null;
  pinnedRenderMode: "place_submap" | "place_closeup" | null;
  worldEnabled: boolean;
}): boolean {
  return (
    args.worldEnabled &&
    !args.evt.metaKey &&
    !args.evt.ctrlKey &&
    !args.pinnedRenderMode &&
    !args.placeIntent?.newView
  );
}

/** The places that a tap at this point of the open picture can select. */
function placesAt(opts: UsePlayImageInteractionsOptions, page: Page, point: NormalizedClick): WorldEntityGeo[] {
  if (!opts.worldEnabled) return [];
  return placeCandidates(opts.geoEntities, opts.worldEntities, page.nodeId ?? "", page.sceneView, point);
}

function tryRevisitTarget(args: {
  evt: MouseEvent;
  click: NormalizedClick;
  page: Page;
  selectedPlace: WorldEntityGeo | undefined;
  placeIntent: PlaceIntent | null;
  pinnedRenderMode: "place_submap" | "place_closeup" | null;
  opts: UsePlayImageInteractionsOptions;
}): string | null {
  const { evt, click, page, selectedPlace, placeIntent, pinnedRenderMode, opts } = args;
  if (!canRevisitClick({ evt, placeIntent, pinnedRenderMode, worldEnabled: opts.worldEnabled })) {
    return null;
  }
  // A tap that zooms first always saves a map view, also from inside a street view.
  const kind = TAP_ENTER_DIRECT_ENABLED || placeIntent || page.sceneView?.closeup ? "scene" : "map";
  const target = selectedPlace && {
    geoId: selectedPlace.id,
    kind,
    covers: (point: NormalizedClick) => {
      const hits = placesAt(opts, page, point);
      return hits.length === 1 && hits[0]?.id === selectedPlace.id;
    },
  };
  return findRevisitTarget(opts.history.items, page.nodeId, click, undefined, target);
}

function isClickBlocked(opts: UsePlayImageInteractionsOptions): boolean {
  if (opts.phase === "generating" || opts.spatialPendingRef.current || opts.editMode || opts.clickInFlightRef.current) {
    return true;
  }
  if (opts.strokeActiveRef.current) {
    opts.strokeActiveRef.current = false;
    return true;
  }
  return false;
}

function tryInspectHit(
  opts: UsePlayImageInteractionsOptions,
  hits: WorldEntityGeo[],
  placeIntent: PlaceIntent | null,
): boolean {
  if (!opts.worldEnabled || !opts.inspectMode || placeIntent) return false;
  if (!opts.noteDirtyRef.current || window.confirm("Discard unsaved note changes?")) {
    opts.setSelectedPlaceId(hits[0]?.id ?? null);
    opts.setInspectorOpen(true);
  }
  return true;
}

function selectHitOrOpenOverlay(args: {
  click: NormalizedClick;
  page: Page;
  placeIntent: PlaceIntent | null;
  pinnedRenderMode: "place_submap" | "place_closeup" | null;
  opts: UsePlayImageInteractionsOptions;
}): { handled: true } | { handled: false; selectedPlace: WorldEntityGeo | undefined } {
  const { click, page, placeIntent, pinnedRenderMode, opts } = args;
  const hits = placesAt(opts, page, click);
  if (tryInspectHit(opts, hits, placeIntent)) return { handled: true };
  if (hits.length > 1 && !placeIntent && !pinnedRenderMode) {
    opts.setPlaceChoice({ places: hits, click });
    return { handled: true };
  }
  const selectedPlace = placeIntent
    ? opts.geoEntities.find((e) => e.id === placeIntent.id)
    : hits[0];
  return { handled: false, selectedPlace };
}

async function handleImageClick(
  evt: MouseEvent,
  img: HTMLImageElement,
  page: Page,
  currentImage: string,
  opts: UsePlayImageInteractionsOptions,
  resolveClickRemote: ResolveClickRemoteFn,
): Promise<void> {
  const pinnedRenderMode = opts.pinnedRenderModeRef.current;
  opts.pinnedRenderModeRef.current = null;
  const placeIntent = opts.placeIntentRef.current;
  opts.placeIntentRef.current = null;
  if (isClickBlocked(opts)) return;
  const click = normalizeClickOnImage(evt, img);
  if (!click) return;
  if (!opts.inspectMode && warnIfFailedCheckPage(page, opts)) return;
  if (opts.lifeModeRef.current) {
    await handleLifeModeClick({ evt, img, click, page, currentImage, opts, resolveClickRemote });
    return;
  }
  const selection = selectHitOrOpenOverlay({ click, page, placeIntent, pinnedRenderMode, opts });
  if (selection.handled) return;

  opts.clickInFlightRef.current = true;
  const revisitId = tryRevisitTarget({
    evt,
    click,
    page,
    selectedPlace: selection.selectedPlace,
    placeIntent,
    pinnedRenderMode,
    opts,
  });
  if (revisitId) {
    opts.clickInFlightRef.current = false;
    opts.selectFromMap(revisitId);
    return;
  }

  const resolved = await resolveMetaOrSemiClick({
    evt,
    img,
    click,
    page,
    selectedPlace: selection.selectedPlace,
    placeIntent,
    opts,
    resolveClickRemote,
  });
  if (resolved.cancelled) {
    opts.clickInFlightRef.current = false;
    return;
  }

  await dispatchTapGeneration({
    evt,
    img,
    click,
    page,
    currentImage,
    selectedPlace: selection.selectedPlace,
    placeIntent,
    pinnedRenderMode,
    hint: resolved.hint,
    geoOverride: resolved.geoOverride,
    worldResolved: resolved.worldResolved,
    opts,
  });
}

function resolveTapRegionSpec(
  sceneCloseup: SceneCloseupSpec | null,
  worldTap: GeoTap | null,
  sceneView: Page["sceneView"],
  geoEntities: WorldEntityGeo[],
  detected: EntityBBox | undefined,
) {
  if (sceneCloseup) {
    return sceneCloseup.kind === "closeup"
      ? { box: sceneCloseup.regionBox }
      : ({ whole: true } as const);
  }
  return worldTap ? regionBoxFor(worldTap, sceneView ?? null, geoEntities, detected) : null;
}

/** Where the detector saw the tapped place on a given page. */
function detectedBoxes(worldTap: GeoTap | null, geoEntities: WorldEntityGeo[], entities: Entity[]) {
  const id = geoEntities.find((g) => g.id === worldTap?.focus_id)?.entity_id;
  const boxes = entities.find((e) => e.id === id)?.appearance_bboxes;
  return (nodeId: string) => boxes?.[nodeId];
}

function resolveCityCropSpec(
  page: Page,
  worldTap: GeoTap | null,
  geoEntities: WorldEntityGeo[],
  history: HistoryState,
  detectedOn: ReturnType<typeof detectedBoxes>,
) {
  if (page.parentId == null || worldTap?.kind !== "scene" || !worldTap.focus_id) {
    return null;
  }
  return cityCropSource(page, worldTap.focus_id, geoEntities, history.items, detectedOn);
}

/** The identity picture of the tapped place: the reference pinned in the
 *  inspector (cut from its page), else the one stored on the codex entry. */
async function identityRef(
  worldTap: GeoTap | null,
  geoEntities: WorldEntityGeo[],
  opts: UsePlayImageInteractionsOptions,
): Promise<string | null> {
  const source = worldTap?.focus_id
    ? pinnedReferenceSource(worldTap.focus_id, geoEntities, opts.history.items)
    : null;
  const crop = source
    ? await cropRegionRect(source.imageDataUrl, source.box, source.nodeId).catch(() => null)
    : null;
  return crop ?? resolvePinnedIdentityRef(worldTap, opts);
}

function resolvePinnedIdentityRef(
  worldTap: GeoTap | null,
  opts: UsePlayImageInteractionsOptions,
): string | null {
  if (!worldTap) return null;
  const geo = opts.geoEntities.find((g) => g.id === worldTap.focus_id);
  const label = (worldTap.focus_label ?? geo?.label ?? "").trim().toLowerCase();
  const match = opts.worldEntities.find(
    (e) =>
      (geo?.entity_id && e.id === geo.entity_id) ||
      (label && (e.name?.trim().toLowerCase() === label || e.aliases?.some((a) => a.trim().toLowerCase() === label))),
  );
  const url = match?.reference_image_url?.trim();
  return url ? url : null;
}

async function buildTapConditionRefsSafe(args: {
  currentImage: string;
  page: Page;
  click: NormalizedClick;
  sceneCloseup: SceneCloseupSpec | null;
  worldTap: GeoTap | null;
  geoEntities: WorldEntityGeo[];
  opts: UsePlayImageInteractionsOptions;
}): Promise<{ urls: string[]; roles: string[] }> {
  const { currentImage, page, click, sceneCloseup, worldTap, geoEntities, opts } = args;
  const styleRefUrl = resolveStyleRefUrl(opts.styleAnchor, opts.history);
  const identityRefUrl = await identityRef(worldTap, geoEntities, opts);
  try {
    const detectedOn = detectedBoxes(worldTap, geoEntities, opts.worldEntities);
    const regionSpec = resolveTapRegionSpec(
      sceneCloseup, worldTap, page.sceneView, geoEntities, detectedOn(page.nodeId ?? ""),
    );
    const cityCrop = resolveCityCropSpec(page, worldTap, geoEntities, opts.history, detectedOn);
    return await buildConditionRefs({
      parentDataUrl: currentImage,
      parentNodeId: page.nodeId,
      identityDataUrl: identityRefUrl !== currentImage ? identityRefUrl : null,
      styleDataUrl: styleRefUrl !== currentImage ? styleRefUrl : null,
      click: { xPct: click.x_pct, yPct: click.y_pct },
      ...(regionSpec && "box" in regionSpec ? { regionBox: regionSpec.box } : {}),
      ...(regionSpec && "whole" in regionSpec ? { regionWhole: true } : {}),
      ...(cityCrop ? { cityCrop } : {}),
    });
  } catch {
    return { urls: [], roles: [] };
  }
}

function shouldZoomIntoTap(
  hint: string,
  opts: UsePlayImageInteractionsOptions,
  cached: PrefetchEntry | undefined,
): boolean {
  if (hint || opts.worldEnabled || opts.wanderingRef.current || cached?.groundable === false) {
    return false;
  }
  return cached?.enter_as === "scene" || cached?.enter_as === "submap";
}

function computeSceneCloseupForTap(
  opts: UsePlayImageInteractionsOptions,
  selectedPlace: WorldEntityGeo | undefined,
  page: Page,
  click: NormalizedClick,
): SceneCloseupSpec | null {
  if (!opts.worldEnabled || selectedPlace || !page.sceneView || page.sceneView.level === "map") {
    return null;
  }
  return sceneCloseupSpec(
    opts.worldEntities,
    page.nodeId,
    { x_pct: click.x_pct, y_pct: click.y_pct },
    page.sceneView,
    TAP_ENTER_DIRECT_ENABLED,
  );
}

function computeWideRegionCut(
  worldEnabled: boolean,
  mapData: { entities: WorldEntityGeo[]; bounds: MapCrop },
  page: Page,
  click: NormalizedClick,
) {
  if (worldEnabled || mapData.entities.length === 0) return null;
  return wideRegionCut(
    mapData,
    page.nodeId ?? "",
    { x_pct: click.x_pct, y_pct: click.y_pct },
    16 / 9,
    page.sceneView,
    0.5,
    { isRoot: isRootMapPage(page, mapData.entities) },
  );
}

function abortBlankTap(
  opts: UsePlayImageInteractionsOptions,
  px: number,
  py: number,
): void {
  opts.setMorphFx(null);
  opts.setClickRipple(null);
  opts.setBlankTap({ xPx: px, yPx: py, key: Date.now() });
  hudEmit("morph:end", { duration_ms: 0, t: nowMs() });
  opts.clickInFlightRef.current = false;
}

function orderLessonPage(
  tap: Pick<Parameters<typeof buildLessonTapBody>[0], "page" | "click" | "annotated" | "hint">,
  opts: UsePlayImageInteractionsOptions,
): void {
  const { imageTier, loopWire, devModel, outputLocale, styleAnchor } = opts;
  void opts.generate(buildLessonTapBody({ ...tap, imageTier, loopWire, devModel, outputLocale, styleAnchorStyle: styleAnchor?.style ?? null }));
}

/** The word of this spot, when the look-ahead already knows it. A page of a book has no
 *  look-ahead: its writer sees the ring on the drawing, and finds the right part more often. */
function knownTap(isDirectTap: boolean, page: Page, click: NormalizedClick, opts: UsePlayImageInteractionsOptions): PrefetchEntry | undefined {
  if (!isDirectTap || page.lesson) return undefined;
  const cached = opts.prefetchCacheRef.current.get(opts.bucketKey(page.nodeId, click.x_pct, click.y_pct));
  hudEmit(cached ? "prefetch:hit" : "prefetch:miss", {});
  return cached;
}

async function dispatchTapGeneration(args: {
  evt: MouseEvent;
  img: HTMLImageElement;
  click: NormalizedClick;
  page: Page;
  currentImage: string;
  selectedPlace: WorldEntityGeo | undefined;
  placeIntent: PlaceIntent | null;
  pinnedRenderMode: "place_submap" | "place_closeup" | null;
  hint: string;
  geoOverride: GeoTapOverride | undefined;
  worldResolved: WorldResolvedClick | null;
  opts: UsePlayImageInteractionsOptions;
}): Promise<void> {
  const { evt, img, click, page, currentImage, hint, opts } = args;
  if (!hint && opts.openSpot(click)) {
    opts.clickInFlightRef.current = false;
    return;
  }
  const rect = img.getBoundingClientRect();
  const px = evt.clientX - rect.left;
  const py = evt.clientY - rect.top;
  opts.setClickRipple({ xPx: px, yPx: py, key: Date.now() });
  const isDirectTap = !hint && !opts.worldEnabled;
  const cached = knownTap(isDirectTap, page, click, opts);
  const willZoom = shouldZoomIntoTap(hint, opts, cached);
  beginTapMorphFx(opts, computeDiveOrigin(img, rect, px, py, click, willZoom), currentImage, willZoom);

  const annotated = await annotateClickSafely(currentImage, click, page.nodeId);
  if (cached?.groundable === false) {
    abortBlankTap(opts, px, py);
    return;
  }

  if (page.lesson) {
    orderLessonPage({ page, click, annotated, hint }, opts);
    return;
  }

  const mapData = await fetchWorldMapFallback(opts.sessionId, opts.geoEntities, opts.geoBounds);
  const worldTap = resolveWorldTapRouting({
    worldEnabled: opts.worldEnabled,
    selectedPlace: args.selectedPlace,
    placeIntent: args.placeIntent,
    geoEntities: mapData.entities,
    geoBounds: mapData.bounds,
    page,
    click,
    geoOverride: args.geoOverride,
    worldResolved: args.worldResolved,
  });
  const sceneCloseup = computeSceneCloseupForTap(opts, args.selectedPlace, page, click);
  const condition = await buildTapConditionRefsSafe({
    currentImage,
    page,
    click,
    sceneCloseup,
    worldTap,
    geoEntities: mapData.entities,
    opts,
  });
  const layoutAttached = maybeAttachLayoutControl(condition, worldTap, mapData.entities);
  const wideCut = computeWideRegionCut(opts.worldEnabled, mapData, page, click);

  void opts.generate(
    buildTapGenerateBody({
      page,
      click,
      annotated,
      imageTier: opts.imageTier,
      loopWire: opts.loopWire,
      devModel: opts.devModel,
      outputLocale: opts.outputLocale,
      condition: layoutAttached.condition,
      hint,
      cached,
      wandering: opts.wanderingRef.current,
      worldResolved: args.worldResolved,
      worldEnabled: opts.worldEnabled,
      worldAutonomy: opts.worldAutonomy,
      worldDomLabels: opts.worldDomLabels,
      worldTap,
      layoutControl: layoutAttached.layoutControl,
      sceneCloseup,
      wideCut,
      pinnedRenderMode: args.pinnedRenderMode,
      styleAnchorStyle: opts.styleAnchor?.style ?? null,
      worldEntities: opts.worldEntities,
      geoEntities: mapData.entities,
    }),
  );
}

function updateEditDragOverlay(
  opts: UsePlayImageInteractionsOptions,
  evt: PointerEvent,
  rect: DOMRect,
): boolean {
  const start = opts.editDragStartRef.current;
  if (!start) return false;
  const cur = { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
  opts.setEditDragRect({
    left: Math.min(start.x, cur.x),
    top: Math.min(start.y, cur.y),
    width: Math.abs(cur.x - start.x),
    height: Math.abs(cur.y - start.y),
  });
  return true;
}

function appendStrokePointIfActive(
  opts: UsePlayImageInteractionsOptions,
  pointer: NormalizedClick,
  evt: PointerEvent,
  rect: DOMRect,
): boolean {
  if (!opts.strokeActiveRef.current) return false;
  const last = opts.strokePointsRef.current[opts.strokePointsRef.current.length - 1];
  const movedEnough =
    !last ||
    Math.abs(last.x_pct - pointer.x_pct) >= 0.005 ||
    Math.abs(last.y_pct - pointer.y_pct) >= 0.005;
  if (!movedEnough) return true;
  opts.strokePointsRef.current = [...opts.strokePointsRef.current, pointer];
  const pxPoint = { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
  opts.setStrokeState((prev) =>
    prev ? { points: [...prev.points, pointer], pxPoints: [...prev.pxPoints, pxPoint] } : prev,
  );
  return true;
}

export function usePlayImageInteractions(opts: UsePlayImageInteractionsOptions): void {
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  const pageNodeId = opts.page?.nodeId ?? null;
  const pageImageDataUrl = opts.page?.imageDataUrl ?? null;

  useEffect(() => {
    const initial = optsRef.current;
    const img = initial.imgRef.current;
    const page = initial.page;
    if (!img || !page?.imageDataUrl) return;
    const currentImage = page.imageDataUrl;
    const currentNodeId = page.nodeId;
    const cache = initial.prefetchCacheRef.current;
    const inflight = initial.prefetchInflightRef.current;
    const pageBucketCounts = initial.prefetchPerPageCountRef.current;
    const pageScope = currentNodeId ?? "noid";

    const firePrefetch = (xPct: number, yPct: number) => {
      const cur = optsRef.current;
      const key = cur.bucketKey(currentNodeId, xPct, yPct);
      if (cur.prefetchCurrentKeyRef.current === key) return;
      cur.prefetchCurrentKeyRef.current = key;
      if (isHoverResolved(cache.get(key))) return;
      if ((pageBucketCounts.get(pageScope) ?? 0) >= PREFETCH_PER_PAGE) return;
      inflight.forEach((ac) => ac.abort());
      inflight.clear();
      const ac = new AbortController();
      inflight.set(key, ac);
      hudEmit("prefetch:inflight", { n: inflight.size });
      void (async () => {
        try {
          const res = await fetch("/api/resolve-click", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              image_data_url: currentImage,
              x_pct: xPct,
              y_pct: yPct,
              parent_title: page.title,
              parent_query: page.query,
              output_locale: resolveOutputLocale(cur.outputLocale),
            }),
            signal: ac.signal,
          });
          if (!res.ok) return;
          const data = (await res.json()) as PrefetchPayload;
          if (!data.subject) return;
          cache.set(key, mergePrefetchPayload(cache.get(key), { ...data, subject: data.subject }));
          pageBucketCounts.set(pageScope, (pageBucketCounts.get(pageScope) ?? 0) + 1);
          evictPrefetchLru(cache);
        } catch {
          // Best-effort.
        } finally {
          inflight.delete(key);
          hudEmit("prefetch:inflight", { n: inflight.size });
        }
      })();
    };

    const resolveClickRemote: ResolveClickRemoteFn = async (xPct, yPct) => {
      const cur = optsRef.current;
      try {
        const res = await fetch("/api/resolve-click", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            image_data_url: currentImage,
            x_pct: xPct,
            y_pct: yPct,
            parent_title: page.title,
            parent_query: page.query,
            output_locale: resolveOutputLocale(cur.outputLocale),
            world_mode: true,
            autonomy: "semi",
          }),
        });
        return res.ok ? await res.json() : null;
      } catch {
        return null;
      }
    };

    const onClick = (evt: MouseEvent) => {
      const cur = optsRef.current;
      void handleImageClick(evt, img, cur.page ?? page, currentImage, cur, resolveClickRemote);
    };

    /** A place has its map, and a page of a book has its words. Only other pictures ask. */
    const hoverAsks = (cur: UsePlayImageInteractionsOptions, shown: Page) => !cur.worldEnabled && !shown.lesson;

    const canHoverPrefetch = (cur: UsePlayImageInteractionsOptions) =>
      cur.phase !== "generating" && !cur.editMode && cur.clipStatus === "off";

    const onMove = (evt: PointerEvent) => {
      if (evt.pointerType === "touch") return;
      const cur = optsRef.current;
      const activePage = cur.page ?? page;
      const rect = img.getBoundingClientRect();
      const pointer = normalizeClickOnImage(evt, img);
      cur.setHoverPos({
        xPx: evt.clientX - rect.left,
        yPx: evt.clientY - rect.top,
        enterable:
          !isFailedCheckPage(activePage) &&
          isHoverPointEnterable(cur.worldEnabled, cur.geoEntities, activePage, pointer),
      });
      if (updateEditDragOverlay(cur, evt, rect) || !pointer || !canHoverPrefetch(cur)) {
        return;
      }
      if (appendStrokePointIfActive(cur, pointer, evt, rect) || !hoverAsks(cur, activePage)) return;
      if (cur.prefetchTimerRef.current !== null) {
        window.clearTimeout(cur.prefetchTimerRef.current);
      }
      cur.prefetchTimerRef.current = window.setTimeout(() => {
        firePrefetch(pointer.x_pct, pointer.y_pct);
      }, 450);
    };

    const onDown = (evt: PointerEvent) => {
      const cur = optsRef.current;
      if (evt.pointerType === "touch" || cur.phase === "generating") return;
      if (EDIT_REGION_ENABLED && cur.editMode) {
        const rect = img.getBoundingClientRect();
        cur.editDragStartRef.current = { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
        evt.preventDefault();
        capturePointerSafe(img, evt.pointerId);
        return;
      }
      if (!evt.shiftKey || cur.editMode || cur.clipStatus !== "off") return;
      const click = normalizeClickOnImage(evt, img);
      if (!click) return;
      evt.preventDefault();
      capturePointerSafe(img, evt.pointerId);
      cur.strokeActiveRef.current = true;
      cur.strokePointsRef.current = [click];
      const rect = img.getBoundingClientRect();
      cur.setStrokeState({
        points: [click],
        pxPoints: [{ x: evt.clientX - rect.left, y: evt.clientY - rect.top }],
      });
    };

    const onUp = (evt: PointerEvent) => {
      const cur = optsRef.current;
      if (cur.editDragStartRef.current) {
        const start = cur.editDragStartRef.current;
        cur.editDragStartRef.current = null;
        cur.setEditDragRect(null);
        releasePointerSafe(img, evt.pointerId);
        const rect = img.getBoundingClientRect();
        cur.setEditRegion(
          dragToRegion(
            start,
            { x: evt.clientX - rect.left, y: evt.clientY - rect.top },
            rect.width,
            rect.height,
            img.naturalWidth,
            img.naturalHeight,
          ),
        );
        return;
      }
      if (!cur.strokeActiveRef.current) return;
      releasePointerSafe(img, evt.pointerId);
      void commitStrokeTap(img, cur.page ?? page, currentImage, cur);
    };

    const onLeave = () => {
      const cur = optsRef.current;
      cur.setHoverPos(null);
      if (cur.prefetchTimerRef.current !== null) {
        window.clearTimeout(cur.prefetchTimerRef.current);
        cur.prefetchTimerRef.current = null;
      }
      cur.prefetchCurrentKeyRef.current = null;
    };

    img.addEventListener("click", onClick);
    img.addEventListener("pointerdown", onDown);
    img.addEventListener("pointermove", onMove);
    img.addEventListener("pointerup", onUp);
    img.addEventListener("pointercancel", onUp);
    img.addEventListener("pointerleave", onLeave);
    return () => {
      img.removeEventListener("click", onClick);
      img.removeEventListener("pointerdown", onDown);
      img.removeEventListener("pointermove", onMove);
      img.removeEventListener("pointerup", onUp);
      img.removeEventListener("pointercancel", onUp);
      img.removeEventListener("pointerleave", onLeave);
      const latest = optsRef.current;
      if (latest.prefetchTimerRef.current !== null) {
        window.clearTimeout(latest.prefetchTimerRef.current);
        latest.prefetchTimerRef.current = null;
      }
      inflight.forEach((ac) => ac.abort());
      inflight.clear();
      latest.prefetchCurrentKeyRef.current = null;
    };
  }, [pageNodeId, pageImageDataUrl]);
}
