import { NextResponse } from "next/server";

import { getNode, getPublishedSession } from "@/lib/db";
import { buildEmbedHtml, parseEmbedTarget } from "@/lib/embed";
import { readServerEnv } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// oEmbed provider (JSON only) for openflipbook worlds: paste an /n/<id> or
// /embed/<sessionId> link into a consumer (WordPress, Discourse, ...) and it
// renders the interactive embed. Same publish gate as /embed itself — the
// endpoint must not confirm the existence of unpublished sessions.

type EmbedTarget = NonNullable<ReturnType<typeof parseEmbedTarget>>;

async function resolveEmbedSession(
  target: EmbedTarget,
): Promise<{ sessionId: string; nodeId: string | null } | null> {
  if (target.kind !== "node") {
    return { sessionId: target.sessionId, nodeId: target.nodeId };
  }
  const node = await getNode(target.nodeId).catch(() => null);
  if (!node) return null;
  return { sessionId: node.session_id, nodeId: node.id };
}

function parseOptionalMaxWidth(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseOembedTarget(
  reqUrl: URL,
): { ok: true; target: EmbedTarget } | { ok: false; res: NextResponse } {
  const format = reqUrl.searchParams.get("format");
  if (format && format !== "json") {
    // Per the oEmbed spec: 501 for unimplemented formats (no XML here).
    return { ok: false, res: NextResponse.json({ error: "only format=json" }, { status: 501 }) };
  }
  const raw = reqUrl.searchParams.get("url");
  const target = raw ? parseEmbedTarget(raw) : null;
  if (!target) {
    return { ok: false, res: NextResponse.json({ error: "unrecognized url" }, { status: 404 }) };
  }
  return { ok: true, target };
}

export async function GET(req: Request) {
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB || !env.R2_PUBLIC_BASE_URL) {
    return NextResponse.json({ error: "persistence not configured" }, { status: 503 });
  }
  const reqUrl = new URL(req.url);
  const parsed = parseOembedTarget(reqUrl);
  if (!parsed.ok) return parsed.res;

  const resolved = await resolveEmbedSession(parsed.target);
  if (!resolved) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const published = await getPublishedSession(resolved.sessionId).catch(() => null);
  if (!published) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const maxWidth = parseOptionalMaxWidth(reqUrl.searchParams.get("maxwidth"));
  const embed = buildEmbedHtml(reqUrl.origin, resolved.sessionId, resolved.nodeId, maxWidth);
  const posterBase = env.R2_PUBLIC_BASE_URL!.replace(/\/$/, "");
  return NextResponse.json({
    version: "1.0",
    type: "rich",
    provider_name: "openflipbook",
    provider_url: reqUrl.origin,
    title: published.title || published.query,
    html: embed.html,
    width: embed.width,
    height: embed.height,
    thumbnail_url: `${posterBase}/${published.poster_key}`,
  });
}
