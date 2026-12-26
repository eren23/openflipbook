import { cityFile } from "@/lib/city-build";
import { creatorJson } from "@/lib/creator";
import { CreatorError } from "@/lib/creator-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { id, file } = await params;
  try {
    const found = await cityFile(id, file);
    if (!found) return creatorJson({ error: "Not found" }, 404);
    // The files of a ready place never change. Only this browser may keep them.
    return new Response(new Uint8Array(found.bytes), { headers: {
      "Content-Type": found.type, "Cache-Control": "private, max-age=31536000, immutable", Vary: "Cookie", "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) {
    const known = error instanceof CreatorError;
    return creatorJson({ error: known ? error.message : "Place unavailable" }, known ? error.status : 503);
  }
}
