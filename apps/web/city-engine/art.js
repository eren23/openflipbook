// The painting that a city was read from. It lies as paint on everything that the painter saw, and you arrive through it.
// From far the city is the painting. Where the screen needs more points than the painting has, the materials of the city take over (ART in glsl.mjs).
import * as THREE from "three";
import { clamp, ease, mix } from "./rules.mjs";

const RAD = Math.PI / 180,
  SECONDS = 6.5;
const empty = () => {
  const t = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  t.needsUpdate = true;
  return t;
};
export const artUniforms = () => ({
  art: { value: empty() },
  artD: { value: empty() },
  artM: { value: new THREE.Matrix4() },
  artP: { value: new THREE.Vector4() },
  artF: { value: 1 },
});

export function artwork({ renderer, scene, U, solid, info, picture }) {
  const tilt = info.tilt * RAD,
    eye = new THREE.PerspectiveCamera(info.fov, info.width / info.height, Math.max(20, info.distance - 1500), info.distance + 3200);
  eye.position.set(0, Math.sin(tilt) * info.distance, Math.cos(tilt) * info.distance);
  eye.rotation.set(-tilt, 0, 0, "YXZ");
  eye.updateMatrixWorld();
  const t = new THREE.Texture(picture);
  t.flipY = false;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  let far = null;
  // Marks (blue) what lies close behind the edge of something tall. A painted wall is never exactly as wide as ours, so its edge would fall on the street behind it
  const rim = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { from: { value: null } },
    vertexShader: "void main() { gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: `uniform highp sampler2D from;
    void main() { ivec2 p = ivec2(gl_FragCoord.xy), top = textureSize(from, 0) - 1; vec2 d = texelFetch(from, p, 0).rg; float near = d.r; for (int i = 0; i < 24; i++) { float a = float(i) * .7854, r = 7. * float(i / 8 + 1); near = max(near, texelFetch(from, clamp(p + ivec2(round(r * vec2(cos(a), sin(a)))), ivec2(0), top), 0).r); } gl_FragColor = vec4(d, d.r > 0. && 1. / d.r - 1. / near > 28. ? 1. : 0., 1.); }`,
  });
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), rim);
  sheet.frustumCulled = false;

  // How far away each point of the painting is. "hide" takes things away that the painter did not see
  function measure(hide) {
    const w = info.width * 2,
      h = info.height * 2,
      away = [],
      as = { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter },
      raw = new THREE.WebGLRenderTarget(w, h, as);
    far ??= new THREE.WebGLRenderTarget(w, h, { ...as, depthBuffer: false });
    scene.traverse((o) => {
      if (o.isMesh && o.visible && (!solid(o) || hide(o))) {
        away.push(o);
        o.visible = false;
      }
    });
    const back = [U.mode.value, renderer.getClearColor(new THREE.Color()), renderer.getClearAlpha()];
    U.mode.value = 2;
    U.artP.value.w = 0;
    renderer.setClearColor(0, 0);
    renderer.setRenderTarget(raw);
    renderer.clear();
    renderer.render(scene, eye);
    rim.uniforms.from.value = raw.texture;
    renderer.setRenderTarget(far);
    renderer.render(sheet, eye);
    raw.dispose();
    renderer.setRenderTarget(null);
    renderer.setClearColor(back[1], back[2]);
    U.mode.value = back[0];
    for (const o of away) o.visible = true;
    U.art.value = t;
    U.artD.value = far.texture;
    U.artM.value.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
    U.artF.value = picture.height / 2 / Math.tan((info.fov * RAD) / 2);
    U.artP.value.set(...eye.position, 1);
    U.painted.value = 1;
  }
  // The painter's place. The window shows a part of the painting, never more than it has
  const pose = (aspect) => ({
    x: eye.position.x,
    y: eye.position.y,
    z: eye.position.z,
    yaw: 0,
    pitch: -tilt,
    fov: (2 / RAD) * Math.atan(Math.tan((info.fov * RAD) / 2) * Math.min(1, info.width / info.height / aspect)),
  });
  function pick(x, y) {
    // x and y of the screen from -1 to 1 (y up) at the painter's place: the point of the city there, or null
    const a = renderer.domElement.width / renderer.domElement.height,
      k = Math.tan((pose(a).fov * RAD) / 2) / Math.tan((info.fov * RAD) / 2);
    return point(x * k * (a / (info.width / info.height)), y * k);
  }
  function point(u, v) {
    // the same for a point of the painting itself, also when the window does not show it
    const got = new Float32Array(4);
    renderer.readRenderTargetPixels(
      far,
      clamp(Math.floor((u * 0.5 + 0.5) * far.width), 0, far.width - 1),
      clamp(Math.floor((v * 0.5 + 0.5) * far.height), 0, far.height - 1),
      1,
      1,
      got,
    );
    if (!got[0]) return null;
    const p = new THREE.Vector3(u, v, 0.5).unproject(eye).sub(eye.position),
      d = new THREE.Vector3(0, 0, -1).applyQuaternion(eye.quaternion);
    return p
      .multiplyScalar(1 / got[0] / p.dot(d))
      .add(eye.position)
      .toArray();
  }
  // The way from the painter's place (k = 0) to a place in the street (k = 1): along the painter's look, then down behind you
  function way(k, from, to) {
    const e = ease(0, 1, ease(0, 1, k) * 0.35 + k * 0.65),
      q = 1 - e,
      d = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z),
      c = Math.cos(from.pitch);
    const a = [
        from.x + Math.sin(from.yaw) * c * d * 0.42,
        from.y + Math.sin(from.pitch) * d * 0.42,
        from.z - Math.cos(from.yaw) * c * d * 0.42,
      ],
      b = [to.x - Math.sin(to.yaw) * 46, to.y + 20, to.z + Math.cos(to.yaw) * 46];
    const at = (i, p0, p3) => q * q * q * p0 + 3 * q * q * e * a[i] + 3 * q * e * e * b[i] + e * e * e * p3,
      turn = Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw));
    return {
      x: at(0, from.x, to.x),
      y: at(1, from.y, to.y),
      z: at(2, from.z, to.z),
      yaw: from.yaw + turn * ease(0.25, 0.95, e),
      pitch: mix(from.pitch, to.pitch, ease(0.35, 1, e)),
      fov: mix(from.fov, to.fov, ease(0.05, 0.8, e)),
    };
  }
  return {
    measure,
    pose,
    pick,
    point,
    way,
    seconds: SECONDS,
    eye,
    strength: (v) => {
      U.artP.value.w = v;
    },
  };
}
