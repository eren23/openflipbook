import { readCapped } from "@/lib/capped-body";
import { configured, ownCity } from "@/lib/city-build";
import { record } from "@/lib/city-build-types";
import { readPaints, startPaint, takeOff } from "@/lib/city-views";
import { checkCreatorOrigin, checkCreatorWrite, CreatorError, creatorRoute } from "@/lib/creator";
import { requireWorldRead } from "@/lib/world-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The builder waits up to 100 seconds for the painter before it answers an order.
export const maxDuration = 180;

// Three PNG files of 1344 x 768 points usually have 5 to 9 MB, and never more than this.
const MAX_BODY = 20_000_000;

interface Params { params: Promise<{ id: string }> }

const asked = (req: Request, name: string) => new URL(req.url).searchParams.get(name);

async function bodyOf(req: Request) {
  const body = await readCapped(req, MAX_BODY);
  if (body === null) throw new CreatorError("This view is too large.", 413);
  try { return record(JSON.parse(body)); }
  catch { throw new CreatorError("Expected JSON", 400); }
}

export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  return creatorRoute(async () => {
    if (!configured()) throw new CreatorError("Saving is not set up", 503);
    await requireWorldRead(id);
    return readPaints(id, asked(req, "node"));
  });
}

export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  return creatorRoute(async () => {
    checkCreatorWrite(req);
    await ownCity(id);
    return startPaint(id, asked(req, "node"), await bodyOf(req));
  });
}

export async function DELETE(req: Request, { params }: Params) {
  const { id } = await params;
  return creatorRoute(async () => {
    checkCreatorOrigin(req);
    await ownCity(id);
    return takeOff(id, asked(req, "node"), asked(req, "view"));
  });
}
