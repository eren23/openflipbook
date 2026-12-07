"use client";

import dynamic from "next/dynamic";
import {
  ArrowLeft,
  Columns2,
  Compass,
  Download,
  Eye,
  Focus,
  Footprints,
  GitFork,
  Image as ImageIcon,
  Map,
  Orbit,
  Play,
  RectangleHorizontal,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type {
  PlaceComponent,
  PlaceNetwork,
  PlaceSceneDefinition,
  PlaceSceneObject,
} from "@openflipbook/config";
import { DRUM_APPROACH, DRUM_MAP_ANCHOR } from "@/lib/ankh-scene";
import type {
  CapturePlaceView,
  RefreshPlaceView,
  SavedPlaceView,
} from "@/lib/place-view";
import {
  worldEditorHref,
  type WorldEditorView,
} from "@/lib/world-editor-selection";
import type { WalkPose } from "@/lib/walk-position";
import type { PositionSaveState } from "@/lib/walk-position-sync";
import type { WalkWaypoint } from "@/lib/walk-route";
import { WalkVideo } from "./path-video";
import s from "./world-editor.module.css";
import {
  shouldDisableWalkTab,
  type Context,
  type FloorEntry,
} from "./world-editor-helpers";

const Viewport = dynamic(() => import("./place-viewport"), { ssr: false });

export type WalkPositionState = PositionSaveState;

function formatHeaderStatus(params: {
  mode: WorldEditorView;
  network: PlaceNetwork | null;
  demo: boolean;
  context: Context | null;
  dirty: boolean;
}): string {
  const { mode, network, demo, context, dirty } = params;
  if (mode === "walk" && network) {
    return `Connected walk · ${network.chunks.length} places`;
  }
  if (demo) return "Local preview";
  if (context?.scene) {
    return `Revision ${context.scene.revision}${dirty ? " · Unsaved changes" : " · Saved"}`;
  }
  return "Unpublished place";
}

function SceneCleanLinks({
  context,
  busy,
  sceneEditPending,
  selected,
  floorId,
  mode,
  selectedCamera,
  onForkWorld,
}: {
  context: Context;
  busy: boolean;
  sceneEditPending: boolean;
  selected: string | null;
  floorId: string;
  mode: WorldEditorView;
  selectedCamera: string | null;
  onForkWorld: () => void;
}) {
  const mapArtworkLabel = context.source_node_id
    ? "Repaint map artwork"
    : "Create map artwork";
  const sourceParam = encodeURIComponent(
    context.requested_source_node_id ?? context.source_node_id ?? ""
  );
  return (
    <>
      <a
        href={`/api/export/session/${encodeURIComponent(context.session_id)}`}
        title="Export world"
        aria-label="Export world"
      >
        <Download size={17} />
      </a>
      <button
        title="Fork world"
        aria-label="Fork world"
        disabled={busy || sceneEditPending}
        onClick={onForkWorld}
      >
        <GitFork size={17} />
      </button>
      {!sceneEditPending && (
        <a
          href={worldEditorHref(
            context,
            { object_id: selected, floor_id: floorId || null },
            { map: true, view: mode, camera: selectedCamera }
          )}
          title={mapArtworkLabel}
          aria-label={mapArtworkLabel}
        >
          <Map size={18} />
        </a>
      )}
      {context.source_node_id && (
        <a
          href={`/play?continue=${encodeURIComponent(context.session_id)}&node=${sourceParam}`}
          title="Explore world"
          aria-label="Explore world"
        >
          <Compass size={18} />
        </a>
      )}
    </>
  );
}

function HeaderSceneActions({
  context,
  dirty,
  busy,
  sceneEditPending,
  networkError,
  selected,
  floorId,
  mode,
  selectedCamera,
  onForkWorld,
  onOpenWorldMap,
}: {
  context: Context;
  dirty: boolean;
  busy: boolean;
  sceneEditPending: boolean;
  networkError: string;
  selected: string | null;
  floorId: string;
  mode: WorldEditorView;
  selectedCamera: string | null;
  onForkWorld: () => void;
  onOpenWorldMap: () => void;
}) {
  return (
    <>
      {!dirty && (
        <SceneCleanLinks
          context={context}
          busy={busy}
          sceneEditPending={sceneEditPending}
          selected={selected}
          floorId={floorId}
          mode={mode}
          selectedCamera={selectedCamera}
          onForkWorld={onForkWorld}
        />
      )}
      <button
        disabled={dirty || busy || sceneEditPending || Boolean(networkError)}
        onClick={onOpenWorldMap}
      >
        <Map size={18} />
        World map
      </button>
    </>
  );
}

function HeaderBackLinks({ context }: { context: Context | null }) {
  if (!context?.source_node_id) {
    return (
      <a href="/" title="My Worlds">
        <ArrowLeft size={18} />
        <span>My Worlds</span>
      </a>
    );
  }
  const sourceNodeId =
    context.requested_source_node_id ?? context.source_node_id;
  const encodedSource = encodeURIComponent(sourceNodeId);
  const showStreetImageLink =
    context.scene?.definition.material_pack === "ankh-street-v1";
  return (
    <>
      <a href={`/sketch?source=${encodedSource}`} title="Back to Sketch">
        <ArrowLeft size={18} />
        <span>Sketch</span>
      </a>
      {showStreetImageLink && (
        <a
          title="Street image"
          aria-label="Street image"
          href={`/sketch/world/ankh?source=${encodedSource}&place=${encodeURIComponent(context.place_id)}`}
        >
          <ImageIcon size={18} />
        </a>
      )}
    </>
  );
}

function isPreviewActionDisabled(params: {
  definition: PlaceSceneDefinition | null;
  dirty: boolean;
  busy: boolean;
  sceneEditPending: boolean;
  hasScene: boolean;
  confirmedScale: boolean;
}): boolean {
  const {
    definition,
    dirty,
    busy,
    sceneEditPending,
    hasScene,
    confirmedScale,
  } = params;
  return (
    !definition ||
    !dirty ||
    busy ||
    sceneEditPending ||
    (!hasScene && !confirmedScale)
  );
}

export function WorldEditorHeader({
  context,
  definition,
  mode,
  network,
  demo,
  dirty,
  busy,
  sceneEditPending,
  networkError,
  selected,
  floorId,
  selectedCamera,
  undoCount,
  confirmedScale,
  onForkWorld,
  onOpenWorldMap,
  onUndo,
  onPreview,
}: {
  context: Context | null;
  definition: PlaceSceneDefinition | null;
  mode: WorldEditorView;
  network: PlaceNetwork | null;
  demo: boolean;
  dirty: boolean;
  busy: boolean;
  sceneEditPending: boolean;
  networkError: string;
  selected: string | null;
  floorId: string;
  selectedCamera: string | null;
  undoCount: number;
  confirmedScale: boolean;
  onForkWorld: () => void;
  onOpenWorldMap: () => void;
  onUndo: () => void;
  onPreview: () => void;
}) {
  const previewDisabled = isPreviewActionDisabled({
    definition,
    dirty,
    busy,
    sceneEditPending,
    hasScene: Boolean(context?.scene),
    confirmedScale,
  });

  return (
    <header className={s.header}>
      <HeaderBackLinks context={context} />
      <strong>World editor</strong>
      <span className={s.status} role="status">
        {formatHeaderStatus({ mode, network, demo, context, dirty })}
      </span>
      {context?.scene && (
        <HeaderSceneActions
          context={context}
          dirty={dirty}
          busy={busy}
          sceneEditPending={sceneEditPending}
          networkError={networkError}
          selected={selected}
          floorId={floorId}
          mode={mode}
          selectedCamera={selectedCamera}
          onForkWorld={onForkWorld}
          onOpenWorldMap={onOpenWorldMap}
        />
      )}
      <button
        title="Undo draft edit"
        aria-label="Undo draft edit"
        disabled={!undoCount || busy || sceneEditPending}
        onClick={onUndo}
      >
        <RotateCcw size={17} />
      </button>
      <button disabled={previewDisabled} onClick={onPreview}>
        <Eye size={16} />
        Preview
      </button>
    </header>
  );
}

export function WorldEditorBanners({
  measuringMesh,
  error,
  hasCreationRequest,
  busy,
  networkError,
  positionState,
  onRetrySave,
  onReload,
  onReloadConnections,
  onRetryPosition,
}: {
  measuringMesh: boolean;
  error: string;
  hasCreationRequest: boolean;
  busy: boolean;
  networkError: string;
  positionState: WalkPositionState;
  onRetrySave: () => void;
  onReload: () => void;
  onReloadConnections: () => void;
  onRetryPosition: () => void;
}) {
  return (
    <>
      {measuringMesh && (
        <p className={s.loading} role="status">
          Measuring saved mesh...
        </p>
      )}
      {error && (
        <div role="alert" className={s.error}>
          {error}
          {hasCreationRequest ? (
            <button disabled={busy} onClick={onRetrySave}>
              Retry save
            </button>
          ) : (
            <button onClick={onReload}>Reload</button>
          )}
        </div>
      )}
      {networkError && (
        <div role="alert" className={s.error}>
          {networkError}
          <button onClick={onReloadConnections}>Reload connections</button>
        </div>
      )}
      {positionState.status === "error" && (
        <div role="alert" className={s.error}>
          {positionState.message}
          {positionState.conflict ? (
            <button onClick={() => window.location.reload()}>
              Reload saved position
            </button>
          ) : (
            <button onClick={onRetryPosition}>Retry position save</button>
          )}
        </div>
      )}
    </>
  );
}

function IllustratedWalkPanel({
  context,
  mode,
  handoff,
  capture,
  dirty,
  busy,
  cameraPending,
  preparedWalkViews,
  walkQuoteRefresh,
  walkFirstView,
  onWalkPrepared,
  onReviewFirstCheckpoint,
  onExploreIn3D,
}: {
  context: Context;
  mode: WorldEditorView;
  handoff: WalkWaypoint[] | null;
  capture: CapturePlaceView | null;
  dirty: boolean;
  busy: boolean;
  cameraPending: boolean;
  preparedWalkViews: string[];
  walkQuoteRefresh: number;
  walkFirstView: string | null;
  onWalkPrepared: (ids: string[]) => void;
  onReviewFirstCheckpoint: () => void;
  onExploreIn3D: () => void;
}) {
  if (!context.scene) return null;
  return (
    <section
      className={s.illustratedWalkFlow}
      aria-label="Illustrated walk workspace"
    >
      <h1>Illustrated walk</h1>
      <p>
        Save free camera checkpoints from your route, review the artwork, then
        approve a quoted walk video.
      </p>
      {context.source_url && (
        <figure>
          {/* eslint-disable-next-line @next/next/no-img-element -- owner-authorized saved artwork */}
          <img src={context.source_url} alt="Saved world artwork" />
          <figcaption>
            World artwork · Camera views use the saved place geometry.
          </figcaption>
        </figure>
      )}
      <WalkVideo
        key={`walk:${context.session_id}:${context.place_id}:${context.scene.revision}`}
        sessionId={context.session_id}
        placeId={context.place_id}
        route={handoff ?? undefined}
        capture={mode === "walk" ? capture : null}
        disabled={dirty || busy || cameraPending}
        illustrated
        initialViewIds={preparedWalkViews}
        onPrepared={onWalkPrepared}
        refreshKey={walkQuoteRefresh}
      />
      {walkFirstView && (
        <button onClick={onReviewFirstCheckpoint}>
          <ImageIcon size={16} />
          Review first checkpoint artwork
        </button>
      )}
      <button onClick={onExploreIn3D}>Explore in 3D</button>
    </section>
  );
}

const VIEW_TABS = [
  ["plan", Map, "Plan"],
  ["illustration", ImageIcon, "Illustration"],
  ["orbit", Orbit, "3D"],
  ["split", Columns2, "Plan + 3D"],
  ["walk", Footprints, "Walk"],
  ["reference", ImageIcon, "Reference"],
] as const;

function StageViewTabs({
  context,
  definition,
  mode,
  kind,
  drawFootprint,
  hasSelectedObject,
  positionReady,
  networkError,
  dirty,
  network,
  ankhDemo,
  routeAvailable,
  onSwitchView,
  onToggleFootprint,
  onFrameSelected,
  onReturnToEntrance,
  onWalkApproach,
}: {
  context: Context;
  definition: PlaceSceneDefinition;
  mode: WorldEditorView;
  kind: PlaceComponent;
  drawFootprint: boolean;
  hasSelectedObject: boolean;
  positionReady: boolean;
  networkError: string;
  dirty: boolean;
  network: PlaceNetwork | null;
  ankhDemo: boolean;
  routeAvailable: boolean;
  onSwitchView: (next: WorldEditorView) => void;
  onToggleFootprint: () => void;
  onFrameSelected: () => void;
  onReturnToEntrance: () => void;
  onWalkApproach: () => void;
}) {
  const walkDisabled = shouldDisableWalkTab({
    positionReady,
    networkError,
    dirty,
    network,
    definition,
  });
  const tabs = VIEW_TABS.filter(
    ([value]) => value !== "reference" || Boolean(context.source_url)
  );
  return (
    <nav className={s.viewTabs} aria-label="Place view">
      {tabs.map(([value, Icon, label]) => (
        <button
          key={value}
          disabled={value === "walk" && walkDisabled}
          title={
            value === "walk" && dirty
              ? "Save validated geometry before walking"
              : label
          }
          aria-pressed={mode === value}
          onClick={() => onSwitchView(value)}
        >
          <Icon size={16} />
          {label}
        </button>
      ))}
      {(mode === "plan" || mode === "split") && (
        <button
          title={`Draw ${kind} footprint`}
          aria-label="Draw footprint"
          aria-pressed={drawFootprint}
          disabled={definition.objects.length >= 100}
          onClick={onToggleFootprint}
        >
          <RectangleHorizontal size={18} />
        </button>
      )}
      {(mode === "orbit" || mode === "split") && (
        <button
          title="Frame selected in 3D"
          aria-label="Frame selected in 3D"
          disabled={!hasSelectedObject}
          onClick={onFrameSelected}
        >
          <Focus size={18} />
        </button>
      )}
      {mode === "walk" && (
        <button
          title="Return to entrance"
          aria-label="Return to entrance"
          onClick={onReturnToEntrance}
        >
          <RotateCcw size={16} />
        </button>
      )}
      {ankhDemo && (
        <button
          disabled={!routeAvailable}
          title={
            routeAvailable
              ? "Walk the approach"
              : "Route unavailable for edited layout"
          }
          aria-label="Walk the approach"
          onClick={onWalkApproach}
        >
          <Play size={16} />
        </button>
      )}
    </nav>
  );
}

function ReferenceStageView({
  sourceUrl,
  ankhDemo,
  mapFocused,
  routeAvailable,
  onToggleMapFocus,
  onEnterStreet,
}: {
  sourceUrl: string | null;
  ankhDemo: boolean;
  mapFocused: boolean;
  routeAvailable: boolean;
  onToggleMapFocus: () => void;
  onEnterStreet: () => void;
}) {
  return (
    <div className={`${s.reference} ${ankhDemo ? s.mapReference : ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- saved R2 illustration */}
      <img
        src={sourceUrl ?? undefined}
        alt="Saved source illustration"
        style={
          ankhDemo
            ? {
                transform: mapFocused ? "scale(4)" : "scale(1)",
                transformOrigin: `${DRUM_MAP_ANCHOR.x}% ${DRUM_MAP_ANCHOR.y}%`,
              }
            : undefined
        }
      />
      <span>
        {ankhDemo
          ? "Ankh-Morpork · Illustrated map / authored street"
          : "Saved illustration · Geometry unverified"}
      </span>
      {ankhDemo && (
        <div className={s.mapActions}>
          <button
            aria-label={mapFocused ? "Show whole map" : "Focus Mended Drum"}
            title={mapFocused ? "Show whole map" : "Focus Mended Drum"}
            onClick={onToggleMapFocus}
          >
            {mapFocused ? <ZoomOut size={18} /> : <ZoomIn size={18} />}
          </button>
          <button disabled={!routeAvailable} onClick={onEnterStreet}>
            <Footprints size={17} />
            Enter street
          </button>
        </div>
      )}
    </div>
  );
}

function SplitViewportView({
  context,
  definition,
  activeFloorId,
  meshBase,
  materialBase,
  selected,
  focusKey,
  drawFootprint,
  activeNetwork,
  activeLoadView,
  onSelectObject,
  onPlaceFootprint,
  onCancelDrawing,
  onCaptureReady,
  onRefreshReady,
}: {
  context: Context;
  definition: PlaceSceneDefinition;
  activeFloorId: string | undefined;
  meshBase: string | undefined;
  materialBase: string | undefined;
  selected: string | null;
  focusKey: number;
  drawFootprint: boolean;
  activeNetwork: PlaceNetwork | null;
  activeLoadView: { requestId: string; view: SavedPlaceView } | undefined;
  onSelectObject: (id: string) => void;
  onPlaceFootprint: (
    start: { x: number; z: number },
    end: { x: number; z: number }
  ) => void;
  onCancelDrawing: () => void;
  onCaptureReady: (next: CapturePlaceView | null) => void;
  onRefreshReady: (next: RefreshPlaceView | null) => void;
}) {
  return (
    <div className={s.splitViews}>
      <section className={s.splitPane} aria-label="Live plan">
        <span className={s.paneLabel}>Plan</span>
        <Viewport
          floorId={activeFloorId}
          assetBaseUrl={meshBase}
          materialBaseUrl={materialBase}
          definition={definition}
          mode="plan"
          selected={selected}
          onSelect={onSelectObject}
          drawing={drawFootprint}
          onFootprint={onPlaceFootprint}
          onCancelDrawing={onCancelDrawing}
        />
      </section>
      <section className={s.splitPane} aria-label="Live 3D">
        <span className={s.paneLabel}>3D</span>
        <Viewport
          floorId={activeFloorId}
          assetBaseUrl={meshBase}
          materialBaseUrl={materialBase}
          definition={definition}
          mode="orbit"
          selected={selected}
          focusKey={focusKey}
          onSelect={onSelectObject}
          captureSnapshot={context.scene ?? undefined}
          onCaptureReady={onCaptureReady}
          onRefreshReady={onRefreshReady}
          network={activeNetwork}
          loadView={activeLoadView}
        />
      </section>
    </div>
  );
}

function canRecordWalkPose(params: {
  dirty: boolean;
  demo: boolean;
  hasScene: boolean;
  illustratedWalk: boolean;
}): boolean {
  return (
    !params.dirty &&
    !params.demo &&
    params.hasScene &&
    !params.illustratedWalk
  );
}

function resolveTourRoute(
  tour: boolean,
  handoff: WalkWaypoint[] | null
): readonly WalkWaypoint[] | undefined {
  if (!tour) return undefined;
  return handoff ?? DRUM_APPROACH;
}

function SingleViewportView({
  context,
  definition,
  mode,
  activeFloorId,
  meshBase,
  materialBase,
  selected,
  focusKey,
  drawFootprint,
  dirty,
  activeNetwork,
  activeLoadView,
  worldMapOpen,
  illustratedWalk,
  walkKey,
  demo,
  tour,
  handoff,
  onSelectObject,
  onPlaceFootprint,
  onCancelDrawing,
  onCaptureReady,
  onRefreshReady,
  onPlaceChange,
  getWalkPose,
  onRecordWalkPose,
}: {
  context: Context;
  definition: PlaceSceneDefinition;
  mode: "plan" | "orbit" | "walk";
  activeFloorId: string | undefined;
  meshBase: string | undefined;
  materialBase: string | undefined;
  selected: string | null;
  focusKey: number;
  drawFootprint: boolean;
  dirty: boolean;
  activeNetwork: PlaceNetwork | null;
  activeLoadView: { requestId: string; view: SavedPlaceView } | undefined;
  worldMapOpen: boolean;
  illustratedWalk: boolean;
  walkKey: number;
  demo: boolean;
  tour: boolean;
  handoff: WalkWaypoint[] | null;
  onSelectObject: (id: string) => void;
  onPlaceFootprint: (
    start: { x: number; z: number },
    end: { x: number; z: number }
  ) => void;
  onCancelDrawing: () => void;
  onCaptureReady: (next: CapturePlaceView | null) => void;
  onRefreshReady: (next: RefreshPlaceView | null) => void;
  onPlaceChange: (placeId: string | null) => void;
  getWalkPose: () => WalkPose | null;
  onRecordWalkPose: (pose: WalkPose) => void;
}) {
  const recordPose = canRecordWalkPose({
    dirty,
    demo,
    hasScene: Boolean(context.scene),
    illustratedWalk,
  });
  return (
    <Viewport
      interactionPaused={worldMapOpen || illustratedWalk}
      floorId={mode === "walk" ? undefined : activeFloorId}
      assetBaseUrl={meshBase}
      materialBaseUrl={materialBase}
      key={walkKey}
      definition={definition}
      mode={mode}
      selected={selected}
      focusKey={focusKey}
      onSelect={onSelectObject}
      network={activeNetwork}
      placeId={context.place_id}
      onPlaceChange={onPlaceChange}
      sceneRevision={context.scene?.revision}
      getWalkPose={!dirty ? getWalkPose : undefined}
      onWalkPose={recordPose ? onRecordWalkPose : undefined}
      route={resolveTourRoute(tour, handoff)}
      drawing={mode === "plan" && drawFootprint}
      onFootprint={onPlaceFootprint}
      onCancelDrawing={onCancelDrawing}
      captureSnapshot={context.scene ?? undefined}
      onCaptureReady={onCaptureReady}
      onRefreshReady={onRefreshReady}
      loadView={activeLoadView}
    />
  );
}

function StageViewportArea({
  context,
  definition,
  mode,
  activeFloorId,
  meshBase,
  materialBase,
  selected,
  focusKey,
  drawFootprint,
  dirty,
  networkError,
  network,
  loadView,
  positionReady,
  worldMapOpen,
  illustratedWalk,
  walkKey,
  demo,
  tour,
  handoff,
  ankhDemo,
  mapFocused,
  routeAvailable,
  onSelectObject,
  onPlaceFootprint,
  onCancelDrawing,
  onCaptureReady,
  onRefreshReady,
  onPlaceChange,
  getWalkPose,
  onRecordWalkPose,
  onToggleMapFocus,
  onEnterStreet,
}: {
  context: Context;
  definition: PlaceSceneDefinition;
  mode: WorldEditorView;
  activeFloorId: string | undefined;
  meshBase: string | undefined;
  materialBase: string | undefined;
  selected: string | null;
  focusKey: number;
  drawFootprint: boolean;
  dirty: boolean;
  networkError: string;
  network: PlaceNetwork | null;
  loadView: { requestId: string; view: SavedPlaceView } | undefined;
  positionReady: boolean;
  worldMapOpen: boolean;
  illustratedWalk: boolean;
  walkKey: number;
  demo: boolean;
  tour: boolean;
  handoff: WalkWaypoint[] | null;
  ankhDemo: boolean;
  mapFocused: boolean;
  routeAvailable: boolean;
  onSelectObject: (id: string) => void;
  onPlaceFootprint: (
    start: { x: number; z: number },
    end: { x: number; z: number }
  ) => void;
  onCancelDrawing: () => void;
  onCaptureReady: (next: CapturePlaceView | null) => void;
  onRefreshReady: (next: RefreshPlaceView | null) => void;
  onPlaceChange: (placeId: string | null) => void;
  getWalkPose: () => WalkPose | null;
  onRecordWalkPose: (pose: WalkPose) => void;
  onToggleMapFocus: () => void;
  onEnterStreet: () => void;
}) {
  if (mode === "reference") {
    return (
      <ReferenceStageView
        sourceUrl={context.source_url}
        ankhDemo={ankhDemo}
        mapFocused={mapFocused}
        routeAvailable={routeAvailable}
        onToggleMapFocus={onToggleMapFocus}
        onEnterStreet={onEnterStreet}
      />
    );
  }
  if (mode === "illustration") return null;
  const activeNetwork = !dirty && !networkError ? network : null;
  const activeLoadView = !dirty ? loadView : undefined;
  if (mode === "split") {
    return (
      <SplitViewportView
        context={context}
        definition={definition}
        activeFloorId={activeFloorId}
        meshBase={meshBase}
        materialBase={materialBase}
        selected={selected}
        focusKey={focusKey}
        drawFootprint={drawFootprint}
        activeNetwork={activeNetwork}
        activeLoadView={activeLoadView}
        onSelectObject={onSelectObject}
        onPlaceFootprint={onPlaceFootprint}
        onCancelDrawing={onCancelDrawing}
        onCaptureReady={onCaptureReady}
        onRefreshReady={onRefreshReady}
      />
    );
  }
  if (mode === "walk" && (!positionReady || Boolean(networkError))) {
    return <p className={s.loading}>Loading saved position...</p>;
  }
  return (
    <SingleViewportView
      context={context}
      definition={definition}
      mode={mode}
      activeFloorId={activeFloorId}
      meshBase={meshBase}
      materialBase={materialBase}
      selected={selected}
      focusKey={focusKey}
      drawFootprint={drawFootprint}
      dirty={dirty}
      activeNetwork={activeNetwork}
      activeLoadView={activeLoadView}
      worldMapOpen={worldMapOpen}
      illustratedWalk={illustratedWalk}
      walkKey={walkKey}
      demo={demo}
      tour={tour}
      handoff={handoff}
      onSelectObject={onSelectObject}
      onPlaceFootprint={onPlaceFootprint}
      onCancelDrawing={onCancelDrawing}
      onCaptureReady={onCaptureReady}
      onRefreshReady={onRefreshReady}
      onPlaceChange={onPlaceChange}
      getWalkPose={getWalkPose}
      onRecordWalkPose={onRecordWalkPose}
    />
  );
}

function StageFooter({
  mode,
  network,
  definition,
  dirty,
  hasScene,
  positionStatus,
}: {
  mode: WorldEditorView;
  network: PlaceNetwork | null;
  definition: PlaceSceneDefinition;
  dirty: boolean;
  hasScene: boolean;
  positionStatus: WalkPositionState["status"];
}) {
  const connectedWalk = mode === "walk" && Boolean(network);
  const objectCount = connectedWalk
    ? network!.chunks.reduce(
        (n, c) => n + c.scene.definition.objects.length,
        0
      )
    : definition.objects.length;
  const positionLabel =
    positionStatus === "saving"
      ? "Saving position..."
      : positionStatus === "saved"
        ? "Position saved"
        : "Position not saved";
  return (
    <>
      <footer className={s.stageFooter}>
        <span>
          {connectedWalk
            ? `${network!.chunks.length} connected places`
            : `${definition.width} × ${definition.depth} m · Authored dimensions`}
        </span>
        <span>{objectCount} objects</span>
      </footer>
      {mode === "walk" && !dirty && hasScene && (
        <span role="status" className={s.stageFooter}>
          {positionLabel}
        </span>
      )}
    </>
  );
}

export function WorldEditorStage({
  context,
  definition,
  mode,
  kind,
  floors,
  activeFloor,
  floorId,
  object,
  selected,
  focusKey,
  drawFootprint,
  dirty,
  busy,
  sceneEditPending,
  cameraPending,
  networkError,
  network,
  loadView,
  positionReady,
  positionStatus,
  worldMapOpen,
  illustratedWalk,
  walkKey,
  demo,
  tour,
  handoff,
  ankhDemo,
  mapFocused,
  routeAvailable,
  capture,
  preparedWalkViews,
  walkQuoteRefresh,
  walkFirstView,
  meshBase,
  materialBase,
  setIllustrationTarget,
  onWalkPrepared,
  onExploreIn3D,
  onSwitchView,
  onToggleFootprint,
  onFrameSelected,
  onReturnToEntrance,
  onWalkApproach,
  onSelectLevel,
  onSelectObject,
  onPlaceFootprint,
  onCancelDrawing,
  onCaptureReady,
  onRefreshReady,
  onPlaceChange,
  getWalkPose,
  onRecordWalkPose,
  onToggleMapFocus,
}: {
  context: Context;
  definition: PlaceSceneDefinition;
  mode: WorldEditorView;
  kind: PlaceComponent;
  floors: FloorEntry[];
  activeFloor: FloorEntry | undefined;
  floorId: string;
  object: PlaceSceneObject | undefined;
  selected: string | null;
  focusKey: number;
  drawFootprint: boolean;
  dirty: boolean;
  busy: boolean;
  sceneEditPending: boolean;
  cameraPending: boolean;
  networkError: string;
  network: PlaceNetwork | null;
  loadView: { requestId: string; view: SavedPlaceView } | undefined;
  positionReady: boolean;
  positionStatus: WalkPositionState["status"];
  worldMapOpen: boolean;
  illustratedWalk: boolean;
  walkKey: number;
  demo: boolean;
  tour: boolean;
  handoff: WalkWaypoint[] | null;
  ankhDemo: boolean;
  mapFocused: boolean;
  routeAvailable: boolean;
  capture: CapturePlaceView | null;
  preparedWalkViews: string[];
  walkQuoteRefresh: number;
  walkFirstView: string | null;
  meshBase: string | undefined;
  materialBase: string | undefined;
  setIllustrationTarget: (el: HTMLDivElement | null) => void;
  onWalkPrepared: (ids: string[]) => void;
  onExploreIn3D: () => void;
  onSwitchView: (next: WorldEditorView) => void;
  onToggleFootprint: () => void;
  onFrameSelected: () => void;
  onReturnToEntrance: () => void;
  onWalkApproach: () => void;
  onSelectLevel: (nextFloorId: string) => void;
  onSelectObject: (id: string) => void;
  onPlaceFootprint: (
    start: { x: number; z: number },
    end: { x: number; z: number }
  ) => void;
  onCancelDrawing: () => void;
  onCaptureReady: (next: CapturePlaceView | null) => void;
  onRefreshReady: (next: RefreshPlaceView | null) => void;
  onPlaceChange: (placeId: string | null) => void;
  getWalkPose: () => WalkPose | null;
  onRecordWalkPose: (pose: WalkPose) => void;
  onToggleMapFocus: () => void;
}) {
  const showLevelSelector =
    mode !== "walk" &&
    mode !== "reference" &&
    mode !== "illustration" &&
    floors.length > 0;
  return (
    <section
      className={`${s.stage} ${illustratedWalk ? s.illustratedWalkStage : ""}`}
      inert={busy || sceneEditPending}
    >
      {illustratedWalk && (
        <IllustratedWalkPanel
          context={context}
          mode={mode}
          handoff={handoff}
          capture={capture}
          dirty={dirty}
          busy={busy}
          cameraPending={cameraPending}
          preparedWalkViews={preparedWalkViews}
          walkQuoteRefresh={walkQuoteRefresh}
          walkFirstView={walkFirstView}
          onWalkPrepared={onWalkPrepared}
          onReviewFirstCheckpoint={() => onSwitchView("illustration")}
          onExploreIn3D={onExploreIn3D}
        />
      )}
      <StageViewTabs
        context={context}
        definition={definition}
        mode={mode}
        kind={kind}
        drawFootprint={drawFootprint}
        hasSelectedObject={Boolean(object)}
        positionReady={positionReady}
        networkError={networkError}
        dirty={dirty}
        network={network}
        ankhDemo={ankhDemo}
        routeAvailable={routeAvailable}
        onSwitchView={onSwitchView}
        onToggleFootprint={onToggleFootprint}
        onFrameSelected={onFrameSelected}
        onReturnToEntrance={onReturnToEntrance}
        onWalkApproach={onWalkApproach}
      />
      {showLevelSelector && (
        <label className={s.stageFooter}>
          Level
          <select
            aria-label="Editing floor"
            value={activeFloor ? floorId : ""}
            onChange={(e) => onSelectLevel(e.target.value)}
          >
            <option value="">Outdoors</option>
            {floors.map(({ building, floor }) => (
              <option key={floor.id} value={floor.id}>
                {building.label} / {floor.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div
        ref={setIllustrationTarget}
        className={s.illustrationStage}
        hidden={mode !== "illustration"}
        role="region"
        aria-label="Illustration workspace"
      >
        <p className={s.illustrationEmpty}>No saved camera view</p>
      </div>
      <StageViewportArea
        context={context}
        definition={definition}
        mode={mode}
        activeFloorId={activeFloor?.floor.id}
        meshBase={meshBase}
        materialBase={materialBase}
        selected={selected}
        focusKey={focusKey}
        drawFootprint={drawFootprint}
        dirty={dirty}
        networkError={networkError}
        network={network}
        loadView={loadView}
        positionReady={positionReady}
        worldMapOpen={worldMapOpen}
        illustratedWalk={illustratedWalk}
        walkKey={walkKey}
        demo={demo}
        tour={tour}
        handoff={handoff}
        ankhDemo={ankhDemo}
        mapFocused={mapFocused}
        routeAvailable={routeAvailable}
        onSelectObject={onSelectObject}
        onPlaceFootprint={onPlaceFootprint}
        onCancelDrawing={onCancelDrawing}
        onCaptureReady={onCaptureReady}
        onRefreshReady={onRefreshReady}
        onPlaceChange={onPlaceChange}
        getWalkPose={getWalkPose}
        onRecordWalkPose={onRecordWalkPose}
        onToggleMapFocus={onToggleMapFocus}
        onEnterStreet={onWalkApproach}
      />
      <StageFooter
        mode={mode}
        network={network}
        definition={definition}
        dirty={dirty}
        hasScene={Boolean(context.scene)}
        positionStatus={positionStatus}
      />
    </section>
  );
}
