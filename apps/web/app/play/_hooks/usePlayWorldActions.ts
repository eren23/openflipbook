import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type {
  Entity,
  GenerateRequestBody,
  ImageTier,
  MapCrop,
  ObserverPose,
  ViewLevel,
  WorldEntityGeo,
} from "@openflipbook/config";
import type { ClickDetailResult } from "@/components/PlayPage/ClickDetailPopover";
import { type Ascended, useAscend } from "@/hooks/useAscend";
import type { BloomState } from "@/hooks/useExpandBloom";
import { geoTapForEntity, MAP_IMAGE_FRAME, type GeoTapOverride } from "@/lib/geo-tap";
import { resolveOutputLocale, type SupportedLocale } from "@/lib/i18n";
import { orderedRefs } from "@/lib/image-condition";
import { buildOutwardContext } from "@/lib/outward-context";
import {
  triggerExtraction,
  type ClientGenerateBody,
  type Phase,
} from "@/app/play/_lib/play-helpers";
import type { PlaceIntent } from "@/app/play/_lib/play-tap-body";
import { playNodeUrl } from "@/lib/play-url";
import { selectNeighbors } from "@/lib/scale-neighbors";
import { failedCheckChip, type Page } from "@/lib/session-pages";
import { toAbsoluteEntities } from "@/lib/world-geometry";

interface HistoryState {
  items: Page[];
  trail: string[];
  trailIdx: number;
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

export interface UsePlayWorldActionsOptions {
  sessionId: string;
  page: Page | null;
  phase: Phase;
  history: HistoryState;
  bloom: BloomState | null;
  startBloom: (body: ClientGenerateBody) => void;
  imageTier: ImageTier;
  loopWire: Partial<GenerateRequestBody>;
  devModel: string | null;
  outputLocale: SupportedLocale;
  styleAnchor: { nodeId: string; style: string } | null;
  worldEnabled: boolean;
  worldDomLabels: boolean;
  geoOverlayOn: boolean;
  geoEntities: WorldEntityGeo[];
  geoBounds: MapCrop;
  geoRefetch: () => Promise<void>;
  worldStateLoading: boolean;
  worldStateUpdatedAt: string | null;
  worldEntities: Entity[];
  resumedNodesRef: MutableRefObject<Set<string>>;
  currentNodeRef: MutableRefObject<string | null | undefined>;
  placeIntentRef: MutableRefObject<PlaceIntent | null>;
  spatialCancel: () => void;
  closeInspector: () => boolean;
  promptForClickDetail: (args: ClickDetailPromptArgs) => Promise<ClickDetailResult | null>;
  dispatchTapAt: (xPct: number, yPct: number) => void;
  setLocalizeStatus: Dispatch<
    SetStateAction<{ nodeId: string; status: "running" | "failed" } | null>
  >;
  setHistory: Dispatch<SetStateAction<HistoryState>>;
  setPage: Dispatch<SetStateAction<Page | null>>;
  setPhase: Dispatch<SetStateAction<Phase>>;
  setViewMode: Dispatch<SetStateAction<"page" | "map">>;
  setEditVerdictChip: Dispatch<
    SetStateAction<{ text: string; revertTo: string | null } | null>
  >;
}

function resolveStyleRefUrl(
  styleAnchor: { nodeId: string; style: string } | null,
  items: Page[],
): string | null {
  const pinned = styleAnchor
    ? items.find((p) => p.nodeId === styleAnchor.nodeId)?.imageDataUrl
    : null;
  return pinned ?? items.find((p) => p.parentId == null)?.imageDataUrl ?? null;
}

function resolvePlaceTapPoint(
  place: WorldEntityGeo,
  page: Page,
  worldEntities: Entity[],
  geoEntities: WorldEntityGeo[],
): { xPct: number; yPct: number } {
  const nodeId = page.nodeId ?? "";
  const bbox = worldEntities.find((e) => e.id === place.entity_id)?.appearance_bboxes[nodeId];
  if (bbox) {
    return { xPct: bbox.x_pct + bbox.w_pct / 2, yPct: bbox.y_pct + bbox.h_pct / 2 };
  }
  const frame = page.sceneView?.map_crop ?? MAP_IMAGE_FRAME;
  const pos = toAbsoluteEntities([place], geoEntities)[0]?.pos ?? place.pos;
  return {
    xPct: Math.max(0, Math.min(1, (pos.x - frame.x) / frame.w)),
    yPct: Math.max(0, Math.min(1, (pos.y - frame.y) / frame.h)),
  };
}

function isNodeEligibleForAutoLocalize(
  page: Page | null,
  resumedNodes: Set<string>,
  attemptedNodes: Set<string>,
): string | null {
  const nodeId = page?.nodeId;
  if (!nodeId || page.geoExtracted || resumedNodes.has(nodeId) || attemptedNodes.has(nodeId)) {
    return null;
  }
  return nodeId;
}

function shouldAutoLocalize(args: {
  geoOverlayOn: boolean;
  page: Page | null;
  phase: Phase;
  resumedNodes: Set<string>;
  attemptedNodes: Set<string>;
  worldStateLoading: boolean;
  worldStateUpdatedAt: string | null;
  worldEntities: Entity[];
}): boolean {
  if (!args.geoOverlayOn || args.phase !== "ready") return false;
  if (args.worldStateLoading || !args.worldStateUpdatedAt) return false;
  const nodeId = isNodeEligibleForAutoLocalize(args.page, args.resumedNodes, args.attemptedNodes);
  if (!nodeId) return false;
  return !args.worldEntities.some((e) => e.appearance_bboxes?.[nodeId]);
}

function buildExpandOptionals(args: {
  page: Page;
  devModel: string | null;
  condition: { urls: string[]; roles: string[] };
  styleAnchor: { nodeId: string; style: string } | null;
  around: ReturnType<typeof selectNeighbors> | null;
}): Partial<ClientGenerateBody> {
  return {
    ...(args.page.sceneView ? { scene_view: args.page.sceneView } : {}),
    ...(args.devModel ? { image_model: args.devModel } : {}),
    ...(args.condition.urls.length
      ? { condition_image_urls: args.condition.urls, condition_roles: args.condition.roles }
      : {}),
    ...(args.styleAnchor ? { session_style_anchor: args.styleAnchor.style } : {}),
    ...(args.around?.tier
      ? { known_neighbors: args.around.known, around_tier: args.around.tier }
      : {}),
  };
}

async function runPageExtraction(
  sessionId: string,
  page: Page,
  nodeId: string,
  imageDataUrl: string,
): Promise<boolean> {
  const result = await triggerExtraction({
    sessionId,
    nodeId,
    imageDataUrl,
    caption: page.title || page.query || "",
    sceneDescription: page.query || null,
    sceneView: page.sceneView ?? null,
    traceId: null,
  });
  return Boolean(result && result.added + result.updated > 0);
}

function buildExpandBody(args: {
  page: Page;
  imageDataUrl: string;
  historyItems: Page[];
  styleAnchor: { nodeId: string; style: string } | null;
  worldEnabled: boolean;
  geoEntities: WorldEntityGeo[];
  imageTier: ImageTier;
  loopWire: Partial<GenerateRequestBody>;
  devModel: string | null;
  outputLocale: SupportedLocale;
}): ClientGenerateBody {
  const { page, imageDataUrl, styleAnchor } = args;
  const styleRefUrl = resolveStyleRefUrl(styleAnchor, args.historyItems);
  const condition = orderedRefs({
    parent: imageDataUrl,
    style: styleRefUrl !== imageDataUrl ? styleRefUrl : null,
  });
  const focusId = page.sceneView?.focus_id ?? null;
  const around =
    args.worldEnabled && focusId
      ? selectNeighbors(focusId, args.geoEntities, page.sceneView?.scale_tier ?? null)
      : null;
  return {
    query: page.query,
    aspect_ratio: "16:9",
    web_search: false,
    session_id: page.sessionId,
    current_node_id: page.nodeId ?? "",
    mode: "expand",
    image: imageDataUrl,
    parent_query: page.query,
    parent_title: page.title,
    image_tier: args.imageTier,
    ...args.loopWire,
    output_locale: resolveOutputLocale(args.outputLocale),
    ...buildExpandOptionals({ page, devModel: args.devModel, condition, styleAnchor, around }),
  };
}

export function usePlayWorldActions(opts: UsePlayWorldActionsOptions) {
  const {
    sessionId,
    page,
    phase,
    history,
    bloom,
    startBloom,
    imageTier,
    loopWire,
    devModel,
    outputLocale,
    styleAnchor,
    worldEnabled,
    worldDomLabels,
    geoOverlayOn,
    geoEntities,
    geoBounds,
    geoRefetch,
    worldStateLoading,
    worldStateUpdatedAt,
    worldEntities,
    resumedNodesRef,
    currentNodeRef,
    placeIntentRef,
    spatialCancel,
    closeInspector,
    promptForClickDetail,
    dispatchTapAt,
    setLocalizeStatus,
    setHistory,
    setPage,
    setPhase,
    setViewMode,
    setEditVerdictChip,
  } = opts;

  const localizeAttemptedRef = useRef<Set<string>>(new Set());

  const localizeCurrentNode = useCallback(async () => {
    const nodeId = page?.nodeId;
    const imageDataUrl = page?.imageDataUrl;
    if (!nodeId || !imageDataUrl) return;
    localizeAttemptedRef.current.add(nodeId);
    setLocalizeStatus({ nodeId, status: "running" });
    const hasMatches = await runPageExtraction(sessionId, page, nodeId, imageDataUrl);
    setLocalizeStatus(hasMatches ? null : { nodeId, status: "failed" });
  }, [page, sessionId, setLocalizeStatus]);

  useEffect(() => {
    if (
      !shouldAutoLocalize({
        geoOverlayOn,
        page,
        phase,
        resumedNodes: resumedNodesRef.current,
        attemptedNodes: localizeAttemptedRef.current,
        worldStateLoading,
        worldStateUpdatedAt,
        worldEntities,
      })
    ) {
      return;
    }
    void localizeCurrentNode();
  }, [
    geoOverlayOn,
    page,
    phase,
    resumedNodesRef,
    worldStateLoading,
    worldStateUpdatedAt,
    worldEntities,
    localizeCurrentNode,
  ]);

  const triggerExpand = useCallback(() => {
    if (!page?.imageDataUrl || phase === "generating") return;
    if (bloom && !bloom.done) return;
    const chip = failedCheckChip(page);
    if (chip) return setEditVerdictChip(chip);
    startBloom(
      buildExpandBody({
        page,
        imageDataUrl: page.imageDataUrl,
        historyItems: history.items,
        styleAnchor,
        worldEnabled,
        geoEntities,
        imageTier,
        loopWire,
        devModel,
        outputLocale,
      }),
    );
  }, [
    page,
    phase,
    bloom,
    startBloom,
    imageTier,
    loopWire,
    devModel,
    outputLocale,
    styleAnchor,
    history.items,
    worldEnabled,
    geoEntities,
    setEditVerdictChip,
  ]);

  const enterInspectedPlace = useCallback(
    async (place: WorldEntityGeo, newView: boolean) => {
      if (!page?.nodeId || phase === "generating" || !closeInspector()) return;
      let override: GeoTapOverride | undefined;
      let note = "";
      if (newView) {
        const tap = geoTapForEntity(
          { entities: geoEntities, bounds: geoBounds },
          page.nodeId,
          place,
          16 / 9,
          page.sceneView,
        );
        const result = await promptForClickDetail({
          xPx: 160,
          yPx: 100,
          entities: tap.layout_entities,
          crop: geoBounds,
          initial: {
            observer: tap.scene_view.observer!,
            level: tap.scene_view.level,
            focusLabel: place.label,
            canSubmap: false,
            mode: "scene",
          },
        });
        if (!result) return;
        note = result.note;
        override = {
          observer: result.observer,
          level: result.level,
          ...(result.view ? { view: result.view } : {}),
        };
      }
      if (currentNodeRef.current !== page.nodeId) return;
      const point = resolvePlaceTapPoint(place, page, worldEntities, geoEntities);
      placeIntentRef.current = { id: place.id, newView, note, ...(override ? { override } : {}) };
      dispatchTapAt(point.xPct, point.yPct);
    },
    [
      page,
      phase,
      geoEntities,
      geoBounds,
      worldEntities,
      promptForClickDetail,
      dispatchTapAt,
      closeInspector,
      currentNodeRef,
      placeIntentRef,
    ],
  );

  const outwardDepthRef = useRef(0);
  useEffect(() => {
    if (page?.relation !== "ascend") outwardDepthRef.current = 0;
  }, [page?.nodeId, page?.relation]);

  const onAscended = useCallback(
    (a: Ascended) => {
      spatialCancel();
      const parentPage: Page = {
        nodeId: a.parentNodeId,
        sessionId,
        query: a.pageTitle,
        title: a.pageTitle,
        imageDataUrl: a.imageDataUrl,
        parentId: null,
        sceneView: a.sceneView,
        relation: "ascend",
      };
      setHistory((prev) => {
        const items = prev.items.map((p) =>
          p.nodeId === a.childNodeId ? { ...p, parentId: a.parentNodeId } : p,
        );
        const trail = [...prev.trail.slice(0, prev.trailIdx + 1), a.parentNodeId];
        return { items: [...items, parentPage], trail, trailIdx: trail.length - 1 };
      });
      setPage(parentPage);
      outwardDepthRef.current += 1;
      setPhase("ready");
      setViewMode("page");
      if (a.renderUnjudged) {
        setEditVerdictChip({
          text: "⚠ unverified render — critics were unavailable",
          revertTo: null,
        });
      }
      window.history.replaceState({}, "", playNodeUrl(sessionId, a.parentNodeId));
      void geoRefetch();
    },
    [sessionId, geoRefetch, spatialCancel, setEditVerdictChip, setHistory, setPage, setPhase, setViewMode],
  );

  const {
    start: startAscend,
    pending: ascendPending,
    error: ascendError,
    candidate: ascendCandidate,
    dismiss: dismissAscend,
  } = useAscend(onAscended, page?.nodeId);

  const canAscend = Boolean(
    worldEnabled && page?.nodeId && page.imageDataUrl && !page.parentId && !ascendPending,
  );

  const handleAscend = useCallback(() => {
    if (!page?.nodeId || !page.imageDataUrl) return;
    const chip = failedCheckChip(page);
    if (chip) return setEditVerdictChip(chip);
    startAscend(sessionId, {
      nodeId: page.nodeId,
      query: page.query,
      imageDataUrl: page.imageDataUrl,
      aspectRatio: "16:9",
      sceneView: page.sceneView ?? null,
      styleAnchor: styleAnchor?.style ?? null,
      suppressMapLabels: worldEnabled && worldDomLabels,
      outwardDepth: outwardDepthRef.current,
      outwardContext: buildOutwardContext({
        nodeId: page.nodeId,
        title: page.title,
        query: page.query,
        entities: worldEntities,
        geos: geoEntities,
      }),
    });
  }, [
    page,
    sessionId,
    startAscend,
    styleAnchor,
    worldEnabled,
    worldDomLabels,
    worldEntities,
    geoEntities, setEditVerdictChip]);

  return {
    localizeCurrentNode,
    triggerExpand,
    enterInspectedPlace,
    ascendPending,
    ascendError,
    ascendCandidate,
    dismissAscend,
    canAscend,
    handleAscend,
  };
}
