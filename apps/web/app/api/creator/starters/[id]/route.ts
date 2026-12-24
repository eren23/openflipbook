import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { checkCreatorWrite, creatorRoute, CreatorError, requireCreator } from "@/lib/creator";
import { cityExplorerEnabled, starterIds, STARTERS } from "@/lib/starters";
import { applyWorldImport, inspectWorldImport, readWorldImport } from "@/lib/world-import";
import { archiveHash } from "@/lib/world-import-archive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface SavedPosition { _id: string; artwork_node_id?: string | null; resume_node_id?: string | null }

async function alreadyApplied(requestId: string) {
  try {
    return (await readWorldImport(requestId)).status === "applied";
  } catch (error) {
    if (error instanceof CreatorError && error.status === 404) return false;
    throw error;
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return creatorRoute(async () => {
    checkCreatorWrite(req);
    const { id } = await params;
    const city = starterIds.find(starter => starter === id);
    if (!city || !cityExplorerEnabled()) throw new CreatorError("City not found", 404);
    const requestId = `starter_${city}_v1`;
    const { digest } = STARTERS[city];
    if (!(await alreadyApplied(requestId))) {
      const bytes = await readFile(join(process.cwd(), "starters", `${city}-v1.ofb`));
      if (archiveHash(bytes) !== digest) throw new CreatorError("The city archive is damaged", 503);
      await inspectWorldImport(requestId, bytes);
    }
    // A repeated request checks the owner and returns the same copy. It does not import again.
    const { session_id } = await applyWorldImport(requestId, digest);
    const db = await requireCreator(session_id);
    const saved = await db.collection<SavedPosition>("creator_worlds").findOne({ _id: session_id });
    return { session_id, node: saved?.artwork_node_id ?? saved?.resume_node_id ?? null };
  });
}
