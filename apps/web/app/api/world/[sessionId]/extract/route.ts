import { NextResponse } from "next/server";
import {
  getNode, markNodeGeoExtracted,
  recordError,
  stampUploadedRootSceneView,
  updateNodeEstimatedView,
} from "@/lib/db";
import { getWorldState, listPriorEntitiesForExtraction, mergeExtraction } from "@/lib/world";
import {
  deriveGeoFromExtraction,
  getWorldMap,
  registerPlanToImage,
  extractionSeedTarget,
  repointEntityGeos,
  upsertEntityGeos,
} from "@/lib/world-map";
import { MAP_IMAGE_FRAME } from "@/lib/geo-tap";
import { isFitHealthy } from "@/lib/world-geometry";
import { readServerEnv } from "@/lib/env";
import { isSafeId } from "@/lib/ids";
import { requireOwner } from "@/lib/session-owner";
import { inlineStoredImage } from "@/lib/r2";
import { modalAuthHeaders, modalUrl as joinModalUrl } from "@/lib/modal";
import { TRACE_HEADER, newTraceId } from "@/lib/trace";
import type {
  Entity,
  EntityExtractionResult,
  EntityKind,
  MapCrop,
  SceneView,
  ViewEstimate,
  ViewSpec,
} from "@openflipbook/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ sessionId: string }>;
}

interface ExtractRequestBody {
  node_id?: string;
  image_data_url?: string;
  caption?: string;
  scene_description?: string | null;
  // The view this node renders (the geo-tap intent). When it carries a focus_id
  // (an entered place), this scene's sub-entities seed into that place's CHILD
  // frame instead of the top-level city map.
  scene_view?: SceneView | null;
}

interface ValidatedExtractBody {
  node_id: string;
  image_data_url: string;
  caption?: string;
  scene_description?: string | null;
  scene_view?: SceneView | null;
}

type PriorEntities = Awaited<ReturnType<typeof listPriorEntitiesForExtraction>>;
type MergedExtraction = Awaited<ReturnType<typeof mergeExtraction>>;
type EntityDigest = { id: string; name: string; kind: EntityKind };
type PlanRegistrationSummary = Record<string, number | boolean>;

type ExtractValidationResult =
  | { ok: true; modalApiUrl: string; body: ValidatedExtractBody }
  | { ok: false; res: NextResponse };

type ExtractUpstreamResult =
  | {
      ok: true;
      result: EntityExtractionResult;
      view: ViewEstimate | null;
      viewSpec: ViewSpec | null;
    }
  | { ok: false; res: NextResponse };

function checkExtractEnv(): { ok: true; modalApiUrl: string } | { ok: false; res: NextResponse } {
  const env = readServerEnv();
  if (!env.MODAL_API_URL) {
    return {
      ok: false,
      res: NextResponse.json({ error: "MODAL_API_URL is not set" }, { status: 503 }),
    };
  }
  if (!env.MONGODB_URI || !env.MONGODB_DB) {
    return {
      ok: false,
      res: NextResponse.json({ error: "MongoDB persistence is not configured" }, { status: 503 }),
    };
  }
  return { ok: true, modalApiUrl: env.MODAL_API_URL };
}

function toValidatedExtractBody(
  body: ExtractRequestBody & { node_id: string; image_data_url: string },
): ValidatedExtractBody {
  return {
    node_id: body.node_id,
    image_data_url: body.image_data_url,
    caption: body.caption ?? "",
    scene_description: body.scene_description ?? null,
    scene_view: body.scene_view ?? null,
  };
}

async function validateExtractRequest(
  req: Request,
  sessionId: string,
): Promise<ExtractValidationResult> {
  const envCheck = checkExtractEnv();
  if (!envCheck.ok) return envCheck;

  let body: ExtractRequestBody;
  try {
    body = (await req.json()) as ExtractRequestBody;
  } catch {
    return { ok: false, res: NextResponse.json({ error: "invalid JSON" }, { status: 400 }) };
  }
  if (!body.node_id || !body.image_data_url) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "missing required fields: node_id, image_data_url" },
        { status: 400 },
      ),
    };
  }
  // node_id becomes a Mongo MAP KEY (appearance_bboxes[nodeId]); reject ids
  // with `.`/`$`/oversize before they corrupt the document.
  if (!isSafeId(body.node_id) || !isSafeId(sessionId)) {
    return {
      ok: false,
      res: NextResponse.json({ error: "invalid session or node id" }, { status: 400 }),
    };
  }
  // Ownership: extraction runs a paid VLM call and writes into the session's
  // world_state — block strangers from spending/poisoning someone else's world.
  const auth = await requireOwner(sessionId);
  if (!auth.ok) return { ok: false, res: auth.res };
  return {
    ok: true,
    modalApiUrl: envCheck.modalApiUrl,
    body: toValidatedExtractBody({ ...body, node_id: body.node_id, image_data_url: body.image_data_url }),
  };
}

async function inlineExtractImage(imageDataUrl: string): Promise<string> {
  // A replayed/late extraction can arrive with the node's STORE URL — on the
  // docker stack a localhost minio URL the VLM providers refuse. Inline our
  // own stored bytes (best-effort; see lib/r2.inlineStoredImage).
  if (imageDataUrl.startsWith("data:")) return imageDataUrl;
  return (await inlineStoredImage(imageDataUrl)) ?? imageDataUrl;
}

async function loadPriorEntities(
  sessionId: string,
  body: ValidatedExtractBody,
): Promise<PriorEntities> {
  // Hint text combines the short page title with the planner's full
  // scene description so the name-overlap scoring in
  // `listPriorEntitiesForExtraction` can pull recurring characters that
  // are mentioned in the prompt back into the prior slice even when
  // recency alone would have dropped them.
  const hint = [body.caption ?? "", body.scene_description ?? ""].filter(Boolean).join("\n");
  try {
    return await listPriorEntitiesForExtraction(sessionId, hint);
  } catch {
    // Reading prior entities is best-effort — extraction can still run with
    // an empty slice (just produces more "added" entries that the merge
    // layer reconciles against the on-disk doc anyway).
    return [];
  }
}

async function callExtractUpstream(
  modalApiUrl: string,
  sessionId: string,
  body: ValidatedExtractBody,
  priorEntities: PriorEntities,
  traceId: string,
): Promise<ExtractUpstreamResult> {
  try {
    const upstream = await fetch(joinModalUrl(modalApiUrl, "/extract-entities"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [TRACE_HEADER]: traceId,
        ...modalAuthHeaders(),
      },
      body: JSON.stringify({
        session_id: sessionId,
        node_id: body.node_id,
        image_data_url: body.image_data_url,
        caption: body.caption ?? "",
        scene_description: body.scene_description ?? null,
        prior_entities: priorEntities,
        trace_id: traceId,
      }),
    });
    if (!upstream.ok) {
      const text = await upstream.text().catch(() => "");
      return {
        ok: false,
        res: NextResponse.json(
          { error: `upstream HTTP ${upstream.status}`, detail: text.slice(0, 400), trace_id: traceId },
          { status: 502, headers: { [TRACE_HEADER]: traceId } },
        ),
      };
    }
    const payload = (await upstream.json()) as {
      result: EntityExtractionResult;
      view?: ViewEstimate | null;
      view_spec?: ViewSpec | null;
    };
    return {
      ok: true,
      result: payload.result,
      view: payload.view ?? null,
      viewSpec: payload.view_spec ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: `extract upstream failed: ${(err as Error).message}`, trace_id: traceId },
        { status: 502, headers: { [TRACE_HEADER]: traceId } },
      ),
    };
  }
}

// Map an on-node entity → a seedable geo item (or null to skip). Drops
// boxes that are huge (a backdrop river → area ~0.7) or specks, and — in
// a child frame — the focus place itself (it lives one frame up).
function toSeedItem(entity: Entity, geoNodeId: string, parentFrameId: string | null) {
  const bbox = entity.appearance_bboxes?.[geoNodeId];
  if (!bbox) return null;
  if (parentFrameId && `geo_${entity.id}` === parentFrameId) return null;
  if (!parentFrameId && entity.kind !== "place") return null;
  const area = bbox.w_pct * bbox.h_pct;
  if (area > 0.5 || area < 0.0005) return null;
  return {
    entity_id: entity.id,
    kind: entity.kind,
    label: entity.name,
    bbox,
    visual: entity.appearance,
    state: entity.state,
    confidence: entity.confidence,
  };
}

function collectSeedItems(entities: Entity[], geoNodeId: string, parentFrameId: string | null) {
  return entities
    .map((e) => toSeedItem(e, geoNodeId, parentFrameId))
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

async function registerPlanBestEffort(sessionId: string): Promise<PlanRegistrationSummary | null> {
  // Register the B1 authored plane onto the image register: the
  // solver's geo_plan_* entities historically coexisted with the
  // extraction seeds as two planes that never met (AUDIT_BOX §4).
  // With ≥2 label matches, fit the similarity plan→image and move
  // the plan geos into the frame every consumer already reads.
  // Best-effort — a failure never blocks the extraction response.
  try {
    const snap = await getWorldMap(sessionId);
    const reg = registerPlanToImage(snap.entities, new Date().toISOString(), { gate: true });
    if (!reg) return null;
    await upsertEntityGeos(sessionId, reg.updated);
    return {
      scale: Number(reg.fit.scale.toFixed(3)),
      tx: Number(reg.fit.tx.toFixed(1)),
      ty: Number(reg.fit.ty.toFixed(1)),
      flip_x: reg.fit.flipX,
      residual: Number(reg.fit.residual.toFixed(2)),
      matched: reg.fit.matched,
      gate_healthy: isFitHealthy(reg.fit),
    };
  } catch {
    // registration is strictly additive polish
    return null;
  }
}

async function seedChildFrameGeometry(
  sessionId: string,
  geoNodeId: string,
  entities: Entity[],
  upstreamView: ViewEstimate | null,
  parentFrameId: string,
): Promise<null> {
  // Child frame: seed the interior as a TOP-DOWN map in the SAME
  // MAP_IMAGE_FRAME the city uses — so a child's local pos spans the same
  // {0,0,100,60} frame that tap-routing inside the place reads (geo-tap
  // routes the interior identically to the city). The parent's `scale`,
  // learned in deriveGeoFromExtraction (footprint ÷ interior extent),
  // composes this local frame to a true absolute coordinate.
  const items = collectSeedItems(entities, geoNodeId, parentFrameId);
  if (items.length === 0) return null;
  await deriveGeoFromExtraction(
    sessionId,
    { node_id: geoNodeId, level: "map", observer: null, map_crop: MAP_IMAGE_FRAME },
    16 / 9,
    items,
    "top_down",
    -60,
    parentFrameId,
    upstreamView?.scale_tier,
  );
  return null;
}

async function seedTopLevelFrameGeometry(
  sessionId: string,
  geoNodeId: string,
  entities: Entity[],
  sceneView: SceneView | null,
  upstreamView: ViewEstimate | null,
): Promise<PlanRegistrationSummary | null> {
  // Top-level city map (parent_id = null) — the original seeding.
  // Boxes map through the frame this image shows: a zoomed-out map
  // spans a wider world rect than the seeded 100x60.
  const items = collectSeedItems(entities, geoNodeId, null);
  if (items.length === 0) return null;
  const mapCrop =
    sceneView?.level === "map" && sceneView.map_crop ? sceneView.map_crop : MAP_IMAGE_FRAME;
  await deriveGeoFromExtraction(
    sessionId,
    { node_id: geoNodeId, level: "map", observer: null, map_crop: mapCrop },
    16 / 9,
    items,
    upstreamView?.projection ?? "top_down",
    upstreamView?.pitch_deg ?? -60,
    null,
    upstreamView?.scale_tier,
  );
  return registerPlanBestEffort(sessionId);
}

async function seedFrameGeometry(
  sessionId: string,
  geoNodeId: string,
  entities: Entity[],
  sceneView: SceneView | null,
  upstreamView: ViewEstimate | null,
  parentFrameId: string | null,
): Promise<PlanRegistrationSummary | null> {
  if (parentFrameId && sceneView) {
    return seedChildFrameGeometry(sessionId, geoNodeId, entities, upstreamView, parentFrameId);
  }
  return seedTopLevelFrameGeometry(sessionId, geoNodeId, entities, sceneView, upstreamView);
}

async function seedExtractedGeometry(
  sessionId: string,
  geoNodeId: string,
  entities: Entity[],
  sceneView: SceneView | null,
  upstreamView: ViewEstimate | null,
  traceId: string,
): Promise<{ geoSeedOk: boolean; planRegistration: PlanRegistrationSummary | null }> {
  // An ENTERED INTERIOR (the geo-tap carried a focus): seed this scene's
  // sub-entities into that place's CHILD frame, so the interior layout
  // persists + stays consistent across re-entries. Exterior arrivals seed
  // nothing (see extractionSeedTarget). Otherwise we only seed a
  // top-down MAP into the city frame — a scene's boxes don't belong in a fake
  // top-down crop.
  const seedTarget = extractionSeedTarget(sceneView, upstreamView?.level ?? "map");
  if (!geoNodeId || !seedTarget) {
    return { geoSeedOk: true, planRegistration: null };
  }
  const parentFrameId = seedTarget.frame === "child" ? seedTarget.parentId : null;
  try {
    const planRegistration = await seedFrameGeometry(
      sessionId,
      geoNodeId,
      entities,
      sceneView,
      upstreamView,
      parentFrameId,
    );
    return { geoSeedOk: true, planRegistration };
  } catch (err) {
    // Seeding failed: surface it (so the under-seeded map is debuggable)
    // and leave the node un-stamped so a revisit retries — never block the
    // extraction response.
    await recordError({
      trace_id: traceId,
      kind: "extract.geo_seed_failed",
      message: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack ?? null : null,
      body_excerpt: null,
      source: "backend",
    }).catch(() => {});
    return { geoSeedOk: false, planRegistration: null };
  }
}

async function updateEstimatedViewBestEffort(
  nodeId: string,
  sceneView: SceneView | null,
  viewSpec: ViewSpec | null,
  frame: MapCrop,
): Promise<SceneView | null> {
  // C12: the estimator's confident camera read becomes the node's view truth
  // (never over a user pin — the db helper guards). Best-effort: a failed
  // patch must not break extraction.
  if (!nodeId || !viewSpec) return null;
  try {
    const updated = await updateNodeEstimatedView(nodeId, viewSpec);
    if (!updated && !sceneView) {
      return await stampUploadedRootSceneView(nodeId, viewSpec, frame);
    }
    return null;
  } catch {
    // best-effort only
    return null;
  }
}

function buildExtractionResponse(
  merged: MergedExtraction,
  planRegistration: PlanRegistrationSummary | null,
  estimatedSceneView: SceneView | null,
  traceId: string,
): NextResponse {
  // Inline projection of added/updated records so the debug HUD (and any
  // future hover-chip prefetch) can render names without a follow-up GET
  // on the snapshot. Cheap — these are already in memory from the merge.
  const idLookup = new Map<string, Entity>(merged.snapshot.entities.map((e) => [e.id, e]));
  const projectName = (id: string): EntityDigest | null => {
    const e = idLookup.get(id);
    return e ? { id, name: e.name, kind: e.kind } : null;
  };
  return NextResponse.json(
    {
      snapshot: merged.snapshot,
      added_ids: merged.added_ids,
      updated_ids: merged.updated_ids,
      added_entities: merged.added_ids
        .map(projectName)
        .filter((e): e is EntityDigest => e !== null),
      updated_entities: merged.updated_ids
        .map(projectName)
        .filter((e): e is EntityDigest => e !== null),
      ...(planRegistration ? { plan_registration: planRegistration } : {}),
      ...(estimatedSceneView ? { estimated_scene_view: estimatedSceneView } : {}),
      trace_id: traceId,
    },
    { headers: { [TRACE_HEADER]: traceId } },
  );
}

// Post-final extraction trigger. The web client calls this once a generated
// page has been persisted via /api/nodes. We:
//   1. Pull the most-recent slice of the session's existing entities from
//      Mongo (so the VLM can diff rather than re-emit).
//   2. POST to the Modal backend's /extract-entities with the new page +
//      prior slice.
//   3. Merge the returned diff back into Mongo via lib/world.mergeExtraction.
//
// Off the critical path of the next click — the client fires this fire-and-
// forget. Failures return a non-2xx but never block UX.
function resolveExtractionContext(
  bodySceneView: SceneView | null | undefined,
  nodeSceneView: SceneView | null | undefined,
): { sceneView: SceneView | null; isInterior: boolean; focusEntityId: string | null } {
  const sceneView = bodySceneView ?? nodeSceneView ?? null;
  const isInterior =
    sceneView?.place_form === "interior" || sceneView?.scale_tier === "room";
  const focusEntityId = sceneView?.focus_id ?? null;
  return { sceneView, isInterior, focusEntityId };
}

// An unframed query page that shows a map gets its own part of the world map,
// to the right of all places that are there.
function ownFrame(map: MapSnapshot | null): MapCrop {
  if (!map?.entities.length) return MAP_IMAGE_FRAME;
  return { ...MAP_IMAGE_FRAME, x: map.bounds.x + map.bounds.w + MAP_IMAGE_FRAME.w };
}

/** The world map before an unframed page adds to it, else null. */
async function mapBeforeUnframed(sessionId: string, node: Awaited<ReturnType<typeof getNode>>) {
  return node?.unframed ? getWorldMap(sessionId) : null;
}

async function seedPageGeometry(
  before: MapSnapshot | null,
  ...[sessionId, nodeId, entities, seedView, view, traceId]: Parameters<typeof seedExtractedGeometry>
) {
  // Without a frame, an unframed page must not seed: the default is the city map.
  if (before && !seedView) return { geoSeedOk: true, planRegistration: null };
  // A place that is on the map already stays where it is.
  const mapped = new Set(before?.entities.map((g) => g.id));
  const fresh = entities.filter((e) => !mapped.has(`geo_${e.id}`));
  return seedExtractedGeometry(sessionId, nodeId, fresh, seedView, view, traceId);
}

type MapSnapshot = Awaited<ReturnType<typeof getWorldMap>>;

function failedView(node: Awaited<ReturnType<typeof getNode>>) {
  return node?.view_verdict?.accepted === false && !node.check_waived;
}

export async function POST(req: Request, { params }: Params) {
  const { sessionId } = await params;
  const traceId = req.headers.get(TRACE_HEADER) || newTraceId();
  const validated = await validateExtractRequest(req, sessionId);
  if (!validated.ok) return validated.res;

  const { modalApiUrl, body } = validated;
  return extractNode(sessionId, traceId, body, modalApiUrl);
}

async function extractNode(sessionId: string, traceId: string, body: ValidatedExtractBody, modalApiUrl: string) {
  const node = await getNode(body.node_id).catch(() => null);
  if (failedView(node)) {
    await markNodeGeoExtracted(body.node_id).catch(() => {});
    const snapshot = await getWorldState(sessionId);
    return buildExtractionResponse({ snapshot, added_ids: [], updated_ids: [], merged_ids: [] }, null, null, traceId);
  }

  const ctx = resolveExtractionContext(body.scene_view, node?.scene_view);
  body.image_data_url = await inlineExtractImage(body.image_data_url);
  const priorEntities = await loadPriorEntities(sessionId, body);
  const extracted = await callExtractUpstream(modalApiUrl, sessionId, body, priorEntities, traceId);
  if (!extracted.ok) return extracted.res;

  try {
    const merged = await mergeExtraction({
      session_id: sessionId,
      node_id: body.node_id,
      result: extracted.result,
      options: {
        isInterior: ctx.isInterior,
        focusEntityId: ctx.focusEntityId,
      },
    });
    // A failure here leaves geometry on a removed id, and nothing else.
    await repointEntityGeos(sessionId, merged.merged_ids).catch(() => {});
    const before = await mapBeforeUnframed(sessionId, node);
    const estimatedSceneView = await updateEstimatedViewBestEffort(
      body.node_id,
      body.scene_view ?? null,
      extracted.viewSpec,
      ownFrame(before),
    );
    // Geometric world (GEOMETRIC_WORLD): seed derived map coordinates from the
    // entities localized on this node — the world map populates for free.
    const { geoSeedOk, planRegistration } = await seedPageGeometry(
      before,
      sessionId,
      body.node_id,
      merged.snapshot.entities,
      ctx.sceneView ?? estimatedSceneView,
      extracted.view,
      traceId,
    );
    // Durable "fully processed" stamp — set only after BOTH the codex merge and
    // (when applicable) geo seeding succeeded, or there was nothing to seed.
    if (geoSeedOk) await markNodeGeoExtracted(body.node_id).catch(() => {});
    return buildExtractionResponse(merged, planRegistration, estimatedSceneView, traceId);
  } catch (err) {
    return NextResponse.json(
      { error: `merge failed: ${(err as Error).message}`, trace_id: traceId },
      { status: 500, headers: { [TRACE_HEADER]: traceId } },
    );
  }
}
