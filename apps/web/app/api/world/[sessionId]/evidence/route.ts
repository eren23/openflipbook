import { creatorRoute } from "@/lib/creator";
import { readEvidence } from "@/lib/render-evidence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, context: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await context.params;
  return creatorRoute(() => readEvidence(sessionId, new URL(req.url).searchParams));
}
