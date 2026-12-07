import { checkCreatorOrigin, creatorRoute, CreatorError, requireCreator } from "@/lib/creator";
import { MAX_MESH_BYTES } from "@/lib/mesh-asset";
import { importMesh } from "@/lib/mesh-import";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const ALLOWED_GLB_TYPES = new Set(["model/gltf-binary", "application/octet-stream"]);

function validateGlbUploadHeaders(req: Request): { filename: string; body: ReadableStream<Uint8Array> } {
  if (!ALLOWED_GLB_TYPES.has(req.headers.get("content-type") ?? "")) {
    throw new CreatorError("Expected a binary GLB file", 415);
  }
  let filename: string;
  try {
    filename = decodeURIComponent(req.headers.get("x-mesh-filename") ?? "");
  } catch {
    throw new CreatorError("Invalid mesh filename", 400);
  }
  if (!filename || filename.length > 500) {
    throw new CreatorError("Invalid mesh filename", 400);
  }
  if (!req.body) throw new CreatorError("Empty GLB upload", 400);
  if (Number(req.headers.get("content-length")) > MAX_MESH_BYTES) {
    throw new CreatorError("GLB exceeds 80 MiB", 413);
  }
  return { filename, body: req.body };
}

async function readBoundedGlb(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  const reader = body.getReader();
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_MESH_BYTES) {
      await reader.cancel();
      throw new CreatorError("GLB exceeds 80 MiB", 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function POST(req: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  return creatorRoute(async () => {
    checkCreatorOrigin(req);
    await requireCreator(sessionId);
    const { filename, body } = validateGlbUploadHeaders(req);
    return importMesh(sessionId, await readBoundedGlb(body), filename);
  });
}
