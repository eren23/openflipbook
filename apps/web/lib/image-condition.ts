"use client";

import { clamp } from "./clamp";
import { canvasSource } from "./image-click";

/**
 * Image conditioning — build the weighted reference stack that grounds a new
 * page in the world it came from. Order encodes weight: the region you came
 * from (strongest) → the whole parent (local world) → a global anchor (style,
 * anti-drift). Crops happen here on canvas (the backend has no Pillow); the
 * backend just uploads these data URLs and hands them to nano-banana.
 */

export type ConditionRole = "region" | "city_crop" | "identity" | "parent" | "anchor" | "style";

export interface ConditionRefs {
  urls: string[];
  roles: ConditionRole[];
}

/**
 * The default region-crop fraction per axis: a tap conditions on the 42% box
 * around it. The dive animation's end scale derives from this (1/0.42 ≈ 2.38)
 * so the load-wait push-in lands where the zoom-continued arrival begins.
 */
export const REGION_FRAC = 0.42;

/**
 * Where the dive animation should converge, in element px: the CENTER of the
 * clamped region crop (not the raw tap — an edge tap clamps the crop inward, and
 * the zoom-continued arrival renders THAT crop, so the dive must aim at it).
 * `content` is the object-fit:contain rect of the image inside its element
 * (lib/image-click.objectContainRect). Pure.
 */
export function diveOriginPx(
  xPct: number,
  yPct: number,
  frac: number,
  content: { offsetX: number; offsetY: number; width: number; height: number },
): { x: number; y: number } {
  const box = cropBox(xPct, yPct, frac);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return {
    x: content.offsetX + cx * content.width,
    y: content.offsetY + cy * content.height,
  };
}

/**
 * Crop rectangle (normalised 0..1) of `frac` per axis, centred on the click and
 * clamped so it stays inside the image. Pure — the geometry the region crop draws.
 */
export function cropBox(
  xPct: number,
  yPct: number,
  frac: number,
): { x: number; y: number; w: number; h: number } {
  const w = clamp(frac, 0, 1);
  const h = clamp(frac, 0, 1);
  const x = clamp(xPct - w / 2, 0, 1 - w);
  const y = clamp(yPct - h / 2, 0, 1 - h);
  return { x, y, w, h };
}

/**
 * Order the available references into the conditioning stack — region → parent
 * → anchor → style — dropping any that are missing. Pure. `style` is the
 * persistent medium exemplar (the root engraving/woodcut render): it rides last
 * (weakest positional weight) so it locks the art MEDIUM without crowding the
 * composition refs. The backend names it explicitly in the conditioning prompt.
 */
export function orderedRefs(refs: {
  region?: string | null;
  cityCrop?: string | null;
  parent?: string | null;
  identity?: string | null;
  anchor?: string | null;
  style?: string | null;
}): ConditionRefs {
  const urls: string[] = [];
  const roles: ConditionRole[] = [];
  const push = (url: string | null | undefined, role: ConditionRole) => {
    if (url) {
      urls.push(url);
      roles.push(role);
    }
  };
  push(refs.region, "region");
  push(refs.cityCrop, "city_crop");
  // When both a region crop and a city_crop ride along, drop the whole parent
  // so the stack stays within the 4-ref wire cap (leaving room for style + layout).
  if (!refs.cityCrop) push(refs.parent, "parent");
  push(refs.identity, "identity");
  if (!refs.style || roles.length < 3) push(refs.anchor, "anchor");
  push(refs.style, "style");
  return { urls, roles };
}

/** The number of pictures that one generate request accepts. */
export const CONDITION_REF_LIMIT = 4;

const KEEP_FIRST = ["region", "identity", "city_crop", "layout", "style", "parent", "anchor"];

/** Drop the least important pictures until `limit` remain. The order of the
 *  kept pictures does not change. */
export function trimRefs<R extends { urls: string[]; roles: string[] }>(refs: R, limit: number): R {
  if (refs.urls.length <= limit) return refs;
  const rank = (i: number) => KEEP_FIRST.indexOf(refs.roles[i]!);
  const keep = new Set(refs.urls.map((_, i) => i).sort((a, b) => rank(a) - rank(b)).slice(0, limit));
  return { ...refs, urls: refs.urls.filter((_, i) => keep.has(i)), roles: refs.roles.filter((_, i) => keep.has(i)) };
}

// The models redraw at ~1MP from whatever we hand them: a 0.28-fraction crop
// of a ~1.3k-wide map is a ~370px postage stamp, and a model told to stay
// faithful to a postage stamp paints mush (the photocopier closeup). Upscale
// the crop canvas with smooth interpolation so the reference arrives at a
// workable size — the information is the same; the interpolation is ours
// instead of the provider's nearest-neighbour.
const REGION_TARGET_WIDTH = 1024;
const REGION_MAX_UPSCALE = 3;

/** Upscale factor for a crop of source width `sw` (pure): reach
 *  REGION_TARGET_WIDTH, never more than REGION_MAX_UPSCALE, never shrink. */
export function regionUpscale(sw: number): number {
  if (sw <= 0) return 1;
  return Math.min(REGION_MAX_UPSCALE, Math.max(1, REGION_TARGET_WIDTH / sw));
}

/** Crop an exact normalized box of `src` → a JPEG data URL (the general form;
 *  the ladder passes the routing window so the reference IS the promise). */
export async function cropRegionRect(
  src: string,
  box: { x: number; y: number; w: number; h: number },
  nodeId?: string | null,
): Promise<string> {
  const img = new Image();
  // `crossOrigin="anonymous"` keeps the canvas untainted when `src` is a blob on
  // another origin (R2/Minio), so `toDataURL` doesn't throw a SecurityError — that's
  // what made the region crop silently drop on continued sessions (needs CORS headers
  // on the blob store: Minio sends them by default, R2 needs them enabled). Must be
  // set before `src`; no-op for same-origin data URLs.
  img.crossOrigin = "anonymous";
  img.decoding = "async";
  img.src = canvasSource(src, nodeId);
  await img.decode();
  const sx = box.x * img.naturalWidth;
  const sy = box.y * img.naturalHeight;
  const sw = Math.max(1, box.w * img.naturalWidth);
  const sh = Math.max(1, box.h * img.naturalHeight);
  const scale = regionUpscale(sw);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return src;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.9);
}

/**
 * Assemble the ordered conditioning stack for a generation: region crop (parent
 * at the click) → whole parent → global anchor → style exemplar. No click
 * (query/root) → no region crop. The region crop is best-effort. `styleDataUrl`
 * is the persistent medium reference (root/pinned render); thread it on every
 * path so the art medium stays locked across the session.
 */
export async function buildConditionRefs(opts: {
  parentDataUrl?: string | null;
  identityDataUrl?: string | null;
  anchorDataUrl?: string | null;
  styleDataUrl?: string | null;
  click?: { xPct: number; yPct: number } | null;
  regionFrac?: number;
  // Exact region window (normalized image space) — wins over click+regionFrac.
  // The descent ladder passes its ROUTING window here, so the conditioning
  // crop is exactly the closeup/submap the user was promised.
  regionBox?: { x: number; y: number; w: number; h: number } | null;
  // The whole parent IS the region (entering from a closeup that already
  // fills the frame): no canvas pass, and the separate parent role is
  // dropped — it would be a byte-duplicate of the region.
  regionWhole?: boolean;
  // The node `parentDataUrl` belongs to, so the crop can read a stored render
  // same-origin (see canvasSource).
  parentNodeId?: string | null;
  // On later steps (non-root page), also attach the place cropped from the
  // original city picture so features lost in an intermediate step stay anchored.
  cityCrop?: {
    imageDataUrl: string;
    nodeId?: string | null;
    box: { x: number; y: number; w: number; h: number };
  } | null;
}): Promise<ConditionRefs> {
  let cityCropUrl: string | null = null;
  if (opts.cityCrop?.imageDataUrl) {
    try {
      cityCropUrl = await cropRegionRect(
        opts.cityCrop.imageDataUrl,
        opts.cityCrop.box,
        opts.cityCrop.nodeId,
      );
    } catch {
      cityCropUrl = null;
    }
  }
  if (opts.regionWhole && opts.parentDataUrl) {
    return orderedRefs({
      region: opts.parentDataUrl,
      cityCrop: cityCropUrl,
      parent: null,
      identity: opts.identityDataUrl ?? null,
      anchor: opts.anchorDataUrl ?? null,
      style: opts.styleDataUrl ?? null,
    });
  }
  let region: string | null = null;
  if (opts.parentDataUrl && (opts.regionBox || opts.click)) {
    try {
      region = await cropRegionRect(
        opts.parentDataUrl,
        opts.regionBox ??
          cropBox(
            opts.click!.xPct,
            opts.click!.yPct,
            opts.regionFrac ?? REGION_FRAC,
          ),
        opts.parentNodeId,
      );
    } catch {
      region = null;
    }
  }
  return orderedRefs({
    region,
    cityCrop: cityCropUrl,
    parent: opts.parentDataUrl ?? null,
    identity: opts.identityDataUrl ?? null,
    anchor: opts.anchorDataUrl ?? null,
    style: opts.styleDataUrl ?? null,
  });
}
