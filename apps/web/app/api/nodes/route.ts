import { NextResponse } from "next/server";
import type {
  RejectedAttemptRecord,
  ScaleTier,
  SceneView,
  SentRefRecord,
  ViewVerdict,
} from "@openflipbook/config";
import { getNode, insertNode, type NodeRow } from "@/lib/db";
import { bindTransitionContext } from "@/lib/transition-context";
import { decodeDataUrl, uploadJpeg } from "@/lib/r2";
import { readServerEnv } from "@/lib/env";
import { requireOwner } from "@/lib/session-owner";
import { getIdempotentResult, saveIdempotentResult } from "@/lib/idempotency";
import { isSafeId } from "@/lib/ids";
import { cleanLesson } from "@/lib/lesson";
import { cleanGrounding, isVerifiedView } from "@/lib/place-identity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface CreateBody {
  transition_context?: unknown;
  parent_id?: string | null;
  session_id: string;
  query: string;
  page_title: string;
  image_data_url: string;
  image_model: string;
  prompt_author_model: string;
  aspect_ratio?: string;
  final_prompt?: string | null;
  click_in_parent?: { x_pct: number; y_pct: number } | null;
  sources?: { url: string; title: string | null }[] | null;
  relation?: "descend" | "expand" | "ascend" | "edit";
  scale?: "component" | "peer" | "container";
  scale_tier?: ScaleTier | null;
  scene_view?: SceneView | null;
  view_verdict?: ViewVerdict | null;
  sent_refs?: SentRefRecord[] | null;
  rejected_attempts?: RejectedAttemptRecord[] | null;
  grounding?: unknown;
  unframed?: unknown;
  lesson?: unknown;
}

type ParentResult =
  | { ok: true; parent: NodeRow | null }
  | { ok: false; res: NextResponse };

type BoundTransitionResult =
  | { ok: true; transitionContext: ReturnType<typeof bindTransitionContext> }
  | { ok: false; res: NextResponse };

function isValidCreateBody(body: CreateBody | null): body is CreateBody {
  return Boolean(
    body &&
      typeof body.image_data_url === "string" &&
      body.image_data_url &&
      isSafeId(body.session_id) &&
      typeof body.page_title === "string" &&
      body.page_title.trim(),
  );
}

async function resolveParentNode(
  parentId: string | null | undefined,
  sessionId: string,
): Promise<ParentResult> {
  if (parentId == null) return { ok: true, parent: null };
  if (!isSafeId(parentId)) {
    return { ok: false, res: NextResponse.json({ error: "invalid parent_id" }, { status: 400 }) };
  }
  const parent = await getNode(parentId);
  if (!parent || parent.session_id !== sessionId) {
    return {
      ok: false,
      res: NextResponse.json({ error: "parent_id not found in this session" }, { status: 404 }),
    };
  }
  return { ok: true, parent };
}

function tryBindTransition(
  body: CreateBody,
  parent: NodeRow | null,
  sceneView: SceneView | null,
): BoundTransitionResult {
  try {
    const transitionContext = bindTransitionContext(
      body.transition_context,
      parent,
      body.click_in_parent,
      sceneView,
      body.relation,
    );
    return { ok: true, transitionContext };
  } catch {
    return {
      ok: false,
      res: NextResponse.json({ error: "invalid transition context" }, { status: 400 }),
    };
  }
}

async function uploadNodeImage(sessionId: string, imageDataUrl: string) {
  const decoded = decodeDataUrl(imageDataUrl);
  const extension = decoded.contentType === "image/png" ? "png" : "jpg";
  const keyPrefix = sessionId.replace(/[^a-zA-Z0-9._-]/g, "_");
  const objectKey = `${keyPrefix}/${crypto.randomUUID()}.${extension}`;
  return uploadJpeg(objectKey, decoded.bytes, decoded.contentType);
}

function buildOptionalNodeFields(body: CreateBody) {
  const lesson = cleanLesson(body.lesson);
  return {
    ...(lesson ? { lesson } : {}),
    parent_id: body.parent_id ?? null,
    aspect_ratio: body.aspect_ratio ?? "16:9",
    final_prompt: body.final_prompt ?? null,
    click_in_parent: body.click_in_parent ?? null,
    sources: Array.isArray(body.sources) ? body.sources.slice(0, 3) : null,
    ...(body.unframed === true ? { unframed: true } : {}),
  };
}

// The client sends these records, so only the known fields are kept, with limits.
const MAX_RECORDS = 12;
const text = (v: unknown): string | null => (typeof v === "string" ? v.slice(0, 200) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
type Raw = Record<string, unknown>;

function cleanRecords<T>(value: unknown, clean: (r: Raw) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((r: unknown) => (r && typeof r === "object" ? clean(r as Raw) : null))
    .filter((r): r is T => r !== null)
    .slice(0, MAX_RECORDS);
}

function cleanSentRef(r: Raw): SentRefRecord | null {
  const role = text(r.role);
  const sha256 = text(r.sha256);
  const bytes = num(r.bytes);
  return role === null || sha256 === null || bytes === null ? null : { role, sha256, bytes };
}

function cleanRejected(r: Raw): RejectedAttemptRecord | null {
  const attempt = num(r.attempt);
  const sha256 = text(r.sha256);
  if (attempt === null || sha256 === null) return null;
  return {
    attempt,
    sha256,
    same_place: num(r.same_place),
    conformance: num(r.conformance),
    medium: num(r.medium),
    detail: num(r.detail),
    interior: num(r.interior),
    rationale: text(r.rationale) ?? "",
  };
}

function cleanProvenance(body: CreateBody) {
  const sent_refs = cleanRecords(body.sent_refs, cleanSentRef);
  const rejected_attempts = cleanRecords(body.rejected_attempts, cleanRejected);
  return {
    ...(sent_refs.length ? { sent_refs } : {}),
    ...(rejected_attempts.length ? { rejected_attempts } : {}),
  };
}

function buildSpatialNodeFields(body: CreateBody) {
  return {
    relation: body.relation ?? "descend",
    scale: body.scale ?? "peer",
    scale_tier: body.scale_tier ?? null,
    view_verdict: body.view_verdict ?? null,
    ...cleanProvenance(body),
    grounding: cleanGrounding(body.grounding),
  };
}

async function lookupCachedIdempotent(idemKey: string | null) {
  if (!idemKey) return null;
  return getIdempotentResult<{
    id: string;
    image_url: string;
    created_at: string;
  }>(idemKey);
}

function persistenceConfigured(): boolean {
  const env = readServerEnv();
  return Boolean(env.MONGODB_URI && env.MONGODB_DB && env.R2_BUCKET);
}

async function validateCreateRequest(
  req: Request,
): Promise<{ ok: true; body: CreateBody } | { ok: false; res: NextResponse }> {
  if (!persistenceConfigured()) {
    return {
      ok: false,
      res: NextResponse.json(
        {
          error:
            "MONGODB_URI/MONGODB_DB or R2_* not set. See docs/BYO-KEYS.md. Persistence is disabled; the generated image is still usable in-memory.",
        },
        { status: 503 },
      ),
    };
  }
  const body = (await req.json().catch(() => null)) as CreateBody | null;
  if (!isValidCreateBody(body)) {
    return {
      ok: false,
      res: NextResponse.json(
        { error: "missing required fields: session_id, page_title, image_data_url" },
        { status: 400 },
      ),
    };
  }
  // First writer claims the session; later writers must own it (blocks
  // cross-tenant node insertion / poisoning).
  const auth = await requireOwner(body.session_id);
  if (!auth.ok) return { ok: false, res: auth.res };
  if (body.view_verdict?.arrival && !isVerifiedView(body.view_verdict, { exterior: true })) {
    return {
      ok: false,
      res: NextResponse.json({ error: "Unverified exterior arrival cannot be saved" }, { status: 422 }),
    };
  }
  return { ok: true, body };
}

export async function POST(req: Request) {
  const validated = await validateCreateRequest(req);
  if (!validated.ok) return validated.res;
  const { body } = validated;

  const parentRes = await resolveParentNode(body.parent_id, body.session_id);
  if (!parentRes.ok) return parentRes.res;

  // Idempotent create: a retry with the same Idempotency-Key returns the
  // already-persisted node instead of inserting a duplicate (and skips the
  // re-upload).
  const requestKey = req.headers.get("idempotency-key");
  const idemKey = requestKey ? `node:${body.session_id}:${requestKey}` : null;
  const cached = await lookupCachedIdempotent(idemKey);
  if (cached) return NextResponse.json(cached);

  const nodeId = crypto.randomUUID();
  const sceneView = body.scene_view ? { ...body.scene_view, node_id: nodeId } : null;
  const bound = tryBindTransition(body, parentRes.parent, sceneView);
  if (!bound.ok) return bound.res;

  const uploaded = await uploadNodeImage(body.session_id, body.image_data_url);
  const row = await insertNode({
    id: nodeId,
    session_id: body.session_id,
    query: body.query,
    page_title: body.page_title,
    image_key: uploaded.key,
    image_model: body.image_model,
    prompt_author_model: body.prompt_author_model,
    scene_view: sceneView,
    transition_context: bound.transitionContext,
    ...buildOptionalNodeFields(body),
    ...buildSpatialNodeFields(body),
  });

  const result = {
    id: row.id,
    image_url: uploaded.url,
    image_key: uploaded.key,
    transition_context: bound.transitionContext,
    created_at: row.created_at,
  };
  if (idemKey) await saveIdempotentResult(idemKey, result);
  return NextResponse.json(result);
}
