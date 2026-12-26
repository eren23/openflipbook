import { NextResponse } from "next/server";
import {
  deleteEntity,
  mergeEntities,
  pinEntity,
  renameEntity,
  restoreDeletedEntity,
  setEntityAppearance,
  getWorldState,
} from "@/lib/world";
import { geosTouchedByRemoval, getWorldMap, removeEntityGeos, upsertEntityGeos } from "@/lib/world-map";
import { markSessionScenesOutdated, recordError } from "@/lib/db";
import { PlaceError, updatePlace } from "@/lib/places";
import { parsePlaceUpdate } from "@/lib/place-identity";
import { requireOwner } from "@/lib/session-owner";
import { readServerEnv } from "@/lib/env";
import { envFlag } from "@/lib/env-flag";
import type { WorldEntityMutation } from "@openflipbook/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ sessionId: string }>;
}

// User-override CRUD on the codex (pin/rename/merge/delete).
//
// Gated behind `WORLD_OVERRIDE_ENABLED` because there is no real auth yet: the
// only "auth" is knowing a session id (sessions are user-scoped but ids are
// guessable on a deployed instance), and these mutations are destructive enough
// that they shouldn't be callable on a production deploy by accident. Local dev
// sets the flag in `.env.local` to iterate on the UI.
function overridesEnabled(): boolean {
  return envFlag("WORLD_OVERRIDE_ENABLED");
}

type PlaceBackedMutation = Extract<
  WorldEntityMutation,
  { op: "rename" | "pin" | "set_appearance" }
>;

function isPlaceBackedMutation(m: WorldEntityMutation): m is PlaceBackedMutation {
  return m.op === "rename" || m.op === "pin" || m.op === "set_appearance";
}

function buildPlacePatchFields(mutation: PlaceBackedMutation): Record<string, unknown> {
  if (mutation.op === "rename") return { label: mutation.name };
  if (mutation.op === "pin") return { identity_locked: mutation.pinned };
  return { visual: mutation.appearance };
}

async function tryApplyPlaceMutation(
  sessionId: string,
  mutation: WorldEntityMutation,
): Promise<NextResponse | null> {
  if (!isPlaceBackedMutation(mutation)) return null;
  const place = (await getWorldMap(sessionId)).entities.find(
    (e) => e.kind === "place" && e.entity_id === mutation.id,
  );
  if (!place) return null;
  const patch = parsePlaceUpdate({
    expected_updated_at: place.updated_at,
    ...buildPlacePatchFields(mutation),
  });
  if (!patch) throw new PlaceError("Invalid place update");
  if (mutation.op === "set_appearance" && mutation.reference_image_url) {
    throw new PlaceError("Choose the saved reference in the place inspector");
  }
  await updatePlace(sessionId, place.id, patch);
  return NextResponse.json(await getWorldState(sessionId));
}

async function applyDeleteMutation(sessionId: string, id: string): Promise<NextResponse> {
  const geoId = `geo_${id}`;
  // Keep what the removal is about to change -- the place AND the
  // interior it lifts into the root frame -- on the tombstone, so an
  // Undo can put the geometry back and not just the codex entry.
  const touched = geosTouchedByRemoval((await getWorldMap(sessionId)).entities, [geoId]);
  const snapshot = await deleteEntity(sessionId, id, touched);
  // Keep the geo map in step with the codex: drop the deleted entity's
  // `geo_<id>` (and re-root any children) so it doesn't linger in the
  // overlay + world bounds. Best-effort — the codex delete is the source
  // of truth; a later re-sighting re-seeds geometry.
  await removeEntityGeos(sessionId, [geoId]).catch(() => {});
  if (touched.length) await markSessionScenesOutdated(sessionId);
  return NextResponse.json(snapshot);
}

async function applyUndoDeleteMutation(sessionId: string, id: string): Promise<NextResponse> {
  const { snapshot, geos } = await restoreDeletedEntity(sessionId, id);
  // Undo used to clear the tombstone and nothing else, so a restored
  // place came back to the codex with no footprint: gone from the
  // overlay and the bounds, and walked straight through by a route.
  if (geos.length) {
    await upsertEntityGeos(sessionId, geos).catch((err: unknown) =>
      recordError({
        trace_id: null,
        kind: "world-map.undo_restore",
        message: `undo left ${id} without its geometry: ${String(err)}`,
        stack: null,
        body_excerpt: `session=${sessionId}`,
        source: "backend",
      }).catch(() => {}),
    );
    await markSessionScenesOutdated(sessionId);
  }
  return NextResponse.json(snapshot);
}

const MUTATION_HANDLERS: Record<
  WorldEntityMutation["op"],
  (sessionId: string, mutation: never) => Promise<NextResponse>
> = {
  rename: async (sessionId, m: Extract<WorldEntityMutation, { op: "rename" }>) =>
    NextResponse.json(await renameEntity(sessionId, m.id, m.name, m.aliases ?? null)),
  merge: async (sessionId, m: Extract<WorldEntityMutation, { op: "merge" }>) =>
    NextResponse.json(await mergeEntities(sessionId, m.source_id, m.target_id)),
  delete: async (sessionId, m: Extract<WorldEntityMutation, { op: "delete" }>) =>
    applyDeleteMutation(sessionId, m.id),
  undo_delete: async (sessionId, m: Extract<WorldEntityMutation, { op: "undo_delete" }>) =>
    applyUndoDeleteMutation(sessionId, m.id),
  pin: async (sessionId, m: Extract<WorldEntityMutation, { op: "pin" }>) =>
    NextResponse.json(await pinEntity(sessionId, m.id, m.pinned)),
  set_appearance: async (sessionId, m: Extract<WorldEntityMutation, { op: "set_appearance" }>) =>
    NextResponse.json(
      await setEntityAppearance(sessionId, m.id, m.appearance, m.reference_image_url ?? null),
    ),
  create: async () =>
    // Blind user-create without a name isn't supported; reject early.
    NextResponse.json(
      { error: "create op not yet supported; will land in Phase 5 UI" },
      { status: 501 },
    ),
};

async function runEntityMutation(
  sessionId: string,
  mutation: WorldEntityMutation,
): Promise<NextResponse> {
  const placeResponse = await tryApplyPlaceMutation(sessionId, mutation);
  if (placeResponse) return placeResponse;
  if (!Object.hasOwn(MUTATION_HANDLERS, mutation.op)) {
    return NextResponse.json({ error: "unknown op" }, { status: 400 });
  }
  const handler = MUTATION_HANDLERS[mutation.op] as (
    sid: string,
    m: WorldEntityMutation,
  ) => Promise<NextResponse>;
  return handler(sessionId, mutation);
}

export async function POST(req: Request, { params }: Params) {
  const { sessionId } = await params;
  if (!overridesEnabled()) {
    return NextResponse.json(
      { error: "world override CRUD is disabled; set WORLD_OVERRIDE_ENABLED=1 to enable (Phase 5)" },
      { status: 403 },
    );
  }
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB) {
    return NextResponse.json(
      { error: "MongoDB persistence is not configured" },
      { status: 503 },
    );
  }
  let mutation: WorldEntityMutation;
  try {
    mutation = (await req.json()) as WorldEntityMutation;
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const auth = await requireOwner(sessionId);
  if (!auth.ok) return auth.res;
  try {
    return await runEntityMutation(sessionId, mutation);
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message },
      { status: err instanceof PlaceError ? err.status : 400 },
    );
  }
}
