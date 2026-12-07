import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { spatialAssetPath } from "@/lib/spatial-study";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CONTENT_TYPES: ReadonlyArray<readonly [string, string]> = [
  [".json", "application/json"],
  [".png", "image/png"],
  [".mp4", "video/mp4"],
];

function contentTypeFor(file: string): string {
  const entry = CONTENT_TYPES.find(([ext]) => file.endsWith(ext));
  return entry ? entry[1] : "image/jpeg";
}

function isValidByteBounds(start: number, end: number, length: number): boolean {
  return (
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    start <= end &&
    start < length
  );
}

function parseByteRange(range: string, length: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || (!match[1] && !match[2])) return null;
  const isSuffix = match[1] === "";
  const start = isSuffix ? Math.max(0, length - Number(match[2])) : Number(match[1]);
  const end = isSuffix || match[2] === "" ? length - 1 : Math.min(length - 1, Number(match[2]));
  return isValidByteBounds(start, end, length) ? { start, end } : null;
}

function buildRangeResponse(
  data: Buffer,
  range: string,
  baseHeaders: Record<string, string>,
): Response {
  const parsed = parseByteRange(range, data.length);
  if (!parsed) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${data.length}`, "Accept-Ranges": "bytes" },
    });
  }
  const { start, end } = parsed;
  return new Response(new Uint8Array(data.subarray(start, end + 1)), {
    status: 206,
    headers: {
      ...baseHeaders,
      "Content-Range": `bytes ${start}-${end}/${data.length}`,
      "Content-Length": String(end - start + 1),
    },
  });
}

export async function GET(request: Request, { params }: { params: Promise<{ file: string }> }) {
  if (process.env.SPATIAL_STUDY !== "1" || process.env.NODE_ENV === "production") {
    return new Response(null, { status: 404 });
  }
  const { file } = await params;
  const path = spatialAssetPath(file);
  if (!path) return new Response(null, { status: 404 });
  let data: Buffer;
  try {
    data = await readFile(resolve(process.cwd(), "../modal-backend", path));
  } catch {
    return new Response(null, { status: 404 });
  }
  const headers: Record<string, string> = {
    "Content-Type": contentTypeFor(file),
    "Content-Length": String(data.length),
    "Cache-Control": file.endsWith(".json") ? "no-store" : "private, max-age=3600",
  };
  if (!file.endsWith(".mp4")) return new Response(new Uint8Array(data), { headers });
  headers["Accept-Ranges"] = "bytes";
  const range = request.headers.get("range");
  return range ? buildRangeResponse(data, range, headers) : new Response(new Uint8Array(data), { headers });
}
