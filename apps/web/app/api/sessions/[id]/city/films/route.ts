import { configured, ownCity } from "@/lib/city-build";
import { readFilms, startFilm } from "@/lib/city-films";
import { checkCreatorOrigin, CreatorError, creatorRoute } from "@/lib/creator";
import { requireWorldRead } from "@/lib/world-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// To join the pictures takes some seconds, and at most 90. The builder then answers at once.
export const maxDuration = 180;

// 385 JPEG pictures of 1920 x 1080 points usually have about 120 MB.
const MAX_BODY = 300_000_000;

interface Params { params: Promise<{ id: string }> }

const told = (req: Request) => new URL(req.url).searchParams;

/** The pictures of a walk, one after the other. A film that goes on sends none. */
function picturesOf(req: Request) {
  const size = Number(req.headers.get("content-length"));
  if (!size) return null;
  if (req.headers.get("content-type") !== "video/x-motion-jpeg") throw new CreatorError("Expected the pictures of a walk", 415);
  if (size > MAX_BODY) throw new CreatorError("The pictures of this walk are too large.", 413);
  return req.body;
}

export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  return creatorRoute(async () => {
    if (!configured()) throw new CreatorError("Saving is not set up", 503);
    await requireWorldRead(id);
    return readFilms(id, told(req).get("node"));
  });
}

export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  return creatorRoute(async () => {
    checkCreatorOrigin(req);
    await ownCity(id);
    return startFilm(id, told(req), picturesOf(req));
  });
}
