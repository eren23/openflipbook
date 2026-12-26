import { NextResponse } from "next/server";
import { readCapped } from "@/lib/capped-body";
import { checkCreatorWrite } from "@/lib/creator";
import { CreatorError } from "@/lib/creator-error";
import { getExistingOwnerToken, getOrCreateOwnerToken } from "@/lib/session-owner";
import {
  isValidStudioProject,
  listStudioProjects,
  saveStudioProject,
  STUDIO_PROJECT_BYTES,
  studioPersistenceConfigured,
} from "@/lib/studio-projects-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SAVE_ERRORS: Record<string, [number, string]> = {
  conflict: [409, "The project changed. Reload the project."],
  limit: [409, "The server holds 50 projects for you. Delete one to save a new project."],
  full: [422, "The project is over the limit of 60 pages or 150 MiB."],
  forbidden: [403, "This studio project belongs to another browser."],
};

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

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
  try {
    checkCreatorWrite(req);
  } catch (err) {
    if (!(err instanceof CreatorError)) throw err;
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const text = await readCapped(req, STUDIO_PROJECT_BYTES);
  if (text === null) {
    return NextResponse.json({ error: "This project is too large." }, { status: 413 });
  }
  const body = parse(text);
  if (!isValidStudioProject(body)) {
    return NextResponse.json({ error: "Invalid studio project payload." }, { status: 400 });
  }
  const token = await getOrCreateOwnerToken();
  try {
    const summary = await saveStudioProject(token, body);
    return NextResponse.json({ project: summary, persisted: true });
  } catch (err) {
    const cause = (err as { code?: number }).code === 11000 ? "conflict" : (err as Error).message;
    const known = SAVE_ERRORS[cause];
    if (!known) throw err;
    return NextResponse.json({ error: known[1] }, { status: known[0] });
  }
}
