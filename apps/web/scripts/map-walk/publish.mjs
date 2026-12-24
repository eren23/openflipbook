import assert from "node:assert/strict";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import sharp from "sharp";
import { sha256 } from "../image-led-preview-gate.mjs";

export async function publish(folder, name, data) {
  assert(/^[a-z0-9-]+\.(?:png|html|mp4)$/.test(name), "Choose a local file name.");
  const path = resolve(folder, name);
  await mkdir(folder, { recursive: true });
  if (name.endsWith(".html")) {
    await writeFile(path + ".new", data, { flag: "wx" });
    await rename(path + ".new", path);
  } else {
    try {
      await writeFile(path, data, { flag: "wx" });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  assert.equal(sha256(data), sha256(await readFile(path)), "Check the copy against the original.");
}

export async function originalMap(file) {
  const size = await stat(file);
  assert(size.isFile() && size.size <= 32 * 1024 * 1024, "Choose a map under 32 MiB.");
  const data = await readFile(file);
  const { width, height, format, orientation } = await sharp(data).metadata();
  assert(["png", "jpeg", "webp"].includes(format), "Choose a PNG, JPEG or WebP map.");
  assert(Math.min(width, height) >= 32 && Math.max(width, height) <= 4096, "Use 32 to 4096 pixels per side.");
  const image = "data:image/" + format + ";base64," + data.toString("base64");
  const source = { name: basename(file), width, height, image, sha256: sha256(data) };
  if (orientation >= 5) [source.width, source.height] = [height, width];
  return { title: "Camera planner", source, points: [], landmarks: [], frames: [] };
}
