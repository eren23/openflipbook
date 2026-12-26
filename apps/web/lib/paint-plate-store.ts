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
  _id: string;
  session_id: string;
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

function isValidDimension(n: unknown): n is number {
  return typeof n === "number" && n >= 32 && n <= 2048;
}

function isValidPlateCamera(cam: unknown): boolean {
  if (!cam || typeof cam !== "object") return false;
  const c = cam as Record<string, unknown>;
  return (
    Array.isArray(c.at) &&
    c.at.length === 3 &&
    Array.isArray(c.matrix) &&
    c.matrix.length === 16 &&
    typeof c.focal === "number" &&
    c.focal > 0
  );
}

export function isValidPaintPlateInput(
  value: unknown,
): value is Omit<WorldPaintPlate, "id" | "session_id" | "created_at"> {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const hasLabel = typeof v.label === "string" && v.label.trim().length > 0;
  const hasMedia =
    typeof v.image_data_url === "string" &&
    v.image_data_url.startsWith("data:image/") &&
    typeof v.depth_b64 === "string";
  return hasLabel && hasMedia && isValidDimension(v.width) && isValidDimension(v.height) && isValidPlateCamera(v.camera);
}

/**
 * Per-pixel painter strength mask matching city/painter/painter.py:
 *   0.0 -> keep crisp existing painted wall untouched
 *   0.6 -> refine coarse paint when the camera moved much closer
 *   1.0 -> paint unseen geometry or sky
 */
export function computePaintStrengthMask(
  floatBuffer: Float32Array,
  pixelCount: number,
): Float32Array {
  const mask = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const base = i * 4;
    const bestDensity = floatBuffer[base + 1] ?? 0;
    const ownDensity = floatBuffer[base + 2] ?? 0;
    const solid = floatBuffer[base + 3] ?? 0;
    if (solid < 0.5 || bestDensity <= 0) {
      mask[i] = 1.0;
    } else if (bestDensity >= ownDensity * 0.72) {
      mask[i] = 0.0;
    } else {
      mask[i] = 0.6;
    }
  }
  return mask;
}

export async function listPaintPlates(sessionId: string): Promise<WorldPaintPlate[]> {
  const col = await platesCol();
  const docs = await col
    .find({ session_id: sessionId })
    .sort({ created_at: -1 })
    .limit(MAX_PLATES_PER_WORLD)
    .toArray();
  return docs.map((d) => ({
    id: d._id,
    session_id: d.session_id,
    label: d.label,
    camera: d.camera,
    width: d.width,
    height: d.height,
    image_data_url: d.image_data_url,
    depth_b64: d.depth_b64,
    source: d.source,
    created_at: d.created_at.toISOString(),
  }));
}

export async function savePaintPlate(
  sessionId: string,
  input: Omit<WorldPaintPlate, "id" | "session_id" | "created_at">,
): Promise<WorldPaintPlate> {
  const col = await platesCol();
  const id = `plate_${crypto.randomUUID()}`;
  const created = new Date();
  const doc: PaintPlateDoc = {
    _id: id,
    session_id: sessionId,
    label: input.label.trim().slice(0, 120),
    camera: input.camera,
    width: input.width,
    height: input.height,
    image_data_url: input.image_data_url,
    depth_b64: input.depth_b64,
    source: input.source,
    created_at: created,
  };
  await col.insertOne(doc);
  return {
    id,
    session_id: sessionId,
    label: doc.label,
    camera: doc.camera,
    width: doc.width,
    height: doc.height,
    image_data_url: doc.image_data_url,
    depth_b64: doc.depth_b64,
    source: doc.source,
    created_at: created.toISOString(),
  };
}

export async function deletePaintPlate(sessionId: string, plateId: string): Promise<boolean> {
  const col = await platesCol();
  const res = await col.deleteOne({ _id: plateId, session_id: sessionId });
  return res.deletedCount === 1;
}
