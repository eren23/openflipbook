import { configured, OFF, ownCity, readCity, startCity, stopCity } from "@/lib/city-build";
import { checkCreatorOrigin, checkCreatorWrite, creatorRoute } from "@/lib/creator";
import { requireWorldRead } from "@/lib/world-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Params { params: Promise<{ id: string }> }

const nodeOf = (req: Request) => new URL(req.url).searchParams.get("node");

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
    await ownCity(id);
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    return startCity(id, body ?? {});
  });
}

export async function DELETE(req: Request, { params }: Params) {
  const { id } = await params;
  return creatorRoute(async () => {
    checkCreatorOrigin(req);
    await ownCity(id);
    return stopCity(id, nodeOf(req));
  });
}
