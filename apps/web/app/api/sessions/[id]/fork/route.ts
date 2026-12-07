import { NextResponse } from "next/server";

import { forkSession } from "@/lib/fork";
import { readServerEnv } from "@/lib/env";
import { getOrCreateOwnerToken } from "@/lib/session-owner";
import { checkCreatorOrigin, checkCreatorWrite, CreatorError, creatorJson } from "@/lib/creator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Params {
  params: Promise<{ id: string }>;
}

interface ForkBody {
  node_id?: string | null;
  request_id?: string;
}

const MAX_FORK_BYTES = 4096;

async function parseForkBody(req: Request): Promise<ForkBody> {
  if (!req.body) return {};
  checkCreatorWrite(req);
  const text = await req.text();
  if (text.length > MAX_FORK_BYTES) {
    throw new CreatorError("Fork request is too large", 413);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CreatorError("Invalid fork JSON", 400);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CreatorError("Invalid fork request", 400);
  }
  return parsed as ForkBody;
}

/** Fork a session into a fresh one the caller can extend as their own.
 * Openness matches the existing share surfaces: anyone who can reach a
 * session (a /n/ link, ?continue=) can fork it — forking is the SAFER
 * alternative to ?continue=, which grants write access to the original.
 * The new copy is immediately owned by the forker and unpublished.
 * $0: Mongo doc copies, images by R2 reference. */
export async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  const env = readServerEnv();
  if (!env.MONGODB_URI || !env.MONGODB_DB) {
    return NextResponse.json(
      { error: "persistence not configured" },
      { status: 503 },
    );
  }
  try {
    checkCreatorOrigin(req);
    const body = await parseForkBody(req);
    await getOrCreateOwnerToken();
    const forked = await forkSession(id, body.node_id ?? null, body.request_id);
    return forked ? creatorJson(forked) : creatorJson({ error: "session not found" }, 404);
  } catch (e) {
    const isCreator = e instanceof CreatorError;
    return creatorJson(
      { error: isCreator ? e.message : "Fork unavailable. Retry the same request." },
      isCreator ? e.status : 503,
    );
  }
}
