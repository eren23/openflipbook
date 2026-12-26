import { NextResponse } from "next/server";
import { isSafeId } from "@/lib/ids";
import { requireOwner } from "@/lib/session-owner";
import {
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
  const plates = await listPaintPlates(sessionId);
  return NextResponse.json({ plates, persisted: true });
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
  const plate = await savePaintPlate(sessionId, body);
  return NextResponse.json({ plate }, { status: 201 });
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
