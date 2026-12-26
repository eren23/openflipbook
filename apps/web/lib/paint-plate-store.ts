import { createHash } from "node:crypto";
import type { Collection, Document } from "mongodb";
import { getDb } from "./db";

export interface PaintPlateCamera {
  at: [number, number, number];
  yaw: number;
  pitch: number;
  fov: number;
  focal: number;
  /** 16-element column-major projection*view matrix (THREE.Matrix4.toArray()). */
  matrix: number[];
}

export interface WorldPaintPlate {
  id: string;
  session_id: string;
  revision: string;
  label: string;
  camera: PaintPlateCamera;
  width: number;
  height: number;
  image_data_url: string;
  /** Base64-encoded Uint16Array of IEEE-754 half-float (1 / distance) per pixel. */
  depth_b64: string;
  source: "painted" | "city_map" | "local_mlx";
  created_at: string;
}

interface PaintPlateDoc extends Document {
  claim?: string;
  _id: string;
  session_id: string;
  revision: string;
  label: string;
  camera: PaintPlateCamera;
  width: number;
  height: number;
  image_data_url: string;
  depth_b64: string;
  source: "painted" | "city_map" | "local_mlx";
  created_at: Date;
}

const COLLECTION = "world_paint_plates";
const MAX_PLATES_PER_WORLD = 24;

export function paintPlateStoreConfigured(): boolean {
  return Boolean(process.env.MONGODB_URI && process.env.MONGODB_DB);
}

async function platesCol(): Promise<Collection<PaintPlateDoc>> {
  return (await getDb()).collection<PaintPlateDoc>(COLLECTION);
}

function vector(input: unknown, length: number) {
  return Array.isArray(input) && input.length === length && input.every(Number.isFinite);
}

function isValidPlateCamera(cam: unknown): boolean {
  if (!cam || typeof cam !== "object") return false;
  const c = cam as Record<string, unknown>;
  return vector(c.at, 3) && vector(c.matrix, 16) &&
    [c.yaw, c.pitch, c.fov, c.focal].every(Number.isFinite) && Number(c.focal) > 0;
}

function validMedia(v: Record<string, unknown>) {
  return typeof v.image_data_url === "string" && v.image_data_url.length <= 4_000_000 &&
    validPng(v.image_data_url) && typeof v.depth_b64 === "string" &&
    v.depth_b64.length === 1548288 && Buffer.from(v.depth_b64, "base64").length === 1008 * 576 * 2;
}

function validPng(url: string) {
  if (!url.startsWith("data:image/png;base64,")) return false;
  const bytes = Buffer.from(url.slice(22), "base64");
  return bytes.length >= 45 && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
    && bytes.readUInt32BE(16) === 1008 && bytes.readUInt32BE(20) === 576
    && bytes.subarray(-8).toString("hex") === "49454e44ae426082";
}

export function isValidPaintPlateInput(
  value: unknown,
): value is Omit<WorldPaintPlate, "id" | "session_id" | "created_at"> {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.label === "string" && v.label.trim().length > 0 &&
    v.width === 1008 && v.height === 576 && v.source === "local_mlx" &&
    typeof v.revision === "string" && validMedia(v) && isValidPlateCamera(v.camera);
}

export { computePaintStrengthMask } from "./walkable-city/paint-mask";

export async function listPaintPlates(sessionId: string, revision?: string): Promise<WorldPaintPlate[]> {
  const col = await platesCol();
  const docs = await col
    .find({ session_id: sessionId, ...(revision ? { revision } : {}) })
    .sort({ created_at: -1 })
    .limit(MAX_PLATES_PER_WORLD)
    .toArray();
  return docs.map((d) => ({
    id: d._id,
    session_id: d.session_id,
    label: d.label,
    revision: d.revision,
    camera: d.camera,
    width: d.width,
    height: d.height,
    image_data_url: d.image_data_url,
    depth_b64: d.depth_b64,
    source: d.source,
    created_at: d.created_at.toISOString(),
  }));
}

export class PlateLimitError extends Error {
  constructor() {
    super("This world already has 24 paint plates. Delete a plate before you add another.");
  }
}

function freeClaim(sessionId: string, revision: string, docs: PaintPlateDoc[]) {
  if (docs.length >= MAX_PLATES_PER_WORLD) throw new PlateLimitError();
  const claims = new Set(docs.map(doc => doc.claim));
  const prefix = sessionId + ":" + revision + ":";
  let slot = 0;
  while (claims.has(prefix + slot)) slot++;
  return prefix + slot;
}

// MongoDB enforces a unique slot per revision and a unique ID per plate.
// A concurrent insert can take the same slot. Read the slot list again on that conflict.
async function reservePlate(col: Collection<PaintPlateDoc>, doc: PaintPlateDoc): Promise<Date> {
  const { session_id, revision } = doc;
  for (let retry = 0; retry <= MAX_PLATES_PER_WORLD; retry++) {
    const docs = await col.find({ session_id, revision }, {
      projection: { _id: 1, claim: 1, created_at: 1 },
    }).toArray();
    const existing = docs.find(d => d._id === doc._id);
    if (existing) return existing.created_at;
    const claim = freeClaim(session_id, revision, docs);
    try {
      await col.insertOne({ ...doc, claim });
      return doc.created_at;
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
    }
  }
  throw new PlateLimitError();
}

export async function savePaintPlate(
  sessionId: string,
  input: Omit<WorldPaintPlate, "id" | "session_id" | "created_at">,
): Promise<WorldPaintPlate> {
  const col = await platesCol();
  const id = "plate_" + createHash("sha256").update(JSON.stringify([sessionId, input])).digest("hex");
  const created = new Date();
  const doc: PaintPlateDoc = {
    _id: id,
    session_id: sessionId,
    revision: input.revision,
    label: input.label.trim().slice(0, 120),
    camera: input.camera,
    width: input.width,
    height: input.height,
    image_data_url: input.image_data_url,
    depth_b64: input.depth_b64,
    source: input.source,
    created_at: created,
  };
  const storedAt = await reservePlate(col, doc);
  return {
    id,
    session_id: sessionId,
    revision: doc.revision,
    label: doc.label,
    camera: doc.camera,
    width: doc.width,
    height: doc.height,
    image_data_url: doc.image_data_url,
    depth_b64: doc.depth_b64,
    source: doc.source,
    created_at: storedAt.toISOString(),
  };
}

export async function deletePaintPlate(sessionId: string, plateId: string): Promise<boolean> {
  const col = await platesCol();
  const res = await col.deleteOne({ _id: plateId, session_id: sessionId });
  return res.deletedCount === 1;
}
