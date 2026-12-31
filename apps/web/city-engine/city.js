// The city as a page. Builds what is near you from the rules, and lets you walk in it.
import * as THREE from "three";
import {
  clamp,
  clear,
  country as makeCountry,
  dice,
  global,
  house,
  inBox,
  inside,
  land as makeLand,
  local,
  MEAN,
  mix,
  near,
  onDeck,
  plotter,
  WATER,
  ease,
  REACH,
} from "./rules.mjs";
import { drawBlock, drawHouse, L, LEAFY, mat, mesher, OWN, PALE, tree, TREES } from "./mesh.mjs";
import { places as makePlaces } from "./places.mjs";
import { tint } from "./kinds.mjs";
import { CALLED, rooms, SLIM } from "./inside.mjs";
import { daylight, drawLevel } from "./storey.mjs";
import * as G from "./glsl.mjs";
import { HOUR, life } from "./life.mjs";
import { prepare, sound } from "./sound.js";
import { crowd } from "./crowd.js";
import { painting, paintUniforms, nearest } from "./paint.js";
import { clock, descent, light, SKIES, turned, weather } from "./day.mjs";
import { artUniforms, artwork } from "./art.js";
import { inking } from "./ink.js";
import { colored, FLAT, floors, slopes } from "./floors.mjs";
import { across, blocked, facing, flight, hide, inPicture, lookout, meant, meets, roomy, SIDE, SIGHTS, spread } from "./landing.mjs";
import { along, detour, straight } from "./way.mjs";
import * as FILM from "./film.mjs";
import { trail } from "./trail.js";
import { apart, fit, groups, margin, points, usual } from "./tune.mjs";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { bytes, inApp, json, moved, picture, plates, tell, unzip } from "./files.js";
import * as V from "./views.mjs";

const $ = (id) => document.getElementById(id);
document.body.classList.toggle("app", inApp);
function fail(why) {
  $("what").textContent = "This page could not start: " + why;
  document.body.classList.add("bad");
  tell("failed", { why });
}
addEventListener("error", (e) => document.body.classList.contains("ready") || fail(e.message)); // for example, a browser without WebGL
function sign() {
  // writes the name of this city on the page
  document.title = $("title").textContent = city.name;
  $("intro").textContent = city.intro;
  $("art").alt = "The picture of " + city.name;
  $("view").setAttribute("aria-label", "A street in " + city.name);
  for (const e of document.querySelectorAll(".note")) e.textContent = window.NOTE ?? "";
}
const NEAR = 46,
  MID = 290,
  S = 64,
  BIG = 128,
  EYE = 1.66,
  BODY = 0.34; // metres: full houses, simple houses, end of the view, squares of the city and of the country, eye, half a person
const pause = () => new Promise((r) => setTimeout(r, 0)),
  say = (k, what) => {
    $("bar").style.width = Math.round(k * 100) + "%";
    $("bar").dataset.k = k;
    if (what) $("what").textContent = what;
    return pause();
  };

// ---- light. One set of numbers for every program
const v3 = (...v) => ({ value: new THREE.Vector3(...v) });
const still1 = (v) => {
  const t = new THREE.DataTexture(new Uint8Array([v, v, v, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}; /* a picture of one point */
const U = {
  ...paintUniforms(),
  ...artUniforms(),
  gain: { value: Object.keys(OWN).map(() => new THREE.Vector3(1, 1, 1)) },
  bare: { value: 1 },
  rocks: { value: 0 },
  damp: { value: 1 },
  beach: { value: 0 },
  cobble: { value: 1 },
  tint: { value: still1(128) },
  around: { value: still1(128) },
  aroundAt: { value: new THREE.Vector4(0, 0, 1, 1) },
  wave: v3(0.115, 0.098, 0.048),
  wave2: v3(0.115, 0.098, 0.048),
  hold: { value: new THREE.Vector4(1, 1, 1, 0) },
  road: v3(1, 1, 1),
  flag: v3(0.3, 0.26, 0.2),
  lawn: v3(1, 1, 1),
  soil: v3(1, 1, 1),
  mead: v3(1, 1, 1),
  crag: v3(0.3, 0.27, 0.23),
  peaks: { value: 0 },
  dry: { value: 0 },
  puffs: v3(1, 1, 1),
  soft: v3(1, 1, 1),
  leafs: v3(1, 1, 1),
  bright: { value: 1 },
  mist: { value: 0 },
  mists: { value: Array.from({ length: 33 }, () => new THREE.Vector3()) },
  isle: { value: new THREE.Vector2() },
  rim: { value: Array(33).fill(1e5) },
  scum: { value: 1 },
  pave: v3(1, 1, 1),
  time: { value: 0 },
  haze: { value: 0.0012 },
  lit: { value: 1 },
  late: { value: 0 },
  rain: { value: 0 },
  fall: { value: 0 },
  snow: { value: 0 },
  night: { value: 0 },
  cloud: { value: 0 },
  sun: v3(-0.6, 0.4, 0.69),
  sunC: v3(3.3, 2.38, 1.46),
  top: v3(0.13, 0.29, 0.6),
  hor: v3(0.66, 0.7, 0.72),
  low: v3(0.3, 0.24, 0.17),
  amb: v3(0.44, 0.53, 0.68),
  sun0: v3(-0.6, 0.4, 0.69),
  sunC0: v3(3.3, 2.38, 1.46),
  low0: v3(0.3, 0.24, 0.17),
  amb0: v3(0.44, 0.53, 0.68),
  bright0: { value: 1.02 },
  lit0: { value: 1 },
  later: { value: 0 },
  lamps: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -99, 0, 0)) },
  pics: { value: null },
  plan: { value: null },
  frame: { value: new THREE.Vector4() },
  pit: { value: new THREE.Vector4() },
  pitS: { value: new THREE.Vector2() },
  gate: { value: new THREE.Vector4(0, -999, 0, 0) },
  gateS: { value: new THREE.Vector2(0.68, 2.4) },
  den: { value: new THREE.Vector4(0, 1e9, 0, 0) },
};
U.sun.value.normalize();
// A computer without a graphics card draws with its processor. It gets fewer points and no smooth edges, so that the city still moves
const slow = (() => {
  const g = document.createElement("canvas").getContext("webgl2"),
    name = g?.getExtension("WEBGL_debug_renderer_info");
  return !!g && /swiftshader|llvmpipe|softpipe|basic render/i.test(g.getParameter(name ? name.UNMASKED_RENDERER_WEBGL : g.RENDERER));
})();
const renderer = new THREE.WebGLRenderer({ canvas: $("view"), antialias: !slow, powerPreference: "high-performance" }),
  scene = new THREE.Scene(),
  camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.12, 2600);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.02;
renderer.shadowMap.enabled = true;
scene.matrixWorldAutoUpdate = true;
let ink = null;
const draw = () => (ink ? ink.draw(scene, camera) : renderer.render(scene, camera)); /* ink: the city as a pen drawing (ink.js) */
const lights = () => THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
  lit = (v, f, own, o) =>
    new THREE.ShaderMaterial({ lights: true, uniforms: { ...lights(), ...U, ...own }, vertexShader: v, fragmentShader: f, ...o }),
  leafy = (cut) => lit(G.SOLID_V, G.SOLID_F, { cut }, { defines: { CUT: 1 } });
const WALLS = lit(G.SOLID_V, G.SOLID_F, { cut: { value: new THREE.Vector2(0, 1) } }),
  LEAVES = leafy({ value: new THREE.Vector2(0, 1) }),
  SOLID = [WALLS, LEAVES],
  SHADOW = new THREE.ShaderMaterial({ uniforms: U, vertexShader: G.SHADOW_V, fragmentShader: G.SHADOW_F }),
  TWIGS = new THREE.ShaderMaterial({ uniforms: U, vertexShader: G.TWIG_V, fragmentShader: G.TWIG_F }),
  GROUND = lit(G.GROUND_V, G.GROUND_F);
const paint = painting({ renderer, scene, U, solid: (m) => isSolid(m) }),
  isSolid = (m) =>
    m.userData.body ||
    m.material === GROUND ||
    SOLID.includes([m.material].flat()[0]) ||
    slots.some((s) => s.on === m.material || s.off === m.material);
const slots = Array.from({ length: 8 }, () => {
  const a = leafy({ value: new THREE.Vector2(0, 0) }),
    b = leafy({ value: new THREE.Vector2(0, 1) });
  return { a, b, on: [a, a], off: [b, b], busy: null };
}); // eight squares can change their houses softly at the same time
const suns = [58, 340].map((r) => {
  const l = new THREE.DirectionalLight(),
    c = l.shadow.camera;
  l.castShadow = true;
  l.shadow.mapSize.set(2048, 2048);
  l.shadow.autoUpdate = false;
  l.shadow.radius = r < 99 ? 1.6 : 1.2;
  l.shadow.bias = -0.0002;
  l.shadow.normalBias = (r / 2048) * 3.2;
  c.left = c.bottom = -r;
  c.right = c.top = r;
  c.near = 1;
  c.far = 1500;
  scene.add(l, l.target);
  return { l, r, x: 1e9, z: 1e9 };
});
function aim(force) {
  // the shadow maps stand still until you have walked a little, and then move by whole points
  const s = U.sun.value,
    right = new THREE.Vector3(0, 1, 0).cross(s).normalize(),
    up = s.clone().cross(right);
  for (const q of suns) {
    const far = Math.hypot(me.x - q.x, me.z - q.z);
    if (q.from && q.from.dot(s) < 0.999994) q.old = true;
    if (!force && !q.old && far < q.r * 0.06) continue;
    if (!force && q.old && far < q.r * 0.06 && performance.now() - q.at < 400) continue;
    q.x = me.x;
    q.z = me.z;
    q.old = false;
    (q.from ??= new THREE.Vector3()).copy(s);
    q.at = performance.now();
    const k = (2 * q.r) / 2048,
      p = new THREE.Vector3(me.x, me.y, me.z),
      a = Math.round(p.dot(right) / k) * k,
      b = Math.round(p.dot(up) / k) * k,
      c = p.dot(s);
    q.l.target.position.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(s, c);
    q.l.position.copy(q.l.target.position).addScaledVector(s, 700);
    q.l.shadow.needsUpdate = true;
  }
  renderer.shadowMap.autoUpdate = true;
}

// ---- the hour and the weather. A day takes 48 minutes
const air = { T: 17, turn: 0, rate: 1, pick: 0, now: [0, 0, 0], snow: 0, haze: 1, names: Object.keys(SKIES) }; // pick: 0 the weather of the hour, or a sky that you chose
const hourly = () => clamp(1.7 - Math.abs(((air.T - (city.scene.hour ?? 17) + 36) % 24) - 12) / 1.4, 0, 1) * (1 - Math.max(...air.now)); // the painting is one hour of one clear day
function hour(dt, jump = false) {
  air.T += (dt * air.rate) / HOUR;
  const want = air.pick ? SKIES[air.names[air.pick - 1]] : weather(air.T),
    k = jump ? 1 : 1 - Math.exp(-dt * 0.3 * Math.sqrt(air.rate));
  air.now = air.now.map((v, i) => v + (want[i] - v) * k);
  const q = light(air.T, air.now, air.turn),
    way = descent(art ? trip.k : 1, camera.position.y);
  U.sun.value.set(...q.sun).normalize();
  for (const n of ["sunC", "top", "hor", "low", "amb"]) U[n].value.set(...q[n]);
  if (city?.scene.sky || tone.light) {
    const k = hourly(),
      { sky = {} } = city.scene;
    U.mist.value = city.scene.mist ? k * way.mist : 0;
    for (const n of ["top", "hor", "amb"]) if (sky[n]) U[n].value.lerp(new THREE.Vector3(...tint(sky[n])), k);
    U.puffs.value.set(1, 1, 1).lerp(new THREE.Vector3(...tint(sky.clouds ?? "#ffffff")), k);
    {
      const soft = [tone.soft ?? city.scene.soft ?? 1].flat(),
        s = new THREE.Vector3(...[0, 1, 2].map((i) => mix(1, soft[i % soft.length], k)));
      for (const n of ["amb", "low"]) U[n].value.multiply(s);
      U.soft.value.copy(s);
      /* more light in the shade, not in the clouds */ const L = mix(1, tone.light ?? city.scene.light ?? 1, k);
      for (const n of ["sunC", "amb", "low"]) U[n].value.multiplyScalar(L);
      U.puffs.value.multiplyScalar(1 / L);
      U.leafs.value
        .set(1, 1, 1)
        .lerp(
          new THREE.Vector3(...(tone.leaves ?? Array(3).fill(1 / (tone.light ?? city.scene.light ?? 1)))),
          k,
        ); /* the light of a painting, so that stone, wood and cloth keep their usual color. Clouds do not change */
    }
  }
  U.haze.value = q.haze * air.haze * (art ? ease(0.85, 1, trip.k) : 1); // a painter leaves it out, so the sea beside the painting must not be paler than the painted sea
  for (const n of ["lit", "cloud", "night", "late"]) U[n].value = q[n];
  air.snow += (high.snow(me.x, me.z) - air.snow) * k;
  U.fall.value = air.now[1];
  U.snow.value = air.snow;
  U.rain.value = air.now[1] * (1 - air.snow); // what makes the ground wet
  for (const n of ["top", "hor", "low", "amb"]) U[n].value.multiplyScalar(1 + 0.5 * air.now[1] * air.snow); // white land lights the clouds from below
  renderer.toneMappingExposure = U.bright.value = q.bright;
  if (rain) rain.visible = air.now[1] > 0.02;
  U.later.value = +(Math.abs(air.T - painted()[0]) > 0.01 || Math.max(...air.now) > 0.01);
  U.coats.value = (1 - Math.max(air.now[1], air.now[2])) * (art ? ease(0.3, 0.85, trip.k) : 1); // no paint in rain and smog
  /* painted views belong to the street, from the painter's place you see the painting */ if (art)
    art.strength(hourly() * way.left);
  /* it carries its own light, so in the street the city has only its own paint */ beams.visible = U.night.value > 0.02 || !loaded;
  for (const q of beams.children) q.rotation.y = -U.time.value * 0.42 + q.position.x;
}
// The light of the hour that all painted views belong to: a clear hour of the first day. With it the paint finds its color at every other hour (relit in glsl.mjs)
const painted = () => [city.scene.hour ?? 17, 0];
function stamp() {
  const { T, pick, now } = air;
  [air.T, air.pick] = painted();
  hour(0, true);
  for (const n of ["sun", "sunC", "low", "amb"]) U[n + "0"].value.copy(U[n].value);
  [U.bright0.value, U.lit0.value] = [U.bright.value, U.lit.value];
  Object.assign(air, { T, pick, now });
  hour(0);
}
// The colors of the painting. They are numbers for the graphics card, so the page can correct them in a moment
let tone = {};
const plain = {}; // tone: how bright each material is, the light, and its color in the shade. plain: the colors of the ground before that
function tuned(m) {
  tone = m;
  const by = (k) => new THREE.Vector3(...(m[k] ?? [1, 1, 1]));
  for (const [n, k] of [
    ["road", "paving"],
    ["flag", "flags"],
    ["lawn", "green"],
    ["soil", "sand"],
    ["wave", "water"],
    ["wave2", "water"],
    ["mead", "meadow"],
    ["crag", "crag"],
  ])
    U[n].value.copy((plain[n] ??= U[n].value.clone())).multiply(by(k));
  for (const [k, i] of Object.entries(OWN)) U.gain.value[i - 1].copy(by(k === "house" ? "plaster" : k));
  if (m.hold) U.hold.value.set(...m.hold, 1);
  bodies.forEach((b, i) => b.gain?.set(...[m.bodies?.[i] ?? 1, 0, 0].flat().slice(0, 3)));
  stamp();
  hour(0, true);
}
function colors(w, h) {
  // the city from the painter's place without any paint, in clear air and before the pen draws it: its points, the lowest row first
  const { bare, haze, painted } = U,
    keep = [trip.k, bare.value, painted.value],
    out = new Uint8Array(w * h * 4),
    gl = renderer.getContext();
  trip.k = 0;
  hour(0, true);
  bare.value = 1;
  painted.value = 0;
  haze.value = 0;
  look();
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  renderer.render(scene, art.eye);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
  [trip.k, bare.value, painted.value] = keep;
  return out;
}
async function match(seen) {
  // until city and painting look the same
  const { width, height, want } = city.painting,
    { up, w, h, least } = points(seen, width, height),
    of = groups(up),
    { m, got } = await fit(city, want, async (m) => {
      await pause();
      tuned(m);
      const rgba = colors(w, h);
      return Object.fromEntries(
        Object.keys(of)
          .filter((n) => of[n].length > least)
          .map((n) => [n, usual(rgba, of[n])]),
      );
    });
  tuned(m);
  stats.apart = apart(want, got);
  stats.got = got;
  resize();
}
let rain = null,
  folk = null,
  tunes = null,
  noise = null; // drops, everybody who lives here, sounds that are ready, and the sound itself
const beams = new THREE.Group(),
  RAY = new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: G.BEAM_V,
    fragmentShader: G.BEAM_F,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  }),
  RAYS = [-1, 1].map((s) => new THREE.CylinderGeometry(0.7, 15, 300, 28, 1, true).translate(0, -150, 0).rotateX(s * 1.545)); // two long cones of light that turn at night
function beam(x, y, z) {
  const q = new THREE.Group();
  q.position.set(x, y, z);
  for (const g of RAYS) {
    const m = new THREE.Mesh(g, RAY);
    m.frustumCulled = false;
    m.renderOrder = 5;
    q.add(m);
  }
  beams.add(q);
}

// ---- the world
let city,
  land,
  country,
  plan,
  plot,
  list = [],
  high = FLAT,
  art = null,
  gold = null;
const bodies = []; // plan: distances on every metre of the city, plot: their value at a place, high: floors above the ground, art: the painting that the city was read from, bodies: landmarks that came as 3D models
const cells = new Map(),
  grounds = new Map(),
  walls = new Map(),
  decks = [],
  fixed = [],
  chimneys = []; // squares with houses, squares of ground, solid things by squares of 32 m, bridges and piers, lamps of the big places
const id = (x, z, s) => s + ":" + Math.floor(x / s) + ":" + Math.floor(z / s),
  W = (x, y, z) => [-z, y, x];
const street = (x, z) => plot(x, z, 0) / 10,
  water = (x, z) => Math.max(land.outside(x, z) < 0 && !city.scene.beach ? plot(x, z, 1) / 6 : -1, land.height(x, z) < -1.7 ? 1 : -1); // metres inside a street, metres inside the river or 1 where the ground is low
function deck(x, z) {
  for (const d of decks) {
    const t = onDeck(d, x, z);
    if (t !== null) return Math.max(d.y(t), d.pier ? -9 : land.height(x, z));
  }
  return null;
}
const floor = (x, z) => deck(x, z) ?? land.height(x, z) + high.up(x, z);
function block(s) {
  const r = s.crown ?? s.r ?? Math.hypot(s.w, s.d);
  for (let i = Math.floor((s.x - r) / 32); i <= Math.floor((s.x + r) / 32); i++)
    for (let j = Math.floor((s.z - r) / 32); j <= Math.floor((s.z + r) / 32); j++) {
      const k = i + ":" + j;
      walls.has(k) ? walls.get(k).push(s) : walls.set(k, [s]);
    }
}
const solidOf = (h) => (h.solid ??= { x: h.x, z: h.z, a: h.a, w: h.f / 2, d: h.d / 2, top: h.ground + h.top + h.roof.rise });
const outdoors = (x, z) => {
  const out = [...(walls.get(Math.floor(x / 32) + ":" + Math.floor(z / 32)) ?? [])];
  if (land.outside(x, z) > -40)
    for (const c of cells.values())
      if (c.S === BIG && x > c.x - 9 && x < c.x + BIG + 9 && z > c.z - 9 && z < c.z + BIG + 9) out.push(...c.solids);
  for (const c of cells.values()) if (c.d < 1 && c.props) out.push(...c.props);
  return clear(x, z, out, decks);
};
const around = (x, z) => {
  if (!home) return outdoors(x, z);
  if (indoors(x, z)) return home.solids[home.k];
  return [...outdoors(x, z).filter((s) => !home.own.includes(s)), ...home.solids[home.first]];
};
const partAt = (x, z) => {
  let best = -1,
    d = 1e9;
  if (land.outside(x, z) > 0) return best;
  for (let r = 0; r < 4 && d === 1e9; r++)
    for (let i = -r; i <= r; i++)
      for (let j = -r; j <= r; j++)
        for (const h of cells.get(id(x + i * S, z + j * S, S))?.plans ?? []) {
          const q = Math.hypot(h.x - x, h.z - z);
          if (q < d) {
            d = q;
            best = h.part;
          }
        }
  return best;
}; // the district of the nearest house, -1 in the country

function shape(q, x, z, material = SOLID, o = {}) {
  // numbers to a drawn thing. Its places are measured from (x, z)
  if (!q.X.length) return null;
  const g = new THREE.BufferGeometry(),
    put = (n, a, s, k) => g.setAttribute(n, new THREE.BufferAttribute(a, s, k));
  put("position", q.P, 3);
  put("normal", q.N, 4, true);
  put("T", q.T, 2);
  put("C", q.C, 4, true);
  put("K", q.K, 4);
  g.setIndex(new THREE.BufferAttribute(q.X, 1));
  if (q.solid) g.addGroup(0, q.solid, 0);
  if (q.X.length > q.solid) g.addGroup(q.solid, q.X.length - q.solid, 1);
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, material);
  m.position.set(x, 0, z);
  m.updateMatrixWorld();
  m.matrixAutoUpdate = false;
  m.castShadow = m.receiveShadow = true;
  m.customDepthMaterial = SHADOW;
  Object.assign(m, o);
  scene.add(m);
  return m;
}
function dirt(cx, cz) {
  // one square of ground, a point every 8 m, every 4 m on a mountain and at a beach, and every 2 m at a wild bank and at a narrow stream
  const x0 = cx * BIG,
    z0 = cz * BIG,
    some = (f) => Array.from({ length: 324 }, (_, i) => f(x0 + ((i % 18) - 0.5) * 8, z0 + (Math.floor(i / 18) - 0.5) * 8)).some(Boolean),
    wet = (r) => some((x, z) => land.river(x, z) < r),
    m_ = city.scene.beach
      ? 32
      : some((x, z) => land.outside(x, z) < 8 && Math.abs(land.river(x, z)) < 10 && land.quay(x, z) < 1) ||
          (land.river(x0 + BIG / 2, z0 + BIG / 2) < 0.75 * BIG && wet(5) && !wet(-8))
        ? 64
        : some((x, z) => land.rise(x, z) > 0.2)
          ? 32
          : 16,
    n = m_ + 1,
    D = BIG / m_,
    P = new Float32Array(n * n * 3),
    N = new Int8Array(n * n * 4),
    O = new Float32Array(n * n * 4),
    H = new Float32Array((n + 2) * (n + 2)),
    kinds = [0, 1].map((j) => [0, 1].map((i) => land.look(partAt(x0 + BIG * (i + 0.02) * 0.98, z0 + BIG * (j + 0.02) * 0.98)).mud));
  for (let j = 0; j < n + 2; j++) for (let i = 0; i < n + 2; i++) H[j * (n + 2) + i] = land.height(x0 + (i - 1) * D, z0 + (j - 1) * D);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i,
        h = (a, b) => H[(j + 1 + b) * (n + 2) + i + 1 + a],
        nx = (h(-1, 0) - h(1, 0)) / 2 / D,
        nz = (h(0, -1) - h(0, 1)) / 2 / D,
        l = Math.hypot(nx, 1, nz);
      P.set([i * D, h(0, 0), j * D], k * 3);
      N.set([(nx / l) * 127, 127 / l, (nz / l) * 127], k * 4);
      O[k * 4] = land.outside(x0 + i * D, z0 + j * D);
      O[k * 4 + 1] = mix(mix(kinds[0][0], kinds[0][1], i / m_), mix(kinds[1][0], kinds[1][1], i / m_), j / m_);
      O[k * 4 + 2] = land.rise(x0 + i * D, z0 + j * D);
      O[k * 4 + 3] = 1 - land.quay(x0 + i * D, z0 + j * D);
    }
  dirt.index ??= {};
  if (!dirt.index[m_]) {
    const X = new Uint16Array(m_ * m_ * 6);
    let m = 0;
    for (let j = 0; j < m_; j++)
      for (let i = 0; i < m_; i++) {
        const a = j * n + i;
        X.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], m);
        m += 6;
      }
    dirt.index[m_] = new THREE.BufferAttribute(X, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 4, true));
  g.setAttribute("O", new THREE.BufferAttribute(O, 4));
  g.setIndex(dirt.index[m_]);
  g.computeBoundingSphere();
  const o = new THREE.Mesh(g, GROUND);
  o.position.set(x0, 0, z0);
  o.updateMatrixWorld();
  o.matrixAutoUpdate = false;
  o.receiveShadow = true;
  scene.add(o);
  return o;
}

// ---- squares with houses. Each one is drawn in one of three ways: 2 beside you, 1 along the street, 0 far away
const M = mesher(200000),
  D3 = mesher(60000),
  EARTH = mat(L.earth, [1.05, 0.96, 0.84]),
  SOIL = [
    mat(L.earth, [0.8, 0.72, 0.6]),
    mat(L.field, [1.15, 1.08, 0.8]),
    mat(L.earth, [0.92, 0.8, 0.66]),
    mat(L.grass, [1.15, 1.1, 0.85]),
  ];
function ribbon(c, road) {
  // a country road, laid over the ground
  const w = road.wide / 2,
    y = (x, z) => land.height(x, z) + 0.07;
  for (let i = 1; i < road.line.length; i++) {
    const [ax, az] = road.line[i - 1],
      [bx, bz] = road.line[i],
      mx = (ax + bx) / 2,
      mz = (az + bz) / 2;
    if (Math.floor(mx / BIG) !== c.x / BIG || Math.floor(mz / BIG) !== c.z / BIG) continue;
    const at = (k) => {
        const p = road.line[clamp(k - 1, 0, road.line.length - 1)],
          q = road.line[clamp(k + 1, 0, road.line.length - 1)],
          l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        return [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
      },
      na = at(i - 1),
      nb = at(i),
      l = Math.hypot(bx - ax, bz - az),
      n = Math.max(1, Math.round(l / 4));
    for (let k = 0; k < n; k++) {
      const e = (t, s) => {
        const x = mix(ax, bx, t) + mix(na[0], nb[0], t) * w * s,
          z = mix(az, bz, t) + mix(na[1], nb[1], t) * w * s;
        return W(x, y(x, z), z);
      };
      for (const [s, q] of [
        [-1, 0],
        [0, 1],
      ])
        M.quad(
          e(k / n, s),
          e(k / n, q),
          e((k + 1) / n, q),
          e((k + 1) / n, s),
          EARTH,
          [
            (s * w) / 3,
            (l * k) / n / 3,
            (q * w) / 3,
            (l * k) / n / 3,
            (q * w) / 3,
            (l * (k + 1)) / n / 3,
            (s * w) / 3,
            (l * (k + 1)) / n / 3,
          ],
          1,
          [0, 1, 0],
        );
    }
  }
}
function field(f, level) {
  const own = f.tint ?? (ink ? [1, 1, 1] : null),
    on = ink ? "plaster" : "field",
    ca = Math.cos(f.a),
    sa = Math.sin(f.a),
    at = (u, v, e = 0.05) => {
      const x = f.x + u * ca - v * sa,
        z = f.z + u * sa + v * ca;
      return W(x, land.height(x, z) + e, z);
    },
    n = 5,
    m = own
      ? mat(
          L[on],
          ["x", "y", "z"].map((k, i) => (MEAN.grass[i] * [0.98, 0.81, 0.67][i] * (plain.mead ?? U.mead.value)[k] * own[i]) / MEAN[on][i]),
          { o: OWN.meadow },
        )
      : SOIL[f.kind],
    r = dice(f.x, f.z, 41);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const a = -f.w + (2 * f.w * i) / n,
        b = -f.h + (2 * f.h * j) / n,
        c = a + (2 * f.w) / n,
        d = b + (2 * f.h) / n;
      M.quad(at(a, d), at(c, d), at(c, b), at(a, b), m, [a / 6, d / 6, c / 6, d / 6, c / 6, b / 6, a / 6, b / 6], 1, [0, 1, 0]);
    }
  if (ink) {
    const dark = mat(L.wood, [0.9, 0.8, 0.7]);
    for (let v = -f.h + 1; v < f.h - 0.5; v += 2.2)
      for (let i = 0; i < n; i++) {
        const a = -f.w + 0.6 + ((2 * f.w - 1.2) * i) / n + r.in(0, 0.8),
          b = -f.w + 0.6 + ((2 * f.w - 1.2) * (i + 1)) / n - r.in(0, 0.8);
        M.quad(at(a, v + 0.15, 0.09), at(b, v + 0.15, 0.09), at(b, v - 0.15, 0.09), at(a, v - 0.15, 0.09), dark, null, 1, [0, 1, 0]);
      }
    return;
  } // furrows, as a pen draws a field
  if (f.kind === 0 && level) {
    const st = level > 1 ? 1.35 : 2.7,
      head = mat(L.grass, [1, 1.35, 0.95]);
    for (let u = -f.w + 1; u < f.w - 0.5; u += st)
      for (let v = -f.h + 1; v < f.h - 0.5; v += st) {
        if (r.is(0.08)) continue;
        const p = at(u + r.in(-0.15, 0.15), v + r.in(-0.15, 0.15), 0),
          s = r.in(0.24, 0.36) * (level > 1 ? 1 : 1.5);
        M.turn(
          p[0],
          p[2],
          [
            [s, p[1]],
            [s * 1.1, p[1] + s * 0.6],
            [s * 0.5, p[1] + s * 1.15],
            [0, p[1] + s * 1.2],
          ],
          level > 1 ? 6 : 3,
          head,
          0.85,
        );
      }
  }
  if (f.kind === 1 && level) {
    const st = level > 1 ? 1 : 2.4,
      m2 = mat(L.straw, [1.2, 1.12, 0.8], { s: 0.3 });
    for (let v = -f.h + 0.5; v < f.h; v += st)
      for (let k = 0; k < 4; k++) {
        const a = -f.w + (2 * f.w * k) / 4,
          b = a + (2 * f.w) / 4,
          p = at(a, v),
          q = at(b, v),
          t = [p[0], p[1] + 0.75, p[2]],
          s = [q[0], q[1] + 0.75, q[2]];
        M.quad(p, q, s, t, m2, null, [0.5, 0.5, 1, 1]);
        M.quad(q, p, t, s, m2, null, [0.5, 0.5, 1, 1]);
      }
  }
}
function* build(c, level) {
  // draws one square, house by house
  M.frame(0, 0, 0, 0);
  if (c.S === BIG) {
    for (const r of c.roads) ribbon(c, r);
    for (const f of c.fields) {
      M.frame(0, 0, 0, 0);
      field(f, level);
      yield;
    }
  }
  const lamps = [],
    smoke = [],
    props = [];
  for (const h of c.plans) {
    if (!level) drawBlock(M, h);
    else {
      const o = drawHouse(M, h, level > 1, h.shut, h.room);
      smoke.push(...o.smoke);
      lamps.push(...o.lamps);
      for (const p of o.props) props.push({ x: p[0], z: p[1], r: p[3] });
    }
    yield;
  }
  for (let i = 0; i < c.trees.length; i++) {
    const [x, z, s, k, forest] = c.trees[i];
    tree(M, x, land.height(x, z), z, s, k, level, forest);
    if (i % (level ? 6 : 24) === 0) yield;
  }
  if (level) c.smoke = smoke;
  if (level > 1) {
    c.lamps = lamps;
    c.props = props;
  }
  return M.take(c.x, c.z);
}
const newCell = (x, z, s) => ({
  x: Math.floor(x / s) * s,
  z: Math.floor(z / s) * s,
  S: s,
  plans: [],
  trees: [],
  solids: [],
  roads: [],
  fields: [],
  lamps: [],
  smoke: [],
  props: null,
  mesh: [null, null, null],
  show: -1,
  d: 1e9,
});
function show(c, level, soft) {
  // changes how a square is drawn. For a moment both ways share the picture points
  const a = c.mesh[level],
    b = c.mesh[c.show],
    slot = soft && a && b && slots.find((s) => !s.busy);
  c.show = level;
  for (const s of suns) s.old = true;
  if (!slot) {
    for (const [i, m] of c.mesh.entries())
      if (m) {
        m.visible = i === level;
        m.castShadow = true;
      }
    return;
  }
  slot.busy = { a, b, t: 0 };
  a.visible = true;
  a.castShadow = true;
  b.castShadow = false;
  a.material = slot.on;
  b.material = slot.off;
  slot.a.uniforms.cut.value.set(0, 0);
  slot.b.uniforms.cut.value.set(0, 1);
}
function fade(dt) {
  for (const s of slots)
    if (s.busy) {
      const q = s.busy;
      q.t = Math.min(1, q.t + dt / 0.45);
      s.a.uniforms.cut.value.set(0, q.t);
      s.b.uniforms.cut.value.set(q.t, 1.01);
      if (q.t === 1) {
        q.a.material = q.b.material = SOLID;
        q.b.visible = false;
        q.b.castShadow = true;
        s.busy = null;
      }
    }
}
const drop = (m) => {
    if (m) {
      scene.remove(m);
      m.geometry.dispose();
    }
    return null;
  },
  fading = (m) => slots.some((s) => s.busy && (s.busy.a === m || s.busy.b === m));
let job = null,
  last = { x: 1e9, z: 1e9 };
function survey() {
  // what is missing around you
  for (let i = Math.floor((me.x - REACH) / BIG); i <= Math.floor((me.x + REACH) / BIG); i++)
    for (let j = Math.floor((me.z - REACH) / BIG); j <= Math.floor((me.z + REACH) / BIG); j++) {
      const x = i * BIG,
        z = j * BIG,
        k = id(x + 1, z + 1, BIG);
      if (!cells.has(k) && Math.hypot(x + 64 - me.x, z + 64 - me.z) < REACH && land.outside(x + 64, z + 64) > -110) {
        const c = newCell(x + 1, z + 1, BIG);
        c.key = k;
        c.empty = true;
        cells.set(k, c);
      }
    }
  for (const [k, c] of cells) {
    const dx = Math.max(c.x - me.x, 0, me.x - c.x - c.S),
      dz = Math.max(c.z - me.z, 0, me.z - c.z - c.S);
    c.d = Math.hypot(dx, dz);
    if (c.S === BIG && c.d > REACH + 200) {
      if (job?.c === c || c.mesh.some(fading)) continue;
      c.mesh.forEach(drop);
      cells.delete(k);
      continue;
    }
    c.want = c.d < NEAR ? 2 : c.d < MID ? 1 : 0;
    if (c.want < c.show && c.d < (c.show === 2 ? NEAR + 12 : MID + 30)) c.want = c.show;
    if (c.mesh[c.want] !== null && c.show !== c.want && !c.mesh.some(fading)) show(c, c.want, true);
    for (const [l, e] of [
      [2, NEAR + 70],
      [1, MID + 120],
    ])
      if (c.mesh[l] && c.d > e && c.show !== l && !fading(c.mesh[l])) c.mesh[l] = drop(c.mesh[l]);
  }
  for (const [k, g] of grounds)
    if (Math.hypot(g.position.x + 64 - me.x, g.position.z + 64 - me.z) > REACH + 260) {
      scene.remove(g);
      g.geometry.dispose();
      grounds.delete(k);
    }
}
function next() {
  // the most urgent piece of work
  let best = null,
    score = 1e9;
  for (const c of cells.values())
    if (c.empty || c.mesh[c.want] === null) {
      const s = c.d + (c.show < 0 ? 0 : 60) + (c.d > REACH ? 1e6 : 0);
      if (s < score) {
        score = s;
        best = c;
      }
    }
  return best;
}
function* ground() {
  for (let r = 0; r <= Math.ceil(REACH / BIG) + 1; r++)
    for (let i = -r; i <= r; i++)
      for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const a = Math.floor(me.x / BIG) + i,
          b = Math.floor(me.z / BIG) + j,
          k = a + ":" + b;
        if (grounds.has(k) || Math.hypot((a + 0.5) * BIG - me.x, (b + 0.5) * BIG - me.z) > REACH + 120) continue;
        grounds.set(k, dirt(a, b));
        yield;
      }
}
let soil = null;
function work(ms) {
  // builds for some milliseconds. Returns false when nothing is left
  const t = performance.now();
  while (performance.now() - t < ms) {
    soil ??= ground();
    if (!soil.next().done) continue;
    soil = null;
    if (!job) {
      const c = next();
      if (!c) return false;
      if (c.empty) {
        const q = country.cell(c.x / BIG, c.z / BIG, BIG);
        c.empty = false;
        Object.assign(c, {
          trees: q.trees,
          fields: q.fields,
          roads: q.roads,
          plans: q.houses.map((h) => Object.assign(house(h, land), { shut: undefined, room: 9 })),
        });
        c.solids = [...c.plans.map(solidOf), ...c.trees.map(([x, z, s, k]) => ({ x, z, r: (k === 2 ? 0.85 : 0.3) * s }))];
        continue;
      }
      job = { c, level: c.want, run: build(c, c.want) };
    }
    const r = job.run.next();
    if (!r.done) continue;
    const { c, level } = job;
    job = null;
    c.mesh[level] = shape(r.value, c.x, c.z) ?? false;
    if (c.mesh[level]) c.mesh[level].visible = false;
    if (c.want === level && !c.mesh.some((m) => m && fading(m))) show(c, level, c.show >= 0 && loaded);
    return true;
  }
  return true;
}
function finish() {
  // all houses near you in their final form
  survey();
  while (work(200)) survey();
  fade(9);
  for (const c of cells.values()) if (c.mesh[c.want] !== null) show(c, c.want, false);
}
let loaded = false;

// ---- you
const me = { x: 0, y: EYE, z: 0, yaw: 0, pitch: 0.03, vx: 0, vz: 0, auto: false, walked: 0, fly: false, up: 0, rise: 0, high: 0 },
  keys = new Set(),
  goal = { yaw: 0, pitch: 0.03 }; // yaw 0 looks to the hub (up on the map), and grows to the right
const forward = (y = me.yaw) => [Math.sin(y), -Math.cos(y)];
function push(p, e = BODY) {
  // out of everything solid
  for (let i = 0; i < 4; i++) {
    let hit = false;
    for (const s of p.near) {
      const dx = p.x - s.x,
        dz = p.z - s.z;
      if (s.r) {
        const d = Math.hypot(dx, dz) || 0.001,
          o = s.r + e - d;
        if (o > 0) {
          p.x += (dx / d) * o;
          p.z += (dz / d) * o;
          hit = true;
        }
        continue;
      }
      const c = Math.cos(s.a),
        n = Math.sin(s.a),
        u = dx * n - dz * c,
        v = dx * c + dz * n,
        a = s.w + e - Math.abs(u),
        b = s.d + e - Math.abs(v);
      if (a <= 0 || b <= 0) continue;
      hit = true;
      if (a < b) {
        const o = a * Math.sign(u || 1);
        p.x += n * o;
        p.z -= c * o;
      } else {
        const o = b * Math.sign(v || 1);
        p.x += c * o;
        p.z += n * o;
      }
    }
    if (!hit) return true;
  }
  return false;
}
const hollow = (x, z) => indoors(x, z) || decks.some((d) => d.own && onDeck(d, x, z) !== null), // in a hall and in its door. The floors of the builder know nothing about them
  dry = (x, z) =>
    deck(x, z) !== null ||
    indoors(x, z) ||
    (!high.shut(x, z) && (water(x, z) < -0.35 || (high.up(x, z) > 0.2 && floor(x, z) > WATER + 0.4))) /* an islet is dry too */,
  free = (x, z) => dry(x, z) && !around(x, z).some((s) => inBox(s, x, z, home && indoors(x, z) ? SLIM : BODY));
const steps = (x0, z0, x1, z1) => hollow(x0, z0) || hollow(x1, z1) || high.step(x0, z0, x1, z1);
function move(dx, dz) {
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.12));
  for (let i = 0; i < n; i++) {
    const ox = me.x,
      oz = me.z,
      slim = home && (indoors(ox, oz) || Math.hypot(ox - home.x, oz - home.z) < 1.1) ? SLIM : BODY,
      go = (x, z) => {
        const p = { x, z, near: around(x, z) };
        return (push(p, slim) || !free(ox, oz)) && dry(p.x, p.z) && Math.hypot(p.x - ox, p.z - oz) < 0.4 && steps(ox, oz, p.x, p.z)
          ? p
          : null;
      },
      p = go(ox + dx / n, oz + dz / n) ?? go(ox + dx / n, oz) ?? go(ox, oz + dz / n);
    if (!p) return;
    me.x = p.x;
    me.z = p.z;
    me.walked += Math.hypot(me.x - ox, me.z - oz);
  }
}
const stands = (x, z) =>
  free(x, z) &&
  !high.tight(x, z) &&
  (land.outside(x, z) > 4 || street(x, z) > 0.5 || deck(x, z) !== null || high.up(x, z) > 0.2 || high.wild(x, z));
function stand(x, z) {
  for (let r = 0; r < 90; r += 0.7)
    for (let k = 0; k < Math.max(1, r * 6); k++) {
      const a = (k / Math.max(1, r * 6)) * 6.283,
        p = x + Math.cos(a) * r,
        q = z + Math.sin(a) * r;
      if (stands(p, q)) return [p, q];
    }
  return [x, z];
}

// ---- walking by itself: along streets and roads, rather into places where you have not been
const ways = { seen: new Map() };
function roadsAt(p) {
  const out = [];
  for (const k of city.near.get(Math.round(p[0]) + ":" + Math.round(p[1])) ?? []) out.push(k);
  if (land.outside(p[0], p[1]) > -14)
    for (const r of country.around(p[0], p[1], 30))
      for (const end of [0, 1]) {
        const q = end ? r.line.at(-1) : r.line[0];
        if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 16) out.push({ line: end ? [...r.line].reverse() : r.line, wide: r.wide, key: r });
      }
  return out;
}
function nextRoad(p, dir) {
  let best = null,
    top = -1e9;
  const list = roadsAt(p);
  for (const r of list) {
    const q = r.line[Math.min(r.line.length - 1, 1)],
      l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1,
      c = ((q[0] - p[0]) * dir[0] + (q[1] - p[1]) * dir[1]) / l,
      s = c * 1.1 + Math.min(r.wide, 9) * 0.07 - (ways.seen.get(r.key) ?? 0) * 1.5 - (c < -0.8 ? 2.5 : 0) + Math.random() * 0.7;
    if (s > top) {
      top = s;
      best = r;
    }
  }
  return best;
}
function nearestRoad() {
  let best = null,
    d = 1e9;
  const try_ = (line, wide, key) => {
    for (let i = 1; i < line.length; i++) {
      const [q, t] = near(me.x, me.z, ...line[i - 1], ...line[i]);
      if (q < d) {
        d = q;
        const dx = line[i][0] - line[i - 1][0],
          dz = line[i][1] - line[i - 1][1],
          f = forward(),
          back = dx * f[0] + dz * f[1] < 0,
          at = [mix(line[i - 1][0], line[i][0], t), mix(line[i - 1][1], line[i][1], t)];
        best = { line: back ? [at, ...line.slice(0, i).reverse()] : [at, ...line.slice(i)], wide, key };
      }
    }
  };
  for (const e of city.edges) try_(e[3], e[2], e);
  for (const r of country.around(me.x, me.z, 400)) try_(r.line, r.wide, r);
  return best;
}
const can = (x0, z0, x1, z1) => free(x1, z1) && steps(x0, z0, x1, z1);
function toRoad() {
  // the nearest street, or the way to one around a wall or the water. On an islet without a street: to its far end and back
  const r = nearestRoad(),
    from = [me.x, me.z];
  if (!r || straight(from, r.line[0], can)) return r;
  const line = detour(from, [...city.edges.map((e) => e[3]), ...country.around(...from, 400).map((q) => q.line)], can);
  return line && { line, wide: 1, key: "detour" };
}
function steer() {
  // sets the wanted direction
  let r = me.road;
  if (!r) {
    r = me.road = me.to ? walkway([me.x, me.z], me.to) : toRoad();
    me.leg = 1;
    if (!r) return (me.auto = false);
  }
  if (me.to && me.leg >= r.line.length) return face();
  let q = r.line[me.leg];
  while (Math.hypot(q[0] - me.x, q[1] - me.z) < 1.6) {
    if (++me.leg >= r.line.length) {
      if (me.to) return face();
      ways.seen.set(r.key, (ways.seen.get(r.key) ?? 0) + 1);
      const a = r.line.at(-2) ?? [me.x, me.z],
        b = r.line.at(-1),
        l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
        n = nextRoad(b, [(b[0] - a[0]) / l, (b[1] - a[1]) / l]) ?? toRoad();
      if (!n) return (me.auto = false);
      r = me.road = n;
      me.leg = 1;
      if (r.line.length < 2) return;
    }
    q = r.line[me.leg];
  }
  const p = r.line[me.leg - 1],
    l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1,
    t = clamp(((me.x - p[0]) * (q[0] - p[0]) + (me.z - p[1]) * (q[1] - p[1])) / l + 2.4, 0, l),
    a = [mix(p[0], q[0], t / l), mix(p[1], q[1], t / l)];
  return [a[0] - me.x, a[1] - me.z];
}
function route(from, to) {
  // shortest way between two street corners, as a list of roads
  const D = new Map([[from, 0]]),
    via = new Map(),
    open = new Set([from]);
  while (open.size) {
    let a = null,
      d = 1e9;
    for (const k of open)
      if (D.get(k) < d) {
        d = D.get(k);
        a = k;
      }
    open.delete(a);
    if (a === to) break;
    for (const r of city.near.get(a) ?? []) {
      if (!(r.open ??= r.line.slice(1).every((q, i) => straight(r.line[i], q, can)))) continue; // a painter or a builder put something on this street
      const b = Math.round(r.line.at(-1)[0]) + ":" + Math.round(r.line.at(-1)[1]),
        n = d + r.long;
      if (n < (D.get(b) ?? 1e9)) {
        D.set(b, n);
        via.set(b, [a, r]);
        open.add(b);
      }
    }
  }
  const out = [];
  for (let k = to; via.has(k); k = via.get(k)[0]) out.unshift(via.get(k)[1]);
  return out;
}
const corner = (x, z) => {
  let best = null,
    d = 1e9;
  for (const k of city.near.keys()) {
    const [a, b] = k.split(":").map(Number),
      q = Math.hypot(a - x, b - z);
    if (q < d) {
      d = q;
      best = k;
    }
  }
  return best;
};
function walkway(a, b) {
  // the walk between two places along the streets, or null
  const streets = route(corner(...a), corner(...b)).map((r) => r.line),
    line = along(streets, a.slice(0, 2), b.slice(0, 2), can);
  return line && { line, wide: 2, key: "drawn" };
}
function face() {
  // the end of a drawn line: you turn to the place
  const [, , yaw, pitch] = me.to,
    a = Math.atan2(Math.sin(yaw - goal.yaw), Math.cos(yaw - goal.yaw)),
    k = 1 - Math.exp(-H * 1.7);
  goal.yaw += a * k;
  goal.pitch += (pitch - goal.pitch) * k;
  if (Math.abs(a) < 0.01) {
    me.auto = false;
    me.to = null;
  }
}

// ---- up: V lifts you over the roofs, and sets you down again in the street below
const LEVEL = -0.28;
let spot = null; // you fly level when you look a little down
function below() {
  const x = me.x,
    z = me.z,
    here = free(x, z) && (land.outside(x, z) > 4 || street(x, z) > 0.5 || deck(x, z) !== null),
    r = here || (land.outside(x, z) > 4 && dry(x, z)) ? null : nearestRoad();
  return stand(...(r ? r.line[0] : [x, z]));
}
function fly() {
  if (within(me.x, me.z)) {
    const h = home.h;
    go(...global(h, home.q.door.m, h.d / 2 + 1.6));
  }
  leave();
  me.auto = false;
  me.fly = !me.fly;
  if (me.fly) {
    me.high = 45;
    goal.pitch = LEVEL;
  } else {
    spot = below();
    goal.pitch = 0.02;
  }
}
function soar(ahead) {
  // one step in the air. Look up or down to climb or sink while you fly ahead. Over a dome you rise by yourself, around a high tower you glide
  let top = 0;
  if (me.fly) {
    const x = me.x + me.vx * H,
      z = me.z + me.vz * H,
      p = { x, z, near: list.filter((e) => e.top > me.y - 3).flatMap((e) => e.solids) };
    push(p, 3);
    const d = Math.hypot(p.x - x, p.z - z) || 1,
      k = Math.min(1, Math.max(0.1, Math.hypot(me.vx, me.vz) * H * 1.05) / d);
    me.x = x + (p.x - x) * k;
    me.z = z + (p.z - z) * k;
    for (const e of list) if (e.top < 75 && Math.hypot(e.x - me.x, e.z - me.z) < e.r + 40) top = Math.max(top, e.top + 8 - me.foot + me.up);
    me.high = clamp(me.high + ahead * Math.sin(me.pitch - LEVEL) * H, 28, 160);
  } else {
    const k = 1 - Math.exp(-H * 2.4);
    me.x += (spot[0] - me.x) * k;
    me.z += (spot[1] - me.z) * k;
    me.vx = me.vz = 0;
  }
  const v = me.fly ? clamp((Math.max(me.high, top) - me.up) * 1.2, -14, 14) : Math.min(-1.5, Math.max(-17, me.up * -1.2));
  me.rise += (v - me.rise) * (1 - Math.exp(-H * 2.6));
  me.up = Math.max(0, me.up + me.rise * H);
  if (!me.fly && !me.up) {
    me.rise = 0;
    [me.x, me.z] = spot;
  }
}
function circle() {
  // the way round the middle of the city, which stays on your right
  const m = (city.middle ??= city.nodes.reduce((s, p) => [s[0] + p[0] / city.nodes.length, s[1] + p[1] / city.nodes.length], [0, 0])),
    x = me.x - m[0],
    z = me.z - m[1],
    r = Math.hypot(x, z) || 1,
    k = clamp((r - clamp(r, 160, 380)) / 120, -1, 1);
  return [(-z - x * k) / r, (x - z * k) / r];
}

// ---- the painting: you begin in it, a click takes you to a place in the street, and P brings you back
const targets = () => (city.targets ??= [...bodies].sort((a, b) => a.r - b.r)), // a small landmark counts before the large one around it
  target = (p) => {
    const high = p[1] > land.height(p[0], p[2]) + 1; // a point on a wall or a roof belongs to the building. A point on the ground beside it does not
    return targets().find((q) => Math.hypot(q.at[0] - p[0], q.at[1] - p[2]) < q.r * (high ? 1.1 : 0.72));
  };
const trip = { k: 1, go: 0, to: null },
  above = () => art && trip.k < 1; // k: 0 at the painter's place, 1 in the street
function sight(x, z, tx, tz) {
  const l = Math.hypot(tx - x, tz - z),
    n = Math.ceil(l / 1.5);
  let hit = 0;
  for (let i = 1; i < n; i++) {
    const p = mix(x, tx, i / n),
      q = mix(z, tz, i / n);
    if ((walls.get(Math.floor(p / 32) + ":" + Math.floor(q / 32)) ?? []).some((s) => !s.r && inBox(s, p, q, 0))) hit++;
  }
  return hit * 1.5;
} // metres of houses between two places
function sights(m, x, z) {
  // what stands on your lines of sight when you look at a landmark from [x, z]: houses, trees, walls, hills, landmarks, and its own near side
  const eye = land.height(x, z) + high.up(x, z) + EYE,
    [cx, cz] = m.at,
    yaw = Math.atan2(cx - x, z - cz),
    reach = Math.hypot(cx - x, cz - z) + m.r,
    below = eye < m.foot + 1, // then the edge of its own hill hides its foot
    rays = Array.from({ length: SIGHTS }, () => []),
    put = (k, d, top) => rays[k]?.push([d, (top - eye) / d]);
  const near = new Set(),
    edge = [-1, 0, 1].map((s) => [x + Math.sin(yaw + s * SIDE) * reach, z - Math.cos(yaw + s * SIDE) * reach]),
    [xs, zs] = [0, 1].map((k) => [[x, z][k], ...edge.map((p) => p[k])].map((v) => Math.floor(v / 32)));
  for (let i = Math.min(...xs); i <= Math.max(...xs); i++)
    for (let j = Math.min(...zs); j <= Math.max(...zs); j++)
      for (const s of walls.get(i + ":" + j) ?? []) if (s.top > eye && s.of !== m) near.add(s);
  for (let k = 0; k < SIGHTS; k++) {
    const dx = Math.sin(yaw + across(k)),
      dz = -Math.cos(yaw + across(k));
    for (const s of near) {
      const d = meets(s, x, z, dx, dz);
      if (d < reach) put(k, d, s.top);
    }
    for (let d = 6; d < reach; d += 6) {
      const p = x + dx * d,
        q = z + dz * d;
      if (Math.hypot(p - cx, q - cz) > m.r || (below && free(p, q))) put(k, d, land.height(p, q) + high.up(p, q));
    }
  }
  for (const b of bodies) hide(rays, b.points, [x, eye, z], yaw);
  return { eye, yaw, below, rays, near: [...near] };
}
const UP = 0.35,
  half = () => (me.fov * 0.92 * Math.PI) / 360; // how far you look up at most, and how much you see above the middle
function tilt(m, x, z) {
  return clamp(
    Math.atan2(m.high - land.height(x, z) - EYE, Math.max(8, Math.hypot(m.at[0] - x, m.at[1] - z) - m.r * 0.5)) - half(),
    0.02,
    UP,
  );
} // looks up until the top of a landmark is in the picture
function front(m) {
  // where to stand before a landmark: the best view of it, large enough and all in your picture, rather on the side that the painter saw
  const [cx, cz] = m.at,
    doors = m.doors?.flatMap(({ at: [x, z], y, high }) => [0.3, 0.7].map((k) => [x, y + high * k, z])),
    places = [];
  for (let a = -1.4; a <= 1.4; a += 0.1)
    for (let d = m.r * 0.8; d < m.r + 110; d += 5) {
      const x = cx + Math.sin(a) * d,
        z = cz + Math.cos(a) * d;
      if (land.outside(x, z) > -6 || !stands(x, z)) continue;
      const { eye, yaw, below, rays, near } = sights(m, x, z),
        look = [[x, eye, z], yaw, tilt(m, x, z), half()];
      places.push({ x, z, a, below, wall: blocked(near, ...look), ...inPicture(m.points, ...look, rays, doors) });
    }
  const [most, low] = ["seen", "foot"].map((k) => Math.max(0.01, ...places.map((p) => p[k]))), // no side shows all of a building, so the best one counts as all
    cost = ({ a, wall, below, seen, foot, size }) =>
      (1 - seen / most) * 100 +
      (doors || below ? Math.max(0, 0.75 - foot / low) * 40 : 0) /* you want to see its door, and the top of its hill */ +
      Math.max(0, 0.6 - size) * 120 +
      Math.max(0, size - 0.85) * 200 +
      wall * 200 +
      Math.abs(a) * 26,
    { x, z } = places.sort((p, q) => cost(p) - cost(q))[0] ?? { x: cx, z: cz + m.r };
  return [x, z, Math.atan2(cx - x, z - cz), tilt(m, x, z)];
}
function arrive(m) {
  // where you land when you fly to a place
  tell("visit", { name: m.name });
  return m === bodies[0] ? city.start : (m.front ??= front(m));
}
function visit(p) {
  // the place in the street for a point of the painting
  const m = p && target(p);
  if (m) return arrive(m);
  if (!p) return city.start;
  const [x, z] = stand(p[0], p[2]);
  return beside(x, z) ?? [x, z, lookout(free, x, z)];
}
function beside(x, z) {
  // right beside a landmark you look at it
  const far = (m) => Math.hypot(m.at[0] - x, m.at[1] - z) - m.r,
    m = targets()
      .filter((q) => far(q) < 18 && !sight(x, z, mix(q.at[0], x, 0.3), mix(q.at[1], z, 0.3)))
      .sort((a, b) => far(a) - far(b))[0],
    at = m && facing(free, high.step, x, z, ...m.at);
  return at && [...at, tilt(m, at[0], at[1])];
}
function descend(at) {
  go(...at);
  trip.go = 1;
  trip.to = null;
  document.body.classList.remove("above");
}
let lately = null; // the last way that you drew. The app can make a film of it
function wander(way) {
  // down to the start of a drawn line, and along it
  const [a, b] = way.line;
  descend([...a, Math.atan2(b[0] - a[0], a[1] - b[1])]);
  Object.assign(me, { road: way, leg: 1, to: way.to, auto: true });
  lately = way;
  tell("way", { ...way.ends, metres: Math.round(FILM.metres(way.line)) });
}
function ascend() {
  if (!art || !trip.k) return;
  const h = home?.h,
    door = h && global(h, home.q.door.m, h.d / 2 + 1.6);
  leave();
  if (h) go(...visit([door[0], h.ground, door[1]])); // from where a tap on this place takes you, not along the wall
  me.auto = false;
  trip.go = -1;
}
/** To the painting, where you draw a line. If you are there already, the words that tell you how show themselves. */
function toDraw() {
  openChart(false);
  if (trip.k) ascend();
  else $("hint").animate({ scale: ["1.15", "1.15", "1"], color: ["#fcd34d", "#fcd34d", "#f7ecd2"] }, 2500);
}
function travel(dt) {
  if (!trip.go) return;
  trip.k = clamp(trip.k + (trip.go * dt * (trip.go < 0 ? 1.6 : 1)) / art.seconds, 0, 1); // up is faster: you only go there for the next place
  if (trip.k > 0 && trip.k < 1) return;
  document.body.classList.toggle("above", !trip.k);
  trip.go = 0;
  last.x = 1e9;
  if (trip.to) (trip.to.line ? wander : descend)(trip.to);
}

const H = 1 / 120;
let rest = 0,
  old = { x: 0, y: 0, z: 0 };
function step() {
  // one hundred and twentieth of a second
  old = { x: me.x, y: me.y, z: me.z };
  const on = (...k) => k.some((n) => keys.has(n)),
    fast = on("ShiftLeft", "ShiftRight"),
    speed = me.up ? (fast ? 42 : 16) : fast ? 8 : 3.1;
  let fx = (on("KeyD") ? 1 : 0) - (on("KeyA") ? 1 : 0),
    fz = (on("KeyW", "ArrowUp") ? 1 : 0) - (on("KeyS", "ArrowDown") ? 1 : 0),
    tx = 0,
    tz = 0;
  const turn = (on("ArrowRight", "KeyE") ? 1 : 0) - (on("ArrowLeft", "KeyQ") ? 1 : 0);
  goal.yaw += turn * 1.9 * H;
  if (fx || fz) {
    me.auto = false;
    const l = Math.hypot(fx, fz),
      [sx, sz] = forward();
    tx = ((sx * fz - sz * fx) / l) * speed;
    tz = ((sz * fz + sx * fx) / l) * speed;
  } else if (me.auto) {
    const w = me.up ? circle() : steer();
    if (w) {
      const l = Math.hypot(...w) || 1,
        v = me.up ? speed : Math.min(speed, 2.9 + (speed > 4 ? 5 : 0));
      tx = (w[0] / l) * v;
      tz = (w[1] / l) * v;
      if (!turn && !dragging) {
        let a = Math.atan2(w[0], -w[1]) + (me.up ? 0.6 : 0) - goal.yaw;
        a = Math.atan2(Math.sin(a), Math.cos(a));
        goal.yaw += a * (1 - Math.exp(-H * 1.7));
        goal.pitch += ((me.up ? LEVEL : 0.015) - goal.pitch) * (1 - Math.exp(-H * 0.8));
      }
    }
  }
  const k = 1 - Math.exp(-H * 10);
  me.vx += (tx - me.vx) * k;
  me.vz += (tz - me.vz) * k;
  if (me.up || me.fly) soar(fz * speed);
  else if (Math.hypot(me.vx, me.vz) > 0.01) {
    const x = me.x,
      z = me.z;
    move(me.vx * H, me.vz * H);
    if (me.auto) {
      me.stuck = Math.hypot(me.x - x, me.z - z) < 0.004 ? (me.stuck ?? 0) + H : 0;
      if (me.stuck > 1.2) {
        me.road = null;
        me.stuck = 0;
        me.vx = me.vz = 0;
      }
    }
  }
  me.foot = me.up ? Math.max(land.height(me.x, me.z), WATER) + me.up : under(me.x, me.z);
  if (home) home.k = home.q.floors.indexOf(home.q.level(me.foot - home.h.ground));
  me.y += (me.foot + EYE - me.y) * (1 - Math.exp(-H * 11));
  const e = 1 - Math.exp(-H * 16);
  me.yaw += (goal.yaw - me.yaw) * e;
  me.pitch += (goal.pitch - me.pitch) * e;
}
function go(x, z, yaw, pitch = 0.02) {
  leave();
  me.fly = false;
  me.up = me.rise = 0;
  [me.x, me.z] = stand(x, z);
  if (yaw !== undefined) {
    me.yaw = goal.yaw = yaw;
    me.pitch = goal.pitch = pitch;
    [me.x, me.z] = roomy(stands, folk?.around(me.x, me.z, air.T) ?? [], me.x, me.z, yaw);
  }
  me.foot = floor(me.x, me.z);
  me.y = me.foot + EYE;
  me.vx = me.vz = 0;
  me.road = me.to = null;
  old = { x: me.x, y: me.y, z: me.z };
  last.x = 1e9;
  folk?.again();
}

// ---- doors and rooms. One house is open at a time. Its rooms are built when its door opens, and forgotten when it is shut
let home = null,
  inns = [];
const indoors = (x, z) => {
  if (!home) return false;
  const [u, v] = local(home.h, x, z),
    { f, d } = home.h;
  return Math.abs(u) < f / 2 && v > -d / 2 && v < home.q.floors[home.k].v1 + 0.2;
};
const within = (x, z) => {
  if (!home || indoors(x, z)) return !!home;
  const [u, v] = local(home.h, x, z),
    F = home.q.floors[home.first];
  return home.k === home.first && v > F.v1 && v < home.h.d / 2 && Math.abs(u - home.q.door.m) < home.q.door.w / 2 + 0.3;
}; // indoors, or on the way through a thick wall
const under = (x, z) => {
  if (!indoors(x, z)) return floor(x, z);
  const [u, v] = local(home.h, x, z);
  return home.h.ground + home.q.floor(u, v, me.foot - home.h.ground);
};
function enter(h) {
  // opens the door of a house
  if (home?.h === h) {
    home.want = 1;
    return;
  }
  leave();
  const q = rooms(h, h.shut ?? [false, false, false]),
    first = q.floors.findIndex((F) => !F.i),
    [x, z] = global(h, q.door.m, h.d / 2 - 0.13),
    s = q.door.m > 0 ? 1 : -1,
    w = q.door.w;
  home = {
    h,
    q,
    first,
    k: first,
    x,
    z,
    s,
    own: [h.solid, h.steps?.shut].flat(),
    want: 1,
    turn: 0,
    mesh: [],
    lamps: [],
    parts: [],
    glow: [],
    next: 0,
    todo: [first, ...q.floors.keys()].filter((k, i, l) => l.indexOf(k) === i),
    solids: q.floors.map((F) =>
      F.solids.map(([a, b, c, e]) => {
        const y = Math.max(0, F.y),
          m = global(h, (a + b) / 2 + h.lean[0] * y, (c + e) / 2 + h.lean[1] * y);
        return { x: m[0], z: m[1], a: h.a, w: (b - a) / 2, d: (e - c) / 2 };
      }),
    ),
  };
  const pair = w > 1.6,
    tall = h.thick ? q.door.y1 - 0.02 : 2.05,
    wide = pair ? w / 2 : w;
  home.leaf = (pair ? [1, -1] : [s]).map((s) => {
    D3.frame(0, 0, 0, 0);
    {
      const m = h.leaf?.m ?? mat(L.door, [1.2, 1.1, 1]),
        a = s > 0 ? -wide : 0,
        b = s > 0 ? 0 : wide,
        uv = h.thick ? null : h.leaf?.flip ? [0, 0, 1, 0, 1, 1, 0, 1] : [1, 0, 0, 0, 0, 1, 1, 1];
      D3.quad([a, 0.02, 0.03], [b, 0.02, 0.03], [b, tall, 0.03], [a, tall, 0.03], m, uv, 0.5);
      D3.quad([b, 0.02, -0.03], [a, 0.02, -0.03], [a, tall, -0.03], [b, tall, -0.03], m, uv, 0.3);
      D3.box(a, b, 0.02, tall, -0.03, 0.03, mat(L.wood, [0.8, 0.7, 0.6]), "fb", "y", 0.3);
      if (h.thick)
        for (const y of [0.3, tall - 0.5])
          for (const z of [-0.045, 0.03])
            D3.box(a + 0.05, b - 0.05, y, y + 0.14, z, z + 0.015, mat(L.wood, [0.34, 0.34, 0.38]), "", "u", 0.5);
    }
    const o = D3.take(),
      [hx, hz] = global(h, q.door.m + (s * w) / 2, h.d / 2 - 0.15);
    for (let i = 3; i < o.K.length; i += 4) o.K[i] = 254; // it takes the paint of the shut door along (LEAF in glsl.mjs)
    return { m: shape(o, 0, 0), s, hx, hz };
  });
  swing();
  U.gate.value.set(x, h.ground + (h.thick ? tall / 2 : 1), z, h.a);
  U.gateS.value.set(h.thick ? w / 2 + 0.05 : 0.68, h.thick ? tall / 2 + 0.4 : 2.4);
  U.pit.value.set(h.x, h.z, Math.cos(h.a), Math.sin(h.a));
  U.pitS.value.set(h.f / 2 - 0.02, h.d / 2 - 0.02);
  if (h.thick) U.den.value.set(h.d / 2 - h.thick, h.ground, h.ground + h.levels[0].y1, q.door.m);
  furnish();
  lampsAndSmoke();
}
function furnish() {
  // one storey for each picture. A hall comes in parts: first its things and lamps, then the light on each part
  const { h, q, parts, glow } = home,
    k = home.todo[0],
    F = q.floors[k];
  if (home.next >= 0) {
    glow.push(...drawLevel(D3, q, k, home.next));
    parts.push(D3.take(h.x, h.z));
    home.next = F.next;
    if (F.plan) return;
  }
  (home.mesh[k] ??= []).push(shape(daylight(q, k, parts.shift(), h.x, h.z, glow), h.x, h.z));
  for (const s of suns) s.old = true;
  if (!parts.length) {
    home.lamps.push(...glow.splice(0));
    home.todo.shift();
    home.next = 0;
  }
}
function swing() {
  for (const { m, s, hx, hz } of home.leaf) {
    m.position.set(hx, home.h.ground + home.h.levels[0].y0, hz);
    m.rotation.y = -home.h.a + (s > 0 ? -1 : 1) * Math.min(home.turn, home.h.thick ? 1.53 : 9);
    m.updateMatrix();
    m.updateMatrixWorld(true);
  }
}
function leave() {
  if (!home) return;
  home.mesh.flat().forEach(drop);
  home.leaf.forEach((l) => drop(l.m));
  home = null;
  U.pitS.value.set(0, 0);
  U.gate.value.y = -999;
  U.den.value.y = 1e9;
  for (const s of suns) s.old = true;
}
const reach = (door) => Math.max(2.5, door.y1); // a high door opens before it fills your view
function doors(dt) {
  // opens what you walk to, and shuts it behind you
  if (home) {
    if (home.todo.length) furnish();
    const t = home.todo[0] === home.first ? 0 : home.want * 1.72,
      was = home.turn;
    home.turn += clamp((t - was) * (1 - Math.exp(-dt * (home.want ? 5 : 7))), -2.2 * dt, 2.2 * dt);
    if (Math.abs(home.turn - was) > 0.0005) swing();
    if (!indoors(me.x, me.z)) {
      const d = Math.hypot(me.x - home.x, me.z - home.z);
      if ((d > reach(home.q.door) + 0.9 || me.auto) && !within(me.x, me.z)) home.want = 0;
      if (!home.want && home.turn < 0.03) leave();
    }
    for (const [k, l] of home?.mesh.entries() ?? []) for (const m of l ?? []) m.visible = Math.abs(k - home.k) < 2;
  }
  if (me.auto || me.up || indoors(me.x, me.z) || tick % 3) return;
  const [fx, fz] = forward();
  let best = null,
    top = 1e9;
  const look = (h) => {
    const q = (h.gate ??= (() => {
        const e = h.holes.find((o) => o.kind === "door");
        return [...global(h, e.m, h.d / 2), reach(e)];
      })()),
      dx = q[0] - me.x,
      dz = q[1] - me.z,
      d = Math.hypot(dx, dz);
    if (d >= Math.min(top, q[2]) || Math.abs(me.foot - h.ground) > 1.2 || local(h, me.x, me.z)[1] < h.d / 2) return;
    if (-(fx * Math.cos(h.a) + fz * Math.sin(h.a)) < 0.55 || (d > 0.8 && (fx * dx + fz * dz) / d < 0.8)) return;
    top = d;
    best = h;
  };
  for (const c of cells.values()) if (c.d < 16) for (const h of c.plans) look(h);
  for (const h of inns) look(h);
  if (best) enter(best);
}

// ---- lamps, smoke, names
const smoke = (() => {
  const n = 48,
    g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const at = new THREE.InstancedBufferAttribute(new Float32Array(n * 6 * 4), 4),
    age = new THREE.InstancedBufferAttribute(new Float32Array(n * 6), 1);
  for (let i = 0; i < n * 6; i++) age.array[i] = (i % 6) / 6;
  g.setAttribute("at", at);
  g.setAttribute("age", age);
  g.instanceCount = n * 6;
  const o = new THREE.Mesh(
    g,
    new THREE.ShaderMaterial({ uniforms: U, vertexShader: G.SMOKE_V, fragmentShader: G.SMOKE_F, transparent: true, depthWrite: false }),
  );
  o.frustumCulled = false;
  o.renderOrder = 5;
  scene.add(o);
  return { n, at };
})();
function closest(all, n, limit) {
  const l = [];
  for (const p of all) {
    const d = Math.hypot(p[0] - me.x, p[1] - me.y, p[2] - me.z);
    if (d < limit) l.push([d, p]);
  }
  l.sort((a, b) => a[0] - b[0]);
  const end = Math.min(limit, l[n]?.[0] ?? limit);
  return l.slice(0, n).map(([d, p]) => [p, 1 - (d / end) ** 4]);
} // the strength goes to nothing before the next one takes the place
function lampsAndSmoke() {
  const a = [...fixed],
    b = [...chimneys];
  for (const c of cells.values()) {
    if (c.d < 45) a.push(...c.lamps);
    if (c.d < 190) b.push(...c.smoke);
  }
  const own = home ? closest(home.lamps, 6, 13) : [],
    l = [...own.map(([p, k]) => [p, -k * p[3]]), ...closest(a, 8 - own.length, 42)];
  U.lamps.value.forEach((v, i) => (l[i] ? v.set(l[i][0][0], l[i][0][1], l[i][0][2], l[i][1]) : v.set(0, -99, 0, 0)));
  const s = closest(b, smoke.n, 190);
  for (let i = 0; i < smoke.n * 6; i++) {
    const q = s[(i / 6) | 0];
    smoke.at.setXYZW(i, ...(q ? [...q[0], q[1]] : [0, -99, 0, 0]));
  }
  smoke.at.needsUpdate = true;
}
const view = () => ({ yaw: me.yaw, pitch: me.pitch, half: Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) });
let named = "",
  told = "";
function who() {
  // the person that you look at, and the hour
  const p = chart.on || me.up > 3 ? null : folk.facing(view()),
    lines = p ? [folk.life.called(p), p.job + ", " + folk.life.says(p, air.T), folk.life.talk(p, air.T)] : [],
    t = lines.join();
  if (t !== named) {
    named = t;
    $("who").classList.toggle("on", !!p);
    lines.forEach((s, i) => ($("who").children[i].textContent = s));
  }
  const h = clock(air.T) + (air.now[1] > 0.4 ? (air.snow > 0.5 ? ", snow" : ", rain") : air.now[2] > 0.4 ? ", smog" : air.now[0] > 0.4 ? ", clouds" : "");
  if (h !== told) {
    told = h;
    $("hour").textContent = h[0].toUpperCase() + h.slice(1);
  }
}
let where = "";
function name() {
  const o = land.outside(me.x, me.z);
  let a = "",
    b = "";
  if (o < 6) {
    let d = 9;
    for (const s of city.streets)
      for (let i = 1; i < s.line.length; i++) {
        const q = near(me.x, me.z, ...s.line[i - 1], ...s.line[i])[0] - s.wide / 2;
        if (q < d) {
          d = q;
          a = s.name;
        }
      }
    for (const q of city.squares) if (inside(q.line, me.x, me.z)) a = q.name;
    if (d > 1.5 && !city.squares.some((q) => q.name === a))
      a = bodies.find((q) => Math.hypot(q.at[0] - me.x, q.at[1] - me.z) < q.r)?.name ?? "";
    b = city.districts[partAt(me.x, me.z)]?.name ?? city.outside;
  } else {
    b = city.outside;
    const i = Math.floor(me.x / 900),
      j = Math.floor(me.z / 900);
    for (let u = -1; u < 2; u++)
      for (let v = -1; v < 2; v++) {
        const s = country.get(i + u, j + v);
        if (s.on && Math.hypot(s.x - me.x, s.z - me.z) < 60 + s.homes * 6) a = s.name;
      }
  }
  if (me.up > 5) a = "";
  if (indoors(me.x, me.z)) {
    b = a || b;
    a = home.h.name ?? (home.h.keeper && home.h.keeper !== home.q.use ? "The " + home.h.keeper : CALLED[home.q.use]);
  }
  const t = a && a !== b ? a + "|" + b : b;
  if (t !== where) {
    where = t;
    const [p, q] = t.split("|");
    $("street").textContent = p;
    $("part").textContent = q ?? "";
  }
}

// ---- the map, drawn from the same data as the streets
const chart = { on: false, x: 0, z: 0, k: 0.5 };
let sheet = null;
const lay = (p, l, shut = true) => {
    l.forEach(([x, z], i) => (i ? p.lineTo(x, z) : p.moveTo(x, z)));
    if (shut) p.closePath();
    return p;
  },
  plate = (p, x, z, a, f, d) => {
    const c = Math.cos(a),
      n = Math.sin(a);
    lay(
      p,
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([s, t]) => [x + (n * s * f + c * t * d) / 2, z + (n * t * d - c * s * f) / 2]),
    );
  };
function makeSheet() {
  const N = () => new Path2D(),
    o = {
      homes: N(),
      big: N(),
      plots: N(),
      squares: N(),
      trees: N(),
      towers: N(),
      water: city.water.reduce((p, q) => lay(p, q), N()),
      wall: lay(N(), city.wall),
      parts: {},
    };
  for (const [x, z, a, f, d, , part] of city.houses) {
    plate(o.homes, x / 10, z / 10, a / 1000, f / 100, d / 100);
    const q = (o.parts[part] ??= [0, 0, 0]);
    q[0] += x / 10;
    q[1] += z / 10;
    q[2]++;
  }
  for (const q of city.places) {
    if (q.plot) lay(o.plots, q.plot);
    if (q.at && q.size[0]) plate(o.big, ...q.at, q.a ?? Math.PI / 2, q.size[0], q.size[1]);
  }
  for (const q of bodies) {
    o.big.moveTo(q.at[0] + q.r * 0.62, q.at[1]);
    o.big.arc(...q.at, q.r * 0.62, 0, 7);
  }
  for (const q of city.squares) lay(o.squares, q.line);
  for (const [x, z, s] of [...city.trees, ...(city.forest?.trees ?? [])]) {
    o.trees.moveTo(x / 10 + s / 40, z / 10);
    o.trees.arc(x / 10, z / 10, s / 40, 0, 7);
  }
  for (const [x, z] of [...city.towers, ...(city.ring?.towers ?? []), ...city.gates.map((g) => g.at)]) {
    o.towers.moveTo(x + 5.5, z);
    o.towers.arc(x, z, 5.5, 0, 7);
  }
  return o;
}
function drawChart() {
  const o = (sheet ??= makeSheet()),
    c = $("chart"),
    g = c.getContext("2d"),
    r = Math.min(2, devicePixelRatio),
    w = innerWidth,
    h = innerHeight,
    k = chart.k,
    X = (x) => (x - chart.x) * k + w / 2,
    Z = (z) => (z - chart.z) * k + h / 2,
    R = Math.min(5200, Math.max(w, h) / k);
  if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) {
    c.width = Math.round(w * r);
    c.height = Math.round(h * r);
  }
  const fill = (p, color, line, wide = 1) => {
      if (color) {
        g.fillStyle = color;
        g.fill(p, "evenodd");
      }
      if (line) {
        g.strokeStyle = line;
        g.lineWidth = wide;
        g.stroke(p);
      }
    },
    way = (l, color, wide) => {
      g.strokeStyle = color;
      g.lineWidth = Math.max(1 / k, wide);
      g.stroke(lay(new Path2D(), l, false));
    };
  g.setTransform(r, 0, 0, r, 0, 0);
  g.fillStyle = "#cdbf8c";
  g.fillRect(0, 0, w, h);
  g.setTransform(r * k, 0, 0, r * k, r * X(0), r * Z(0));
  g.lineCap = g.lineJoin = "round";
  fill(o.wall, "#e6d5a6");
  const flow = (a, b) => {
    if (b <= a || !city.stream) return;
    const up = [],
      down = [],
      n = Math.ceil(Math.max(2, (b - a) / 25));
    for (let i = 0; i <= n; i++) {
      const x = mix(a, b, i / n),
        s = land.stream(x),
        e = city.stream.half * Math.hypot(1, (land.stream(x + 2) - land.stream(x - 2)) / 4);
      up.push([x, s - e]);
      down.unshift([x, s + e]);
    }
    fill(lay(new Path2D(), [...up, ...down]), "#7fa39b");
  };
  flow(chart.x - R, land.west + 8);
  flow(land.east - 8, chart.x + R);
  fill(o.water, "#7fa39b");
  const seen = new Set();
  for (let x = -R; x <= R; x += 1500)
    for (let z = -R; z <= R; z += 1500)
      for (const q of country.around(chart.x + x, chart.z + z, 900))
        if (!seen.has(q)) {
          seen.add(q);
          way(q.line, "#a98a58", q.wide);
        }
  for (const s of city.streets) way(s.line, "#f3e8c9", s.wide);
  fill(o.squares, "#f3e8c9");
  fill(o.plots, "#d6c894", "#a58d5c", 0.6);
  fill(o.trees, "#8f9f62");
  fill(o.homes, "#bf8b5e", k > 0.6 ? "#7a5030" : null, 0.35);
  fill(o.big, "#2f7a73", "#174b47", 0.8);
  fill(o.wall, null, "#54412c", 4);
  fill(o.towers, "#54412c");
  // names. One that would cover another one is left out until you zoom in. Places come first, then districts, streets and villages
  g.setTransform(r, 0, 0, r, 0, 0);
  g.textAlign = "center";
  g.textBaseline = "middle";
  const serif = "'Hoefler Text', Palatino, Georgia, serif",
    taken = new Set(),
    word = (t, x, y, size, look, color, turn = 0, gap = 0) => {
      if (x < -200 || y < -50 || x > w + 200 || y > h + 50) return true;
      g.save();
      g.font = look + " " + size + "px " + serif;
      g.letterSpacing = gap + "px";
      const l = g.measureText(t).width / 2,
        c = Math.cos(turn),
        s = Math.sin(turn),
        under = [];
      for (let u = -l; u < l + 8; u += 8)
        for (const v of [-0.5, 0, 0.5]) {
          const a = Math.min(u, l),
            b = v * size;
          under.push(Math.round((x + a * c - b * s) / 8) + ":" + Math.round((y + a * s + b * c) / 8));
        }
      const free = !under.some((q) => taken.has(q));
      if (free) {
        for (const q of under) taken.add(q);
        g.translate(x, y);
        g.rotate(turn);
        g.lineWidth = 3.5;
        g.strokeStyle = "#ecdfbbd0";
        g.strokeText(t, 0, 0);
        g.fillStyle = color;
        g.fillText(t, 0, 0);
      }
      g.restore();
      return free;
    };
  if (k > 0.5)
    for (const q of [...city.places, ...bodies.map((m) => ({ name: m.name, at: m.at, size: [m.r, m.r] }))]) {
      const [x, z] = q.at ?? q.plot.reduce((s, p) => [s[0] + p[0] / q.plot.length, s[1] + p[1] / q.plot.length], [0, 0]);
      const e = (Math.max(...q.size.slice(0, 2)) * k) / 2 + 9;
      for (const y of [e, -e, 0]) if (word(q.name, X(x), Z(z) + y, clamp(9 + 3 * k, 11, 15), "600", "#123f3b")) break;
    }
  if (k < 1.5)
    for (const [q, [x, z, n]] of Object.entries(o.parts))
      word(city.districts[q].name.toUpperCase(), X(x / n), Z(z / n), clamp(9 + 7 * k, 10, 17), "", "#6d4420", 0, 3);
  if (k > 1.15)
    for (const s of city.streets) {
      const l = s.line;
      let all = 0;
      const long = l.map((p, i) => (all += i ? Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0)),
        on = (t) => {
          let i = 1;
          while (i < l.length - 1 && long[i] < t * all) i++;
          const q = (t * all - long[i - 1]) / (long[i] - long[i - 1] || 1);
          return [mix(l[i - 1][0], l[i][0], q), mix(l[i - 1][1], l[i][1], q)];
        };
      g.font = "13px " + serif;
      if (all * k < g.measureText(s.name).width * 1.25) continue;
      const [a, m, b] = [0.38, 0.5, 0.62].map(on);
      let t = Math.atan2(b[1] - a[1], b[0] - a[0]);
      if (Math.abs(t) > Math.PI / 2) t -= Math.sign(t) * Math.PI;
      word(s.name, X(m[0]), Z(m[1]), 13, "", "#5b3c1d", t);
    }
  for (let i = Math.floor((chart.x - R) / 900); i <= (chart.x + R) / 900; i++)
    for (let j = Math.floor((chart.z - R) / 900); j <= (chart.z + R) / 900; j++) {
      const s = country.get(i, j);
      if (!s.on) continue;
      g.fillStyle = "#4a2f16";
      g.beginPath();
      g.arc(X(s.x), Z(s.z), 3.5, 0, 7);
      g.fill();
      if (k > 0.06) word(s.name, X(s.x), Z(s.z) - 11, 15, "italic", "#4a2f16");
    }
  g.save();
  g.translate(X(me.x), Z(me.z));
  g.rotate(me.yaw);
  g.beginPath();
  g.moveTo(0, -17);
  g.lineTo(10, 11);
  g.lineTo(0, 5);
  g.lineTo(-10, 11);
  g.closePath();
  g.fillStyle = "#b3261e";
  g.strokeStyle = "#fff6df";
  g.lineWidth = 3;
  g.stroke();
  g.fill();
  g.restore();
}
function openChart(on) {
  chart.on = on;
  $("chart").hidden = $("tip").hidden = !on;
  $("help").hidden = $("note").hidden = on;
  $("name").style.visibility = on ? "hidden" : "";
  if (on) {
    chart.k = Math.max(Math.min(innerWidth / city.ground[2], innerHeight / city.ground[3]) * 1.5, 0.3);
    const keep = (v, a, l, s) => (v < a || v > a + l ? v : l < s ? a + l / 2 : clamp(v, a + s / 2, a + l - s / 2));
    chart.x = keep(me.x, city.ground[0], city.ground[2], innerWidth / chart.k);
    chart.z = keep(me.z, city.ground[1], city.ground[3], innerHeight / chart.k);
    drawChart();
  }
  keys.clear();
}

// ---- mouse and keys
let dragging = false,
  started = false,
  film = null;
const begin = () => {
  if (started || !loaded) return;
  started = true;
  if (above() && !trip.go) descend(city.start);
  if (!noise && tunes)
    try {
      noise = sound(tunes, { me, folk, air, land, global, inside: () => (home && indoors(me.x, me.z) ? home : null) });
    } catch (e) {
      console.warn("No sound:", e);
      tunes = null;
    }
  document.body.classList.add("walk");
};
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.code;
  if (/^(Key[WASDQE]|Arrow|Space|Enter|Shift)/.test(k)) {
    if (k !== "Shift" && !/^Shift/.test(k)) {
      begin();
      e.preventDefault();
    }
    if (!chart.on) keys.add(k);
    if (!e.repeat && (k === "Space" || k === "Enter") && loaded && !chart.on) toggle();
  }
  if (e.repeat) return;
  if (k === "KeyF" && loaded) {
    begin();
    toggle();
  }
  if (k === "KeyV" && loaded && !chart.on) {
    begin();
    fly();
  }
  if (k === "KeyP" && loaded && !chart.on) {
    trip.k ? ascend() : descend(city.start);
  }
  if (k === "KeyM" && loaded && !above()) {
    begin();
    openChart(!chart.on);
  }
  if (k === "Escape" && chart.on) openChart(false);
  if (k === "KeyR" && started) record();
  if (k === "KeyT" && started) air.rate = 60;
  if (k === "KeyN" && started) hush();
  if (k === "KeyZ" && started) air.pick = (air.pick + 1) % (air.names.length + 1);
  if (k === "KeyH") $("help").classList.toggle("gone");
});
function toggle() {
  if (within(me.x, me.z)) {
    const h = home.h;
    go(...global(h, home.q.door.m, h.d / 2 + 1.6), h.a + Math.PI / 2);
  }
  me.auto = !me.auto;
  me.road = me.to = null;
} // from a room it starts in front of the door
addEventListener("keyup", (e) => {
  keys.delete(e.code);
  if (e.code === "KeyT") air.rate = 1;
});
addEventListener("blur", () => {
  keys.clear();
  air.rate = 1;
});
const under_ = (e) =>
  meant(
    (x, y) => art.pick(((e.clientX + x) / innerWidth) * 2 - 1, 1 - ((e.clientY + y) / innerHeight) * 2),
    target,
    e.pointerType === "mouse" ? 8 : 20,
  ); // the point of the city under the mouse or the finger
const called = (p) =>
  (
    p &&
    (target(p) ??
      city.squares.find((q) => inside(q.line, p[0], p[2])) ??
      city.gates.find((g) => Math.hypot(g.at[0] - p[0], g.at[1] - p[2]) < 20))
  )?.name ?? ""; // the name of this point of the city, if it has one
function point(e) {
  const p = under_(e),
    o = $("sign");
  o.textContent = called(p);
  o.style.translate = `${Math.min(e.clientX, innerWidth - o.offsetWidth - 32)}px ${Math.max(e.clientY, 44)}px`; // the whole name stays in the window
  $("view").style.cursor = p ? "pointer" : "";
}
function drawn(from, to) {
  // the line of the walk between two points of the painting, or null
  const at = from && to && visit(to),
    way = at && walkway(visit(from), at);
  if (way) gold.show(way.line);
  document.body.classList.toggle("line", !!way);
  return way && { ...way, to: at, ends: { from: called(from), to: called(to) } };
}
{
  let p = null,
    from = null,
    moved = 0;
  const v = $("view"),
    c = $("chart");
  document.addEventListener("pointerdown", (e) => {
    if (e.button || e.target.closest("button,a")) return;
    if (loaded && above()) {
      if (trip.go < 1 && trip.k < 0.15 && !e.target.closest("#card")) {
        from = { p: under_(e), x: e.clientX, y: e.clientY };
        gold?.hide();
        document.body.classList.remove("line");
      } else if (!trip.go) begin();
      return;
    }
    begin();
    p = [e.clientX, e.clientY];
    moved = 0;
    dragging = !chart.on;
  });
  addEventListener("pointermove", (e) => {
    if (loaded && above()) {
      if (!trip.k && !trip.go) point(e);
      if (from && (from.long ||= Math.hypot(e.clientX - from.x, e.clientY - from.y) > 14)) drawn(from.p, under_(e));
      return;
    }
    if (!p) return;
    const dx = e.clientX - p[0],
      dy = e.clientY - p[1];
    p = [e.clientX, e.clientY];
    moved += Math.abs(dx) + Math.abs(dy);
    if (chart.on) {
      chart.x -= dx / chart.k;
      chart.z -= dy / chart.k;
      drawChart();
    } else if (started) {
      const k = (0.0034 * 900) / innerHeight;
      goal.yaw -= dx * k;
      goal.pitch = clamp(goal.pitch + dy * k, -1.3, 1.45);
    }
  });
  const up = (e) => {
    if (from && e.type === "pointerup" && loaded && above()) {
      const way = from.long && drawn(from.p, under_(e)),
        to = way || visit(under_(e));
      started || begin();
      if (trip.go < 0)
        trip.to = to; // in the last second of the way up: first the picture comes to rest
      else (way ? wander : descend)(to);
      $("sign").textContent = "";
    }
    from = null;
    if (p && chart.on && moved < 5 && e.type === "pointerup" && e.target === c) {
      go((e.clientX - innerWidth / 2) / chart.k + chart.x, (e.clientY - innerHeight / 2) / chart.k + chart.z);
      openChart(false);
    }
    p = null;
    dragging = false;
  };
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
  addEventListener(
    "wheel",
    (e) => {
      if (!loaded) return;
      begin();
      if (chart.on) {
        const k = clamp(chart.k * Math.exp(-e.deltaY * 0.0016), 0.05, 5),
          q = 1 / chart.k - 1 / k;
        chart.x += (e.clientX - innerWidth / 2) * q;
        chart.z += (e.clientY - innerHeight / 2) * q;
        chart.k = k;
        drawChart();
      }
    },
    { passive: true },
  );
  v.addEventListener("contextmenu", (e) => e.preventDefault());
}
$("go").onclick = () => begin();
$("walk").onclick = () => {
  begin();
  if (loaded && !trip.k && !trip.go) descend(city.start);
};
addEventListener("pointerup", () => noise?.c.resume()); // a finger may start the sound only when it lets go

$("map").onclick = () => {
  begin();
  if (loaded) openChart(!chart.on);
};
$("self").onclick = () => {
  begin();
  if (loaded) toggle();
};
$("fly").onclick = () => {
  begin();
  if (loaded) fly();
};
$("back").onclick = () => {
  if (loaded) trip.k ? ascend() : descend(city.start);
};
$("rec").onclick = () => record();
const hush = () => {
  if (noise) $("mute").classList.toggle("off", !noise.toggle());
};
$("mute").onclick = hush;
function record() {
  if (film) return film.stop();
  const type = [
      "video/mp4;codecs=avc1.640033,mp4a.40.2",
      "video/mp4;codecs=avc1.640033,opus",
      "video/mp4",
      "video/webm;codecs=vp9,opus",
      "video/webm",
    ].find((t) => MediaRecorder.isTypeSupported(t)),
    s = $("view").captureStream(60);
  if (noise) s.addTrack(noise.stream.getAudioTracks()[0]);
  const r = new MediaRecorder(s, { mimeType: type, videoBitsPerSecond: 24e6 }),
    parts = [];
  r.ondataavailable = (e) => parts.push(e.data);
  r.onstop = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(parts, { type }));
    a.download = "city-walk." + (type.includes("mp4") ? "mp4" : "webm");
    a.click();
    film = null;
    document.body.classList.remove("rec");
  };
  r.start(1000);
  film = r;
  document.body.classList.add("rec");
}

// ---- pictures
const stats = { ms: [], work: 0 };
let before = 0,
  tick = 0,
  sky,
  sea;
const most = +(new URLSearchParams(location.hash.slice(1)).get("most") ?? (slow ? 4e5 : 3.8e6)); // pixels of one picture. The live painter asks for less
function resize() {
  const r = Math.min(devicePixelRatio, 2, Math.sqrt(most / (innerWidth * innerHeight)));
  renderer.setPixelRatio(r);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  me.fov = clamp(62 / Math.sqrt(Math.min(1.78, camera.aspect) / 1.78), 50, 82);
  lens(above() ? camera.fov : me.fov);
  if (chart.on) drawChart();
}
function lens(fov) {
  camera.fov = fov;
  camera.updateProjectionMatrix();
  U.focal.value.y = renderer.domElement.height / 2 / Math.tan((fov * Math.PI) / 360);
}
function look(f = 1) {
  let c = { x: mix(old.x, me.x, f), y: mix(old.y, me.y, f), z: mix(old.z, me.z, f), yaw: me.yaw, pitch: me.pitch, fov: me.fov };
  if (above()) c = flight(trip.k, art.pose(camera.aspect), c);
  if (c.fov !== camera.fov) lens(c.fov);
  const n = nearest(c.y),
    f_ = Math.max(2600, Math.hypot(c.x, c.y, c.z) + 1800);
  /* a painter can stand kilometres away */ if (n !== camera.near || f_ !== camera.far) {
    camera.near = n;
    camera.far = f_;
    camera.updateProjectionMatrix();
  }
  camera.position.set(c.x, c.y, c.z);
  camera.rotation.set(c.pitch, -c.yaw, 0, "YXZ");
  camera.updateMatrixWorld();
  sky.position.copy(camera.position);
  sky.updateMatrixWorld();
  sea.position.set(Math.round(clamp(c.x, -900, 900) / 50) * 50, WATER, Math.round(clamp(c.z, -900, 900) / 50) * 50);
  /* it stays around the city, also when the painter stands far away */ sea.updateMatrixWorld();
}
function frame(now) {
  const dt = Math.min(0.1, (now - before) / 1000 || 0);
  before = now;
  travel(dt);
  gold?.tick(dt, trip.k);
  document.body.classList.toggle("away", !!above()); // names and help belong to the street
  if (!chart.on && !above()) {
    rest += dt;
    while (rest >= H) {
      step();
      rest -= H;
    }
  }
  if (!U.time.still) U.time.value += dt;
  hour(dt);
  if (!chart.on) folk.tick(dt, air.T, home, view(), air.rate > 1);
  if (tick % 6 === 0) who();
  noise?.tick(dt);
  if (Math.hypot(me.x - last.x, me.z - last.z) > 2.5 || tick % 20 === 0) {
    last.x = me.x;
    last.z = me.z;
    survey();
    paint.near(me.x, me.z);
  }
  const t = performance.now();
  work(started ? 3 : 8);
  stats.work = Math.max(stats.work, performance.now() - t);
  fade(dt);
  doors(dt);
  if (tick % 8 === 0) lampsAndSmoke();
  if (tick % 30 === 0) name();
  tick++;
  look(rest / H);
  aim();
  if (!chart.on) draw();
  stats.ms.push(dt * 1000);
  if (stats.ms.length > 36000) stats.ms.splice(0, 18000);
}

async function coat(p) {
  // a painted view that belongs to the city: the picture, and a second one with the distance of each point (red, green) and where the paint counts (blue)
  const read = async (name) => {
    const m = await picture(name);
    const g = new OffscreenCanvas(p.w, p.h).getContext("2d", { willReadFrequently: true });
    g.drawImage(m, 0, 0, p.w, p.h);
    return g.getImageData(0, 0, p.w, p.h).data;
  };
  const files = await Promise.all([read(p.id + ".jpg"), read(p.id + ".png")]);
  paint.add({ name: p.id, w: p.w, h: p.h, ...V.unpack(...files), ...paint.lens(p) });
  U.painted.value = 1;
}

// ---- the app around this page asks for a view that a painter can paint, and hangs the painted view on the walls
const LEAST_SEEN = 0.004; // share of a view that a landmark needs to count
function shows(v) {
  // the landmarks in a view, the largest first. Only those with some points in their circle are looked at closely, because that takes a new drawing
  const at = paint.place(v),
    some = [];
  for (let y = 4; y < v.h; y += 8) for (let x = 4; x < v.w; x += 8) if (v.data[(y * v.w + x) * 4] > 0) some.push(at(y * v.w + x));
  const near = (m) => some.filter(([x, , z]) => Math.hypot(x - m.at[0], z - m.at[1]) < m.r).length * 64 > LEAST_SEEN * v.w * v.h;
  return bodies
    .flatMap((m, model) => (near(m) ? { model, name: m.name, ...V.part(window.city.shown(m, v), v.w) } : []))
    .filter((q) => q.share > LEAST_SEEN)
    .sort((a, b) => b.share - a.share);
}
function png(data) {
  const c = document.createElement("canvas");
  c.width = V.SIZE.w;
  c.height = V.SIZE.h;
  c.getContext("2d").putImageData(new ImageData(data, c.width, c.height), 0, 0);
  return c.toDataURL("image/png");
}
function lighted(T, pick, now) {
  // another hour with all that follows from it: people, lamps, shadows and the picture. Without weather it is the usual weather of the hour
  [air.T, air.pick, air.now] = [T, pick, now ?? air.now];
  hour(0, !now);
  window.city.people();
  lampsAndSmoke();
  look();
  aim(true);
  draw();
}
function take({ id }) {
  if (home || above() || trip.go) throw Error("Go into the street first.");
  const keep = [air.T, air.pick, air.now];
  finish();
  folk.clearing(6); // nobody stands right before the painter
  lighted(...painted());
  const from = { at: camera.position.toArray(), yaw: me.yaw, pitch: me.pitch, fov: Math.min(camera.fov, 62), ...V.SIZE },
    bare = paint.see(from),
    all = paint.see({ ...from, all: true, distance: false }),
    got = V.view(from, { bare, all, half: paint.half(bare.data), shows: shows(bare) }, png);
  folk.clearing(0);
  lighted(...keep);
  tell("view", { id, view: got });
}
async function hang(q) {
  const p = V.plate(q.plate);
  if (!paint.plates.some((o) => o.name === p.id))
    await coat(p).catch(() => {
      throw Error("The painted view did not arrive.");
    });
  lighted(...painted()); // so you see it at once
  tell("hung", { id: p.id });
}
// The pictures of a film: the last way that you drew once more, with a camera of its own (film.mjs)
const HELD = ["keydown", "pointerdown", "pointermove", "click", "wheel", "resize"],
  hold = (e) => e.stopImmediatePropagation(); // you cannot touch the city while the film is made
function inTheWay(list) {
  // who stands before the camera, within 24 m at the start and within 9 m later, or steps aside for it. All others stay in the picture
  const close = (p, { x, z, yaw }, n) => {
    const s = folk.life.state(p, air.T + n / FILM.PER / HOUR),
      [a, b] = [s.x - x, s.z - z],
      d = Math.hypot(a, b);
    return !s.inside && (d < 4 || (d < (n ? 9 : 24) && a * Math.sin(yaw) - b * Math.cos(yaw) > 0.6 * d));
  };
  return new Set(folk.life.people.filter((p) => list.some((q, n) => n % 10 === 0 && close(p, q, n))));
}
const KEY = [0, FILM.HALF - 1, FILM.PICTURES - 1]; // the first picture, the middle one and the last one
async function roll(id, list) {
  const pictures = [],
    seen = [],
    dt = 1 / FILM.PER;
  for (const [n, q] of list.entries()) {
    if (document.hidden) throw Error("The film stopped because you left this tab. Please try again.");
    Object.assign(me, q);
    U.time.value += dt;
    hour(dt);
    folk.tick(dt, air.T, home, view(), false, true);
    paint.near(me.x, me.z);
    survey();
    while (work(200)) survey();
    fade(dt);
    lampsAndSmoke();
    look();
    aim(true);
    draw();
    pictures.push(FILM.develop(renderer.domElement, 0.75)); // at once: the browser empties the canvas after it showed it
    if (renderer.getContext().isContextLost()) throw Error("The graphics card stopped. Please load the page again."); // nobody pays for black pictures
    if (KEY.includes(n)) seen.push(shows(paint.see({ at: camera.position.toArray(), ...q, fov: camera.fov, ...V.SIZE, picture: false })));
    if (n % 8 === 0) tell("filming", { id, done: n / list.length });
    await new Promise((r) => setTimeout(r)); // the page shows the picture and the number
  }
  return { pictures, seen: seen.map((l) => l.map((m) => m.name)) };
}
async function shoot({ id }) {
  if (!lately?.to) throw Error("Draw a line in the painting first.");
  const back = [{ ...me }, { ...trip }];
  for (const n of HELD) addEventListener(n, hold, true);
  document.body.classList.add("filming");
  renderer.setAnimationLoop(null);
  try {
    Object.assign(trip, { k: 1, go: 0 });
    gold?.tick(0, 1); // no golden line in the street
    renderer.setPixelRatio(1);
    renderer.setSize(1920, 1080, false);
    camera.aspect = 16 / 9;
    lens((me.fov = 62));
    const list = FILM.film(lately.line, lately.to, { can, eye: (x, z) => floor(x, z) + EYE });
    Object.assign(me, list[0]);
    look(); // the light of the first picture follows from the height of the camera
    finish();
    folk.clearing(0, inTheWay(list));
    window.city.people();
    const { pictures, seen } = await roll(id, list);
    tell("filmed", { id, about: { ...lately.ends, hour: told, seen }, film: new Blob(FILM.halves(pictures)) });
  } finally {
    for (const n of HELD) removeEventListener(n, hold, true);
    document.body.classList.remove("filming");
    [me, trip].forEach((o, i) => Object.assign(o, back[i]));
    keys.clear();
    folk.clearing(0);
    resize();
    finish();
    before = performance.now();
    renderer.setAnimationLoop(frame);
  }
}
let busy = Promise.resolve(); // one thing after the other: a film takes some seconds
async function answer(work, q) {
  try {
    if (!loaded) throw Error("The place is still opening.");
    await work(q);
  } catch (x) {
    tell("cannot", { id: q.id ?? q.plate?.id, why: x.message });
  }
}
addEventListener("message", (e) => {
  const q = V.asked(e),
    work = { take, hang, film: shoot, painting: toDraw }[q?.what];
  if (work) busy = busy.then(() => answer(work, q));
});
async function still() {
  // the painting. It is the first thing that you see
  const m = await picture("painting.jpg", $("art"));
  m.hidden = false;
  return createImageBitmap(m, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
}
async function body(m) {
  // a landmark that is a 3D model: at = place, turn in degrees, size, tall = its own factor for the height, foot = height of its lowest point
  const g = await new GLTFLoader().parseAsync(await bytes(m.file), ""),
    o = g.scene.getObjectByProperty("isMesh", true);
  g.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(o),
    a = (m.turn * Math.PI) / 180,
    map = o.material.map;
  if (!o.geometry.attributes._kind) {
    const one = [0, ...[1, 3, 5].map((i) => parseInt((m.skin?.[4] ?? "#ffffff").slice(i, i + 2), 16))]; // all of it is plain, and its walls have one color
    o.geometry.setAttribute(
      "_kind",
      new THREE.BufferAttribute(
        Uint8Array.from({ length: 4 * o.geometry.attributes.position.count }, (_, i) => one[i % 4]),
        4,
      ),
    );
  }
  map.anisotropy = 8;
  const place = new THREE.Matrix4()
      .makeTranslation(m.at[0], m.foot - box.min.y * m.size * m.tall, m.at[1])
      .multiply(new THREE.Matrix4().makeRotationY(a))
      .multiply(new THREE.Matrix4().makeScale(m.size, m.size * m.tall, m.size))
      .multiply(o.matrixWorld),
    shine = tint(m.glow ?? "white");
  const own = {
    map: { value: map },
    glow: { value: new THREE.Vector4(...shine, m.glow ? 1 : 0) },
    shine: { value: new THREE.Vector3(...((g) => (Array.isArray(g) ? g : [g, g, g]))(city.scene.match?.glow ?? 1)) },
    gain: { value: new THREE.Vector3(1, 1, 1) },
    ring: { value: new THREE.Vector3(...(m.ring ?? [0, 0, 0])) },
    stuff: { value: new THREE.Vector4(m.skin ? L[m.skin[0]] : -1, L[m.skin?.[1] ?? "tiles"], m.skin?.[2] ?? 0, m.skin?.[3] ?? 0) },
    usual: {
      value: new THREE.Vector2(...[m.skin?.[0] ?? "stone", m.skin?.[1] ?? "tiles"].map((k) => MEAN[k].reduce((s, v) => s + v / 3, 0))),
    },
  };
  const part = (clear, more, only = 0) => {
      const q = new THREE.Mesh(o.geometry, lit(G.MODEL_V, G.MODEL_F, { ...own, clear: { value: clear }, only: { value: only } }, more));
      q.matrixAutoUpdate = false;
      q.matrix.copy(place);
      q.matrixWorldNeedsUpdate = true;
      scene.add(q);
      return q;
    },
    kinds = o.geometry.attributes._kind,
    leafy = Array.from({ length: kinds.count }, (_, i) => kinds.getX(i)).includes(6),
    q = part(m.clear ? 1 : 0, leafy ? { side: THREE.DoubleSide } : {});
  if (leafy) q.customDepthMaterial = TWIGS;
  q.castShadow = q.receiveShadow = true;
  q.userData.body = true;
  if (m.clear) {
    part(m.clear - 1, { transparent: true, colorWrite: false }, 1).renderOrder = 1;
    /* the distance first: only the nearest side of the crystals counts, else their layers add up and hide everything */ const c = part(
      m.clear - 1,
      { transparent: true, depthWrite: false, premultipliedAlpha: true },
    );
    c.renderOrder = 2;
    c.userData.body = true;
    c.onBeforeRender = () => {
      const m = c.material;
      m.depthWrite = U.mode.value > 0;
      m.blending = m.depthWrite ? THREE.NoBlending : THREE.NormalBlending;
    };
  } // crystals that you can see through. They get no paint of the plates: it would hold what stood behind them
  const P = o.geometry.attributes.position,
    v = new THREE.Vector3();
  bodies.push({
    ...m,
    mesh: q,
    gain: own.gain.value,
    points: spread((i, k) => P.getComponent(i, k), o.geometry.index.array).map((p) =>
      v
        .set(...p)
        .applyMatrix4(place)
        .toArray(),
    ),
  });
  list.push({ name: m.name, x: m.at[0], z: m.at[1], r: m.r, top: m.high, draw() {}, solids: [{ x: m.at[0], z: m.at[1], r: m.r * 0.55 }] });
}
function cover(line, y) {
  // ground above the ground: the green top of a terrace
  const shape = line.map(([x, z]) => new THREE.Vector2(x, z)),
    X = THREE.ShapeUtils.triangulateShape(shape, []).flatMap(([a, b, c]) => {
      const [p, q, r] = [a, b, c].map((i) => line[i]);
      return (q[1] - p[1]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[1] - p[1]) > 0 ? [a, b, c] : [a, c, b];
    }),
    g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(line.flatMap(([x, z]) => [x, land.height(x, z) + y, z])), 3));
  g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(line.flatMap(() => [0, 1, 0])), 3));
  g.setAttribute("O", new THREE.BufferAttribute(new Float32Array(line.flatMap(([x, z]) => [land.outside(x, z), 0, 0, 0])), 4));
  g.setIndex(X);
  const o = new THREE.Mesh(g, GROUND);
  o.receiveShadow = true;
  scene.add(o);
}
async function start() {
  const tuning = prepare().catch(() => null);
  scene.add(beams);
  await say(0.02, "Unpacking the city");
  const [a, b] = await Promise.all([json("city.json"), unzip("ground.bin")]);
  city = a;
  sign();
  plan = b;
  plot = plotter(city.ground, plan);
  if (city.terrain) {
    land = makeLand(city, slopes(city.terrain, await unzip("terrain.bin")), plot);
    U.peaks.value = 1;
  } else land = makeLand(city, undefined, plot);
  if (city.scene.ink) {
    ink = inking(renderer, U);
    for (const n of ["wash", "lift"]) if (city.scene.ink[n]) ink.u[n].value = city.scene.ink[n];
    for (const n of ["paper", "pen"]) ink.u[n].value.set(...[1, 3, 5].map((i) => parseInt(city.scene.ink[n].slice(i, i + 2), 16) / 255));
    U.bare.value = 0;
    const rim = city.edge ?? city.wall,
      [a, b, c, d] = [0, 1].flatMap((k) => [Math.min(...rim.map((p) => p[k])), Math.max(...rim.map((p) => p[k]))]);
    ink.u.isle.value.set((a + b) / 2, (c + d) / 2, Math.hypot(b - a, d - c) / 2 / 1.25);
  }
  country = makeCountry(city, land);
  U.frame.value.set(...city.ground);
  {
    const q = city.scene;
    if (q.water) for (const n of ["wave", "wave2"]) U[n].value.fromArray(tint((n === "wave2" && q.streaks) || q.water));
    U.scum.value = q.scum ?? 1;
    U.beach.value = q.beach ?? 0;
    U.cobble.value = q.cobbles ?? 1;
    U.rocks.value = q.rocks ?? 0;
    U.dry.value = q.dry ?? 0;
    U.damp.value = q.damp ?? 1;
    if (q.paving) U.pave.value.fromArray(tint(q.paving).map((c, i) => c / [0.12, 0.11, 0.1][i]));
    if (q.meadow) U.mead.value.fromArray(q.meadow);
    if (q.mist) {
      const w = city.edge ?? city.wall,
        mid = (k) => (Math.min(...w.map((p) => p[k])) + Math.max(...w.map((p) => p[k]))) / 2,
        x = mid(0),
        z = mid(1);
      U.isle.value.set(x, z);
      U.rim.value = U.rim.value.map((_, i) => {
        const a = (i * Math.PI) / 16,
          c = Math.cos(a),
          s = Math.sin(a);
        return Math.max(
          1,
          ...w.map((p, j) => {
            const q = w[(j + 1) % w.length],
              u = p[0] - x,
              v = p[1] - z,
              e = q[0] - p[0],
              f = q[1] - p[1],
              d = c * f - s * e,
              t = (u * f - v * e) / d,
              k = (u * s - v * c) / d;
            return Math.abs(d) > 1e-9 && k >= 0 && k <= 1 ? t : 0;
          }),
        );
      });
      for (const v of U.mists.value) v.set(...tint(q.mist));
    }
    air.haze = q.haze ?? 1;
    air.T = q.hour ?? 17;
    if (q.sun) air.turn = turned(air.T, q.sun);
  }
  {
    const t = new THREE.DataTexture(new Uint8Array(city.ground[2] * city.ground[3] * 4), city.ground[2], city.ground[3]);
    for (let i = 0, n = plan.length / 3; i < n; i++) {
      t.image.data[i * 4] = plan[i * 3];
      t.image.data[i * 4 + 1] = plan[i * 3 + 1];
      t.image.data[i * 4 + 2] = plan[i * 3 + 2];
    }
    if (city.flags) (await unzip("flags.bin")).forEach((v, i) => (t.image.data[i * 4 + 3] = v));
    /* where the ground has large light stones */ t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    U.plan.value = t;
  }
  if (city.tint) {
    const colors = (four, w) => {
        const t = new THREE.DataTexture(four, w, four.length / 4 / w);
        t.magFilter = t.minFilter = THREE.LinearFilter;
        t.needsUpdate = true;
        return t;
      },
      T = city.terrain;
    U.tint.value = colors(colored(await unzip("tint.bin"), city.tint), city.tint.wide ?? city.tint);
    if (T && city.tint.wide) {
      const four = await unzip("land.bin");
      U.around.value = colors(four, T.wide);
      U.aroundAt.value.set(T.x - T.cell / 2, T.z - T.cell / 2, T.wide * T.cell, (four.length / 4 / T.wide) * T.cell);
      U.peaks.value = 2;
    }
  } // the painted colors of the ground
  if (city.relief) high = floors(city.relief, await unzip("relief.bin"), city.relief.wide);
  const painted = city.painting ? await still() : null;
  if (painted && city.scene.mist) {
    const g = new OffscreenCanvas(208, 116).getContext("2d");
    g.drawImage(painted, 0, 0, 208, 116);
    margin(g.getImageData(0, 0, 208, 116).data, 208, 116, city.painting, U.isle.value.toArray(), U.rim.value, light(city.scene.hour ?? 17).bright).forEach((c, k) => U.mists.value[k].set(...c));
  }
  await say(0.08, "Mixing the paint");
  {
    const names = Object.keys(L),
      n = names.length,
      e = 512,
      all = new Uint8Array(e * e * 4 * n),
      c = document.createElement("canvas"),
      g = c.getContext("2d", { willReadFrequently: true });
    c.width = c.height = e;
    g.setTransform(1, 0, 0, -1, 0, e);
    await Promise.all(
      Array.from({ length: n }, async (_, i) => {
        const m = await picture(`tex/${names[i]}.${names[i] === "leaves" ? "png" : "jpg"}`);
        g.clearRect(0, 0, e, e);
        g.drawImage(m, 0, 0, e, e);
        all.set(g.getImageData(0, 0, e, e).data, i * e * e * 4);
      }),
    );
    const t = new THREE.DataArrayTexture(all, e, e, n);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    t.needsUpdate = true;
    U.pics.value = t;
  }
  await say(0.16, "Raising the walls");
  city.near = new Map();
  for (const e of city.edges) {
    const l = e[3],
      long = l.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0);
    for (const line of [l, [...l].reverse()]) {
      const k = Math.round(line[0][0]) + ":" + Math.round(line[0][1]),
        r = { line, wide: e[2], key: e, long };
      city.near.has(k) ? city.near.get(k).push(r) : city.near.set(k, [r]);
    }
  }
  list = makePlaces(city, land, high.up);
  for (const p of list) {
    p.solids.forEach(block);
    if (p.lamps) fixed.push(...p.lamps);
    if (p.smoke) chimneys.push(...p.smoke);
    for (const [x, y, z] of p.beams ?? []) beam(x, y, z);
    if (p.home) inns.push(p.home);
    for (const h of p.halls ?? []) {
      inns.push(h);
      decks.push(h.steps);
    }
  }
  for (const m of city.models ?? []) fixed.push(...(m.lamps ?? []));
  for (const b of city.bridges) decks.push({ a: b.from, b: b.to, w: b.wide / 2 - 0.1, y: b.deck });
  for (const [p, q, wide] of city.piers) {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]),
      e = wide ? 0 : 4 / l;
    decks.push({ a: [p[0] - (q[0] - p[0]) * e, p[1] - (q[1] - p[1]) * e], b: q, w: (wide ?? 3.4) / 2 - 0.25, y: () => 0.15, pier: true });
  }
  const cellAt = (x, z) => {
    const k = id(x, z, S);
    if (!cells.has(k)) cells.set(k, newCell(x, z, S));
    return cells.get(k);
  };
  for (const q of city.houses) {
    const h = house(q, land);
    cellAt(h.x, h.z).plans.push(h);
    block(solidOf(h));
  }
  if (city.forest?.single) LEAFY.single = city.forest.single;
  for (const [l, forest] of [
    [city.trees, false],
    [city.forest?.trees ?? [], true],
  ])
    for (const [x, z, s, kind] of l) {
      const q = [x / 10, z / 10, s / 100, kind ?? (dice(x, z).is(city.scene.slim ?? 0.35) ? 1 : 0), forest],
        [up, wide] = TREES[q[3]].map((v) => v * q[2]);
      cellAt(q[0], q[1]).trees.push(q);
      block({ x: q[0], z: q[1], r: 0.3 * q[2], ...(q[3] !== 3 && { crown: wide, top: land.height(q[0], q[1]) + up }) }); // past the trunk of a palm you see everything
    }
  for (const c of cells.values())
    for (const h of c.plans) {
      const o = [Math.cos(h.a), Math.sin(h.a)],
        r = [Math.sin(h.a), -Math.cos(h.a)],
        hit = (u, v) => {
          const x = h.x + r[0] * u + o[0] * v,
            z = h.z + r[1] * u + o[1] * v;
          return (walls.get(Math.floor(x / 32) + ":" + Math.floor(z / 32)) ?? []).some((s) => inBox(s, x, z, 0));
        },
        w = h.f / 2 + 0.7,
        d = h.d / 2 + 0.7;
      h.shut = [
        hit(w, h.d * 0.3) && hit(w, -h.d * 0.3),
        hit(h.f * 0.3, -d) && hit(-h.f * 0.3, -d),
        hit(-w, h.d * 0.3) && hit(-w, -h.d * 0.3),
      ];
      let k = 0;
      while (k < 9 && !hit(0, h.d / 2 + k + 0.6)) k += 0.6;
      h.room = k;
    }
  await say(0.24, "Placing the landmarks");
  {
    const groups = new Map();
    for (const p of list) {
      const k = id(p.x, p.z, 256);
      groups.has(k) ? groups.get(k).push(p) : groups.set(k, [p]);
    }
    for (const [k, g] of groups) {
      const [, i, j] = k.split(":").map(Number);
      for (const p of g) {
        D3.peak();
        p.draw(D3);
        const m = city.models?.find((m) => m.parts && m.name === p.name && m.at[0] === p.x && m.at[1] === p.z);
        if (m) m.points = spread(...D3.drawn());
        p.top = D3.peak();
        for (const s of p.solids) Object.assign(s, { top: p.top, of: m });
      }
      shape(D3.take(i * 256, j * 256), i * 256, j * 256);
    }
  }
  for (const m of city.models ?? [])
    if (m.file) await body(m);
    else bodies.push(m);
  /* without a file it is made of parts and stands among the things */ if (city.scene.match)
    tuned({
      light: city.scene.light,
      soft: city.scene.soft,
      ...city.scene.match,
      bodies: city.scene.match.bodies?.map((g) => [g, g, g].flat().slice(0, 3)),
    });
  for (const t of city.terraces ?? []) cover(t.line, t.y);
  sky = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 24),
    new THREE.ShaderMaterial({ uniforms: U, vertexShader: G.SKY_V, fragmentShader: G.SKY_F, side: THREE.BackSide, depthWrite: false }),
  );
  sky.userData.sky = true;
  sky.frustumCulled = false;
  sky.renderOrder = 4;
  sky.matrixAutoUpdate = false;
  sea = new THREE.Mesh(
    new THREE.PlaneGeometry(3400, 3400, 1, 1).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({ uniforms: U, vertexShader: G.WATER_V, fragmentShader: G.WATER_F }),
  );
  sea.userData.sky = sea.userData.water = true;
  scene.add(sky, sea);
  await say(0.26, "Waking the people");
  {
    const homes = [...cells.values()].flatMap((c) => c.plans).concat(inns);
    folk = crowd(
      life(city, homes, {
        table: city.life,
        hit: (x, z) =>
          !dry(x, z) ||
          (high.up(x, z) > 0.8 && !high.made(x, z) && bodies.some((m) => Math.hypot(x - m.at[0], z - m.at[1]) < m.r)) ||
          clear(x, z, walls.get(Math.floor(x / 32) + ":" + Math.floor(z / 32)) ?? [], decks).some((s) => inBox(s, x, z, 0.25)),
      }),
      { scene, lit, U, me, floor, ground: land.height, global },
    );
    for (const k of folk.prepare(air.T)) await say(0.26 + 0.06 * k);
  }
  {
    const n = 7000,
      g = new THREE.InstancedBufferGeometry(),
      a = new Float32Array(n * 4),
      d = dice(1, 2, 3);
    for (let i = 0; i < a.length; i++) a[i] = d();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute("at", new THREE.InstancedBufferAttribute(a, 4));
    g.instanceCount = n;
    rain = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: U,
        vertexShader: G.RAIN_V,
        fragmentShader: G.RAIN_F,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    rain.frustumCulled = false;
    rain.renderOrder = 6;
    scene.add(rain);
  }
  hour(0, true);
  rain.visible = true;
  const q = new URLSearchParams(location.hash.slice(1)).get("at")?.split(",").map(Number);
  resize();
  if (bodies[0]) city.start = city.painting ? front(bodies[0]) : [...city.start.slice(0, 3), tilt(bodies[0], ...city.start)];
  go(...(q ?? city.start));
  resize();
  addEventListener("resize", resize);
  survey();
  let n = 0;
  while (work(40)) await say(0.32 + 0.36 * Math.min(1, ++n / 60), n < 14 ? "Laying the streets" : "Building the houses");
  await say(0.7, "Lighting the lamps");
  lampsAndSmoke();
  look();
  aim(true);
  slots[0].busy = null;
  const spare = shape(
    (M.box(0, 1, 0, 1, 0, 1, PALE), M.leaves(0, 0, 0, 1, dice(1, 1), [1, 1, 1], [0, 0, 0]), M.take()),
    me.x,
    me.z,
    slots[0].on,
  );
  spare.position.y = -50;
  spare.updateMatrix();
  await renderer.compileAsync(scene, camera);
  await say(0.92);
  if (painted) {
    const far = new Set([...cells.values()].filter((c) => c.S === BIG).flatMap((c) => c.mesh));
    art = artwork({ renderer, scene, U, solid: (m) => isSolid(m) || m.userData.water, info: city.painting, picture: painted });
    art.measure((m) => far.has(m));
    gold = trail(scene, floor, city.painting.distance * Math.tan((city.painting.fov * Math.PI) / 360) * 0.011);
    hour(0, true);
    if (city.painting.want) {
      await say(0.94, "Matching the colors");
      await match(await unzip("seen.bin"));
    }
    if (!q) {
      trip.k = 0;
      document.body.classList.add("above");
      look();
    }
  }
  draw();
  drop(spare);
  for (const p of city.plates ?? []) {
    await say(0.95, "Painting the walls");
    await coat(p);
  }
  for (const p of await plates()) {
    await say(0.95, "Painting the walls");
    await coat(p).catch(() => console.warn(`the painted view ${p.id} did not arrive`)); // the place opens without it
  }
  stamp();
  hour(0, true);
  await say(1, "Ready");
  await pause();
  tunes = await tuning;
  rain.visible = false;
  loaded = true;
  document.body.classList.add("ready");
  if (above()) document.body.classList.add("walk"); // no start card: the picture is the start
  if (inApp) {
    const [u, v] = (new URLSearchParams(location.search).get("at") ?? "").split(",").map(Number), // the app names a point of the picture, as shares
      [x, y] = moved(city.moved ?? [], u, v),
      p = v >= 0 && art?.point(2 * x - 1, 1 - 2 * y);
    if (p) setTimeout(() => trip.k || trip.go || descend(visit(p)), 900); // first you see the picture
  }
  tell("ready");
  before = performance.now();
  renderer.setAnimationLoop(frame);
}
window.city = {
  spots: () =>
    bodies.map(
      (m) =>
        [0.4, 0.25, 0.6, 0.1]
          .map((k) => {
            const p = new THREE.Vector3(m.at[0], m.foot + m.high * k, m.at[1]).project(camera),
              at = art.pick(p.x, p.y);
            return at && target(at) === m ? { name: m.name, x: p.x, y: p.y } : null;
          })
          .find(Boolean) ?? { name: m.name, x: NaN, y: NaN },
    ), // where the landmarks are on the screen in the painting
  trip,
  visit,
  descend,
  ascend,
  travel,
  get art() {
    return art;
  },
  get high() {
    return high;
  },
  get ink() {
    return ink;
  },
  set ink(v) {
    ink = v;
    U.bare.value = v ? 0 : 1;
  },
  draw,
  get bodies() {
    return bodies;
  },
  paint,
  air,
  hour,
  get folk() {
    return folk;
  },
  view,
  enter,
  leave,
  furnish,
  swing,
  indoors,
  local,
  global,
  get house() {
    return home;
  },
  get inns() {
    return inns;
  },
  me,
  goal,
  keys,
  U,
  stats,
  frame,
  step,
  corner,
  route,
  inBox,
  around,
  chart,
  cells,
  grounds,
  walls,
  renderer,
  camera,
  scene,
  suns,
  go,
  front,
  walkway,
  wander,
  begin,
  floor,
  free,
  below,
  fly,
  street,
  water,
  deck,
  partAt,
  survey,
  work,
  look,
  aim,
  lampsAndSmoke,
  slots,
  get data() {
    return city;
  },
  get tone() {
    return tone;
  },
  get land() {
    return land;
  },
  get country() {
    return country;
  },
  get places() {
    return list;
  },
  get loaded() {
    return loaded;
  },
  shown(m, v) {
    // which points of a view (paint.see) show this landmark: what goes away with it, or what stands in its circle when it is made of parts
    const out = new Uint8Array(v.w * v.h),
      at = paint.place(v),
      own = m.mesh ? m.mesh.parent.children.filter((o) => o.geometry === m.mesh.geometry) : [];
    own.forEach((o) => (o.visible = false));
    const b = own.length && paint.see({ ...v, picture: false }).data;
    own.forEach((o) => (o.visible = true));
    for (let i = 0; i < out.length; i++)
      if (b) out[i] = Math.abs(v.data[i * 4] - b[i * 4]) > 1e-6;
      else if (v.data[i * 4] > 0) {
        const p = at(i);
        out[i] = p[1] > m.foot + 0.3 && Math.hypot(p[0] - m.at[0], p[2] - m.at[1]) < m.r;
      }
    return out;
  },
  get busy() {
    return !!job || !!next() || slots.some((s) => s.busy);
  },
  home() {
    started = false;
    me.auto = false;
    if (me.up) go(...below());
    openChart(false);
    document.body.classList.remove("walk");
  },
  room(h, k, u, v, yaw, pitch = 0) {
    // stands in a storey of a house and draws one picture. yaw is measured from the way in
    this.still();
    const [x, z] = global(h, 0, h.d / 2 + 2);
    go(x, z, 0);
    finish();
    enter(h);
    while (home.todo.length) furnish();
    home.turn = 1.72;
    swing();
    k += home.first;
    home.k = k;
    const F = home.q.floors[k];
    [me.x, me.z] = global(h, u, v);
    me.foot = h.ground + F.y;
    me.y = me.foot + EYE;
    me.yaw = goal.yaw = h.a - Math.PI / 2 + yaw;
    me.pitch = goal.pitch = pitch;
    old = { x: me.x, y: me.y, z: me.z };
    home.mesh.forEach((l, i) => l?.forEach((m) => (m.visible = Math.abs(i - k) < 2)));
    this.people();
    lampsAndSmoke();
    look();
    aim(true);
    draw();
    return { use: home.q.use, floors: home.q.floors.length, items: F.items.map((q) => q.kind + (q.what ? ":" + q.what : "")).join(" ") };
  },
  people() {
    folk.again();
    for (let i = 0; i < 40; i++) folk.tick(i ? 0.1 : 1.1, air.T, home, view(), false, true);
  }, // everybody in view, at rest
  noise: () => noise,
  at(T, sky) {
    air.T = T;
    if (sky !== undefined) air.pick = air.names.indexOf(sky) + 1;
    hour(0, true);
  },
  still() {
    U.time.still = true;
    renderer.setAnimationLoop(null);
  },
  quick() {
    step();
    step();
    if (Math.hypot(me.x - last.x, me.z - last.z) > 2.5) {
      last.x = me.x;
      last.z = me.z;
      survey();
    }
    doors(1 / 60);
    tick++;
  }, // one sixtieth of a second without a picture
  far(on = true, painted = true) {
    this.still();
    trip.k = 0;
    trip.go = 0;
    hour(0, true);
    const h = U.haze.value;
    U.painted.value = +painted;
    if (!painted) U.haze.value = 0;
    look();
    aim(true);
    draw();
    U.painted.value = +!!art;
    U.haze.value = h;
    if (!on) trip.k = 1;
  }, // the city from the painter's place: with its paint, or only its materials in clear air
  shot(x, z, yaw, pitch = 0.02, up = 0) {
    this.still();
    trip.k = 1;
    trip.go = 0;
    hour(0, true);
    go(x, z, yaw, pitch);
    finish();
    me.y += up;
    old.y = me.y;
    folk.clearing(6);
    this.people();
    folk.clearing(0);
    lampsAndSmoke();
    look();
    aim(true);
    draw();
    return [me.x, me.z, me.y];
  },
};
start().catch((e) => {
  fail(e.message ?? String(e));
  console.error(e);
});
$("view").addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  document.body.classList.remove("ready", "walk");
  fail("the graphics card stopped. Please load the page again.");
});
