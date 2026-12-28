import { cityMap } from "@/lib/city-build";
import { fileAnswer } from "@/lib/city-file-answer";
import { requireWorldRead } from "@/lib/world-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The map from straight above of a place that was planned before somebody painted it. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return fileAnswer(async () => {
    await requireWorldRead(id);
    return cityMap(id, new URL(req.url).searchParams.get("node"));
  });
}
