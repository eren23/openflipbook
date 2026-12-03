import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
async function secureFile(assetRoot, relPath) {
  if (typeof relPath !== 'string' || !relPath || relPath.startsWith('/') || relPath.includes('..')) {
    throw new Error(`Unsafe relative path: ${relPath}`);
  }
  const root = await realpath(assetRoot);
  const resolved = await realpath(resolve(root, relPath));
  const rel = relative(root, resolved);
  if (!rel || rel.startsWith(`..${sep}`) || rel === '..' || rel.startsWith(sep)) {
    throw new Error(`Path escapes asset root: ${relPath}`);
  }
  return resolved;
}

export const GREY = 128;
export const PANEL_HEIGHT = 560;
const GAP = 12;

/**
 * Extract a padded window around [left, top, right, bottom].
 * Pixels outside the image bounds stay flat neutral grey (128,128,128), so
 * edge-clipped features are never hidden by shifting the window inward (Research 42).
 */
export async function extractGreyPaddedWindow(imageBytes, box, { pad = 0.15 } = {}) {
  const [l, t, r, b] = box;
  const bw = r - l, bh = b - t;
  if (!(bw > 0 && bh > 0)) throw new Error('Invalid landmark bounding box');
  const x0 = Math.round(l - pad * bw);
  const y0 = Math.round(t - pad * bh);
  const x1 = Math.round(r + pad * bw);
  const y1 = Math.round(b + pad * bh);
  const outW = Math.max(1, x1 - x0);
  const outH = Math.max(1, y1 - y0);

  const meta = await sharp(imageBytes).metadata();
  const srcW = meta.width ?? 0;
  const srcH = meta.height ?? 0;
  const sx0 = Math.max(0, x0);
  const sy0 = Math.max(0, y0);
  const sx1 = Math.min(srcW, x1);
  const sy1 = Math.min(srcH, y1);

  const canvas = sharp({
    create: { width: outW, height: outH, channels: 3, background: { r: GREY, g: GREY, b: GREY } },
  });
  if (sx1 > sx0 && sy1 > sy0) {
    const patch = await sharp(imageBytes)
      .removeAlpha()
      .extract({ left: sx0, top: sy0, width: sx1 - sx0, height: sy1 - sy0 })
      .toBuffer();
    return canvas
      .composite([{ input: patch, left: sx0 - x0, top: sy0 - y0 }])
      .removeAlpha()
      .png()
      .toBuffer();
  }
  return canvas.png().toBuffer();
}

export function boxIoU(a, b) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = ix * iy;
  const union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Resize a panel to uniform height and compose side-by-side comparison sheets.
 */
async function resizePanel(pngBytes, height = PANEL_HEIGHT) {
  const meta = await sharp(pngBytes).metadata();
  const w = Math.max(1, Math.round(((meta.width ?? height) * height) / Math.max(1, meta.height ?? height)));
  const resized = await sharp(pngBytes)
    .removeAlpha()
    .resize(w, height, { fit: 'fill' })
    .png()
    .toBuffer();
  return { buffer: resized, width: w, height };
}

export async function composeComparisonSheet(panelBuffers, { height = PANEL_HEIGHT } = {}) {
  if (!panelBuffers.length) throw new Error('Comparison sheet requires at least one panel');
  const panels = [];
  for (const buf of panelBuffers) panels.push(await resizePanel(buf, height));
  const totalWidth = panels.reduce((sum, p) => sum + p.width, 0) + GAP * (panels.length - 1);
  const composites = [];
  let left = 0;
  for (const p of panels) {
    composites.push({ input: p.buffer, left, top: 0 });
    left += p.width + GAP;
  }
  return sharp({
    create: { width: totalWidth, height, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .composite(composites)
    .removeAlpha()
    .png()
    .toBuffer();
}

/**
 * Free pre-screen check (Research 40): mean absolute luma difference at 64x36 grey.
 * Passing smooth legs stay low (~3-9); abrupt jumps or camera detours spike >12-29.
 */
export async function frameMeanAbsDiff(bytesA, bytesB, { width = 64, height = 36 } = {}) {
  const [a, b] = await Promise.all([
    sharp(bytesA).greyscale().resize(width, height, { fit: 'fill' }).raw().toBuffer(),
    sharp(bytesB).greyscale().resize(width, height, { fit: 'fill' }).raw().toBuffer(),
  ]);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return a.length ? sum / a.length : 0;
}

/**
 * Generate Research 43 v2 per-landmark comparison sheets for every candidate in a manifest.
 * Panels left-to-right: SOURCE crop (if in manifest.references) | PREDECESSOR window (if pos > 1) | CANDIDATE window.
 */
export async function buildComparisonSheets({ manifest, assetRoot, labels, outputDir }) {
  await mkdir(outputDir, { recursive: true });
  const refById = new Map();
  for (const ref of manifest.references ?? []) {
    refById.set(ref.id, ref);
    if (ref.label) refById.set(ref.label, ref);
  }
  const priorByPosition = new Map();
  if (Array.isArray(manifest.route?.prior)) {
    for (const entry of manifest.route.prior) {
      if (entry?.position && entry?.image?.path) priorByPosition.set(entry.position, entry.image.path);
    }
  }
  const candByPosition = new Map();
  for (const cand of manifest.candidates ?? []) candByPosition.set(cand.position, cand);

  const report = {};
  for (const cand of manifest.candidates ?? []) {
    const posKey = `position-${cand.position}`;
    const posLabels = labels[posKey] ?? labels[String(cand.position)] ?? labels[`P${cand.position}`] ?? {};
    const candBytes = await readFile(await secureFile(assetRoot, cand.path));
    const predPath = priorByPosition.get(cand.position) ?? (cand.position > 1 ? candByPosition.get(cand.position - 1)?.path : null);
    const predBytes = predPath ? await readFile(await secureFile(assetRoot, predPath)) : null;
    const predPosKey = `position-${cand.position - 1}`;
    const predLabels = labels[predPosKey] ?? labels[String(cand.position - 1)] ?? labels[`P${cand.position - 1}`] ?? {};

    const entries = {};
    for (const [landmarkName, label] of Object.entries(posLabels)) {
      if (!label?.visible || !Array.isArray(label.box) || label.box.length !== 4) continue;
      const panels = [];
      const ref = refById.get(label.matches_crop) ?? refById.get(landmarkName);
      if (ref) {
        panels.push(await readFile(await secureFile(assetRoot, ref.path)));
      }
      const predBox = Array.isArray(label.pred_box) && label.pred_box.length === 4
        ? label.pred_box
        : Array.isArray(predLabels[landmarkName]?.box) && predLabels[landmarkName].box.length === 4
          ? predLabels[landmarkName].box
          : label.box;
      if (predBytes) {
        panels.push(await extractGreyPaddedWindow(predBytes, predBox));
      }
      panels.push(await extractGreyPaddedWindow(candBytes, label.box));
      const sheetBytes = await composeComparisonSheet(panels);
      const safeName = landmarkName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
      const fileName = `pos-${cand.position}-${safeName}.png`;
      const fullOut = resolve(outputDir, fileName);
      await writeFile(fullOut, sheetBytes);
      const relPath = relative(assetRoot, fullOut).split('\\').join('/');
      entries[landmarkName] = {
        landmark: landmarkName,
        matched_reference_id: ref?.id ?? null,
        box: label.box,
        pred_box: predBytes ? predBox : null,
        path: relPath,
        sha256: sha256(sheetBytes),
        bytes: sheetBytes.length,
      };
    }
    report[posKey] = entries;
  }
  const indexPath = resolve(outputDir, 'sheets.json');
  await writeFile(indexPath, JSON.stringify(report, null, 2) + '\n');
  return { report, indexPath };
}

async function main() {
  const args = process.argv.slice(2);
  const arg = name => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const manifestPath = arg('--manifest');
  const labelsPath = arg('--labels');
  const outDir = arg('--out');
  if (!manifestPath || !labelsPath || !outDir) {
    throw new Error('Usage: --manifest FILE --labels FILE --out DIR [--asset-root DIR]');
  }
  const manifest = JSON.parse(await readFile(resolve(manifestPath), 'utf8'));
  const labels = JSON.parse(await readFile(resolve(labelsPath), 'utf8'));
  const assetRoot = resolve(arg('--asset-root') ?? dirname(resolve(manifestPath)));
  const result = await buildComparisonSheets({ manifest, assetRoot, labels, outputDir: resolve(outDir) });
  process.stdout.write(JSON.stringify({ indexPath: result.indexPath, positions: Object.keys(result.report).length }) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 2; });
}
