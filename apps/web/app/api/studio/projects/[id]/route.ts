import { NextResponse } from "next/server";
import { checkCreatorWrite } from "@/lib/creator";
import { CreatorError } from "@/lib/creator-error";
import { isSafeId } from "@/lib/ids";
import { getExistingOwnerToken } from "@/lib/session-owner";
import { deleteStudioProject, loadStudioProject, studioPersistenceConfigured } from "@/lib/studio-projects-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!studioPersistenceConfigured()) {
    return NextResponse.json({ error: "Studio database persistence is not configured." }, { status: 503 });
  }
  const { id } = await context.params;
  if (!isSafeId(id)) {
    return NextResponse.json({ error: "Invalid project id." }, { status: 400 });
  }
  const token = await getExistingOwnerToken();
  if (!token) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  const book = await loadStudioProject(token, id);
  if (!book) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  return NextResponse.json({ project: book }, { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!studioPersistenceConfigured()) {
    return NextResponse.json({ error: "Studio database persistence is not configured." }, { status: 503 });
  }
  try {
    checkCreatorWrite(req);
  } catch (err) {
    if (!(err instanceof CreatorError)) throw err;
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const { id } = await context.params;
  if (!isSafeId(id)) {
    return NextResponse.json({ error: "Invalid project id." }, { status: 400 });
  }
  const token = await getExistingOwnerToken();
  if (!token || !(await deleteStudioProject(token, id))) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
