import { NextResponse } from "next/server";
import { listNodesBySession } from "@/lib/db";
import { readServerEnv } from "@/lib/env";
import { requireWorldRead } from "@/lib/world-access";
import { CreatorError } from "@/lib/creator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB || !env.R2_PUBLIC_BASE_URL) {
    return NextResponse.json(
      { error: "persistence not configured" },
      { status: 503 }
    );
  }

  const url = new URL(req.url);
  try { await requireWorldRead(id); }
  catch (e) { return NextResponse.json({ error: e instanceof CreatorError ? e.message : "World unavailable" }, { status: e instanceof CreatorError ? e.status : 503, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } }); }
  const cursor = url.searchParams.get("cursor");
  const limitParam = url.searchParams.get("limit");
  const limit = limitParam ? Number(limitParam) : 200;

  const { rows, next_cursor } = await listNodesBySession(id, {
    cursor,
    limit: Number.isFinite(limit) ? limit : 200,
  });
  const publicBase = env.R2_PUBLIC_BASE_URL!.replace(/\/$/, "");

  return NextResponse.json({
    session_id: id,
    next_cursor,
    nodes: rows.map((row) => ({
      id: row.id,
      parent_id: row.parent_id,
      session_id: row.session_id,
      query: row.query,
      page_title: row.page_title,
      image_url: `${publicBase}/${row.image_key}`,
      image_key: row.image_key,
      transition_context: row.transition_context ?? null,
      image_model: row.image_model,
      prompt_author_model: row.prompt_author_model,
      aspect_ratio: row.aspect_ratio,
      click_in_parent: row.click_in_parent,
      sources: row.sources,
      // How the node hangs off its parent (descend/expand/ascend/edit) — the
      // ?continue= hydration rides it onto the in-session Page so the map
      // views can render breadth vs depth like the atlas. Additive: old
      // clients ignore it, and toRow defaults missing Mongo values "descend".
      relation: row.relation,
      scene_view: row.scene_view,
      view_verdict: row.view_verdict ?? null,
      ...(row.lesson ? { lesson: row.lesson } : {}),
      ...(row.check_waived ? { check_waived: true } : {}),
      ...(row.scene_outdated ? { scene_outdated: true } : {}),
      geo_extracted: row.geo_extracted,
      descent_video_url: row.descent_video_url,
      // A painted walk is paid for and kept on its page; without this the
      // ?continue= hydration dropped it and a reopened page never showed it.
      walk: row.walk ?? null,
      ...(row.film ? { film: true } : {}),
      created_at: row.created_at,
    })),
  });
}
