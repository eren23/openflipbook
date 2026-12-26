import { NextResponse } from "next/server";
import { isSafeId } from "@/lib/ids";
import { verifyOwnerReadonly } from "@/lib/session-owner";
import { readWalkSpec } from "@/lib/walk-world-server";
import { worldReadHeaders } from "@/lib/world-read-response";
import { signPlate } from "@/lib/paint-proof";

export const runtime = "nodejs";
let busy = false;

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: worldReadHeaders });
}

export async function POST(req: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  const token = process.env.LOCAL_PAINTER_TOKEN;
  if (!token || !localRequest(req)) return error("Local painting is unavailable.", 403);
  const denied = await checkAccess(sessionId, req);
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  const spec = await readWalkSpec(sessionId);
  if (!spec || body?.plate?.revision !== spec.revision) return error("Reload the walk.", 409);
  return renderPlate(token, sessionId, body);
}

function localRequest(req: Request) {
  const host = req.headers.get("host") ?? "";
  const origin = req.headers.get("origin");
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)
    && origin === new URL(req.url).protocol + "//" + host;
}

async function checkAccess(sessionId: string, req: Request) {
  if (!isSafeId(sessionId)) return error("Invalid world.", 400);
  if (sessionId !== "demo") {
    const auth = await verifyOwnerReadonly(sessionId);
    if (!auth.ok) return auth.res;
  }
  const size = Number(req.headers.get("content-length"));
  if (!(size > 0 && size < 12_000_000)) return error("Check the size of the guide.", 413);
  return null;
}

async function renderPlate(token: string, sessionId: string, body: {
  view: string; geometry: string; mask: string; plate: Record<string, unknown>;
}) {
  if (busy) return error("The painter is busy. Try again later.", 429);
  busy = true;
  try {
    const response = await fetch("http://127.0.0.1:19432/paint", {
      method: "POST",
      body: JSON.stringify({ view: body.view, geometry: body.geometry, mask: body.mask }),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(240000),
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) return error("The local painter could not finish.", 503);
    const { image } = await response.json();
    const plate = { ...body.plate, image_data_url: image, source: "local_mlx" };
    return NextResponse.json({ plate, proof: signPlate(sessionId, plate) }, { headers: worldReadHeaders });
  } catch {
    return error("Start the local painter and try again.", 503);
  } finally {
    busy = false;
  }
}
