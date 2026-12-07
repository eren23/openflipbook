import { NextResponse } from "next/server";
import { listRecentErrors, recordError } from "@/lib/db";
import { debugAccessAllowed } from "@/lib/debug-access";
import { readServerEnv } from "@/lib/env";
import { TRACE_HEADER } from "@/lib/trace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface IncomingError {
  trace_id?: string | null;
  kind?: string;
  message?: string;
  stack?: string;
  body_excerpt?: string;
  source?: "client" | "backend";
}

function normalizeErrorRecord(req: Request, body: IncomingError) {
  // Coerce every field to string before .slice — the body is `as IncomingError`
  // (a cast, not validation) so a buggy client could send numbers/booleans
  // and we'd 500 on `.slice` if we trusted the type.
  const traceId =
    req.headers.get(TRACE_HEADER) ??
    (typeof body.trace_id === "string" ? body.trace_id : null);
  return {
    trace_id: traceId,
    kind: String(body.kind ?? "client").slice(0, 64),
    message: String(body.message ?? "(no message)").slice(0, 2000),
    stack: body.stack != null ? String(body.stack).slice(0, 4000) : null,
    body_excerpt:
      body.body_excerpt != null
        ? String(body.body_excerpt).slice(0, 1000)
        : null,
    source: (body.source === "backend" ? "backend" : "client") as "client" | "backend",
  };
}

export async function POST(req: Request) {
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB) {
    return NextResponse.json(
      { error: "persistence not configured" },
      { status: 503 }
    );
  }

  let body: IncomingError;
  try {
    body = (await req.json()) as IncomingError;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const record = normalizeErrorRecord(req, body);
  await recordError(record);
  return NextResponse.json({ ok: true, trace_id: record.trace_id });
}

export async function GET(req: Request) {
  // Recent errors carry stack traces + request-body excerpts (other users'
  // prompts) — not world-readable on a deployed instance. POST stays open so
  // the client can report its own errors.
  if (!debugAccessAllowed(req)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB) {
    return NextResponse.json({ errors: [] }, { status: 200 });
  }
  const url = new URL(req.url);
  const limit = Number(url.searchParams.get("limit") ?? "50");
  const errors = await listRecentErrors(Number.isFinite(limit) ? limit : 50);
  return NextResponse.json({ errors });
}
