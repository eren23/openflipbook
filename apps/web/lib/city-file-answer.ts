import { creatorJson } from "./creator";
import { CreatorError } from "./creator-error";

/** The answer of a route that gives one file of a place. */
export async function fileAnswer(load: () => Promise<{ bytes: Uint8Array; type: string } | null>): Promise<Response> {
  try {
    const found = await load();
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
