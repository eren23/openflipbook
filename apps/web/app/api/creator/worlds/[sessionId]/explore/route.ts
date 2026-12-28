import { readyPlaces } from "@/lib/city-build";
import { checkCreatorWrite, creatorRoute, CreatorError, requireCreator } from "@/lib/creator";
import { getNode } from "@/lib/db";
import { envFlag } from "@/lib/env-flag";
import { mapFrame, markPlace } from "@/lib/exploration";
import { isSafeId } from "@/lib/ids";
import { validReferenceBox } from "@/lib/place-identity";
import { cityExplorerEnabled } from "@/lib/starters";
import { getWorldMap, upsertEntityGeos } from "@/lib/world-map";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ sessionId: string }> };

function requireExplorer() {
  if (!cityExplorerEnabled()) throw new CreatorError("Not found", 404);
}

export async function GET(_req: Request, { params }: Params) {
  return creatorRoute(async () => {
    requireExplorer();
    const { sessionId } = await params;
    await requireCreator(sessionId);
    const [map, walks] = await Promise.all([getWorldMap(sessionId), readyPlaces(sessionId)]);
    return { places: map.entities, walks, canGenerate: Boolean(process.env.MODAL_API_URL) && envFlag("WORLD_IDENTITY_STRICT") };
  });
}

function placeName(value: unknown) {
  const label = typeof value === "string" ? value.trim() : "";
  if (!label || label.length > 160) throw new CreatorError("Enter a name of up to 160 characters.", 400);
  return label;
}

export async function POST(req: Request, { params }: Params) {
  return creatorRoute(async () => {
    requireExplorer();
    checkCreatorWrite(req);
    const { sessionId } = await params;
    await requireCreator(sessionId);
    const data = await req.json().catch(() => null);
    if (!isSafeId(data?.node) || !validReferenceBox(data.box)) throw new CreatorError("Mark a region on the map.", 400);
    const label = placeName(data.label);
    const node = await getNode(data.node);
    if (!node || node.session_id !== sessionId || node.scene_outdated) throw new CreatorError("Open a current map in this world.", 409);
    const frame = mapFrame({ sceneView: node.scene_view ?? null, parentId: node.parent_id });
    if (!frame) throw new CreatorError("Select a region on a map.", 422);
    const { x_pct, y_pct, w_pct, h_pct } = data.box;
    const mark = markPlace(label, { x_pct, y_pct, w_pct, h_pct }, frame, node.id, node.image_key);
    const map = await upsertEntityGeos(sessionId, [mark]);
    return { id: mark.id, places: map.entities };
  });
}
