import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { depthAssets } from "./fieldbook-depth.mjs";

const dir = new URL("../../../docs/research/assets/fieldbook-2026-12-15/", import.meta.url);
const dist = new URL("index.html", dir);
const { outputFiles } = await build({
  absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
  entryPoints: ["scripts/fieldbook-client.tsx"],
  bundle: true,
  jsx: "automatic",
  minify: true,
  write: false,
  outdir: "test-results",
  define: { "process.env.NODE_ENV": '"production"' },
});
const js = outputFiles.find((f) => f.path.endsWith(".js")).text;
const css = outputFiles.find((f) => f.path.endsWith(".css")).text;
const b64 = async (name) =>
  (await readFile(new URL("../public/fieldbook/" + name, import.meta.url))).toString("base64");
const assets = await depthAssets();
assets["inference.js"] = await b64("inference.js");
assets.city = await b64("tidal-city.webp");
assets.bellwater = await b64("bellwater.webp");
assets.market = await b64("market.webp");
assets.tower = await b64("tower.webp");
assets.quayside = await b64("quayside.webp");
assets.workshop = await b64("workshop.webp");
assets.map = await b64("../demos/ankh-morpork/map.png");
const tags = Object.entries(assets)
  .map(([id, bits]) => '<script id="fb-' + id + '" type="application/octet-stream">' + bits + "</script>")
  .join("");
const doc =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src blob: data:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:\">" +
  "<title>OpenFlipbook · Create</title><style>body{margin:0}" +
  css +
  '</style></head><body><div id="root"></div>' +
  tags +
  "<script>" +
  js.replace(/<\/script/gi, "<\\/script") +
  "</script></body></html>";
await mkdir(dir, { recursive: true });
await writeFile(dist, doc);
for (const view of [
  "bellwater",
  "market",
  "tower",
  "street",
  "workshop",
  "auto-map",
  "map",
  "camera",
  "lesson",
  "sketch",
]) {
  const href = "./index.html#" + view;
  const link =
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>OpenFlipbook</title><meta http-equiv="refresh" content="0;url=' +
    href +
    '"><a href="' +
    href +
    '">Open example</a></html>';
  await writeFile(new URL(view + ".html", dir), link);
}
console.log("Offline workspace", fileURLToPath(dist), Math.ceil(Buffer.byteLength(doc) / 1024 / 1024), "MiB");
