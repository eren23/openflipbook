import { prepareEvidence, filterEvidence } from "@/lib/render-evidence";
import { NextResponse } from "next/server";
import type { GenerateRequestBody } from "@openflipbook/config";
import { readTrail } from "@/lib/lesson";
import { locationPhrase } from "@/lib/location-phrase";
import { inlineStoredImage, inlineStoredKey } from "@/lib/r2";
import { resolveEntitiesForPrompt } from "@/lib/world";
import { getWorldMap, sizeHint } from "@/lib/world-map";
import { modalAuthHeaders, modalUrl as joinModalUrl } from "@/lib/modal";
import { verifyOwnerReadonly } from "@/lib/session-owner";
import {
  claimIdempotencyKey,
  releaseIdempotencyKey,
} from "@/lib/idempotency";
import {
  estimateGenerationCost,
  recordSpend,
  spendOverCap,
} from "@/lib/spend-ledger";
import { TRACE_HEADER, newTraceId } from "@/lib/trace";
import { resolvePlaceGeneration } from "@/lib/place-generation";
import { PlaceError } from "@/lib/places";
import { generateSketch } from "@/lib/sketch-server";
import { creatorRoute } from "@/lib/creator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type GuardRequestBody = GenerateRequestBody & {
  sketch_id?: string;
  sketch_revision?: number;
  sketch_exports?: { guide: string; mask?: string };
};

type GuardResult =
  | { ok: true; guardBody: GuardRequestBody | null; rawText: string }
  | { ok: false; res: Response };

type WorldContextEntry = Awaited<ReturnType<typeof resolveEntitiesForPrompt>>[number];

function parseGuardBody(rawText: string): GuardRequestBody | null {
  try {
    return JSON.parse(rawText) as GuardRequestBody;
  } catch {
    return null;
  }
}

async function handleSketchGenerate(req: Request, body: GuardRequestBody): Promise<Response> {
  try {
    return await generateSketch(req, body);
  } catch (error) {
    console.error("[sketch] generation preparation failed", error);
    return creatorRoute(async () => {
      throw error;
    });
  }
}

function needsPlaceResolution(body: GuardRequestBody | null): body is GuardRequestBody {
  return Boolean(body && (body.target_geo_id || body.strict_world || body.place_reference));
}

async function resolvePlaceBody(guardBody: GuardRequestBody): Promise<GuardResult> {
  try {
    const resolved = await resolvePlaceGeneration(guardBody);
    return { ok: true, guardBody: resolved, rawText: JSON.stringify(resolved) };
  } catch (error) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: error instanceof PlaceError ? error.message : "Could not load this place" },
        { status: error instanceof PlaceError ? error.status : 503 },
      ),
    };
  }
}

async function validateAndPrepareGuard(req: Request, rawText: string): Promise<GuardResult> {
  // Ownership gate BEFORE any paid model call: the first generate claims the
  // session, later ones must own it (blocks a stranger spending on / poisoning
  // someone else's session). Parsed separately from the enrichment try below so
  // a Mongo error here fails CLOSED (500) instead of silently bypassing.
  const guardBody = parseGuardBody(rawText);
  if (guardBody?.sketch_id) {
    return { ok: false, res: await handleSketchGenerate(req, guardBody) };
  }
  if (guardBody && "sketch_input" in guardBody) {
    return {
      ok: false,
      res: NextResponse.json({ error: "Sketch inputs must be bound to a saved draft" }, { status: 400 }),
    };
  }
  if (guardBody?.session_id) {
    // Verify-only (no claim/cookie on this streaming response); the claim +
    // cookie happen on the reliable /api/nodes write.
    const auth = await verifyOwnerReadonly(guardBody.session_id);
    if (!auth.ok) return { ok: false, res: auth.res };
  }
  if (needsPlaceResolution(guardBody)) {
    return resolvePlaceBody(guardBody);
  }
  return { ok: true, guardBody, rawText };
}

async function enforceSpendLimit(guardBody: GuardRequestBody | null): Promise<NextResponse | null> {
  if (!guardBody?.session_id) return null;
  // Durable global + per-session spend cap (Mongo-backed; shared across
  // replicas and restart-proof — the backend meter is only per-container).
  const reason = await spendOverCap(guardBody.session_id);
  if (reason) {
    return NextResponse.json(
      {
        error: `spend cap reached — ${reason}. Raise/unset MAX_DAILY_SPEND / MAX_SESSION_SPEND.`,
      },
      { status: 429 },
    );
  }
  await recordSpend(guardBody.session_id, estimateGenerationCost(guardBody));
  return null;
}

async function inlineConditionImages(parsed: GenerateRequestBody): Promise<boolean> {
  if (!parsed.condition_image_urls?.length) return false;
  // The conditioning stack (style/parent/region refs) has the same problem:
  // a reopened session's refs arrive as STORE URLs — on the docker stack
  // that's a localhost minio URL fal's servers can't fetch, and the whole
  // edit fails with invalid_request. Inline each (best-effort, per entry;
  // a foreign/public URL passes through unchanged).
  const refs = parsed.condition_image_urls;
  const inlinedRefs = await Promise.all(
    refs.map(async (u) =>
      u && !u.startsWith("data:") ? ((await inlineStoredImage(u)) ?? u) : u,
    ),
  );
  if (!inlinedRefs.some((u, i) => u !== refs[i])) return false;
  parsed.condition_image_urls = inlinedRefs;
  return true;
}

async function inlineRequestImages(parsed: GenerateRequestBody): Promise<boolean> {
  let mutated = false;
  // A reopened node's page image arrives as its STORE URL; on the docker
  // stack that's a localhost minio URL the VLM providers refuse to fetch.
  // Inline our own stored bytes to a data URL (best-effort; see
  // inlineStoredImage).
  if (parsed.image && !parsed.image.startsWith("data:")) {
    const inlined = await inlineStoredImage(parsed.image);
    if (inlined) {
      parsed.image = inlined;
      mutated = true;
    }
  }
  if (await inlineConditionImages(parsed)) mutated = true;
  return mutated;
}

async function attachGeoHints(sessionId: string, worldContext: WorldContextEntry[]): Promise<void> {
  // FIX C: join geometric size (footprint/height) from the session's
  // world_map so the planner can keep recurring entities at a consistent
  // relative scale across pages. Best-effort — a missing/empty map just
  // omits sizes and the planner behaves exactly as before.
  try {
    const geo = await getWorldMap(sessionId);
    const sizeById = new Map(
      geo.entities
        .filter((g) => g.entity_id)
        .map((g) => [g.entity_id as string, sizeHint(g)]),
    );
    // Spatial half of continuity: a compass phrase from the TOP-LEVEL
    // geos only (a nested geo's pos is in its parent's local frame —
    // a phrase from it would claim the wrong place on the city map).
    const hintById = new Map(
      geo.entities
        .filter((g) => g.entity_id && !g.parent_id)
        .map((g) => [g.entity_id as string, locationPhrase(g, geo.bounds)]),
    );
    for (const wc of worldContext) {
      const s = sizeById.get(wc.id);
      if (s) Object.assign(wc, s);
      const hint = hintById.get(wc.id);
      if (hint) wc.location_hint = hint;
    }
  } catch {
    // size enrichment is best-effort; never block generation
  }
}

async function resolveWorldContext(parsed: GenerateRequestBody): Promise<WorldContextEntry[] | null> {
  if (!parsed.session_id || !parsed.query || parsed.world_context) return null;
  const worldContext = await resolveEntitiesForPrompt({
    sessionId: parsed.session_id,
    query: parsed.query,
    parentTitle: parsed.parent_title ?? null,
    parentQuery: parsed.parent_query ?? null,
    // Without the page before, only places that the prompt names go in.
    parentNodeId: parsed.unframed ? null : parsed.current_node_id || null,
    subject: parsed.prefetched_subject ?? null,
  });
  if (worldContext.length === 0) return null;
  await attachGeoHints(parsed.session_id, worldContext);
  return worldContext;
}

/** A tap on a page of a book: the planner gets what the reader has read, and the look of the book.
 *  The picture of the page goes along, so that the next page shows the same thing. */
async function attachTrail(parsed: GenerateRequestBody): Promise<boolean> {
  if (parsed.mode !== "tap" || !parsed.current_node_id) return false;
  const book = await readTrail(parsed.current_node_id, parsed.session_id);
  if (!book) return false;
  parsed.trail = book.trail;
  parsed.session_style_anchor ||= book.style;
  const picture = await inlineStoredKey(book.imageKey);
  if (picture) {
    parsed.condition_image_urls = [picture];
    parsed.condition_roles = ["page"];
  }
  return true;
}

async function enrichUpstreamBody(rawText: string): Promise<string> {
  try {
    const parsed = JSON.parse(rawText) as GenerateRequestBody | null;
    if (!parsed) return rawText;
    // Only the saved pages count, never a list from the browser.
    const forged = parsed.trail !== undefined;
    delete parsed.trail;
    const inlined = await inlineRequestImages(parsed);
    const mutated = (await attachTrail(parsed)) || forged || inlined;
    // The places of a world have no part in a page that explains.
    const worldContext = parsed.trail ? null : await resolveWorldContext(parsed);
    if (worldContext) {
      return JSON.stringify({ ...parsed, world_context: worldContext });
    }
    return mutated ? JSON.stringify(parsed) : rawText;
  } catch {
    // Body is presumably already the right shape (or malformed enough
    // that the backend will surface the error). Forward verbatim.
    return rawText;
  }
}

async function streamFromModal(
  modalUrl: string,
  upstreamBody: string,
  traceId: string,
  signal: AbortSignal,
): Promise<{ ok: true; res: Response } | { ok: false; res: NextResponse }> {
  const capture = await prepareEvidence(upstreamBody, traceId);
  const upstream = await fetch(joinModalUrl(modalUrl, "/sse/generate"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [TRACE_HEADER]: traceId,
      ...modalAuthHeaders(),
    },
    body: capture.raw,
    signal,
  });

  if (!upstream.ok || !upstream.body) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: `Upstream returned HTTP ${upstream.status}`, trace_id: traceId },
        { status: 502, headers: { [TRACE_HEADER]: traceId } },
      ),
    };
  }

  return {
    ok: true,
    res: new Response(filterEvidence(upstream.body, capture.writer), {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        [TRACE_HEADER]: traceId,
      },
    }),
  };
}

async function executeGeneration(
  modalUrl: string,
  guardBody: GuardRequestBody | null,
  rawText: string,
  traceId: string,
  genKey: string | null,
  signal: AbortSignal,
): Promise<Response> {
  let keepClaim = false;
  try {
    const capError = await enforceSpendLimit(guardBody);
    if (capError) return capError;

    const upstreamBody = await enrichUpstreamBody(rawText);
    const result = await streamFromModal(modalUrl, upstreamBody, traceId, signal);
    if (result.ok) keepClaim = true;
    return result.res;
  } finally {
    // Release on every non-success exit (429 cap, 502 upstream, or a thrown
    // error) so a stuck key never permanently 409s a legitimate retry.
    if (genKey && !keepClaim) await releaseIdempotencyKey(genKey);
  }
}

/**
 * Proxies to the user's Modal-hosted generate endpoint as SSE.
 *
 * Before forwarding, we resolve the session's world-memory registry and attach
 * a slim continuity slice (`world_context`) to the outgoing body so the planner
 * can preserve recurring characters / places without the user having to
 * re-describe them. Mongo lives on this side; the backend stays stateless.
 */
export async function POST(req: Request) {
  const modalUrl = process.env.MODAL_API_URL;
  if (!modalUrl) {
    return NextResponse.json(
      {
        error:
          "MODAL_API_URL is not set. Run `modal deploy` in apps/modal-backend and paste the printed URL into .env.local.",
      },
      { status: 503 },
    );
  }

  const traceId = req.headers.get(TRACE_HEADER) || newTraceId();
  // Parse once so we can inject world_context. Fall back to the raw text
  // path if anything looks malformed — we don't want this enrichment to
  // ever block generation.
  const prepared = await validateAndPrepareGuard(req, await req.text());
  if (!prepared.ok) return prepared.res;

  // Idempotency: refuse a re-sent generation (same key) BEFORE any paid work, so
  // a retry / double-submit / proxy replay can't re-run the model stack. The key
  // is RELEASED on every non-success exit below (spend cap, upstream failure, a
  // thrown error) so a failed generation can be retried — only completed work
  // keeps the trace id reserved.
  const idemKey = req.headers.get("idempotency-key");
  const genKey = idemKey ? `gen:${idemKey}` : null;
  if (genKey && (await claimIdempotencyKey(genKey)) === "duplicate") {
    return NextResponse.json(
      { error: "duplicate request (idempotency-key already used)" },
      { status: 409 },
    );
  }

  return executeGeneration(modalUrl, prepared.guardBody, prepared.rawText, traceId, genKey, req.signal);
}
