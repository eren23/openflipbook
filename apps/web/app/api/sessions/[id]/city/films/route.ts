import { configured, ownCity } from "@/lib/city-build";
import { readFilms, startFilm } from "@/lib/city-films";
import { checkCreatorOrigin, CreatorError, creatorRoute } from "@/lib/creator";
import { requireWorldRead } from "@/lib/world-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// To join the pictures takes some seconds, and at most 90. The builder then answers at once.
export const maxDuration = 180;

// 154 JPEG pictures of 1920 x 1080 points usually have 45 to 100 MB.
const MAX_BODY = 120_000_000;

interface Params { params: Promise<{ id: string }> }

const nodeOf = (req: Request) => new URL(req.url).searchParams.get("node");

async function formOf(req: Request): Promise<FormData> {
  if (!req.headers.get("content-type")?.includes("multipart/form-data")) throw new CreatorError("Expected a form", 415);
  const size = Number(req.headers.get("content-length"));
  if (!size || size > MAX_BODY) throw new CreatorError("The pictures of this walk are too large.", 413);
  return req.formData().catch(() => { throw new CreatorError("Expected a form", 400); });
}

export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  return creatorRoute(async () => {
    if (!configured()) throw new CreatorError("Saving is not set up", 503);
    await requireWorldRead(id);
    return readFilms(id, nodeOf(req));
  });
}

export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  return creatorRoute(async () => {
    checkCreatorOrigin(req);
    await ownCity(id);
    return startFilm(id, nodeOf(req), await formOf(req));
  });
}
