import { NextResponse } from "next/server";
import type { ScaleTier, SceneView, WorldEntityGeo } from "@openflipbook/config";
import { SCALE_TIER_METERS, tierTransitionValid } from "@openflipbook/config";

import { deleteNode, getNode, insertNode, recordError, updateNodeParent } from "@/lib/db";
import { decodeDataUrl, uploadJpeg } from "@/lib/r2";
import { getWorldMap, removeEntityGeos, upsertEntityGeos } from "@/lib/world-map";
import { requireOwner } from "@/lib/session-owner";
import { outwardFrame, parseSourceRect, reparentRoots } from "@/lib/scale-tree";
import { MAP_IMAGE_FRAME } from "@/lib/geo-tap";
import { readServerEnv } from "@/lib/env";
import { isSafeId } from "@/lib/ids";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ sessionId: string }>;
}

// OUTWARD reparent: the synthesized container image P (from the backend ascend
// branch) + which root to re-root under it + its rung.
interface AscendBody {
  child_node_id: string;
  image_data_url: string;
  parent_tier: ScaleTier;
  page_title: string;
  query?: string;
  image_model?: string;
  prompt_author_model?: string;
  aspect_ratio?: string;
  final_prompt?: string | null;
  // Where the child's image sits inside P's image (backend-measured).
  source_rect?: unknown;
}

type NodeRecord = NonNullable<Awaited<ReturnType<typeof getNode>>>;
type FrameRect = ReturnType<typeof outwardFrame>;

function isValidAscendBody(body: AscendBody | null): body is AscendBody {
  return Boolean(
    body &&
      isSafeId(body.child_node_id) &&
      typeof body.image_data_url === "string" &&
      body.image_data_url &&
      typeof body.parent_tier === "string" &&
      Object.hasOwn(SCALE_TIER_METERS, body.parent_tier) &&
      typeof body.page_title === "string" &&
      body.page_title.trim(),
  );
}

async function validateAscendChild(
  sessionId: string,
  body: AscendBody,
): Promise<{ ok: true; child: NodeRecord } | { ok: false; res: NextResponse }> {
  // Double-ascend guard: C must exist and still be a root.
  const child = await getNode(body.child_node_id);
  if (!child || child.session_id !== sessionId) {
    return {
      ok: false,
      res: NextResponse.json({ error: "child_node_id not found" }, { status: 404 }),
    };
  }
  if (child.parent_id !== null) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "child is not a root (already ascended)", parent_id: child.parent_id },
        { status: 409 },
      ),
    };
  }
  // INV-2 runtime guard (P6): an OUTWARD hop must land on a strictly coarser rung
  // whose metric span agrees with the step. A mis-classified parent_tier (finer
  // than the child, or metric-inconsistent) would corrupt the ladder — reject it
  // here rather than persist a bad transition. tierTransitionValid was test-only
  // until now (SESSION_AUDIT: "no runtime INV-2 enforcement").
  const childTier = child.scale_tier ?? child.scene_view?.scale_tier ?? "city";
  if (
    !tierTransitionValid(childTier, body.parent_tier) ||
    SCALE_TIER_METERS[body.parent_tier] <= SCALE_TIER_METERS[childTier]
  ) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: `invalid OUTWARD tier transition: ${childTier} -> ${body.parent_tier}` },
        { status: 400 },
      ),
    };
  }
  return { ok: true, child };
}

async function uploadParentImage(sessionId: string, imageDataUrl: string) {
  const decoded = decodeDataUrl(imageDataUrl);
  const ext = decoded.contentType === "image/png" ? "png" : "jpg";
  const keyPrefix = sessionId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return uploadJpeg(
    `${keyPrefix}/${crypto.randomUUID()}.${ext}`,
    decoded.bytes,
    decoded.contentType,
  );
}

async function insertAscendParentNode(
  pId: string,
  sessionId: string,
  body: AscendBody,
  childAspectRatio: string,
  imageKey: string,
  sceneView: SceneView,
): Promise<void> {
  // 1. Insert P node (parent_id:null, relation:"ascend").
  await insertNode({
    id: pId,
    parent_id: null,
    session_id: sessionId,
    query: body.query ?? body.page_title,
    page_title: body.page_title,
    image_key: imageKey,
    image_model: body.image_model ?? "",
    prompt_author_model: body.prompt_author_model ?? "",
    aspect_ratio: body.aspect_ratio ?? childAspectRatio,
    final_prompt: body.final_prompt ?? null,
    relation: "ascend",
    scale_tier: body.parent_tier,
    scene_view: sceneView,
  });
}

async function seedAscendGeo(
  sessionId: string,
  pId: string,
  pageTitle: string,
  parentTier: ScaleTier,
  pFrame: FrameRect,
  nowIso: string,
): Promise<
  | { ok: true; learnedScale: number | null; geoWritten: boolean }
  | { ok: false; res: NextResponse }
> {
  // 2. Seed geo — re-point every root geo under P (load-bearing for ascend, NOT
  //    best-effort). Skip cleanly when the world map has no roots yet.
  try {
    const snapshot = await getWorldMap(sessionId);
    const hasRoots = snapshot.entities.some((e) => (e.parent_id ?? null) === null);
    if (!hasRoots) return { ok: true, learnedScale: null, geoWritten: false };

    const pGeo: WorldEntityGeo = {
      id: `geo_${pId}`,
      entity_id: null,
      parent_id: null,
      kind: "place",
      label: pageTitle,
      pos: { x: pFrame.x + pFrame.w / 2, y: pFrame.y + pFrame.h / 2 },
      height: 4,
      footprint: { w: pFrame.w, d: pFrame.h },
      scale_tier: parentTier,
      visual: "",
      state: {},
      confidence: 0.9,
      source: "user",
      updated_at: nowIso,
    };
    const result = reparentRoots(snapshot.entities, pGeo, nowIso);
    await upsertEntityGeos(sessionId, result.geos);
    return { ok: true, learnedScale: result.learnedScale, geoWritten: true };
  } catch (err) {
    // Abort: delete the orphan P node so C + the existing tree are untouched.
    await deleteNode(pId).catch(() => {});
    return {
      ok: false,
      res: NextResponse.json(
        { error: `geo reparent failed: ${err instanceof Error ? err.message : String(err)}` },
        { status: 500 },
      ),
    };
  }
}

async function revertAscendGeo(sessionId: string, pId: string): Promise<void> {
  // Revert step 2's geo write: removeEntityGeos drops geo_${pId} AND re-roots
  // its children (the former roots) back to parent_id=null — restoring the
  // pre-ascend topology. Best-effort: a failed revert is logged, not fatal.
  try {
    await removeEntityGeos(sessionId, [`geo_${pId}`]);
  } catch (err) {
    await recordError({
      trace_id: null,
      kind: "ascend.geo_revert_failed",
      message: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack ?? null : null,
      body_excerpt: `session=${sessionId} pId=${pId}`,
      source: "backend",
    }).catch(() => {});
  }
}

async function parseAndAuthorizeAscend(
  req: Request,
  sessionId: string,
): Promise<{ ok: true; body: AscendBody; child: NodeRecord } | { ok: false; res: NextResponse }> {
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB || !env.R2_BUCKET) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "MONGODB_URI/MONGODB_DB or R2_* not set — persistence disabled." },
        { status: 503 },
      ),
    };
  }
  const body = (await req.json().catch(() => null)) as AscendBody | null;
  if (!isValidAscendBody(body)) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "invalid or missing fields: child_node_id, image_data_url, parent_tier, page_title" },
        { status: 400 },
      ),
    };
  }
  const auth = await requireOwner(sessionId);
  if (!auth.ok) return { ok: false, res: auth.res };
  const childCheck = await validateAscendChild(sessionId, body);
  if (!childCheck.ok) return childCheck;
  return { ok: true, body, child: childCheck.child };
}

// Atomically re-root the current root C under a synthesized coarser parent P.
// Commit order is chosen so any single failure leaves C + the existing tree fully
// intact and INV-1-safe (the structural node edge is flipped LAST):
//   1. insert P node (a harmless 2nd root until step 3)
//   2. seed geo — reparentRoots re-points every root geo under P (atomic in one
//      optimisticReplace) with the conserving scale; abort + delete P on failure
//   3. re-point C's node parent_id = P (the commit point; single-field $set)
// Geo BEFORE the node re-point: repointing the node first would briefly compose C
// through a P with no geo frame → INV-1 violation.
export async function POST(req: Request, { params }: Params) {
  const { sessionId } = await params;
  const validated = await parseAndAuthorizeAscend(req, sessionId);
  if (!validated.ok) return validated.res;
  const { body, child } = validated;

  // Upload P's image, then mint P's id so its scene_view can self-reference.
  const uploaded = await uploadParentImage(sessionId, body.image_data_url);
  const pId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  // P's image shows C's frame shrunk to source_rect, so P's frame is C's
  // frame scaled up around it (absolute world units; INV-1 keeps C's places put).
  const pFrame = outwardFrame(
    child.scene_view?.map_crop ?? MAP_IMAGE_FRAME,
    parseSourceRect(body.source_rect),
  );
  const sceneView: SceneView = {
    node_id: pId,
    level: "map",
    observer: null,
    map_crop: pFrame,
    focus_id: null,
    scale_tier: body.parent_tier,
  };

  await insertAscendParentNode(pId, sessionId, body, child.aspect_ratio, uploaded.key, sceneView);

  const geoRes = await seedAscendGeo(sessionId, pId, body.page_title, body.parent_tier, pFrame, nowIso);
  if (!geoRes.ok) return geoRes.res;

  // 3. Commit: re-point C's node under P (atomic single-field $set, guarded on C
  //    still being a root). A concurrent ascend that already re-rooted C loses here
  //    (matchedCount 0) → tidy this loser's orphan P node so it can't strand.
  const repointed = await updateNodeParent(body.child_node_id, pId);
  if (!repointed) {
    await deleteNode(pId).catch(() => {});
    if (geoRes.geoWritten) await revertAscendGeo(sessionId, pId);
    return NextResponse.json(
      { error: "child was concurrently reparented or removed", parent_node_id: pId },
      { status: 409 },
    );
  }

  return NextResponse.json({
    parent_node_id: pId,
    child_node_id: body.child_node_id,
    learned_scale: geoRes.learnedScale,
    map_crop: pFrame,
  });
}
