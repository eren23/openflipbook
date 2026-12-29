// Paint that stays on the walls. A plate is a painted view: the picture, the exact distance of each of its points, and the camera that saw it.
// Walls and ground look up their own paint in the plates near you (COAT in glsl.mjs), so a painted wall is the same from every side and when you come back.
import * as THREE from "three";
export const nearest = (y) => Math.max(0.12, Math.round((y - 120) / 6)); // where a camera at height y starts to draw. High above the city it starts far away, or thin things on the ground flicker
export const USE = 12; // plates that a point looks into. The nearest ones to you
const blank = (type) => {
  const t = new THREE.DataArrayTexture(type === THREE.HalfFloatType ? new Uint16Array(1) : new Uint8Array(4), 1, 1, 1);
  t.format = type === THREE.HalfFloatType ? THREE.RedFormat : THREE.RGBAFormat;
  t.type = type;
  t.needsUpdate = true;
  return t;
};
export const paintUniforms = () => ({
  mode: { value: 0 },
  painted: { value: 0 },
  coats: { value: 1 },
  focal: { value: new THREE.Vector2(1, 1) },
  paints: { value: blank(THREE.UnsignedByteType) },
  dists: { value: blank(THREE.HalfFloatType) },
  plateM: { value: Array.from({ length: USE }, () => new THREE.Matrix4()) },
  plateP: { value: Array.from({ length: USE }, () => new THREE.Vector4(0, 0, 0, -1)) },
});

export function painting({ renderer, scene, U, solid }) {
  // solid: tells if a drawn thing is a wall or ground, all the rest is hidden while a plate is made
  const plates = [];
  let size = null,
    room = 0,
    float = null;
  const eye = new THREE.PerspectiveCamera();
  function grow(n) {
    // room for n plates
    const { w, h } = size,
      a = new Uint8Array(w * h * 4 * n),
      d = new Uint16Array(w * h * n),
      old = [U.paints.value, U.dists.value];
    if (room) {
      a.set(old[0].image.data);
      d.set(old[1].image.data);
    }
    const t = new THREE.DataArrayTexture(a, w, h, n),
      q = new THREE.DataArrayTexture(d, w, h, n);
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = q.minFilter = q.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    q.format = THREE.RedFormat;
    q.type = THREE.HalfFloatType;
    t.needsUpdate = q.needsUpdate = true;
    U.paints.value = t;
    U.dists.value = q;
    old.forEach((o) => o.dispose());
    room = n;
  }
  function add(p) {
    // p: name, M (16 numbers), at [x, y, z], focal, w, h, rgba and dist (first row on top, dist is 1 / distance as a half float)
    size ??= { w: p.w, h: p.h };
    if (p.w !== size.w || p.h !== size.h) throw Error("all plates have one size");
    if (plates.length === room) grow(room + 8);
    const i = plates.length,
      n = p.w * p.h;
    plates.push({ ...p, M: new THREE.Matrix4().fromArray(p.M), i, rgba: null, dist: null });
    U.paints.value.image.data.set(p.rgba, i * n * 4);
    U.dists.value.image.data.set(p.dist, i * n);
    for (const t of [U.paints.value, U.dists.value]) {
      t.addLayerUpdate(i);
      t.needsUpdate = true;
    }
    U.focal.value.x = p.focal;
    near(...(near.at ?? [p.at[0], p.at[2]]));
    return i;
  }
  function near(x, z) {
    near.at = [x, z];
    const l = plates
      .map((p) => [Math.hypot(p.at[0] - x, p.at[2] - z), p])
      .sort((a, b) => a[0] - b[0])
      .slice(0, USE);
    U.plateP.value.forEach((v, k) => {
      const p = l[k]?.[1];
      if (p) {
        v.set(...p.at, p.i);
        U.plateM.value[k].copy(p.M);
      } else v.w = -1;
    });
  }
  function look(at, yaw, pitch, fov, aspect) {
    eye.fov = fov;
    eye.aspect = aspect;
    eye.near = nearest(at[1]);
    eye.far = 2600;
    eye.position.set(...at);
    eye.rotation.set(pitch, -yaw, 0, "YXZ");
    eye.updateProjectionMatrix();
    eye.updateMatrixWorld();
    return eye;
  }
  const lens = ({ at, yaw, pitch = 0, fov, w, h }) => {
    const cam = look(at, yaw, pitch, fov, w / h);
    return {
      at,
      focal: focal(fov, h),
      M: new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).toArray(),
    };
  }; // what a plate needs of its camera
  // One view for the painter. coated: the picture, with the paint that is already there. r: 1 / distance, g: points per metre of the best paint, b: points per metre of this view, a: 1 on a wall or ground
  // The picture and the distance are a drawing each. Without a graphics card a picture takes half a minute, so ask only for what you use
  function see({ at, yaw, pitch = 0, fov = 62, w, h, sharp = 2, all = false, picture = true, distance = true }) {
    // all: with people and leaves in the picture
    const cam = look(at, yaw, pitch, fov, w / h),
      hidden = [],
      got = {},
      back = [U.painted.value, U.focal.value.y, U.coats.value];
    near(at[0], at[2]);
    U.coats.value = U.painted.value = 1;
    scene.traverse((o) => {
      if (o.isMesh && o.visible && !solid(o)) {
        hidden.push(o);
        if (!o.userData.sky && !all) o.visible = false;
      }
    });
    if (picture) got.coated = photo(cam, w, h, sharp);
    for (const o of hidden) o.visible = false;
    if (distance) got.data = reach(cam, w, h);
    for (const o of hidden) o.visible = true;
    [U.painted.value, U.focal.value.y, U.coats.value] = back;
    return { ...got, w, h, at, yaw, pitch, fov, ...lens({ at, yaw, pitch, fov, w, h }) };
  }
  const focal = (fov, h) => h / 2 / Math.tan((fov * Math.PI) / 360);
  function photo(cam, w, h, sharp) {
    const back = [renderer.getPixelRatio(), renderer.getSize(new THREE.Vector2())],
      c = document.createElement("canvas"),
      g = c.getContext("2d", { willReadFrequently: true });
    c.width = w;
    c.height = h;
    renderer.setPixelRatio(1);
    renderer.setSize(w * sharp, h * sharp, false);
    U.focal.value.y = focal(cam.fov, h * sharp);
    renderer.render(scene, cam);
    g.imageSmoothingQuality = "high";
    g.drawImage(renderer.domElement, 0, 0, w, h);
    renderer.setPixelRatio(back[0]);
    renderer.setSize(back[1].x, back[1].y, false);
    return g.getImageData(0, 0, w, h).data;
  }
  function reach(cam, w, h) {
    float ??= new THREE.WebGLRenderTarget(w, h, {
      type: THREE.FloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });
    float.setSize(w, h);
    U.mode.value = 1;
    U.focal.value.y = focal(cam.fov, h);
    const raw = new Float32Array(w * h * 4),
      data = new Float32Array(w * h * 4),
      col = renderer.getClearColor(new THREE.Color()),
      al = renderer.getClearAlpha();
    renderer.setClearColor(0, 0);
    renderer.setRenderTarget(float);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(float, 0, 0, w, h, raw);
    renderer.setRenderTarget(null);
    renderer.setClearColor(col, al);
    U.mode.value = 0;
    for (let y = 0; y < h; y++) data.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    return data;
  }
  const place = (v) => {
    const c = Math.cos(v.pitch),
      s = Math.sin(v.pitch),
      C = Math.cos(v.yaw),
      S = Math.sin(v.yaw);
    return (i) => {
      const d = 1 / v.data[i * 4],
        a = ((i % v.w) + 0.5 - v.w / 2) / v.focal,
        b = (v.h / 2 - Math.floor(i / v.w) - 0.5) / v.focal;
      return [v.at[0] + d * (S * c + a * C - b * S * s), v.at[1] + d * (s + b * c), v.at[2] + d * (a * S - C * c + b * C * s)];
    };
  }; // where point i of a view is in the city
  const half = (data) => {
    const d = new Uint16Array(data.length / 4);
    for (let i = 0; i < d.length; i++) d[i] = THREE.DataUtils.toHalfFloat(data[i * 4]);
    return d;
  };
  return {
    plates,
    add,
    near,
    lens,
    see,
    place,
    half,
    get size() {
      return size;
    },
    clear() {
      plates.length = 0;
      room = 0;
      size = null;
      for (const [k, t] of [
        ["paints", THREE.UnsignedByteType],
        ["dists", THREE.HalfFloatType],
      ]) {
        U[k].value.dispose();
        U[k].value = blank(t);
      }
      U.plateP.value.forEach((v) => (v.w = -1));
    },
  };
}
