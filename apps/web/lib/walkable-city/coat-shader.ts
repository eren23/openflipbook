import * as THREE from "three";

/** Maximum nearest paint plates evaluated per fragment (matches city/paint.js). */
export const PAINT_PLATE_LIMIT = 12;

/**
 * Projective lasting-paint fragment chunk ported from city/glsl.mjs (`COAT`).
 * Each painted wall or ground point looks up its color in up to 12 nearby plates.
 * The plate with the highest pixels-per-metre surface density wins cleanly.
 */
export const COAT_GLSL_CHUNK = /* glsl */ `
#define USE 12
uniform float uMode;
uniform float uPainted;
uniform vec2 uFocal;
uniform highp sampler2DArray uPaints;
uniform highp sampler2DArray uDists;
uniform mat4 uPlateM[USE];
uniform vec4 uPlateP[USE];

vec4 coatSurface(vec3 p, vec3 n, out float thick) {
  vec3 sum = vec3(0.0);
  vec3 e = cameraPosition - p;
  float allW = 0.0;
  float most = 0.0;
  float own = uFocal.y * gl_FragCoord.w * max(abs(dot(n, e)) / max(length(e), 0.001), 0.05);
  thick = 0.0;
  for (int i = 0; i < USE; i++) {
    vec4 k = uPlateP[i];
    if (k.w < 0.0) break;
    vec4 q = uPlateM[i] * vec4(p, 1.0);
    if (q.w < 0.15) continue;
    vec2 s = q.xy / q.w;
    float rim = max(abs(s.x), abs(s.y));
    if (rim > 0.998) continue;
    vec3 v = k.xyz - p;
    vec3 at = vec3(s.x * 0.5 + 0.5, 0.5 - s.y * 0.5, k.w);
    float face = dot(n, v) / max(length(v), 0.001);
    if (face < 0.03) continue;
    float dSample = textureLod(uDists, at, 0.0).r;
    float gap = abs(dSample * q.w - 1.0) * q.w;
    float slack = 0.14 + 0.012 * q.w;
    float fits = 1.0 - smoothstep(slack * 0.55, slack, gap);
    if (fits < 0.01) continue;
    float dens = uFocal.x / q.w * face;
    vec4 c = textureLod(uPaints, at, max(0.0, log2(max(dens / max(own, 0.001), 1.0))));
    float here = fits * c.a * (1.0 - smoothstep(0.93, 0.998, rim));
    float w = here * pow(max(dens * 0.01, 0.001), 4.0);
    sum += c.rgb * w;
    allW += w;
    most = max(most, here);
    if (here > 0.5) thick = max(thick, dens);
  }
  return vec4(allW > 0.0 ? sum / allW : vec3(0.0), most);
}
`;

export const CITY_SOLID_VERTEX = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
varying vec3 vColor;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNorm = normalize(mat3(modelMatrix) * normal);
  vColor = color;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const CITY_SOLID_FRAGMENT = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uRain;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
varying vec3 vColor;
${COAT_GLSL_CHUNK}

void main() {
  vec3 n = normalize(vWorldNorm);
  float thick = 0.0;
  vec4 skin = (uPainted > 0.5 || uMode > 0.5) ? coatSurface(vWorldPos, n, thick) : vec4(0.0);
  if (uMode > 0.5) {
    float own = uFocal.y * gl_FragCoord.w * max(dot(n, normalize(cameraPosition - vWorldPos)), 0.0);
    gl_FragColor = vec4(gl_FragCoord.w, thick, own, 1.0);
    return;
  }
  if (skin.a > 0.995) {
    gl_FragColor = vec4(skin.rgb, 1.0);
    return;
  }
  float ndl = max(dot(n, normalize(uSunDir)), 0.0);
  float hemi = n.y * 0.5 + 0.5;
  vec2 stone = abs(n.y) > 0.8 ? vWorldPos.xz * vec2(1.45, 2.9)
    : vec2(abs(n.z) > 0.5 ? vWorldPos.x : vWorldPos.z, vWorldPos.y) * vec2(0.85, 1.85);
  stone.x += mod(floor(stone.y), 2.) * 0.5;
  float grain = fract(sin(dot(floor(stone), vec2(19.2, 61.7))) * 1831.73);
  vec2 seams = min(fract(stone), 1.0 - fract(stone));
  float mortar = smoothstep(0.014, 0.054, min(seams.x, seams.y));
  float relief = mix(0.94, (0.78 + 0.19 * mortar) * (0.84 + grain * 0.26), 1. - smoothstep(35., 100., length(cameraPosition-vWorldPos)));
  vec3 base = vColor * relief * (1.0 - 0.18 * uRain);
  vec3 lit = base * (mix(uAmbColor * 0.55, uAmbColor, hemi) + uSunColor * ndl);
  float dist = length(vWorldPos - cameraPosition);
  float fog = 1.0 - exp(-uFogDensity * dist);
  vec3 col = mix(lit, uFogColor, clamp(fog, 0.0, 0.85));
  vec3 displayColor = pow(max(col, vec3(0.)), vec3(0.48));
  gl_FragColor = vec4(mix(displayColor, skin.rgb, skin.a), 1.0);
}
`;

export interface PaintUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uMode: THREE.IUniform<number>;
  uPainted: THREE.IUniform<number>;
  uFocal: THREE.IUniform<THREE.Vector2>;
  uPaints: THREE.IUniform<THREE.DataArrayTexture>;
  uDists: THREE.IUniform<THREE.DataArrayTexture>;
  uPlateM: THREE.IUniform<THREE.Matrix4[]>;
  uPlateP: THREE.IUniform<THREE.Vector4[]>;
}

function makeBlankArrayTexture(halfFloat: boolean): THREE.DataArrayTexture {
  const data = halfFloat ? new Uint16Array(1) : new Uint8Array(4);
  const tex = new THREE.DataArrayTexture(data, 1, 1, 1);
  tex.format = halfFloat ? THREE.RedFormat : THREE.RGBAFormat;
  tex.type = halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
  tex.needsUpdate = true;
  return tex;
}

export function createPaintUniforms(): PaintUniforms {
  return {
    uMode: { value: 0 },
    uPainted: { value: 1 },
    uFocal: { value: new THREE.Vector2(400, 400) },
    uPaints: { value: makeBlankArrayTexture(false) },
    uDists: { value: makeBlankArrayTexture(true) },
    uPlateM: { value: Array.from({ length: PAINT_PLATE_LIMIT }, () => new THREE.Matrix4()) },
    uPlateP: { value: Array.from({ length: PAINT_PLATE_LIMIT }, () => new THREE.Vector4(0, 0, 0, -1)) },
  };
}

export function encodeHalfDepth(floatData: Float32Array): Uint16Array {
  const count = Math.floor(floatData.length / 4);
  const out = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = THREE.DataUtils.toHalfFloat(floatData[i * 4] ?? 0);
  }
  return out;
}

export function uint16ToBase64(arr: Uint16Array): string {
  const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUint16(b64: string): Uint16Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Uint16Array(bytes.buffer);
}

export interface GPUPlateInput {
  id: string;
  at: [number, number, number];
  focal: number;
  matrix: number[];
  width: number;
  height: number;
  rgba: Uint8Array;
  halfDepth: Uint16Array;
}

interface StoredGPUPlate {
  id: string;
  at: [number, number, number];
  matrix: THREE.Matrix4;
  layer: number;
}

export interface PaintPlateSystem {
  readonly count: number;
  addPlate: (plate: GPUPlateInput) => number;
  selectNearest: (x: number, z: number) => void;
  clear: () => void;
  dispose: () => void;
}

export function createPaintPlateSystem(uniforms: PaintUniforms): PaintPlateSystem {
  const plates: StoredGPUPlate[] = [];
  let plateSize: { w: number; h: number } | null = null;
  let capacity = 0;
  let lastPos: [number, number] = [0, 0];

  function grow(nextCapacity: number) {
    if (!plateSize) return;
    const { w, h } = plateSize;
    const rgba = new Uint8Array(w * h * 4 * nextCapacity);
    const dist = new Uint16Array(w * h * nextCapacity);
    const prevPaints = uniforms.uPaints.value;
    const prevDists = uniforms.uDists.value;
    if (capacity > 0) {
      rgba.set(prevPaints.image.data as Uint8Array);
      dist.set(prevDists.image.data as Uint16Array);
    }
    const nextPaints = new THREE.DataArrayTexture(rgba, w, h, nextCapacity);
    nextPaints.minFilter = THREE.LinearMipmapLinearFilter;
    nextPaints.magFilter = THREE.LinearFilter;
    nextPaints.generateMipmaps = true;
    nextPaints.needsUpdate = true;

    const nextDists = new THREE.DataArrayTexture(dist, w, h, nextCapacity);
    nextDists.format = THREE.RedFormat;
    nextDists.type = THREE.HalfFloatType;
    nextDists.minFilter = THREE.LinearFilter;
    nextDists.magFilter = THREE.LinearFilter;
    nextDists.needsUpdate = true;

    uniforms.uPaints.value = nextPaints;
    uniforms.uDists.value = nextDists;
    prevPaints.dispose();
    prevDists.dispose();
    capacity = nextCapacity;
  }

  function selectNearest(x: number, z: number) {
    lastPos = [x, z];
    const ranked = plates
      .map((p) => ({ d: Math.hypot(p.at[0] - x, p.at[2] - z), p }))
      .sort((a, b) => a.d - b.d)
      .slice(0, PAINT_PLATE_LIMIT);
    uniforms.uPlateP.value.forEach((vec, k) => {
      const hit = ranked[k]?.p;
      if (hit) {
        vec.set(hit.at[0], hit.at[1], hit.at[2], hit.layer);
        uniforms.uPlateM.value[k]!.copy(hit.matrix);
      } else {
        vec.w = -1;
      }
    });
  }

  function addPlate(plate: GPUPlateInput): number {
    plateSize ??= { w: plate.width, h: plate.height };
    if (plate.width !== plateSize.w || plate.height !== plateSize.h) {
      throw new Error("All paint plates in one world must share one resolution.");
    }
    if (plates.length === capacity) grow(capacity + 6);
    const layer = plates.length;
    const pixels = plate.width * plate.height;
    plates.push({
      id: plate.id,
      at: plate.at,
      matrix: new THREE.Matrix4().fromArray(plate.matrix),
      layer,
    });
    (uniforms.uPaints.value.image.data as Uint8Array).set(plate.rgba, layer * pixels * 4);
    (uniforms.uDists.value.image.data as Uint16Array).set(plate.halfDepth, layer * pixels);
    uniforms.uPaints.value.needsUpdate = true;
    uniforms.uDists.value.needsUpdate = true;
    uniforms.uFocal.value.x = plate.focal;
    selectNearest(lastPos[0], lastPos[1]);
    return layer;
  }

  function clear() {
    plates.length = 0;
    capacity = 0;
    plateSize = null;
    uniforms.uPaints.value.dispose();
    uniforms.uDists.value.dispose();
    uniforms.uPaints.value = makeBlankArrayTexture(false);
    uniforms.uDists.value = makeBlankArrayTexture(true);
    uniforms.uPlateP.value.forEach((v) => {
      v.w = -1;
    });
  }

  return {
    get count() {
      return plates.length;
    },
    addPlate,
    selectNearest,
    clear,
    dispose: clear,
  };
}
