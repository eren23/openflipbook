import { createHash } from "node:crypto";
import type { Db } from "mongodb";
import { CreatorError, requireCreator } from "./creator";
import { isSafeId } from "./ids";

interface Evidence {
  _id: string;
  session_id: string;
  trace_id: string;
  role: string;
  attempt: number | null;
  created_at: Date;
  sha256: string;
  bytes: number;
  data_url: string;
}

const roles = new Set(["region", "context", "identity", "layout", "style", "city_crop", "rejected", "unjudged"]);
const evidence = (db: Db) => db.collection<Evidence>("private_render_evidence");

function attemptNumber(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function decodePicture(data_url: unknown) {
  if (typeof data_url !== "string" || data_url.length > 12_000_000) return null;
  const prefix = /^data:image\/(?:png|jpeg|webp);base64,/i.exec(data_url)?.[0];
  if (!prefix) return null;
  const encoded = data_url.slice(prefix.length);
  const buffer = Buffer.from(encoded, "base64");
  if (!buffer.length || buffer.toString("base64") !== encoded) return null;
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  return { data_url, sha256, bytes: buffer.length };
}

function imageRecord(frame: Record<string, unknown>) {
  const { role, data_url, attempt } = frame;
  if (typeof role !== "string" || !roles.has(role)) return null;
  const number = attemptNumber(attempt);
  if (["rejected", "unjudged"].includes(role) && !number) return null;
  const picture = decodePicture(data_url);
  return picture && { role, attempt: number, ...picture };
}

export async function evidenceWriter(sessionId: string, traceId: string) {
  const db = await requireCreator(sessionId);
  let count = 0;
  return async (frame: Record<string, unknown>) => {
    const record = imageRecord(frame);
    if (!record || ++count > 16) throw new Error("Check the evidence format and size.");
    await evidence(db).insertOne({
      ...record, _id: crypto.randomUUID(), session_id: sessionId, trace_id: traceId.slice(0, 128),
      created_at: new Date(),
    });
  };
}

export async function readEvidence(sessionId: string, params: URLSearchParams) {
  const db = await requireCreator(sessionId);
  const col = evidence(db);
  const id = params.get("id");
  if (id !== null) {
    if (!isSafeId(id)) throw new CreatorError("Check the evidence ID.", 400);
    const record = await col.findOne({ session_id: sessionId, _id: id });
    if (!record) throw new CreatorError("The evidence is unavailable.", 404);
    return { record };
  }
  const trace = params.get("trace");
  const query = { session_id: sessionId, ...(trace ? { trace_id: trace } : {}) };
  const records = await col.find(query, { projection: { data_url: 0 } })
    .sort({ created_at: -1 }).limit(100).toArray();
  return { records };
}

type Writer = Awaited<ReturnType<typeof evidenceWriter>>;

export async function prepareEvidence(raw: string, traceId: string) {
  let body;
  try { body = JSON.parse(raw); } catch { return { raw }; }
  if (!body || typeof body !== "object") return { raw };
  if ("capture_evidence" in body) {
    delete body.capture_evidence;
    raw = JSON.stringify(body);
  }
  if (body.mode !== "tap" || !isSafeId(body.session_id)) return { raw };
  try {
    const writer = await evidenceWriter(body.session_id, traceId);
    return { raw: JSON.stringify({ ...body, capture_evidence: true }), writer };
  } catch {
    // A new world has no owner until the first page is saved.
    return { raw };
  }
}

async function visibleLine(line: string, write?: Writer) {
  if (!line.startsWith("data:")) return true;
  let frame;
  try { frame = JSON.parse(line.slice(5)); } catch { return false; }
  if (frame?.type !== "private_evidence") return true;
  try {
    await write?.(frame);
  } catch {
    console.warn("Could not save private render evidence.");
  }
  return false;
}

// The backend sends one JSON object per SSE data line. Never forward a partial object.
export function filterEvidence(stream: ReadableStream<Uint8Array>, write?: Writer) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = "";
  return stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, controller) {
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop()!;
      for (const line of lines) {
        if (await visibleLine(line, write)) controller.enqueue(encoder.encode(line + "\n"));
      }
    },
    async flush(controller) {
      pending += decoder.decode();
      if (pending && await visibleLine(pending, write)) controller.enqueue(encoder.encode(pending));
    },
  }));
}
