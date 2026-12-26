import { NextResponse } from "next/server";
import { markSessionScenesOutdated } from "@/lib/db";
import { getWorldState } from "@/lib/world";
import {
  applyEntityEdits,
  blastRadius,
  buildGeoReferences,
  getWorldMap,
} from "@/lib/world-map";
import { readServerEnv } from "@/lib/env";
import { envFlag } from "@/lib/env-flag";
import { requireOwner } from "@/lib/session-owner";
import { modalAuthHeaders, modalUrl as joinModalUrl } from "@/lib/modal";
import { TRACE_HEADER, newTraceId } from "@/lib/trace";
import type { EntityEditPlan, EntityGeoEdit, SceneView } from "@openflipbook/config";
import { CreatorError, checkCreatorWrite } from "@/lib/creator";
import { applyLegacySceneEdits } from "@/lib/place-scene-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ sessionId: string }>;
}

interface EditRequestBody {
  instruction?: string;
  scene_view?: SceneView | null;
  // Preview only: resolve + return the plan (edits + blast-radius) WITHOUT
  // mutating the map, so the UI can confirm before applying. Default false.
  dry_run?: boolean;
}

// NL edit of the geometric world map. Resolves the instruction →
// structured geo edits via the Modal backend's /edit-entities, applies them to
// the world_map, and returns the plan (incl. blast-radius) + the new snapshot.
// Gated by WORLD_OVERRIDE_ENABLED (these edits mutate persisted geo state),
// mirroring the codex-override route next door.
function overridesEnabled(): boolean {
  return envFlag("WORLD_OVERRIDE_ENABLED");
}

type WorldMapSnapshot = Awaited<ReturnType<typeof getWorldMap>>;

async function checkEditGate(
  req: Request,
  sessionId: string,
): Promise<{ ok: true; modalApiUrl: string } | { ok: false; res: NextResponse }> {
  // Same-origin JSON only. Ownership is requireOwner's job below: it claims
  // a world nobody owns yet for this browser, where the verify-only creator
  // gate refused it.
  try {
    checkCreatorWrite(req);
  } catch (e) {
    const isCreator = e instanceof CreatorError;
    return {
      ok: false,
      res: NextResponse.json(
        { error: isCreator ? e.message : "World unavailable" },
        { status: isCreator ? e.status : 503 },
      ),
    };
  }
  if (!overridesEnabled()) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "world override is disabled; set WORLD_OVERRIDE_ENABLED=1 to enable (Phase 5)" },
        { status: 403 },
      ),
    };
  }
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
  // This route says it mirrors the codex-override route next door, and that
  // one checks who is asking; this one did not. A session id is in every
  // /play?continue= link and every published session, so anyone who could
  // see a world could rewrite its map -- and spend the planner call doing it.
  const auth = await requireOwner(sessionId);
  if (!auth.ok) return { ok: false, res: auth.res };
  return { ok: true, modalApiUrl: env.MODAL_API_URL };
}

async function parseEditBody(
  req: Request,
): Promise<
  | { ok: true; instruction: string; sceneView: SceneView | null; dryRun: boolean }
  | { ok: false; res: NextResponse }
> {
  let body: EditRequestBody;
  try {
    body = (await req.json()) as EditRequestBody;
  } catch {
    return { ok: false, res: NextResponse.json({ error: "invalid JSON" }, { status: 400 }) };
  }
  const instruction = (body.instruction ?? "").trim();
  if (!instruction) {
    return {
      ok: false,
      res: NextResponse.json({ error: "missing required field: instruction" }, { status: 400 }),
    };
  }
  return { ok: true, instruction, sceneView: body.scene_view ?? null, dryRun: Boolean(body.dry_run) };
}

async function fetchEditPlan(
  modalApiUrl: string,
  sessionId: string,
  instruction: string,
  sceneView: SceneView | null,
  map: WorldMapSnapshot,
  references: ReturnType<typeof buildGeoReferences>,
  traceId: string,
): Promise<{ ok: true; plan: EntityEditPlan } | { ok: false; res: NextResponse }> {
  const trimmed = map.entities.map((e) => ({
    id: e.id,
    entity_id: e.entity_id,
    label: e.label,
    pos: e.pos,
    height: e.height,
    footprint: e.footprint,
    visual: e.visual,
  }));
  try {
    const upstream = await fetch(joinModalUrl(modalApiUrl, "/edit-entities"), {
      method: "POST",
      headers: { "Content-Type": "application/json", [TRACE_HEADER]: traceId, ...modalAuthHeaders() },
      body: JSON.stringify({
        session_id: sessionId,
        instruction,
        entities: trimmed,
        references,
        scene_view: sceneView,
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
    const payload = (await upstream.json()) as { plan: EntityEditPlan };
    // Nested propagation: ripple the blast-radius to the edited entities'
    // frame-siblings — moving one repositions the things around it, so their
    // saved scenes are stale too. Union with whatever the backend attributed.
    const rippled = blastRadius(payload.plan.edits as EntityGeoEdit[], references, map.entities);
    return {
      ok: true,
      plan: {
        ...payload.plan,
        blast_radius: [...new Set([...payload.plan.blast_radius, ...rippled])].sort(),
      },
    };
  } catch (err) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: `edit upstream failed: ${(err as Error).message}`, trace_id: traceId },
        { status: 502, headers: { [TRACE_HEADER]: traceId } },
      ),
    };
  }
}

async function applyPlanChanges(
  sessionId: string,
  map: WorldMapSnapshot,
  plan: EntityEditPlan,
  traceId: string,
): Promise<NextResponse> {
  try {
    const targetScene = map.entities.find(
      (g) => g.scene_id && plan.edits.some((e) => e.op !== "add" && e.target === g.id),
    )?.scene_id;
    if (targetScene) await applyLegacySceneEdits(sessionId, targetScene, plan.edits);
    const snapshot = targetScene
      ? await getWorldMap(sessionId)
      : await applyEntityEdits(sessionId, plan.edits as EntityGeoEdit[]);
    // A scene edit marks its own pages. A new look does not change the geometry.
    if (!targetScene && plan.edits.some((e) => e.op !== "set_appearance")) await markSessionScenesOutdated(sessionId);
    return NextResponse.json({ plan, snapshot, trace_id: traceId }, { headers: { [TRACE_HEADER]: traceId } });
  } catch (err) {
    return NextResponse.json(
      { error: `apply failed: ${(err as Error).message}`, trace_id: traceId },
      { status: err instanceof CreatorError ? err.status : 500, headers: { [TRACE_HEADER]: traceId } },
    );
  }
}

export async function POST(req: Request, { params }: Params) {
  const { sessionId } = await params;
  const gate = await checkEditGate(req, sessionId);
  if (!gate.ok) return gate.res;

  const traceId = req.headers.get(TRACE_HEADER) || newTraceId();
  const parsed = await parseEditBody(req);
  if (!parsed.ok) return parsed.res;

  // The current map + codex, so the backend sees what it may target and the
  // blast-radius is attributed to the right nodes.
  const [map, world] = await Promise.all([
    getWorldMap(sessionId),
    getWorldState(sessionId).catch(() => null),
  ]);
  if (map.entities.length === 0) {
    return NextResponse.json(
      { error: "no geometric entities to edit yet for this session" },
      { status: 409, headers: { [TRACE_HEADER]: traceId } },
    );
  }
  const references = buildGeoReferences(map.entities, world?.entities ?? []);
  const planned = await fetchEditPlan(
    gate.modalApiUrl,
    sessionId,
    parsed.instruction,
    parsed.sceneView,
    map,
    references,
    traceId,
  );
  if (!planned.ok) return planned.res;

  // Preview: hand back the plan + blast-radius without touching the map.
  if (parsed.dryRun) {
    return NextResponse.json(
      { plan: planned.plan, trace_id: traceId },
      { headers: { [TRACE_HEADER]: traceId } },
    );
  }
  return applyPlanChanges(sessionId, map, planned.plan, traceId);
}
