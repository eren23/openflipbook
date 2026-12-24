import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const files = [
  {
    name: "super-resolution-10.onnx",
    url: "https://huggingface.co/onnxmodelzoo/super-resolution-10/resolve/395472c4b6b92f788357237983d83fd913cfe7e3/super-resolution-10.onnx",
    sha256: "85f36ff88cc504a24af5e0602148bc56a8aa09a58eca8c0da2756f3e8186035e",
  },
  {
    name: "model.onnx",
    url: "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model_quantized.onnx",
    sha256: "fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d",
  },
  {
    name: "ort.wasm.min.js",
    url: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.wasm.min.js",
    sha256: "65e09376df69107e881b5c34d2d37aed333a366b6d941073ec518168e269b87d",
  },
  {
    name: "ort-wasm-simd-threaded.wasm",
    url: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort-wasm-simd-threaded.wasm",
    sha256: "71aef04959c5c1b6de461b6538e2058e306610034a85aad2742d0c7fd4533fe4",
  },
  {
    name: "ort-wasm-simd-threaded.mjs",
    url: "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort-wasm-simd-threaded.mjs",
    sha256: "30dd851d9c00622940500f71ddd2ff8820c5cb65270816080175b958705385a8",
  },
  {
    name: "onnx-license.txt",
    url: "https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0/LICENSE",
    sha256: "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c",
  },
  {
    name: "model-license.txt",
    url: "https://www.apache.org/licenses/LICENSE-2.0.txt",
    sha256: "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
  },
];
const root = new URL("../public/fieldbook/runtime/", import.meta.url);

function check(file, bytes) {
  if (createHash("sha256").update(bytes).digest("hex") !== file.sha256)
    throw new Error("Check the model file " + file.name + ". The content changed.");
}

export async function depthAssets(install = false) {
  const packed = {};
  if (install) await mkdir(root, { recursive: true });
  for (const file of files) {
    const path = new URL(file.name, root);
    let bytes;
    try {
      bytes = await readFile(path);
    } catch (error) {
      if (!install || error.code !== "ENOENT") throw error;
      const res = await fetch(file.url);
      if (!res.ok) throw new Error("Cannot download " + file.name);
      bytes = Buffer.from(await res.arrayBuffer());
      check(file, bytes);
      await writeFile(path, bytes, { flag: "wx" });
    }
    check(file, bytes);
    packed[file.name] = bytes.toString("base64");
  }
  return packed;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await depthAssets(true);
  console.log("The local depth and super-resolution models and runtime passed the file checks.");
}
