"use client";

import SessionMinimap from "@/components/session-minimap";
import WorldMap from "@/components/world-map";
import type { Page } from "@/lib/session-pages";

interface Props {
  history: { items: Page[] };
  page: Page | null;
  selectFromMap: (nodeId: string) => void;
  setViewMode: (mode: "page" | "map") => void;
}

/** All pages of the session as a map, in place of the page. */
export function SessionWorldMap({
  history,
  page,
  selectFromMap,
  setViewMode,
}: Props) {
  return (
    <WorldMap
      pages={history.items
        .filter((p): p is Page & { nodeId: string } => Boolean(p.nodeId))
        .map((p) => ({
          nodeId: p.nodeId,
          parentId: p.parentId ?? null,
          imageDataUrl: p.imageDataUrl,
          title: p.title,
          ...(p.clickInParent ? { clickInParent: p.clickInParent } : {}),
          ...(p.relation ? { relation: p.relation } : {}),
        }))}
      activeNodeId={page?.nodeId ?? null}
      onSelect={selectFromMap}
      onClose={() => setViewMode("page")}
      sceneViews={Object.fromEntries(
        history.items
          .filter((p): p is Page & { nodeId: string } => Boolean(p.nodeId))
          .map((p) => [p.nodeId, p.sceneView ?? null]),
      )}
    />
  );
}

/** The small map in the corner. */
export function SessionCornerMap({
  history,
  page,
  selectFromMap,
  setViewMode,
}: Props) {
  return (
    <SessionMinimap
      pages={history.items
        .filter((p): p is Page & { nodeId: string } => Boolean(p.nodeId))
        .map((p) => ({
          nodeId: p.nodeId,
          parentId: p.parentId ?? null,
          imageDataUrl: p.imageDataUrl,
          title: p.title,
          ...(p.clickInParent ? { clickInParent: p.clickInParent } : {}),
          ...(p.relation ? { relation: p.relation } : {}),
        }))}
      activeNodeId={page?.nodeId ?? null}
      onExpand={() => setViewMode("map")}
      onJump={selectFromMap}
    />
  );
}
