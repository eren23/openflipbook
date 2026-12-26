// Builds the page that walks through a city.
//   node city-engine/build.mjs                              public/city-engine/, which loads a city by its address
//   node city-engine/build.mjs <folder of a city> <page>    one HTML file with everything inside. It works without a network
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const HERE = fileURLToPath(new URL("./", import.meta.url));
const TYPES = { json: "application/json", jpg: "image/jpeg", png: "image/png", glb: "model/gltf-binary", bin: "application/octet-stream" };

const { outputFiles } = await build({
  entryPoints: [HERE + "city.js"],
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  charset: "utf8",
  legalComments: "none",
  write: false,
});
const code = outputFiles[0].text,
  page = readFileSync(HERE + "index.html", "utf8"),
  [city, out] = process.argv.slice(2);

if (city) {
  const packed = (folder, prefix = "") =>
    readdirSync(folder)
      .filter((f) => TYPES[f.split(".").at(-1)])
      .map((f) => [prefix + f, `data:${TYPES[f.split(".").at(-1)]};base64,${readFileSync(`${folder}/${f}`, "base64")}`]);
  const files = Object.fromEntries([...packed(HERE + "tex", "tex/"), ...packed(city)]),
    note = JSON.stringify(process.env.NOTE ?? "");
  writeFileSync(
    out,
    page.replace(
      '<script type="module" src="city.js"></script>',
      () =>
        `<script>window.NOTE = ${note}; window.FILES = ${JSON.stringify(files)};</script>\n<script type="module">${code.replaceAll("</script", "<\\/script")}</script>`,
    ),
  );
} else {
  const to = fileURLToPath(new URL("../public/city-engine/", import.meta.url));
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  cpSync(HERE + "tex", to + "tex", { recursive: true });
  writeFileSync(to + "index.html", page);
  writeFileSync(to + "city.js", code);
}
