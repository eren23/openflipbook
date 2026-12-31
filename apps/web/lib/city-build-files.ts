import { createHash } from "node:crypto";
import { cityBackend } from "./city-build-backend";
import type { CityFile } from "./city-build-types";
import { getStoredBytes, uploadJpeg } from "./r2";

export const CITY_TYPES: Record<string, string> = { json: "application/json", bin: "application/octet-stream", jpg: "image/jpeg", png: "image/png", glb: "model/gltf-binary", mp4: "video/mp4" };
export const cityFileKey = (sessionId: string, cityId: string, name: string) => `${sessionId}/city/${cityId}/${name}`;
export const cityFileType = (name: string) => CITY_TYPES[name.split(".").at(-1)!]!;

/** The builder sent bytes that are not the bytes that it listed. */
export class DamagedFile extends Error {}

const matches = (bytes: Buffer, file: CityFile) => bytes.length === file.bytes && createHash("sha256").update(bytes).digest("hex") === file.sha256;

/** One file of the builder, with all its bytes. */
export async function fetchCityFile(cityId: string, file: CityFile) {
  const response = await cityBackend(`builds/${cityId}/files/${file.name}`, {}, 60_000);
  if (!response.ok) throw new Error("File not available");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!matches(bytes, file)) throw new DamagedFile(file.name);
  return bytes;
}

export const saveCityFile = (sessionId: string, cityId: string, name: string, bytes: Buffer) => uploadJpeg(cityFileKey(sessionId, cityId, name), bytes, cityFileType(name));

// A file that is already stored stays. Thus a copy that stopped goes on.
// Two readers can copy at the same time. Both write the same bytes.
async function copyFile(sessionId: string, cityId: string, file: CityFile) {
  const stored = await getStoredBytes(cityFileKey(sessionId, cityId, file.name));
  if (stored && matches(stored.bytes, file)) return;
  await saveCityFile(sessionId, cityId, file.name, await fetchCityFile(cityId, file));
}

export async function copyCityFiles(sessionId: string, cityId: string, files: CityFile[]) {
  for (const file of files) await copyFile(sessionId, cityId, file);
}
