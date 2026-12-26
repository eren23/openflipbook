import { configured, OFF, readCity, startCity, stopCity } from "@/lib/city-build";
import { checkCreatorOrigin, checkCreatorWrite, CreatorError, creatorRoute } from "@/lib/creator";
import { requireOwner } from "@/lib/session-owner";
import { requireWorldRead } from "@/lib/world-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Params { params: Promise<{ id: string }> }

const nodeOf = (req: Request) => new URL(req.url).searchParams.get("node");

// The same owner check as the other writes of Play.
async function owned(id: string) {
  if (!configured()) throw new CreatorError("Saving is not set up", 503);
  if (!(await requireOwner(id)).ok) throw new CreatorError("This session belongs to another browser", 403);
}

export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  return creatorRoute(async () => {
    if (!configured()) return OFF;
    await requireWorldRead(id);
    return readCity(id, nodeOf(req));
  });
}

export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  return creatorRoute(async () => {
    checkCreatorWrite(req);
    await owned(id);
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    return startCity(id, body ?? {});
  });
}

export async function DELETE(req: Request, { params }: Params) {
  const { id } = await params;
  return creatorRoute(async () => {
    checkCreatorOrigin(req);
    await owned(id);
    return stopCity(id, nodeOf(req));
  });
}
