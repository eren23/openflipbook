import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { publish, originalMap } from "./publish.mjs";
import { sha256 } from "../image-led-preview-gate.mjs";
import { mapOnly, readBook } from "./evidence.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const [dir, out, mode, ...options] = process.argv.slice(2);
assert(dir && out && mode, "Choose the evidence folder, export folder and review name or --plan.");
const draft = mode === "--plan" || mode === "--map";
const paths = options.at(-1) === "--sator";
if (paths) options.pop();
const follow = options.indexOf("--then");
const sequel = follow < 0 ? [] : options.splice(follow);

async function openStreets(root) {
  assert(paths && !sequel.length && options.length === 7);
  const [, square, id, origin, name, other, take] = options.splice(0);
  const { readStreet } = await import("./chapter.mjs");
  const { withGarden } = await import("./sator.mjs");
  const start = [resolve(square), id, resolve(origin), name];
  const right = await readStreet(root, mode, ...start);
  const left = await readStreet(resolve(other), take, ...start);
  return withGarden(right, left);
}

async function openBook(root) {
  if (draft) {
    assert(!paths && !sequel.length && !options.length, "Open one source map or one plan.");
    return mode === "--map" ? originalMap(root) : mapOnly(root);
  }
  assert.match(mode, /^[a-z][a-z0-9-]{0,40}$/);
  if (options[0] === "--street") return openStreets(root);
  if (options[0] === "--retake") {
    assert.equal(options.length, 4);
    const [, origin, name, prefix] = options;
    const { readRetake } = await import("./insert.mjs");
    return readRetake(root, mode, resolve(origin), name, prefix);
  }
  if (options[0] === "--insert" || options[0] === "--midpoint") {
    assert.equal(options.length, 3, "Specify the original folder and review name.");
    const [option, origin, name] = options.splice(0);
    const { readInsertedBook, readMidpoint } = await import("./insert.mjs");
    const read = option === "--midpoint" ? readMidpoint : readInsertedBook;
    return read(root, mode, resolve(origin), name);
  }
  assert.equal(options.length, 0, "Choose a still walk. This exporter excludes generated video.");
  return readBook(root, mode + ".reviewed.json");
}
let book = await openBook(resolve(dir));
if (sequel.length) {
  assert([5, 7, 10].includes(sequel.length));
  assert.equal(options.length, 0);
  const [, next, id, origin, name, street, view] = sequel;
  const { joinChapter, readChapter, readStreet } = await import("./chapter.mjs");
  const chapter = street
    ? await readStreet(resolve(street), view, resolve(next), id, resolve(origin), name)
    : await readChapter(resolve(next), id, resolve(origin), name);
  book = joinChapter(book, chapter);
  if (sequel.length === 10) {
    const [, folder, take] = sequel.slice(7);
    assert(paths && sequel[7] === "--garden");
    const { withGarden } = await import("./sator.mjs");
    const garden = await readStreet(resolve(folder), take, resolve(next), id, resolve(origin), name);
    book = withGarden(book, garden);
  }
}
if (paths) {
  assert(!draft);
  const { satorPaths } = await import("./sator.mjs");
  book.paths = satorPaths(book);
}
const { outputFiles } = await build({
  entryPoints: [resolve(here, "entry.tsx")],
  bundle: true,
  jsx: "automatic",
  write: false,
  outdir: "test-results/map-walk",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
const js = outputFiles.find((f) => f.path.endsWith(".js")).text;
const css = outputFiles.find((f) => f.path.endsWith(".css")).text;
const payload = JSON.stringify(book).replaceAll("<", "\\u003c");
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:;">
<title>OpenFlipbook · Street cameras</title><style>${css}</style></head>
<body class="mw-root"><div id="root"></div><script type="application/json" id="book">${payload}</script>
<script>${js.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
const filename = draft ? "planner.html" : "index.html";
await publish(resolve(out), filename, html);
if (!draft)
  await publish(
    resolve(out),
    "share.html",
    html.replace('<body class="mw-root">', '<body class="mw-root" data-share="true">'),
  );
const extra = book.otherExit ? 1 : 0;
console.log(
  filename,
  sha256(html),
  book.frames.length + extra,
  "street views",
  book.points.length,
  "positions per walk",
);
