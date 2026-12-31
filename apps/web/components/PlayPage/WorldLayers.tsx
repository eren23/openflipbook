"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import type { ClipPlaybackState } from "@openflipbook/config";

import { ENTER_COACH_ENABLED, WORLD_ROUTE_DRAW_ENABLED, type Phase } from "@/app/play/_lib/play-helpers";
import { EnterableMarkers } from "@/components/PlayPage/EnterableMarkers";
import { EntityHoverOverlay } from "@/components/PlayPage/EntityHoverOverlay";
import GeometryOverlay from "@/components/PlayPage/GeometryOverlay";
import { MapLabelOverlay } from "@/components/PlayPage/MapLabelOverlay";
import { RouteDrawLayer } from "@/components/PlayPage/RouteDrawLayer";
import WorldMiniMap from "@/components/PlayPage/WorldMiniMap";
import type { useWorldMap } from "@/hooks/useWorldMap";
import type { useWorldState } from "@/hooks/useWorldState";
import { MAP_IMAGE_FRAME } from "@/lib/geo-tap";
import type { Page } from "@/lib/session-pages";
import { childrenOf, frameForView } from "@/lib/world-geometry";

interface Props {
  page: Page;
  phase: Phase;
  clipStatus: ClipPlaybackState["status"];
  worldEnabled: boolean;
  worldState: ReturnType<typeof useWorldState>["state"];
  geoMap: Pick<ReturnType<typeof useWorldMap>, "entities">;
  imgRef: RefObject<HTMLImageElement | null>;
  entityChipsEnabled: boolean;
  setCodexOpen: Dispatch<SetStateAction<boolean>>;
  routeDrawOn: boolean;
  setRouteDrawOn: Dispatch<SetStateAction<boolean>>;
  sessionId: string;
  worldDomLabels: boolean;
  geoOverlayOn: boolean;
  localizeCurrentNode: () => Promise<unknown>;
  localizeStatus: { nodeId: string; status: "running" | "failed" } | null;
}

function EntityChips({ page, phase, clipStatus, worldState, imgRef, entityChipsEnabled, setCodexOpen }: Pick<Props, "page" | "phase" | "clipStatus" | "worldState" | "imgRef" | "entityChipsEnabled" | "setCodexOpen">) {
  return (
    <>
      <EntityHoverOverlay
        nodeId={page?.nodeId ?? null}
        entities={worldState.entities}
        enabled={
          entityChipsEnabled &&
          phase !== "generating" &&
          clipStatus === "off"
        }
        onSelect={() => setCodexOpen(true)}
        imgRef={imgRef}
      />
    </>
  );
}

function EnterMarks({ page, phase, clipStatus, worldEnabled, geoMap, imgRef }: Pick<Props, "page" | "phase" | "clipStatus" | "worldEnabled" | "geoMap" | "imgRef">) {
  return (
    <>
      {worldEnabled &&
        phase === "ready" &&
        clipStatus === "off" &&
        (!page?.sceneView || page.sceneView.level === "map") && (
          <EnterableMarkers
            entities={geoMap.entities}
            currentView={page?.sceneView ?? null}
            imgRef={imgRef}
            prominent={ENTER_COACH_ENABLED}
          />
        )}
    </>
  );
}

function RouteOnMap({ page, geoMap, imgRef, setRouteDrawOn, sessionId }: Pick<Props, "page" | "geoMap" | "imgRef" | "setRouteDrawOn" | "sessionId">) {
  return (
    <RouteDrawLayer
      // A stroke belongs to the image it was drawn on.
      key={page.nodeId ?? "unsaved"}
      entities={geoMap.entities}
      frame={page.sceneView?.map_crop ?? MAP_IMAGE_FRAME}
      // Whichever frame's places actually stand in this view --
      // not this node's own frame, which only the node that made
      // it ever has, leaving every other view routing against the
      // root's region-scale boxes or against nothing.
      frameParentId={frameForView(geoMap.entities, page.sceneView?.map_crop ?? MAP_IMAGE_FRAME)}
      imgRef={imgRef}
      sessionId={sessionId}
      // This page's own art is the medium a painted shot keeps.
      styleRefUrl={page.imageDataUrl ?? null}
      nodeId={page.nodeId ?? null}
      savedWalk={page.walk ?? null}
      onClose={() => setRouteDrawOn(false)}
    />
  );
}

function RouteLayer(props: Props) {
  const { page, worldEnabled, routeDrawOn } = props;
  return (
    <>
      {WORLD_ROUTE_DRAW_ENABLED && routeDrawOn && worldEnabled && page?.imageDataUrl && (!page.sceneView || page.sceneView.level === "map") && (
        <RouteOnMap {...props} />
      )}
    </>
  );
}

function PlaceLabels({ page, worldState, geoMap, imgRef }: Pick<Props, "page" | "worldState" | "geoMap" | "imgRef">) {
  return (
    <MapLabelOverlay
      nodeId={page?.nodeId ?? null}
      entities={worldState.entities}
      geoEntities={geoMap.entities}
      currentView={page?.sceneView ?? null}
      imgRef={imgRef}
    />
  );
}

function MapLabels(props: Props) {
  const { page, phase, clipStatus, worldEnabled, worldDomLabels, geoOverlayOn } = props;
  return (
    <>
      {worldEnabled &&
        worldDomLabels &&
        // The ⊞ geo debug layer already names every localized entity
        // on its boxes — mounting both double-tags each place.
        !geoOverlayOn &&
        phase === "ready" &&
        clipStatus === "off" &&
        (!page?.sceneView || page.sceneView.level === "map") && (
        <PlaceLabels {...props} />
      )}
    </>
  );
}

function GeometryLayer({ page, worldState, geoMap, imgRef, geoOverlayOn, localizeCurrentNode, localizeStatus }: Pick<Props, "page" | "worldState" | "geoMap" | "imgRef" | "geoOverlayOn" | "localizeCurrentNode" | "localizeStatus">) {
  return (
    <>
      {geoOverlayOn && page?.nodeId && (
        <GeometryOverlay
          nodeId={page.nodeId}
          entities={worldState.entities}
          imgRef={imgRef}
          onLocalize={() => void localizeCurrentNode()}
          localizeStatus={
            localizeStatus?.nodeId === page.nodeId
              ? localizeStatus.status
              : undefined
          }
          allowedEntityIds={
            // Inside a place → only its own children's boxes (scoped to
            // the current frame). At the top-level map → all (null).
            page?.sceneView &&
            page.sceneView.level !== "map" &&
            page.sceneView.focus_id
              ? new Set(
                  childrenOf(geoMap.entities, page.sceneView.focus_id)
                    .map((g) => g.entity_id)
                    .filter((id): id is string => id != null),
                )
              : null
          }
        />
      )}
    </>
  );
}

/** The place that the reader is in. Null on a map. */
function focusOf(page: Page) {
  return page?.sceneView && page.sceneView.level !== "map"
      ? page.sceneView.focus_id ?? null
      : null;
}

function MiniMapOfPage({ page, sessionId }: Pick<Props, "page" | "sessionId">) {
  return (
    <WorldMiniMap
      sessionId={sessionId}
          focusId={focusOf(page)}
      crop={
        page?.sceneView?.level === "map"
          ? page.sceneView.map_crop ?? null
          : null
      }
      // This page IS an interior arrival (#161 stamp) — the
      // "no interior mapped yet" complaint would be a lie.
      interiorHere={page?.sceneView?.place_form === "interior"}
    />
  );
}

function MiniMapLayer(props: Props) {
  const { geoOverlayOn } = props;
  return (
    <>
      {geoOverlayOn && (
        <MiniMapOfPage {...props} />
      )}
    </>
  );
}

/** The layers that show the world of this page on top of the picture. */
export function WorldLayers(props: Props) {
  return (
    <>
      <EntityChips {...props} />
      <EnterMarks {...props} />
      <RouteLayer {...props} />
      <MapLabels {...props} />
      <GeometryLayer {...props} />
      <MiniMapLayer {...props} />
    </>
  );
}
