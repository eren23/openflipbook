import { NextResponse } from "next/server";

import { getNodeChain } from "@/lib/db";
import { readServerEnv } from "@/lib/env";
import {
  buildFlipbookPdf,
  buildGif,
  buildZip,
  sampleEvenly,
  type ExportPage,
} from "@/lib/export-build";
import { getStoredBytes } from "@/lib/r2";
import { worldReadHeaders, worldReadResponse } from "@/lib/world-read-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ nodeId: string }>;
}

const GIF_FRAME_CAP = 16;
const CHAIN_CAP = 40;

type ExportFormat = "zip" | "pdf" | "gif";
type NodeChainRow = Awaited<ReturnType<typeof getNodeChain>>[number];

const EXPORT_CONTENT_TYPES: Record<ExportFormat, string> = {
  zip: "application/zip",
  pdf: "application/pdf",
  gif: "image/gif",
};

function parseExportFormat(url: string): ExportFormat | null {
  const fmt = new URL(url).searchParams.get("fmt") ?? "zip";
  if (fmt === "zip" || fmt === "pdf" || fmt === "gif") return fmt;
  return null;
}

async function checkChainReadAccess(chain: NodeChainRow[]): Promise<Response | null> {
  // Check every world before touching blobs, even for a malformed cross-world chain.
  for (const sessionId of new Set(chain.map((row) => row.session_id))) {
    const denied = await worldReadResponse(sessionId);
    if (denied) return denied;
  }
  return null;
}

async function loadExportPages(chain: NodeChainRow[], fmt: ExportFormat): Promise<ExportPage[]> {
  const wanted =
    fmt === "gif" ? new Set(sampleEvenly(chain.length, GIF_FRAME_CAP)) : null;
  const pages: ExportPage[] = [];
  for (let i = 0; i < chain.length; i++) {
    if (wanted && !wanted.has(i)) continue;
    const row = chain[i]!;
    const stored = await getStoredBytes(row.image_key);
    if (!stored) continue; // a missing blob drops the page, not the export
    pages.push({
      id: row.id,
      parent_id: row.parent_id,
      title: row.page_title || row.query,
      query: row.query,
      created_at: row.created_at,
      bytes: stored.bytes,
    });
  }
  return pages;
}

async function buildExportBytes(fmt: ExportFormat, pages: ExportPage[]): Promise<Uint8Array> {
  if (fmt === "zip") return buildZip(pages);
  if (fmt === "pdf") return buildFlipbookPdf(pages);
  // gif: decode JPEGs to RGBA (pure-JS) then encode
  const { decode } = await import("jpeg-js");
  const frames = pages.map((p) => {
    const d = decode(Buffer.from(p.bytes), { useTArray: true, maxMemoryUsageInMB: 1024 });
    return { width: d.width, height: d.height, data: d.data };
  });
  return buildGif(frames);
}

/** GET /api/export/[nodeId]?fmt=zip|pdf|gif — the root→node path as a
 * shareable artifact. ZIP = pages + graph.json; PDF = the flipbook; GIF =
 * an animated flip (evenly sampled to GIF_FRAME_CAP frames). */
export async function GET(req: Request, { params }: Params) {
  const { nodeId } = await params;
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB) {
    return NextResponse.json(
      { error: "persistence not configured" },
      { status: 503 },
    );
  }
  const fmt = parseExportFormat(req.url);
  if (!fmt) {
    return NextResponse.json({ error: "fmt must be zip|pdf|gif" }, { status: 400 });
  }

  const chain = await getNodeChain(nodeId, CHAIN_CAP);
  if (chain.length === 0) {
    return NextResponse.json({ error: "node not found" }, { status: 404 });
  }
  const denied = await checkChainReadAccess(chain);
  if (denied) return denied;

  const pages = await loadExportPages(chain, fmt);
  if (pages.length === 0) {
    return NextResponse.json({ error: "no stored pages" }, { status: 404 });
  }

  const stamp = nodeId.slice(0, 8);
  const bytes = await buildExportBytes(fmt, pages);
  return new Response(Buffer.from(bytes), {
    headers: {
      ...worldReadHeaders,
      "Content-Type": EXPORT_CONTENT_TYPES[fmt],
      "Content-Disposition": `attachment; filename="openflipbook-${stamp}.${fmt}"`,
    },
  });
}
