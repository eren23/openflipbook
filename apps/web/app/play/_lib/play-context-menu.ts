import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { ContextMenuItem } from "@/components/PlayPage/ContextMenu";
import type { BuiltPlace } from "@/components/PlayPage/WalkablePlace";
import type { EditRegionBox } from "@/lib/edit-mask";
import { padBox, type EntityHit } from "@/lib/entity-hit";
import type { NormalizedClick } from "@/lib/image-click";
import { walkUrl } from "@/lib/play-url";
import { cropBox } from "@/lib/image-condition";
import { EDIT_REGION_ENABLED, type Phase } from "@/app/play/_lib/play-helpers";
import type { Page } from "@/lib/session-pages";
import { zoomModeForLevel } from "@/lib/world-mode";

export interface PlayContextMenuState {
  xPx: number;
  yPx: number;
  hit: EntityHit | null;
  clickPct: NormalizedClick | null;
}

export interface BuildPlayContextMenuArgs {
  contextMenu: PlayContextMenuState | null;
  phase: Phase;
  page: Page | null;
  hasGeoEntities: boolean;
  built: BuiltPlace | null;
  overrideEnabled: boolean;
  pinnedRenderModeRef: MutableRefObject<"place_submap" | "place_closeup" | null>;
  close: () => void;
  dispatchTapAt: (xPct: number, yPct: number) => void;
  runEdit: (instruction: string, regionOverride: EditRegionBox | null) => Promise<void>;
  mutateWorldEntity: (op: { op: "delete"; id: string }) => Promise<unknown>;
  setGeoEditPrefill: Dispatch<SetStateAction<{ text: string; nonce: number } | null>>;
  setCodexOpen: Dispatch<SetStateAction<boolean>>;
  setEditMode: Dispatch<SetStateAction<boolean>>;
  setEditRegion: Dispatch<SetStateAction<EditRegionBox | null>>;
  setEditInstruction: Dispatch<SetStateAction<string>>;
}

/** Flies to a place of the picture in its built 3D place. */
function buildFlyItems({ contextMenu, built, page, close }: BuildPlayContextMenuArgs): ContextMenuItem[] {
  const box = contextMenu?.hit?.bbox;
  const at = box ? { x_pct: box.x_pct + box.w_pct / 2, y_pct: box.y_pct + box.h_pct / 2 } : contextMenu?.clickPct;
  if (!built || !at || built.nodeId !== page?.nodeId) return [];
  return [{
    label: "Fly there",
    onClick: () => {
      close();
      window.location.assign(walkUrl(built.cityId, at));
    },
  }];
}

function buildEntityMenuItems(
  hit: EntityHit,
  args: BuildPlayContextMenuArgs,
): ContextMenuItem[] {
  const { entity, bbox } = hit;
  const { close } = args;
  const items: ContextMenuItem[] = [
    {
      label: `Enter ${entity.name}`,
      onClick: () => {
        close();
        args.dispatchTapAt(bbox.x_pct + bbox.w_pct / 2, bbox.y_pct + bbox.h_pct / 2);
      },
    },
    ...buildFlyItems(args),
  ];
  if (EDIT_REGION_ENABLED) {
    items.push(
      {
        label: `Fix / redraw ${entity.name}`,
        onClick: () => {
          close();
          void args.runEdit(
            `redraw the ${entity.name} cleanly, repairing any glitches or artifacts`,
            padBox(bbox),
          );
        },
      },
      {
        label: `Remove ${entity.name}`,
        danger: true,
        onClick: () => {
          close();
          void args.runEdit(`remove the ${entity.name}`, padBox(bbox));
          void args.mutateWorldEntity({ op: "delete", id: entity.id });
        },
      },
    );
  }
  if (args.hasGeoEntities && args.overrideEnabled) {
    items.push({
      label: `Move / resize ${entity.name}…`,
      onClick: () => {
        close();
        args.setGeoEditPrefill({ text: `move the ${entity.name} `, nonce: Date.now() });
        args.setCodexOpen(true);
      },
    });
  }
  return items;
}

function buildEmptyRegionMenuItems(
  clickPct: NormalizedClick,
  args: BuildPlayContextMenuArgs,
): ContextMenuItem[] {
  const fly = buildFlyItems(args);
  if (!EDIT_REGION_ENABLED) return fly;
  const region = cropBox(clickPct.x_pct, clickPct.y_pct, 0.18);
  const startEdit = (instruction: string) => () => {
    args.close();
    args.setEditMode(true);
    args.setEditRegion(region);
    args.setEditInstruction(instruction);
  };
  return [
    ...fly,
    { label: "Add something here…", onClick: startEdit("add ") },
    { label: "Edit this area", onClick: startEdit("") },
  ];
}

function buildExportAndGalleryItems(page: Page, close: () => void): ContextMenuItem[] {
  const exportId = page.nodeId;
  if (!exportId) return [];
  const items: ContextMenuItem[] = (["pdf", "zip", "gif"] as const).map((fmt) => ({
    label: `Export path (${fmt.toUpperCase()})`,
    onClick: () => {
      close();
      window.open(`/api/export/${exportId}?fmt=${fmt}`, "_blank");
    },
  }));
  const publishSessionId = page.sessionId;
  items.push(
    {
      label: "Export world (ZIP)",
      onClick: () => {
        close();
        window.open(`/api/export/session/${publishSessionId}`, "_blank");
      },
    },
    {
      label: "Publish session to gallery",
      onClick: () => {
        close();
        void publishToGallery(publishSessionId, exportId);
      },
    },
    {
      label: "Unpublish session",
      onClick: () => {
        close();
        void unpublishFromGallery(publishSessionId);
      },
    },
  );
  return items;
}

async function publishToGallery(sessionId: string, nodeId: string): Promise<void> {
  try {
    const r = await fetch("/api/gallery/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId, node_id: nodeId }),
    });
    if (r.ok) {
      window.open("/gallery", "_blank");
      return;
    }
    const j = (await r.json().catch(() => null)) as { error?: string } | null;
    window.alert(j?.error ?? "publish failed");
  } catch {
    window.alert("publish failed — check your connection");
  }
}

async function unpublishFromGallery(sessionId: string): Promise<void> {
  try {
    const r = await fetch(
      `/api/gallery/publish?session_id=${encodeURIComponent(sessionId)}`,
      { method: "DELETE" },
    );
    if (r.ok) return;
    const j = (await r.json().catch(() => null)) as { error?: string } | null;
    window.alert(j?.error ?? "unpublish failed — the session is still public");
  } catch {
    window.alert("unpublish failed — the session is still public");
  }
}

export function buildPlayContextMenuItems(args: BuildPlayContextMenuArgs): ContextMenuItem[] {
  const { contextMenu, phase, page, close } = args;
  if (!contextMenu || phase === "generating") return [];
  const items: ContextMenuItem[] = [];
  if (contextMenu.hit) {
    items.push(...buildEntityMenuItems(contextMenu.hit, args));
  } else if (contextMenu.clickPct) {
    items.push(...buildEmptyRegionMenuItems(contextMenu.clickPct, args));
  }
  if (contextMenu.clickPct) {
    const { x_pct, y_pct } = contextMenu.clickPct;
    items.push({
      label: "🔍 Zoom in here",
      onClick: () => {
        close();
        args.pinnedRenderModeRef.current = zoomModeForLevel(
          page?.sceneView?.level,
          !page?.parentId,
        );
        args.dispatchTapAt(x_pct, y_pct);
      },
    });
  }
  if (page) {
    items.push(...buildExportAndGalleryItems(page, close));
  }
  return items;
}
