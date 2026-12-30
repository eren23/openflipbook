import { NextResponse } from "next/server";
import { getNode, listNodesByParent } from "@/lib/db";
import { readServerEnv } from "@/lib/env";
import { worldReadHeaders, worldReadResponse } from "@/lib/world-read-response";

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

  const parent = await getNode(id);
  if (!parent) return NextResponse.json({ error: "not found" }, { status: 404 });
  const denied = await worldReadResponse(parent.session_id);
  if (denied) return denied;

  const url = new URL(req.url);
  const limitParam = url.searchParams.get("limit");
  const limit = limitParam ? Number(limitParam) : 200;

  const rows = await listNodesByParent(id, {
    limit: Number.isFinite(limit) ? limit : 200,
  });
  const publicBase = env.R2_PUBLIC_BASE_URL!.replace(/\/$/, "");

  return NextResponse.json({
    parent_id: id,
    children: rows.filter(row => row.session_id === parent.session_id).map((row) => ({
      id: row.id,
      session_id: row.session_id,
      query: row.query,
      page_title: row.page_title,
      image_url: `${publicBase}/${row.image_key}`,
      image_key: row.image_key,
      parent_id: row.parent_id,
      relation: row.relation,
      scene_view: row.scene_view,
      lesson: row.lesson,
      transition_context: row.transition_context ?? null,
      click_in_parent: row.click_in_parent,
      created_at: row.created_at,
    })),
  }, { headers: worldReadHeaders });
}
