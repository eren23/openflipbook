import { NextResponse } from "next/server";
import { getExistingOwnerToken, getOrCreateOwnerToken } from "@/lib/session-owner";
import {
  isValidStudioProject,
  listStudioProjects,
  saveStudioProject,
  studioPersistenceConfigured,
} from "@/lib/studio-projects-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!studioPersistenceConfigured()) {
    return NextResponse.json({ projects: [], persisted: false });
  }
  const token = await getExistingOwnerToken();
  if (!token) {
    return NextResponse.json({ projects: [], persisted: true });
  }
  const projects = await listStudioProjects(token);
  return NextResponse.json({ projects, persisted: true }, { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
}

export async function POST(req: Request) {
  if (!studioPersistenceConfigured()) {
    return NextResponse.json({ error: "Studio database persistence is not configured." }, { status: 503 });
  }
  const body = (await req.json().catch(() => null)) as unknown;
  if (!isValidStudioProject(body)) {
    return NextResponse.json({ error: "Invalid studio project payload." }, { status: 400 });
  }
  const token = await getOrCreateOwnerToken();
  try {
    const summary = await saveStudioProject(token, body);
    return NextResponse.json({ project: summary, persisted: true });
  } catch (err) {
    if ((err as Error).message === "conflict" || (err as { code?: number }).code === 11000) {
      return NextResponse.json({ error: "The project changed. Reload the project." }, { status: 409 });
    }
    if ((err as Error).message === "forbidden") {
      return NextResponse.json({ error: "This studio project belongs to another browser." }, { status: 403 });
    }
    throw err;
  }
}
