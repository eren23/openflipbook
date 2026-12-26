import { NextResponse } from "next/server";
import { worldReadHeaders, worldReadResponse } from "@/lib/world-read-response";
import { readWalkSpec } from "@/lib/walk-world-server";
import { signPlate } from "@/lib/paint-proof";
import { isSafeId } from "@/lib/ids";
import { requireOwner } from "@/lib/session-owner";
import {
  PlateLimitError,
  deletePaintPlate,
  isValidPaintPlateInput,
  listPaintPlates,
  paintPlateStoreConfigured,
  savePaintPlate,
} from "@/lib/paint-plate-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await context.params;
  if (!isSafeId(sessionId)) {
    return NextResponse.json({ error: "Invalid session id." }, { status: 400 });
  }
  if (!paintPlateStoreConfigured()) {
    return NextResponse.json({ plates: [], persisted: false });
  }
  const denied = await worldReadResponse(sessionId);
  if (denied) return denied;
  const spec = await readWalkSpec(sessionId);
  const plates = spec ? await listPaintPlates(sessionId, spec.revision) : [];
  return NextResponse.json({ plates, persisted: true }, { headers: worldReadHeaders });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await context.params;
  if (!isSafeId(sessionId)) {
    return NextResponse.json({ error: "Invalid session id." }, { status: 400 });
  }
  if (!paintPlateStoreConfigured()) {
    return NextResponse.json({ error: "Paint plate database persistence is not configured." }, { status: 503 });
  }
  const auth = await requireOwner(sessionId);
  if (!auth.ok) return auth.res;

  const body = (await req.json().catch(() => null)) as unknown;
  if (!isValidPaintPlateInput(body)) {
    return NextResponse.json({ error: "Invalid paint plate payload." }, { status: 400 });
  }
  const spec = await readWalkSpec(sessionId);
  if (!spec || body.revision !== spec.revision) {
    return NextResponse.json({ error: "The world changed. Reload the walk." }, { status: 409 });
  }
  if (!process.env.LOCAL_PAINTER_TOKEN || req.headers.get("x-plate-proof") !== signPlate(sessionId, body)) {
    return NextResponse.json({ error: "Paint verification failed." }, { status: 403 });
  }
  return persistPlate(sessionId, body);
}

async function persistPlate(sessionId: string, body: Parameters<typeof savePaintPlate>[1]) {
  try {
    const plate = await savePaintPlate(sessionId, body);
    return NextResponse.json({ plate }, { status: 201, headers: worldReadHeaders });
  } catch (error) {
    if (!(error instanceof PlateLimitError)) throw error;
    return NextResponse.json({ error: error.message }, { status: 409, headers: worldReadHeaders });
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await context.params;
  if (!isSafeId(sessionId)) {
    return NextResponse.json({ error: "Invalid session id." }, { status: 400 });
  }
  if (!paintPlateStoreConfigured()) {
    return NextResponse.json({ error: "Paint plate database persistence is not configured." }, { status: 503 });
  }
  const auth = await requireOwner(sessionId);
  if (!auth.ok) return auth.res;

  const plateId = new URL(req.url).searchParams.get("plateId") ?? "";
  if (!isSafeId(plateId)) {
    return NextResponse.json({ error: "Invalid plateId." }, { status: 400 });
  }
  const deleted = await deletePaintPlate(sessionId, plateId);
  return NextResponse.json({ deleted });
}
