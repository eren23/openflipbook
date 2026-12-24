type Input = { width: number; height: number; pixels: Float32Array };
type Output = { width: number; height: number } & (
  { kind: "depth"; depth: Float32Array } | { kind: "panorama"; luma: Uint8Array }
);

async function asset(name: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const inline = document.getElementById("fb-" + name)?.textContent;
  if (inline) {
    const raw = atob(inline);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes.buffer;
  }
  const url = (name === "inference.js" ? "/fieldbook/" : "/fieldbook/runtime/") + name;
  const res = await fetch(url, { signal });
  if (!res.ok)
    throw new Error(
      "The depth model is missing on this server. Run pnpm run fieldbook:setup in apps/web, then build the app again.",
    );
  return res.arrayBuffer();
}

function inference(
  worker: Worker,
  input: Input,
  glue: ArrayBuffer,
  wasm: ArrayBuffer,
  model: ArrayBuffer,
  kind: Output["kind"],
  signal: AbortSignal,
) {
  return new Promise<Output>((resolve, reject) => {
    signal.throwIfAborted();
    signal.onabort = () => reject(signal.reason);
    worker.onerror = (error) => reject(new Error(error.message || "Cannot start the local model."));
    worker.onmessage = ({ data }) =>
      data.kind === kind ? resolve(data) : reject(new Error(data.error || "Check the local model files."));
    worker.postMessage({ ...input, glue, wasm, model, kind }, [
      input.pixels.buffer as ArrayBuffer,
      glue,
      wasm,
      model,
    ]);
  });
}

export async function runModel(kind: Output["kind"], input: Input, signal: AbortSignal) {
  signal.throwIfAborted();
  const [engine, runtime, glue, wasm, model] = await Promise.all([
    asset("inference.js", signal),
    asset("ort.wasm.min.js", signal),
    asset("ort-wasm-simd-threaded.mjs", signal),
    asset("ort-wasm-simd-threaded.wasm", signal),
    asset(kind === "depth" ? "model.onnx" : "super-resolution-10.onnx", signal),
  ]);
  signal.throwIfAborted();
  const url = URL.createObjectURL(new Blob([runtime, "\n", engine], { type: "text/javascript" }));
  let worker;
  try {
    worker = new Worker(url);
    return await inference(worker, input, glue, wasm, model, kind, signal);
  } finally {
    worker?.terminate();
    signal.onabort = null;
    URL.revokeObjectURL(url);
  }
}
