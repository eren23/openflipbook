/* global self, URL, Blob */
/* Run one local model in each worker. The caller stops the worker after the image. */
const tile = 224;
const margin = 8;
const stride = tile - 2 * margin;
const scale = 3;

async function predict(run, data, shape) {
  const input = new self.ort.Tensor("float32", data, shape);
  const output = await run.run({ [run.inputNames[0]]: input });
  return output[run.outputNames[0]];
}

async function depthMap(run, { pixels, width, height }) {
  const result = await predict(run, pixels, [1, 3, height, width]);
  const [rows, cols] = result.dims.slice(-2);
  return { kind: "depth", width: cols, height: rows, depth: Float32Array.from(result.data) };
}

// Include neighboring pixels in each tile. Wrap at the meridian and clamp at the poles.
function sampleTile({ pixels, width, height }, left, top) {
  const patch = new Float32Array(tile * tile);
  for (let y = 0; y < tile; y++) {
    const row = Math.max(0, Math.min(height - 1, top + y - margin)) * width;
    for (let x = 0; x < tile; x++) {
      patch[y * tile + x] = pixels[row + ((width + left + x - margin) % width)];
    }
  }
  return patch;
}

function copyInterior(target, values, left, top) {
  const width = Math.min(stride * scale, target.width - left);
  const rows = Math.min(stride * scale, target.height - top);
  for (let y = 0; y < rows; y++) {
    const offset = (y + margin * scale) * tile * scale + margin * scale;
    const dest = (top + y) * target.width + left;
    for (let x = 0; x < width; x++) {
      target.luma[dest + x] = Math.round(Math.max(0, Math.min(1, values[offset + x])) * 255);
    }
  }
}

async function panorama(run, data) {
  const width = scale * data.width,
    height = scale * data.height;
  const target = { kind: "panorama", width, height, luma: new Uint8Array(width * height) };
  for (let y = 0; y < data.height; y += stride) {
    for (let x = 0; x < data.width; x += stride) {
      const result = await predict(run, sampleTile(data, x, y), [1, 1, tile, tile]);
      if (result.data.length !== (tile * scale) ** 2) throw new Error("Check the panorama model output.");
      copyInterior(target, result.data, x * scale, y * scale);
    }
  }
  return target;
}

self.onmessage = async ({ data }) => {
  try {
    const runtime = self.ort;
    const moduleUrl = URL.createObjectURL(new Blob([data.glue], { type: "text/javascript" }));
    runtime.env.wasm.numThreads = 1;
    const wasm = URL.createObjectURL(new Blob([data.wasm], { type: "application/wasm" }));
    runtime.env.wasm.wasmPaths = { mjs: moduleUrl, wasm };
    const run = await runtime.InferenceSession.create(data.model, { executionProviders: ["wasm"] });
    const output = await (data.kind === "panorama" ? panorama(run, data) : depthMap(run, data));
    await run.release();
    self.postMessage(output, [(output.luma || output.depth).buffer]);
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
