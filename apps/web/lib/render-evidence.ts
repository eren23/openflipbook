import { createHash } from "node:crypto";
import type { Db } from "mongodb";
import { CreatorError, requireCreator } from "./creator";
import { envFlag } from "./env-flag";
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
const MAX_WORLD_BYTES = 200 * 1024 * 1024;

// The newest records of one world stay, up to the limit.
async function trimWorld(db: Db, session_id: string) {
  const records = await evidence(db).find({ session_id }, { projection: { bytes: 1 } })
    .sort({ created_at: -1 }).toArray();
  let total = 0;
  const old = records.filter((record) => (total += record.bytes) > MAX_WORLD_BYTES).map((record) => record._id);
  if (old.length) await evidence(db).deleteMany({ session_id, _id: { $in: old } });
}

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
  const write = async (frame: Record<string, unknown>) => {
    const record = imageRecord(frame);
    if (!record || ++count > 16) throw new Error("Check the evidence format and size.");
    await evidence(db).insertOne({
      ...record, _id: crypto.randomUUID(), session_id: sessionId, trace_id: traceId.slice(0, 128),
      created_at: new Date(),
    });
  };
  return Object.assign(write, { trim: () => trimWorld(db, sessionId) });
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
  if (!envFlag("RENDER_EVIDENCE", "true") || body.mode !== "tap" || !isSafeId(body.session_id)) return { raw };
  try {
    const writer = await evidenceWriter(body.session_id, traceId);
    return { raw: JSON.stringify({ ...body, capture_evidence: true }), writer };
  } catch {
    // A new world has no owner until the first page is saved.
    return { raw };
  }
}

// An unfinished line is always parsed: it can be the start of a private frame.
function visibleLine(line: string, save: (frame: Record<string, unknown>) => void, complete: boolean) {
  if (!line.startsWith("data:") || (complete && !line.includes("private_evidence"))) return true;
  let frame;
  try { frame = JSON.parse(line.slice(5)); } catch { return false; }
  if (frame?.type !== "private_evidence") return true;
  save(frame);
  return false;
}

// The backend sends one JSON object per SSE data line. Never forward a partial object.
// The stream does not wait for the database.
export function filterEvidence(stream: ReadableStream<Uint8Array>, write?: Writer) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const writes: Promise<void>[] = [];
  const save = (frame: Record<string, unknown>) => {
    if (write) writes.push(write(frame).catch(() => console.warn("Could not save private render evidence.")));
  };
  let pending = "";
  return stream.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const text = decoder.decode(chunk, { stream: true });
      pending += text;
      if (!text.includes("\n")) return; // A large picture line comes in many pieces: search it once.
      const lines = pending.split("\n");
      pending = lines.pop()!;
      for (const line of lines) {
        if (visibleLine(line, save, true)) controller.enqueue(encoder.encode(line + "\n"));
      }
    },
    flush(controller) {
      pending += decoder.decode();
      if (pending && visibleLine(pending, save, false)) controller.enqueue(encoder.encode(pending));
      // ponytail: a cancelled stream is not trimmed here; the next stream of the world does it.
      if (writes.length) {
        void Promise.all(writes).then(write!.trim)
          .catch(() => console.warn("Could not limit private render evidence."));
      }
    },
  }));
}
