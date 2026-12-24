import * as T from "three";
import { canvas } from "../images";
import { runModel } from "../local-model";
import { decode } from "./relief";

export type Detail =
  | { kind: "working" | "unavailable" | "native"; width: number }
  | { kind: "ready"; width: number; enabled: boolean; toggle: () => void };

export function canEnhance(width: number, height: number, maxTexture: number) {
  return (
    width >= 16 && height >= 16 && width * height <= 2_400_000 && 3 * Math.max(width, height) <= maxTexture
  );
}

export function pixelRatio(width: number, height: number, device: number) {
  const max = Math.sqrt(6_000_000 / Math.max(1, width * height));
  return Math.min(device, 2.5, max);
}

function luminance(image: HTMLImageElement) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const ctx = canvas(width, height);
  ctx.drawImage(image, 0, 0);
  const bytes = ctx.getImageData(0, 0, width, height).data;
  const pixels = new Float32Array(width * height);
  for (let i = 0; i < pixels.length; i++) {
    const k = i * 4;
    pixels[i] = (0.299 * bytes[k]! + 0.587 * bytes[k + 1]! + 0.114 * bytes[k + 2]!) / 255;
  }
  return { width, height, pixels };
}

function material(source: T.Texture) {
  return new T.ShaderMaterial({
    uniforms: { base: { value: source }, luma: { value: source }, enhanced: { value: false } },
    side: T.BackSide,
    vertexShader: `
      varying vec2 coord;
      void main() {
        coord = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    // Use the source colors. The model predicts luminance in the same display color space.
    fragmentShader: `
      uniform sampler2D base;
      uniform sampler2D luma;
      uniform bool enhanced;
      varying vec2 coord;
      void main() {
        vec4 color = texture2D(base, coord);
        if (enhanced) {
          float y = texture2D(luma, vec2(coord.x, 1. - coord.y)).r;
          float source = dot(color.rgb, vec3(0.299, 0.587, 0.114));
          float edge = smoothstep(0.006, 0.042, fwidth(source));
          color.rgb += mix(0.40, 1.0, edge) * (y - source);
        }
        gl_FragColor = color;
      }
    `,
  });
}

function installDetail(shader: T.ShaderMaterial, luma: Uint8Array, width: number, height: number) {
  const texture = new T.DataTexture(luma, width, height, T.RedFormat);
  texture.wrapS = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  shader.uniforms.luma!.value = texture;
  shader.addEventListener("dispose", () => texture.dispose());
}

export type PanoramaOptions = {
  maxTexture: number;
  repaint: () => void;
  report: (detail: Detail) => void;
  signal: AbortSignal;
};

type Layer = { width: number; height: number; luma: Uint8Array };
// Keep at most two recent layers, so a change of location does not restart inference.
const recent = new Map<string, Layer>();
async function layer(image: HTMLImageElement, signal: AbortSignal) {
  const cached = recent.get(image.src);
  if (cached) return cached;
  const output = await runModel("panorama", luminance(image), signal);
  signal.throwIfAborted();
  if (output.kind !== "panorama") throw new Error("Cannot read the panorama detail.");
  if (recent.size === 2) recent.delete(recent.keys().next().value!);
  recent.set(image.src, output);
  return output;
}

async function enhance(
  image: HTMLImageElement,
  shader: T.ShaderMaterial,
  { signal, report, repaint }: PanoramaOptions,
) {
  const result = await layer(image, signal);
  signal.throwIfAborted();
  installDetail(shader, result.luma, result.width, result.height);
  function show(enabled: boolean) {
    if (signal.aborted) return;
    shader.uniforms.enhanced!.value = enabled;
    repaint();
    report({
      kind: "ready",
      width: enabled ? result.width : image.naturalWidth,
      enabled,
      toggle: () => show(!enabled),
    });
  }
  show(true);
}

export async function makePanorama(scene: T.Scene, src: string, options: PanoramaOptions) {
  const image = await decode(src);
  const { signal, report, maxTexture } = options;
  signal.throwIfAborted();
  const texture = new T.Texture(image);
  texture.wrapS = T.RepeatWrapping;
  texture.needsUpdate = true;
  const shader = material(texture);
  shader.addEventListener("dispose", () => texture.dispose());
  const dome = new T.Mesh(new T.SphereGeometry(80, 128, 80), shader);
  dome.scale.set(-1, 1, 1);
  dome.rotation.y = -Math.PI / 2;
  scene.add(dome);

  const width = image.naturalWidth;
  if (!canEnhance(width, image.naturalHeight, maxTexture))
    return report({ kind: "native", width: Math.min(width, maxTexture) });
  report({ kind: "working", width });
  // Paint the original before the browser loads the local model.
  requestAnimationFrame(() => {
    if (signal.aborted) return;
    void enhance(image, shader, options).catch(() => {
      if (!signal.aborted) report({ kind: "unavailable", width });
    });
  });
}
