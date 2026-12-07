import { NextResponse } from "next/server";

import { getNode, publishSession, unpublishSession } from "@/lib/db";
import { readServerEnv } from "@/lib/env";
import { modalAuthHeaders, modalUrl as joinModalUrl } from "@/lib/modal";
import { requireOwner } from "@/lib/session-owner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PublishBodyResult =
  | { ok: true; sessionId: string; nodeId: string }
  | { ok: false; res: NextResponse };

async function parsePublishBody(req: Request): Promise<PublishBodyResult> {
  let body: { session_id?: string; node_id?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return { ok: false, res: NextResponse.json({ error: "invalid JSON" }, { status: 400 }) };
  }
  if (!body.session_id || !body.node_id) {
    return {
      ok: false,
      res: NextResponse.json({ error: "missing session_id / node_id" }, { status: 400 }),
    };
  }
  return { ok: true, sessionId: body.session_id, nodeId: body.node_id };
}

async function checkModeration(
  modalApiUrl: string | undefined,
  node: { page_title: string; query: string; final_prompt?: string | null },
): Promise<NextResponse | null> {
  if (!modalApiUrl) return null;
  try {
    const upstream = await fetch(joinModalUrl(modalApiUrl, "/moderate-text"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...modalAuthHeaders() },
      body: JSON.stringify({
        text: `${node.page_title}\n${node.query}\n${node.final_prompt ?? ""}`,
      }),
    });
    const verdict = (await upstream.json()) as { allowed?: boolean; reason?: string };
    if (verdict.allowed === false) {
      return NextResponse.json(
        { error: `blocked by moderation: ${verdict.reason ?? ""}` },
        { status: 403 },
      );
    }
  } catch {
    // fail-open: moderation infra never blocks a self-hoster's publish
  }
  return null;
}

/** Publish a session to the public gallery, fronted by one of its pages.
 * Gated on the backend's moderation hook (instant allow when MODERATE_PROMPTS
 * is off; fail-open on moderation-infra hiccups — same posture as generate).
 * The node must belong to the session, so a guessed node id can't front a
 * stranger's session. */
export async function POST(req: Request) {
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB) {
    return NextResponse.json(
      { error: "persistence not configured" },
      { status: 503 },
    );
  }
  const parsed = await parsePublishBody(req);
  if (!parsed.ok) return parsed.res;

  // Only the session owner may publish it (blocks publishing on someone else's
  // behalf even with a leaked {session_id, node_id} pair).
  const auth = await requireOwner(parsed.sessionId);
  if (!auth.ok) return auth.res;
  const node = await getNode(parsed.nodeId);
  if (!node || node.session_id !== parsed.sessionId) {
    return NextResponse.json(
      { error: "node not found in this session" },
      { status: 404 },
    );
  }

  const blocked = await checkModeration(env.MODAL_API_URL ?? undefined, node);
  if (blocked) return blocked;

  await publishSession({
    session_id: parsed.sessionId,
    node_id: node.id,
    title: node.page_title || node.query,
    query: node.query,
    poster_key: node.image_key,
  });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB) {
    return NextResponse.json(
      { error: "persistence not configured" },
      { status: 503 },
    );
  }
  const sessionId = new URL(req.url).searchParams.get("session_id");
  if (!sessionId) {
    return NextResponse.json({ error: "missing session_id" }, { status: 400 });
  }
  // Only the owner may unpublish — closes the "unpublish anyone's session by id"
  // griefing hole.
  const auth = await requireOwner(sessionId);
  if (!auth.ok) return auth.res;
  const removed = await unpublishSession(sessionId);
  return NextResponse.json({ ok: true, removed });
}
