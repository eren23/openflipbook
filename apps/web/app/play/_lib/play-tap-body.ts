import type {
  Autonomy,
  EnterAs,
  Entity,
  GenerateRequestBody,
  ImageTier,
  MapCrop,
  SceneView,
  SourceKind,
  WorldEntityGeo,
} from "@openflipbook/config";
import { viewNeutralAppearance } from "@/lib/appearance";
import { focusOnMap } from "@/lib/click-route";
import { matchEntityLabel } from "@/lib/entity-label-match";
import {
  degradedSubmapTap,
  geoTapForEntity,
  geoTapRequest,
  isMapFrame,
  MAP_IMAGE_FRAME,
  type GeoTap,
  type GeoTapOverride,
  type WideRegionCut,
} from "@/lib/geo-tap";
import { resolveOutputLocale, type SupportedLocale } from "@/lib/i18n";
import type { NormalizedClick } from "@/lib/image-click";
import type { LayoutControl } from "@/lib/layout-control";
import {
  STRICT_WORLD_ENABLED,
  TAP_ENTER_DIRECT_ENABLED,
  WORLD_TAP_DEGRADE_ENABLED,
  type ClientGenerateBody,
} from "@/app/play/_lib/play-helpers";
import type { SceneCloseupSpec } from "@/lib/scene-closeup";
import type { Page } from "@/lib/session-pages";
import { captureTransition } from "@/lib/transition-context";
import { toAbsoluteEntities } from "@/lib/world-geometry";
import { enterAsToRenderMode } from "@/lib/world-mode";
import type { PrefetchEntry } from "@/hooks/usePrefetchCache";

export interface WorldResolvedClick {
  subject?: string;
  style?: string;
  subject_context?: string;
  enter_as?: string;
  place_form?: string;
  clarifiers?: string[];
  surroundings?: string;
}

export interface PlaceIntent {
  id: string;
  newView: boolean;
  override?: GeoTapOverride;
  note?: string;
}

/** Whether a page without stored sceneView may still count as the root city map.
 *  Child pages (parentId !== null), edits, and unclassified uploaded images
 *  never default to the city map. Pure. */
export function isRootMapPage(
  page: Page | null | undefined,
  geoEntities: WorldEntityGeo[] = [],
): boolean {
  if (!page || page.parentId !== null || page.relation === "edit" || page.lesson) return false;
  if (page.query !== "Uploaded image" || page.title !== "Uploaded image") return true;
  // Old sessions saved no view for an uploaded map, but its places are mapped.
  return geoEntities.some((e) => e.kind === "place" && !e.parent_id);
}

export function isHoverPointEnterable(
  worldEnabled: boolean,
  geoEntities: WorldEntityGeo[],
  page: Page | null,
  pointer: NormalizedClick | null,
): boolean {
  if (!worldEnabled || geoEntities.length === 0 || !pointer) return false;
  if (!isMapFrame(page?.sceneView, { isRoot: isRootMapPage(page, geoEntities) })) return false;
  const frame = page?.sceneView?.map_crop ?? MAP_IMAGE_FRAME;
  const places = geoEntities.filter((e) => e.kind === "place");
  return focusOnMap(toAbsoluteEntities(places, geoEntities), frame, pointer) != null;
}

function resolveDirectGeoTap(args: {
  worldEnabled: boolean;
  selectedPlace: WorldEntityGeo | undefined;
  placeIntent: PlaceIntent | null;
  geoEntities: WorldEntityGeo[];
  geoBounds: MapCrop;
  page: Page;
  click: NormalizedClick;
  geoOverride: GeoTapOverride | undefined;
}): GeoTap | null {
  const map = { entities: args.geoEntities, bounds: args.geoBounds };
  const nodeId = args.page.nodeId ?? "";
  if (args.selectedPlace && (args.placeIntent || TAP_ENTER_DIRECT_ENABLED)) {
    return geoTapForEntity(
      map,
      nodeId,
      args.selectedPlace,
      16 / 9,
      args.page.sceneView,
      args.geoOverride,
    );
  }
  if (!args.worldEnabled || args.geoEntities.length === 0) return null;
  return geoTapRequest(
    map,
    nodeId,
    { x_pct: args.click.x_pct, y_pct: args.click.y_pct },
    16 / 9,
    args.geoOverride,
    args.page.sceneView,
    { enterDirect: TAP_ENTER_DIRECT_ENABLED, isRoot: isRootMapPage(args.page, args.geoEntities) },
  );
}

function canFallbackMapTap(
  worldEnabled: boolean,
  geoEntities: WorldEntityGeo[],
  page: Page,
): boolean {
  if (!worldEnabled || geoEntities.length === 0) return false;
  return isMapFrame(page.sceneView, { isRoot: isRootMapPage(page, geoEntities) });
}

export function resolveWorldTapRouting(args: {
  worldEnabled: boolean;
  selectedPlace: WorldEntityGeo | undefined;
  placeIntent: PlaceIntent | null;
  geoEntities: WorldEntityGeo[];
  geoBounds: MapCrop;
  page: Page;
  click: NormalizedClick;
  geoOverride: GeoTapOverride | undefined;
  worldResolved: WorldResolvedClick | null;
}): GeoTap | null {
  const direct = resolveDirectGeoTap(args);
  if (direct) return direct;
  if (!canFallbackMapTap(args.worldEnabled, args.geoEntities, args.page)) {
    return null;
  }
  const map = { entities: args.geoEntities, bounds: args.geoBounds };
  const nodeId = args.page.nodeId ?? "";
  const matched = args.worldResolved?.subject
    ? matchEntityLabel(args.worldResolved.subject, args.geoEntities)
    : null;
  if (matched) {
    return geoTapForEntity(map, nodeId, matched, 16 / 9, args.page.sceneView);
  }
  if (!WORLD_TAP_DEGRADE_ENABLED) return null;
  return degradedSubmapTap(
    map,
    nodeId,
    { x_pct: args.click.x_pct, y_pct: args.click.y_pct },
    16 / 9,
    args.page.sceneView,
    { isRoot: isRootMapPage(args.page, args.geoEntities) },
  );
}

function buildCachedTapFields(
  cached: PrefetchEntry | undefined,
  wandering: boolean,
): Partial<GenerateRequestBody> {
  if (!cached) return {};
  const zoomable = cached.enter_as === "scene" || cached.enter_as === "submap";
  return {
    prefetched_subject: cached.subject,
    prefetched_style: cached.style,
    ...(cached.subject_context
      ? { prefetched_subject_context: cached.subject_context }
      : {}),
    ...(zoomable && !wandering
      ? { prefetched_enter_as: cached.enter_as as EnterAs }
      : {}),
    ...(cached.place_form && !wandering
      ? { prefetched_place_form: cached.place_form }
      : {}),
  };
}

function buildWorldResolvedFields(
  worldResolved: WorldResolvedClick | null,
): Partial<GenerateRequestBody> {
  if (!worldResolved) return {};
  return {
    ...(worldResolved.subject
      ? {
          prefetched_subject: worldResolved.subject,
          prefetched_style: worldResolved.style ?? "",
          ...(worldResolved.subject_context
            ? { prefetched_subject_context: worldResolved.subject_context }
            : {}),
        }
      : {}),
    ...(worldResolved.surroundings
      ? { prefetched_surroundings: worldResolved.surroundings }
      : {}),
    ...(worldResolved.place_form
      ? { prefetched_place_form: worldResolved.place_form }
      : {}),
  };
}

function buildWorldModeFields(
  worldEnabled: boolean,
  worldAutonomy: Autonomy,
  worldDomLabels: boolean,
  page: Page,
  worldResolved: WorldResolvedClick | null,
): Partial<GenerateRequestBody> {
  if (!worldEnabled) return {};
  const mappedMode = enterAsToRenderMode(worldResolved?.enter_as);
  return {
    world_mode: true,
    autonomy: worldAutonomy,
    ...(worldDomLabels ? { suppress_map_labels: true } : {}),
    ...(mappedMode !== "explainer" ? { render_mode: mappedMode } : {}),
  };
}

function buildWorldTapSurroundings(
  worldTap: GeoTap,
): Partial<GenerateRequestBody> {
  const neutralVisual = viewNeutralAppearance(worldTap.focus_visual);
  return {
    ...(worldTap.focus_label ? { prefetched_subject: worldTap.focus_label } : {}),
    ...(neutralVisual ? { prefetched_subject_context: neutralVisual } : {}),
    ...(worldTap.surroundings
      ? { prefetched_surroundings: worldTap.surroundings }
      : {}),
    ...(worldTap.surroundings_pov
      ? {
          surroundings_pov: true,
          ...(worldTap.surroundings_behind
            ? { surroundings_behind: worldTap.surroundings_behind }
            : {}),
        }
      : {}),
  };
}

function buildWorldTapFields(
  worldTap: GeoTap | null,
  layoutControl: LayoutControl | null,
): Partial<GenerateRequestBody> {
  if (!worldTap) return {};
  return {
    scene_view: worldTap.scene_view,
    expected_layout: layoutControl
      ? layoutControl.visible.map(({ color: _c, pixels: _p, ...box }) => box)
      : worldTap.expected_layout,
    ...(layoutControl
      ? {
          layout_legend: layoutControl.visible.flatMap((v) =>
            v.color ? [{ color: v.color, label: v.label }] : [],
          ),
        }
      : {}),
    render_mode: worldTap.kind === "scene" ? "place_scene" : "place_submap",
    ...(worldTap.kind === "closeup" ? { suppress_map_labels: true } : {}),
    ...buildWorldTapSurroundings(worldTap),
  };
}

function buildSceneCloseupFields(
  sceneCloseup: SceneCloseupSpec | null,
  nodeId: string,
): Partial<GenerateRequestBody> {
  if (!sceneCloseup) return {};
  if (sceneCloseup.kind === "closeup") {
    return {
      render_mode: "place_closeup",
      scene_view: { ...sceneCloseup.sceneView, node_id: nodeId },
      expected_layout: [],
      prefetched_subject: sceneCloseup.name,
    };
  }
  return {
    render_mode: "place_scene",
    prefetched_subject: sceneCloseup.name,
  };
}

function buildWideCutFields(wideCut: WideRegionCut | null): Partial<GenerateRequestBody> {
  if (!wideCut) return {};
  const neutralVisual = viewNeutralAppearance(wideCut.focus_visual);
  return {
    render_mode: "place_submap",
    ...(wideCut.focus_label ? { prefetched_subject: wideCut.focus_label } : {}),
    ...(neutralVisual ? { prefetched_subject_context: neutralVisual } : {}),
    ...(wideCut.surroundings ? { prefetched_surroundings: wideCut.surroundings } : {}),
  };
}

function buildStrictFields(
  worldEnabled: boolean,
  worldTap: GeoTap | null,
  page: Page,
  geoEntities: WorldEntityGeo[],
): Partial<GenerateRequestBody> {
  const strict = worldEnabled && STRICT_WORLD_ENABLED;
  const isMapScene =
    strict &&
    worldTap?.kind === "scene" &&
    isMapFrame(page.sceneView, { isRoot: isRootMapPage(page, geoEntities) });
  return {
    ...(strict ? { strict_world: true } : {}),
    ...(isMapScene ? { arrival_intent: "exterior" as const } : {}),
    ...(worldTap?.focus_id ? { target_geo_id: worldTap.focus_id } : {}),
  };
}

/** Describe what kind of image the tap started from so prompts and judges
 *  never call a ground-level view or indoor room "the overhead map". Pure. */
export function sourceKindForPage(page: Page): SourceKind {
  if (page.sceneView?.place_form === "interior") return "interior";
  if (page.sceneView?.level === "map") return "map";
  if (!page.sceneView && page.parentId === null) return "map";
  return "ground";
}

// The frame of a pinned map zoom: a cut of the parent map around the click.
function pinnedMapCut(page: Page, click: NormalizedClick): MapCrop {
  const parentFrame = page.sceneView?.map_crop ?? MAP_IMAGE_FRAME;
  const frac = 0.42;
  const w = parentFrame.w * frac;
  const h = parentFrame.h * frac;
  const x = Math.max(parentFrame.x, Math.min(parentFrame.x + parentFrame.w - w, parentFrame.x + click.x_pct * parentFrame.w - w / 2));
  const y = Math.max(parentFrame.y, Math.min(parentFrame.y + parentFrame.h - h, parentFrame.y + click.y_pct * parentFrame.h - h / 2));
  return { x, y, w, h };
}

// A zoom from a street or a room is not a map: it keeps the level of its page.
function pinnedZoomView(
  mode: "place_submap" | "place_closeup",
  page: Page,
  click: NormalizedClick,
  focusId: string | null | undefined,
): SceneView | undefined {
  const isMap = mode === "place_submap";
  const level = isMap ? "map" : page.sceneView?.level;
  if (!level) return undefined;
  return {
    node_id: "",
    level,
    observer: null,
    map_crop: isMap ? pinnedMapCut(page, click) : null,
    closeup: !isMap,
    ...(focusId ? { focus_id: focusId } : {}),
  };
}

function applyPinnedZoom(
  body: ClientGenerateBody,
  mode: "place_submap" | "place_closeup" | null,
  page: Page,
  click: NormalizedClick,
  worldTap: GeoTap | null,
): ClientGenerateBody {
  if (!mode) return body;
  const focusId = worldTap?.focus_id;
  const { scene_view: _routed, ...rest } = body;
  const view = pinnedZoomView(mode, page, click, focusId);
  return {
    ...rest,
    render_mode: mode,
    ...(view ? { scene_view: view } : {}),
    // The tap routing described another picture than this zoom.
    expected_layout: [],
    layout_legend: [],
    surroundings_pov: false,
    ...(mode === "place_closeup" ? { suppress_map_labels: true } : {}),
  };
}

/** The next page of a book. The reader tapped a word under the picture, or a spot in the
 *  picture. For a spot whose word is not known yet, the server looks at the marked picture. */
export function buildLessonTapBody(args: {
  page: Page;
  word?: string | undefined;
  click?: NormalizedClick;
  annotated?: string;
  hint?: string;
  imageTier: ImageTier;
  loopWire: Partial<GenerateRequestBody>;
  devModel: string | null;
  outputLocale: SupportedLocale;
  styleAnchorStyle: string | null;
}): ClientGenerateBody {
  const { page } = args;
  return {
    query: page.query,
    aspect_ratio: "16:9",
    web_search: true,
    session_id: page.sessionId,
    current_node_id: page.nodeId ?? "",
    mode: "tap",
    parent_query: page.query,
    parent_title: page.title,
    image_tier: args.imageTier,
    ...args.loopWire,
    ...(args.devModel ? { image_model: args.devModel } : {}),
    output_locale: resolveOutputLocale(args.outputLocale),
    render_mode: "explainer",
    world_mode: false,
    ...(args.click ? { click: args.click } : {}),
    ...(args.word ? { prefetched_subject: args.word } : {}),
    ...(args.annotated ? { image: args.annotated } : {}),
    ...(args.hint ? { click_hint: args.hint } : {}),
    ...(args.styleAnchorStyle ? { session_style_anchor: args.styleAnchorStyle } : {}),
  };
}

export function buildTapGenerateBody(args: {
  page: Page;
  click: NormalizedClick;
  annotated: string;
  imageTier: ImageTier;
  loopWire: Partial<GenerateRequestBody>;
  devModel: string | null;
  outputLocale: SupportedLocale;
  condition: { urls: string[]; roles: string[] };
  hint: string;
  cached: PrefetchEntry | undefined;
  wandering: boolean;
  worldResolved: WorldResolvedClick | null;
  worldEnabled: boolean;
  worldAutonomy: Autonomy;
  worldDomLabels: boolean;
  worldTap: GeoTap | null;
  layoutControl: LayoutControl | null;
  sceneCloseup: SceneCloseupSpec | null;
  wideCut: WideRegionCut | null;
  pinnedRenderMode: "place_submap" | "place_closeup" | null;
  styleAnchorStyle: string | null;
  worldEntities: Entity[];
  geoEntities: WorldEntityGeo[];
}): ClientGenerateBody {
  const { page, click, worldTap, condition } = args;
  const strictFields = buildStrictFields(args.worldEnabled, worldTap, page, args.geoEntities);
  if (args.pinnedRenderMode) delete strictFields.arrival_intent;
  const body: ClientGenerateBody = {
    query: page.query,
    aspect_ratio: "16:9",
    web_search: true,
    session_id: page.sessionId,
    current_node_id: page.nodeId ?? "",
    mode: "tap",
    transitionSeed: captureTransition(
      page,
      click,
      worldTap?.focus_id ?? null,
      args.worldEntities,
      args.geoEntities,
    ),
    ...strictFields,
    image: args.annotated,
    parent_query: page.query,
    parent_title: page.title,
    source_kind: sourceKindForPage(page),
    click,
    image_tier: args.imageTier,
    ...args.loopWire,
    ...(args.devModel ? { image_model: args.devModel } : {}),
    output_locale: resolveOutputLocale(args.outputLocale),
    ...(condition.urls.length
      ? { condition_image_urls: condition.urls, condition_roles: condition.roles }
      : {}),
    ...(args.hint ? { click_hint: args.hint } : {}),
    ...buildCachedTapFields(args.cached, args.wandering),
    ...buildWorldResolvedFields(args.worldResolved),
    ...buildWorldModeFields(
      args.worldEnabled,
      args.worldAutonomy,
      args.worldDomLabels,
      page,
      args.worldResolved,
    ),
    ...buildWorldTapFields(worldTap, args.layoutControl),
    ...buildSceneCloseupFields(args.sceneCloseup, page.nodeId ?? ""),
    ...buildWideCutFields(args.wideCut),
    ...(args.styleAnchorStyle ? { session_style_anchor: args.styleAnchorStyle } : {}),
  };
  return applyPinnedZoom(body, args.pinnedRenderMode, page, click, worldTap);
}
