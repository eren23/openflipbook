// The drawing programs of the city. Eleven in all: walls, leaves and fading parts, ground, water, sky, smoke, shadows, people, their shadows, rain, the beam of the Long Lamp.
// Everything that differs from object to object is data, never program text, so that a first visit prepares these programs and no more.
import { MIST, REACH } from "./rules.mjs";
import { AHEAD, BACK } from "./tune.mjs";
// how much of a color the air hides, l metres away. high: how high you are, k: how much higher the other end is. Written so that a test can read it, too
export const HIDDEN = `1. - exp(-haze * (l * exp(-.014 * high) * (abs(k) < .001 ? 1. : (1. - exp(-k)) / k) + 12500. * pow(l / ${REACH}., 6.)))`;
const AIR = /* glsl */ `
#include <common>
uniform float time, haze, lit, late, rain, night, cloud; uniform vec3 sun, sunC, top, hor, low, amb, puffs, soft, leafs; uniform float mist, rim[33]; uniform vec2 isle; uniform vec3 mists[33]; /* mist: how thick the mist around a painted city is, isle: its middle, rim: how far its edge is in 32 directions, mists: the colors of the painting there */ uniform vec4 lamps[8];
float spot(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float puff(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(spot(i), spot(i + vec2(1, 0)), f.x), mix(spot(i + vec2(0, 1)), spot(i + 1.), f.x), f.y); }
vec3 air(vec3 d) { float s = max(dot(d, sun), 0.); return mix(hor, top, pow(max(d.y, 0.), .55)) + sunC * (.07 * pow(s, 3.) + .16 * pow(s, 24.)); }
// smog is thick at the ground and thin above the roofs. Lamps light the smog around them.
vec4 beside(vec2 d) { float a = fract(atan(d.y, d.x) / 6.283185) * 32.; int i = int(a); return vec4(mix(mists[i], mists[i + 1], fract(a)), length(d) - mix(rim[i], rim[i + 1], fract(a))); }
vec3 smog(vec3 c, vec3 p) {
  vec3 v = p - cameraPosition; float l = length(v); vec3 d = v / l; float k = d.y * .014 * l, high = max(cameraPosition.y, 0.), f = ${HIDDEN};
  c = mix(c, air(normalize(vec3(d.x, max(d.y, 0.) * .4, d.z))), f); if (mist > 0.) { vec4 e = beside(p.xz - isle); c = mix(c, mix(e.rgb, air(normalize(vec3(d.x, 0., d.z))), smoothstep(700., 2300., l)), mist * (1. - pow(1. - clamp((e.w + 14.) / ${MIST + 14}., 0., 1.), 3.))); } // it begins where the paint fades out
  for (int i = 0; i < 8; i++) { vec3 q = lamps[i].xyz - cameraPosition; float b = dot(q, d), h = sqrt(max(dot(q, q) - b * b, .004)); c += vec3(1., .55, .2) * (max(lamps[i].w, 0.) * lit + max(-lamps[i].w, 0.) * .3) * .0075 * (atan((l - b) / h) + atan(b / h)) / h; }
  return c; }`;
const LIGHT = /* glsl */ `
#include <shadowmap_pars_fragment>
float shade() { vec4 a = vDirectionalShadowCoord[0], b = vDirectionalShadowCoord[1]; float e = smoothstep(.43, .49, max(abs(a.x - .5), abs(a.y - .5))), s = 1., t = 1.;
  if (e < 1.) s = getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, 1., directionalLightShadows[0].shadowBias, directionalLightShadows[0].shadowRadius, a);
  if (e > 0.) t = getShadow(directionalShadowMap[1], directionalLightShadows[1].shadowMapSize, 1., directionalLightShadows[1].shadowBias, directionalLightShadows[1].shadowRadius, b);
  return mix(s, t, e); }
uniform vec3 sun0, sunC0, low0, amb0; uniform float bright0, lit0, later; // the light at the hour of the paint. later: 0 at this hour
vec3 street(vec3 p, vec3 n) { vec3 l = vec3(0.); for (int i = 0; i < 8; i++) { vec3 d = lamps[i].xyz - p; float q = dot(d, d); l += vec3(1., .56, .22) * max(lamps[i].w, 0.) * 2.6 * (max(dot(n, d) / sqrt(q), 0.) * .8 + .2) / (.7 + q); } return l; } // the lamps of the street, all of them on
vec3 untone(vec3 c, float bright) { // the light that the tone curve (ACES) turns into this color
  c = clamp(mat3(${BACK}) * c, 0., .97); vec3 b = .0245786 - .432951 * c, a = 1. - .983729 * c;
  return mat3(${AHEAD}) * ((sqrt(b * b + 4. * a * (.000090537 + .238081 * c)) - b) / (2. * a)) * .6 / bright; }
vec3 relit(vec3 c, vec3 p, vec3 n) { // paint at another hour: take the light of its own hour away, and give it the light of now. ponytail: a shadow that the painter painted stays, a shadow map of that hour would take it away too
  if (later < .5) return c; float up = n.y * .5 + .5; vec3 l = street(p, n), then = mix(low0, amb0, up) + sunC0 * max(dot(n, sun0), 0.) + l * lit0, now = mix(low, amb, up) + sunC * max(dot(n, sun), 0.) + l * lit;
  vec3 o = max(untone(sRGBTransferEOTF(vec4(c, 1.)).rgb, bright0), 0.) * now / then;
#ifdef TONE_MAPPING
  o = toneMapping(o);
#endif
  return linearToOutputTexel(vec4(o, 1.)).rgb; }
vec3 light(vec3 p, vec3 n, float ao, float s, float soft, float room) { // room: 1 indoors. There ao is the daylight that comes through the windows
  vec3 l = room > .5 ? vec3(.030, .023, .018) + mix(amb, hor, .4) * ao * 1.9 + sunC * s * max(dot(n, sun), 0.) : mix(low, amb, n.y * .5 + .5) * ao + sunC * s * mix(1., ao, .3) * max(mix(dot(n, sun), .8, soft), 0.);
  for (int i = 0; i < 8; i++) { vec3 d = lamps[i].xyz - p; float q = dot(d, d), w = room > .5 ? max(-lamps[i].w, 0.) * .75 : max(lamps[i].w, 0.) * lit * mix(ao, 1., .5); l += vec3(1., .56, .22) * w * 2.6 * (max(dot(n, d) / sqrt(q), 0.) * .8 + .2) / (.7 + q); }
  return l; }`;
const END = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;
// The painting that the city was read from (art.js), on the points that its painter saw. dens: its points per metre here. It goes away where the screen needs much more
const ART = /* glsl */ `
#ifndef CRISP
#define CRISP 1.
#endif
float rural = 1., loose = 0., lucid = 0., worn = 0., fine = 1., ajar = 0.; // ajar: how many metres behind its painted face a point may lie. The leaf of a real door lies deeper in its wall than the painted door did. how much of the painting lies on the land outside the wall, 1 for leaves: they take the color of what the painter saw behind them, 1 for crystals that you can see through. worn: 1 where paint is blurred and needs the grain of the material below, fine: this grain, 1 on average
uniform sampler2D art; uniform highp sampler2D artD; uniform mat4 artM; uniform vec4 artP; uniform float artF, mode, bare; uniform vec2 focal; /* bare: 0 if a pen draws the picture again (ink.js), so that it can leave out what is already painted */
vec4 drawn(vec3 p, vec3 n, out float dens) { dens = 0.; if (artP.w <= 0.) return vec4(0.); vec4 q = artM * vec4(p, 1.); vec2 s = q.xy / q.w; if (q.w < 1. || max(abs(s.x), abs(s.y)) > .999) return vec4(0.);
  vec3 v = artP.xyz - p, e = cameraPosition - p; if (loose > .5) { n = normalize(v); if (cameraPosition.y < 25.) return vec4(0.); } float face = dot(n, v) / length(v); if (face < .04) return vec4(0.);
  vec2 at = s * .5 + .5; vec3 d = texelFetch(artD, ivec2(at * vec2(textureSize(artD, 0))), 0).rgb; float fits = smoothstep(2.4, 1.2, abs(d.r * q.w - 1.) * q.w - 14. * loose) * d.g * (1. - d.b * smoothstep(6., 60., distance(cameraPosition, artP.xyz))); if (fits < .01) return vec4(0.);
  dens = artF / q.w * sqrt(face); float own = focal.y * gl_FragCoord.w * max(sqrt(abs(dot(n, e)) / length(e)), .2);
  return vec4(textureLod(art, vec2(at.x, 1. - at.y), max(0., log2(dens / own))).rgb, rural * smoothstep(1., .93, max(abs(s.x), abs(s.y))) * fits * artP.w * smoothstep(.04, .14, face) * smoothstep(1.6, .8, CRISP * own / dens)); }`; // CRISP: how much sharper the own picture of a thing is
// How much of the paint of a view (paint.js) is left on a point. big: so many points of the screen one of its points covers. dens: its points per metre
// Blurred paint with few points goes away. Paint with enough points to show a door and its bands stays, however near you are, and takes the grain of the material below. Without this the old door comes back right before you
export const STAYS = "max(smoothstep(BLUR * 1.8, BLUR, big), smoothstep(8., 16., dens))";
// BLUR: how large the points of paint may get before the material below comes in. The picture of a 3D model is coarse, so there it comes in later
// Paint of the plates (paint.js) on this point. Each plate that sees the point gives its color, the plate with the most points per metre wins. "thick" is that number
const COAT = /* glsl */ `${ART}
#define USE 12
#ifndef BLUR
#define BLUR 2.4
#endif
uniform float painted, coats; uniform highp sampler2DArray paints, dists; uniform mat4 plateM[USE]; uniform vec4 plateP[USE];
vec3 aged(vec3 c) { return c * mix(1., pow(fine, .3), worn); } // paint has the colors of the screen, and the grain is a measure of light
vec4 coat(vec3 p, vec3 n, out float thick) {
  vec3 sum = vec3(0.), e = cameraPosition - p; float all = 0., most = 0., blurred = 0., own = focal.y * gl_FragCoord.w * max(abs(dot(n, e)) / length(e), .05); thick = 0.;
  for (int i = 0; i < USE; i++) { vec4 k = plateP[i]; if (k.w < 0. || lucid > .5) break; vec4 q = plateM[i] * vec4(p, 1.); if (q.w < .15) continue; vec2 s = q.xy / q.w; float rim = max(abs(s.x), abs(s.y)); if (rim > .998) continue;
    vec3 v = k.xyz - p, at = vec3(s.x * .5 + .5, .5 - s.y * .5, k.w); float face = dot(n, v) / length(v); if (face < .03) continue;
    float gap = min(abs(textureLod(dists, at, 0.).r * q.w - 1.), abs(texelFetch(dists, ivec3(at.xy * vec2(textureSize(dists, 0).xy), k.w), 0).r * q.w - 1.)) * q.w, slack = .10 + .008 * q.w + ajar, fits = smoothstep(slack, slack * .6, gap); if (fits < .01) continue;
    float dens = focal.x / q.w * face; vec4 c = textureLod(paints, at, max(0., log2(dens / own))); float big = own / dens, here = fits * c.a * smoothstep(.998, .9, rim) * ${STAYS}, w = here * pow(dens * .01, 6.);
    sum += c.rgb * w; all += w; blurred += smoothstep(BLUR, BLUR * 1.8, big) * w; most = max(most, here); if (here > .5) thick = max(thick, dens); }
  if (all > 0.) worn = blurred / all; if (mode < .5) most *= coats; float d2; vec4 a = most < .996 ? drawn(p, n, d2) : vec4(0.); if (a.a > .5) thick = max(thick, d2); a.a *= 1. - most; float full = most + a.a; // the painting lies under the plates
  return vec4(full > 0. ? (a.rgb * a.a + (all > 0. ? relit(sum / all, p, n) * most : vec3(0.))) / full : vec3(0.), full); }`;
const DONE = /* glsl */ `
  if (mode > 1.5) gl_FragColor = vec4(gl_FragCoord.w, keep, 0., 1.); else if (mode > .5) gl_FragColor = vec4(gl_FragCoord.w, thick, focal.y * gl_FragCoord.w * max(dot(normalize(vN), normalize(cameraPosition - vW)), 0.), 1.); else { gl_FragColor.rgb = mix(gl_FragColor.rgb, aged(skin.rgb), skin.a); gl_FragColor.a *= mix(1., bare, skin.a); }`;
const SKIN = /* glsl */ `float thick = 0.; vec4 skin = painted > .5 || mode > .5 ? coat(vW, normalize(vN), thick) : vec4(0.); if (mode < .5 && skin.a > .996 && worn < .01) { gl_FragColor = vec4(skin.rgb, bare); return; }`;
const SWAY = /* glsl */ `vec3 sway(vec3 p, float s) { return s * vec3(.11 * sin(time * 1.3 + p.x * .7 + p.z * .4), .035 * sin(time * 2.3 + p.x * 1.9), .09 * sin(time * 1.7 + p.z * .9)); }`;

// The glass of a window. t: its picture, which shows a lit room, g: how long it stays lit, 0: never. By day a window is dark and shows the sky
const ROOMS = "smoothstep(.45, 1., lit)"; // how far the lamps in the rooms are on: in the evening, at night and in the rain
const PANE = /* glsl */ `
vec3 pane(vec3 t, float g) { return mix(dot(t, vec3(.3, .55, .15)) * vec3(.62, .8, 1.) * (g > 0. ? .36 : 1.), t, ${ROOMS}); } // .36: by day a room with a lamp is as dark as the others
vec3 mirror(vec3 n, float shine) { if (shine <= .02) return vec3(0.); vec3 v = normalize(vW - cameraPosition), r = reflect(v, n); return shine * (.03 + .5 * pow(1. - max(dot(-v, n), 0.), 4.)) * air(normalize(vec3(r.x, abs(r.y) + .1, r.z))); }`;
const CALM = ".42"; // of the stains of plaster. The picture repeats, so strong stains look like a stamp
const LEAF = "vI > .995 && vI < .998"; // the leaf of a door that opens (254 of 255, city.js)
export const SOLID_V = /* glsl */ `
#include <common>
#include <shadowmap_pars_vertex>
attribute vec2 T; attribute vec4 C, K; uniform float time; varying vec3 vW, vN, vP, vM; varying vec2 vT; varying vec4 vC; varying float vG, vH; flat varying float vL, vI; uniform vec4 gate; uniform vec2 gateS; // vP, vM: where this point was and how it looked when a view was painted. Only the leaf of an open door has moved since then. gate: middle of the open door and the direction of its house, and half its size. A surface number above 15 is the leaf of a door
${SWAY}
void main() { vec4 worldPosition = modelMatrix * vec4(position, 1.); vI = K.w / 255.; vH = vI * K.z / 170.; worldPosition.xyz += sway(worldPosition.xyz, vI > .5 ? 0. : K.z / 255.); vec3 transformedNormal = normalMatrix * normal; vec4 mvPosition = viewMatrix * worldPosition;
  vW = worldPosition.xyz; vN = mat3(modelMatrix) * normal; vP = vW; vM = vN; if (${LEAF}) { float c = cos(gate.w), s = sin(gate.w); mat3 shut = mat3(c, 0., s, 0., 1., 0., -s, 0., c); vP = modelMatrix[3].xyz + shut * position; vM = shut * normal; } vT = T; vC = vec4(C.rgb * C.rgb * C.rgb * 27., C.a); bool leaf = K.x > 15.5; vL = leaf ? K.x - 16. : K.x; vG = K.y / 255.; gl_Position = projectionMatrix * mvPosition;
  if ((leaf || vL == 11.) && vI < .5) { vec2 g = vW.xz - gate.xz; float c = cos(gate.w), s = sin(gate.w); if (abs(g.x * s - g.y * c) < gateS.x && abs(g.x * c + g.y * s) < .45 && abs(vW.y - gate.y) < gateS.y) gl_Position = vec4(0., 0., 2., 1.); } // the painted door goes away when the real one opens
  #include <shadowmap_vertex>
}`;
// While the door of a hall is open, nothing of its building is left in the room and in the way through the wall. den: where the room begins behind the door, its floor, its ceiling, how far the door is from the middle
const OPEN = /* glsl */ `uniform vec4 pit, gate, den; uniform vec2 pitS, gateS;
bool open_(vec3 p) { if (den.y > 1e8) return false; vec2 h = p.xz - pit.xy; float u = h.x * pit.w - h.y * pit.z, v = h.x * pit.z + h.y * pit.w; return p.y > den.y && (v < den.x ? abs(u) < pitS.x && v > -pitS.y && p.y < den.z : v < pitS.y + .5 && abs(u - den.w) < gateS.x - .05 && p.y < 2. * gate.y - den.y + (v < pitS.y + .03 ? .03 : -.02)); }`;
export const SOLID_F = /* glsl */ `
${AIR}
${LIGHT}
${COAT}
${OPEN}
uniform sampler2DArray pics; uniform vec2 cut; uniform vec3 pave, gain[4]; varying vec3 vW, vN, vP, vM; varying vec2 vT; varying vec4 vC; varying float vG, vH; flat varying float vL, vI; const float keep = 1.;
${PANE}
void main() { vec4 t = texture(pics, vec3(vT, vL)); float leaf = 0.; if (vI < .5 && open_(vW)) discard;
#ifdef CUT
  float h = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))); if (h < cut.x || h >= cut.y) discard;
  if (vL == 13.) { leaf = 1.; float m = max(0., log2(max(length(dFdx(vT)), length(dFdy(vT))) * 512.)); if (t.a * (1. + m * .3) < .5) discard; t.rgb /= max(t.a, .05); loose = 1.; }
#endif
  bool moved = ${LEAF}; if (moved) ajar = .5; float thick = 0.; vec4 skin = (painted > .5 || mode > .5) && vI < .5 || painted > .5 && mode < .5 && moved ? coat(vP, normalize(vM), thick) : vec4(0.); if (vG > 0.) skin.a *= 1. - ${ROOMS}; /* a lit window shines through the paint */ if (worn > 0.) fine = clamp(dot(t.rgb, vec3(1.)) / max(dot(textureLod(pics, vec3(vT, vL), 10.).rgb, vec3(1.)), .01), .4, 1.7); if (mode < .5 && skin.a > .996) { gl_FragColor = vec4(aged(skin.rgb), bare); return; }
  if (vL == 4.) t.rgb *= pave;
  if (vL == 0.) t.rgb = mix(vec3(.529, .406, .281), t.rgb, ${CALM});
  int own = int(vI * 255. + .5); if (own == 3 && vL == 3.) t.rgb = vec3(.3 + .28 * min(dot(t.rgb, vec3(.333)) / .0733, 1.6)); // painted boards: the grain of the wood without its color
  if (own == 1) { vec3 m = textureLod(pics, vec3(vT, vL), 10.).rgb, c = m * vC.rgb; t.rgb = mix(t.rgb, m * (.86 + .28 * puff(vW.xz * .9 + vW.y)), .85 * smoothstep(.3, .4, min(c.r, min(c.g, c.b))) * step(.9 * c.r, c.b)); } // under snow nobody sees the tiles. Snow is light and nearly as blue as red, as the builder says (tint.py)
  bool glass = vL == 10. && vI < .5; if (glass) t.rgb = pane(t.rgb, vG);
  float wet = vI > .5 ? 0. : rain * smoothstep(-.2, .5, vN.y + .15) * (1. - leaf); vec3 n = normalize(vN), a = t.rgb * vC.rgb * (1. - .42 * wet); if (own > 0 && own < 5) a *= gain[own - 1]; /* a color of the painting: OWN in mesh.mjs */ float s = leaf < .5 && dot(n, sun) < 0. ? 0. : shade();
  vec3 c = a * light(vW, n, vC.a, s, leaf * .55, vI) * mix(vec3(1.), leafs, leaf) + t.rgb * vec3(1., .74, .40) * vG * mix(lit, 1., vI) * 1.35 * mix(smoothstep(late - .015, late + .015, vG), 1., vI); // late at night one window after the other goes dark
  c += mirror(n, glass ? smoothstep(.02, .08, t.g) : wet * vC.a);
  if (vI > .5 && vG > .9) c = vC.rgb * vec3(.66, .36, .13); // fire: not brighter, or the tone curve makes it white
  else if (vI > .5 && vG > .2) c = vC.rgb * vG; // other things that glow
  else if (vI > .5) { c += a * vec3(1., .56, .22) * vH * (1.05 + .07 * sin(time * 9.1) * sin(time * 4.3)); // all candles and fires of the room, then their shine on the floor
    if (n.y > .9 && (vL == 1. || vL == 3.)) { vec3 v = normalize(vW - cameraPosition); float g = dot(t.rgb, vec3(.33)); for (int i = 0; i < 8; i++) { vec3 d = lamps[i].xyz - vW; float q = dot(d, d); c += vec3(1., .5, .18) * max(-lamps[i].w, 0.) * (.25 + g * 1.6) * (vL == 1. ? 1. : .35) * pow(max(dot(normalize(d / sqrt(q) - v), n), 0.), 34.) / (1. + .22 * q); } } }
  gl_FragColor = vec4(smog(c, vW), mix(1., mix(.5, 1., bare), leaf)); /* half: leaves, which get only a few lines from the pen */${END}${DONE}
}`;

export const SHADOW_V = /* glsl */ `attribute vec2 T; attribute vec4 K; uniform float time; varying vec2 vT; flat varying float vL;
${SWAY}
void main() { vec4 p = modelMatrix * vec4(position, 1.); p.xyz += sway(p.xyz, K.w > 127. ? 0. : K.z / 255.); vT = T; vL = K.x; gl_Position = projectionMatrix * viewMatrix * p; }`;
export const SHADOW_F = /* glsl */ `uniform sampler2DArray pics; varying vec2 vT; flat varying float vL; void main() { if (vL == 13. && texture(pics, vec3(vT, vL)).a < .5) discard; gl_FragColor = vec4(1.); }`;

// Ground. "plan" says where streets, water and green are, in metres. O: metres outside the wall, how muddy the district is, metres of a mountain above the usual ground
export const GROUND_V = /* glsl */ `
#include <common>
#include <shadowmap_pars_vertex>
attribute vec4 O; varying vec3 vW, vN; varying vec4 vO; // metres outside the edge, mud, height of a mountain, and 1 where the ground goes down into the water without a quay
void main() { vec4 worldPosition = modelMatrix * vec4(position, 1.); vec3 transformedNormal = normalMatrix * normal; vec4 mvPosition = viewMatrix * worldPosition; vW = worldPosition.xyz; vN = normal; vO = O; gl_Position = projectionMatrix * mvPosition;
  #include <shadowmap_vertex>
}`;
export const GROUND_F = /* glsl */ `
${AIR}
${LIGHT}
${COAT}
uniform sampler2DArray pics; uniform sampler2D plan, tint, around; uniform vec4 frame, aroundAt, pit; uniform vec2 pitS; uniform vec3 pave, road, flag, lawn, soil, mead, crag; uniform float rocks, damp, beach, cobble, peaks, dry; // tint: the painted colors in the town, around: of the land around it, and where bare rock is. peaks: 1 if the land has mountains, 2 if "around" knows their rock. dry: 1 for sand without grass around the city. crag: their usual color. cobble: 0 where the streets are sand. pit: the open house. No ground in its rooms
 varying vec3 vW, vN; varying vec4 vO;
vec3 pic(vec2 p, float l) { return texture(pics, vec3(p, l)).rgb; }
float cliff(vec3 n) { vec3 w = pow(abs(n), vec3(4.)); w /= w.x + w.y + w.z; float b = 0.; for (int i = 0; i < 2; i++) { vec3 q = vW * (i > 0 ? .045 : .17) + .31 * float(i); b += dot(pic(q.zy, 9.) * w.x + pic(q.xz, 9.) * w.y + pic(q.xy, 9.) * w.z, vec3(.333)) / .105; } return pow(b * .5, 1.9); } // rough stone without any blocks, in two sizes, 1 on average
float edge_(vec2 p) { return textureLod(plan, (p - frame.xy) / frame.zw, 0.).r; }
vec2 own_(vec2 p, float street) { float more = 2.2 - abs(street); if (more < 0.) return p; vec2 g = vec2(edge_(p + vec2(1.5, 0.)) - edge_(p - vec2(1.5, 0.)), edge_(p + vec2(0., 1.5)) - edge_(p - vec2(0., 1.5))); return p + sign(street) * more * g / max(length(g), .02); } // at the edge of a street: a place a little inside of the own kind of ground. The pictures of the land mean one thing on a street and another thing beside it, so their mean at the edge is wrong for both
float slabs(vec2 p, float near) { // large flat stones without a pattern, with dark joints. near: 0 far away, where nobody sees a joint
  vec2 q = p * .85, i = floor(q), f = q - i, id = i; float a = 9., b = 9.; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), o = g + .5 + .8 * (vec2(spot(i + g), spot(i + g + 31.)) - .5) - f; float d = dot(o, o); if (d < a) { b = a; a = d; id = i + g; } else b = min(b, d); }
  return (.80 + .30 * spot(id + 7.) + .22 * (puff(p * 3.) - .5)) * mix(.82, mix(.38, 1., smoothstep(.015, .085, sqrt(b) - sqrt(a))), near); }
void main() { vec2 p = vW.xz, h = p - pit.xy; if (abs(h.x * pit.w - h.y * pit.z) < pitS.x && abs(h.x * pit.z + h.y * pit.w) < pitS.y) discard; vec4 m = textureLod(plan, clamp((p - frame.xy) / frame.zw, 0., 1.), 0.) * 255.; float town = 1. - smoothstep(-1.5, 1.5, vO.x), street = (m.r - 128.) / 10., water = (m.g - 128.) / 6.;
  vec2 in_ = clamp((own_(p, street) - frame.xy) / frame.zw, 0., 1.); float wild = town * smoothstep(.2, -.2, street) * smoothstep(.4, .6, textureLod(plan, in_, 0.).a), tame = town * (1. - wild), sandy = max(tame, dry); /* the same picture says where the ground has large light stones (on a street) and where it is wild land (beside it) */ if (vO.x < 10. && water > .1 + mix(1., .3, beach) * vO.w) discard; /* a wild bank goes on below the water. At a beach only a little: a stream there is narrower than the squares of the ground. And a little outside, where these squares go down into the sea */ const float keep = 1.; rural = mix(1. - smoothstep(18., 48., vO.x), 1., smoothstep(20., 110., cameraPosition.y)); // from the street the painting ends behind the wall
  vec2 dx = dFdx(p) / 3.3, dy = dFdy(p) / 3.3; vec3 rock = pic(p / 3.3, 4.), earth = pic(p / 3.3, 9.), herb = pic(p / 3.1, 8.), shore = pic(p / 4.3, 9.); rock = mix(vec3(.12, .11, .10), rock, mix(.42, 1., bare)); // before a painted pixel ends here: its neighbors need it to find the size of a texture
  ${SKIN}
  vec3 dye = textureLod(tint, in_, 0.).rgb * 255. / 128.; dye *= mead * dye * dye; float turned = max(dye.r, max(dye.g, dye.b)) / max(min(dye.r, min(dye.g, dye.b)), .001), snowy = (1. - tame) * smoothstep(3.6, 5., turned); herb = mix(herb, vec3(.141, .165, .036) * dot(herb, vec3(.3, .55, .15)) / .1385, smoothstep(1.5, 2.6, turned)); // under snow, or where the painting has a path, the picture of the grass gives only light and dark. In a color so far from green its blue and yellow spots would shout
  float n1 = puff(p * 1.1), n2 = puff(p * .23 + 7.), n3 = puff(p * .05 + 3.), far = length(vW - cameraPosition), mud = vO.y; { float k = .9 * smoothstep(34., 150., far); rock = mix(rock, vec3(.12, .11, .10), k); earth = mix(earth, vec3(.161, .102, .051), k); herb = mix(herb, vec3(.141, .165, .036), k); } // far away only the mean color of a texture is left, or everybody sees how it repeats
  vec3 stones = rock * pave, dirt = earth * mix(vec3(.50, .47, .45), vec3(.40, .36, .32), mud) * mix(mead, soil, sandy), grass = herb * vec3(.92, .80, .74) * mix(mead, lawn, tame); dirt = mix(grass * (.72 + .5 * n1), mix(grass * dot(earth, vec3(2.2)), dirt, mix(.35 - .35 * snowy, 1., sandy)), max(sandy, bare)); /* on paper the land outside has one color. And a bare spot in a meadow is a darker meadow, not brown earth in the light of a meadow */
  float paved = smoothstep(-.35, .3, street + (n1 - .5) * .7) * town * cobble, green = tame > .5 ? smoothstep(.34, .62, m.b / 255. + (n1 - .5) * .5) * (1. - .6 * mud * cobble) * (1. - beach * smoothstep(-4., -2., water)) : smoothstep(.16, .36, n2 * .5 + n3 * .5) * (1. - dry);
  vec3 a = mix(dirt, grass * mix(vec3(1.), vec3(1.12, 1.02, .8), n3), green);
  a = mix(a, shore * vec3(1.9, 1.75, 1.5) * (.55 + .6 * n1), rocks * (1. - town) * smoothstep(-13., -8., water + (n2 - .5) * 7.)); // a rocky shore
  a = mix(a, stones * mix(1.08, .82, mud) * (.86 + .28 * n3), paved);
  fine = clamp(dot(mix(mix(earth * 3.2, herb * 2.9, green), rock * 3., paved), vec3(1.)), .4, 1.7); float dirty = smoothstep(.55 - .25 * mud, .95 - .2 * mud, n2 * .7 + n1 * .3 + .35 * smoothstep(1.6, .1, street)) * paved; a = mix(a, dirt * .9, dirty * .75); a *= mix(vec3(1.), road, paved); float flat_ = smoothstep(.35, .65, m.a / 255. + (n1 - .5) * .15) * paved; if (flat_ > .01) a = mix(a, flag * slabs(p, smoothstep(90., 25., far)) * (.92 + .16 * n3), flat_); vec3 own = textureLod(tint, in_, 0.).rgb; if (peaks > .5) { vec4 land = textureLod(around, (p - aroundAt.xy) / aroundAt.zw, 0.); float rest = step(1.5, peaks); own = mix(own, land.rgb, rest * smoothstep(.47, .5, max(abs(in_.x - .5), abs(in_.y - .5)))); a = mix(a, crag * mix(cliff(normalize(vN)), 1., .65 * smoothstep(80., 350., far)), mix(smoothstep(.5, 3., vO.z + (n1 - .5) * 2.), smoothstep(.2, .8, land.a + (n1 - .5) * .5), rest)); } own *= 255. / 128.; a *= own * own * own; /* the painted color of this place against the usual color of its kind */
  float hem = 1. - smoothstep(.05, .25, m.b / 255.); /* 0 where the stones end at grass: it grows over the last ones, and nothing gathers there */ float gutter = hem * paved * smoothstep(.5, .0, abs(street - .85)), wet = (paved * smoothstep(.50, .62, n2 * .62 + puff(p * .6 + 30.) * .38 + .12 * mud) + .55 * gutter) * damp; // damp: puddles without rain
   wet = max(wet, .8 * vO.w * town * smoothstep(-2.6, -.5, water + (n1 - .5) * 1.2)); a *= 1. - .3 * vO.w * town * smoothstep(-3.2, -1.2, water + (n1 - .5)); /* the sand that the last wave reached */ wet = min(max(wet, rain * (.45 + .55 * smoothstep(.30, .62, n2 * .6 + n1 * .4)) * (.25 + .75 * paved)), 1.);
  a *= mix(1., .58, wet) * mix(1., .55, hem * smoothstep(1.5, -.5, street) * town * cobble * step(-.8, street)); /* the dirty edge of a paved street: sand has none */
  vec3 n = normalize(vN), nb = n; if (far < 34.) { float e = .016 + far * .0012, h0 = dot(rock, vec3(1.)); vec2 g = vec2(dot(textureGrad(pics, vec3((p + vec2(e, 0.)) / 3.3, 4.), dx, dy).rgb, vec3(1.)) - h0, dot(textureGrad(pics, vec3((p + vec2(0., e)) / 3.3, 4.), dx, dy).rgb, vec3(1.)) - h0) / e; nb = normalize(n - vec3(g.x, 0., g.y) * .02 * paved * (1. - .9 * flat_) * (1. - .8 * dirty) * (1. - .75 * wet) * smoothstep(34., 9., far) * mix(.4, 1., bare)); } // relief of the stones
  if (rain > .3 && far < 26.) { vec2 g = vec2(0.); for (int i = 0; i < 2; i++) { vec2 q = p * 2.6 + float(i) * 7.7, c0 = floor(q); float r0 = spot(c0 + float(i) * 3.), t = fract(time * 1.3 + r0 * 9.); vec2 d = q - c0 - vec2(.3 + .4 * spot(c0 + 5.), .3 + .4 * spot(c0 + 9.)); float l = length(d); g += d / max(l, .01) * sin(clamp((l - t * .42) * 38., -3.14, 3.14)) * (1. - t) * smoothstep(.45, .3, l); } nb = normalize(nb + vec3(g.x, 0., g.y) * .34 * wet * (rain - .3) * smoothstep(26., 6., far)); }
  float ao = mix(1., .72, town), s = shade(); vec3 c = a * light(vW, nb, ao, s, 0., 0.);
  // wet stones: the low sun on them, and the sky in the puddles. Houses on both sides hide the low part of the sky
  vec3 v = normalize(vW - cameraPosition), wn = normalize(mix(nb, n, .55 * wet)), r = reflect(v, wn); float fr = .03 + .97 * pow(1. - max(dot(-v, wn), 0.), 5.);
  c += (wet * .9 + paved * .12) * fr * mix(vec3(.10, .085, .065) * (sunC + amb), air(normalize(vec3(r.x, abs(r.y), r.z))), mix(1., smoothstep(.12, .5, r.y), town)) * .8 + sunC * s * (wet + paved * .15) * .55 * pow(max(dot(normalize(sun - v), wn), 0.), 90.);
  for (int i = 0; i < 8; i++) { vec3 d = lamps[i].xyz - vW; c += vec3(1., .56, .22) * max(lamps[i].w, 0.) * lit * (wet + paved * .25) * .9 * pow(max(dot(normalize(normalize(d) - v), wn), 0.), 70.) / (1. + .1 * dot(d, d)); }
  gl_FragColor = vec4(smog(c, vW), 1.);${END}${DONE}
}`;

// Water in the color of the world. scum: how much of it carries a crust (1: a dirty town river, 0: clear)
export const WATER_V = /* glsl */ `varying vec3 vW; void main() { vec4 p = modelMatrix * vec4(position, 1.); vW = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }`;
export const WATER_F = /* glsl */ `
${AIR}
${ART}
uniform vec3 wave, wave2, soil; uniform vec4 hold, frame; uniform sampler2D plan; uniform float scum, painted, beach; varying vec3 vW; // hold: the color of the water in the painting, and 1 if there is a painting. Painted water reflects less than real water
void main() { if (mode > 1.5) { gl_FragColor = vec4(gl_FragCoord.w, 1., 0., 1.); return; } float dens; vec4 skin = drawn(vW, vec3(0., 1., 0.), dens); skin.a *= painted * smoothstep(.10, .34, normalize(cameraPosition - vW).y); vec2 p = vW.xz + vec2(time * .16, 0.); vec3 v = normalize(vW - cameraPosition); float l = length(vW - cameraPosition), crust = scum * smoothstep(.50, .66, puff(p * .14) * .5 + puff(p * .5 + 4.) * .32 + puff(p * 1.9 + 9.) * .18), k = smoothstep(260., 20., l);
  vec2 q = p * 1.3 + vec2(time * .12, time * .05); float e = .35; vec2 g = vec2(puff(q + vec2(e, 0.)) - puff(q - vec2(e, 0.)), puff(q + vec2(0., e)) - puff(q - vec2(0., e))) * .10 * k * (1. - .7 * crust);
  vec3 n = normalize(vec3(-g.x, 1., -g.y)), r = reflect(v, n); float f = (.04 + .96 * pow(1. - max(dot(-v, n), 0.), 5.)) * (1. - .55 * crust) * (1. - .5 * hold.w) * mix(.45, 1., bare);
  vec2 at = clamp(vW.xz, frame.xy, frame.xy + frame.zw); float off = (textureLod(plan, (at - frame.xy) / frame.zw, 0.).g * 255. - 128.) / 6. + length(vW.xz - at), far_ = smoothstep(3., 20., off); vec3 tone = mix(wave, wave2, max(far_, smoothstep(.40, .62, puff(vec2(off * .28 + puff(vW.xz * .02) * 2.6, puff(vW.xz * .013 + 5.) * 2.))) * smoothstep(1., 4.5, off))); /* off: metres from the shore, at least as many as from the picture of the ground. The second color is the deep water. Near a quay it lies in long bands along it */ if (beach > .5) tone = mix(vec3(.12, .085, .046) * soil, mix(wave, wave2, far_), smoothstep(-.4, 3.6, off)); /* a beach: first the sand below, then the light water, then the deep */
  vec2 slow = p * .031 + 1.4 * vec2(puff(p * .017 + 9.), puff(p * .017 + 21.)); /* bent, so that nobody sees the squares of the noise */ vec3 c = mix(tone * mix(1., .72 + .56 * mix(puff(slow), puff(slow.yx * 2.3 + 4.), .35), (1. - scum) * smoothstep(1800., 300., l)), vec3(.27, .235, .14) * (.8 + .4 * puff(p * 5.)), crust) * (mix(low, amb, .9) + sunC * max(dot(n, sun), 0.) * .8); c = mix(c, air(normalize(vec3(r.x, abs(r.y), r.z))) * .86 * mix(mix(vec3(1.), wave / max(wave.r, max(wave.g, wave.b)), .22 * (1. - scum)), hold.rgb, .8 * hold.w), f); c += sunC * pow(max(dot(normalize(sun - v), n), 0.), 180.) * 1.2 * (1. - crust);
  if (beach > .5 && l < 420.) { float a = puff(vW.xz * .045) * 6.28, one = off - .8 - .7 * sin(time * .55 + a), two_ = off - 4.2 - .9 * sin(time * .4 + a * 1.7), b = max(.22, fwidth(off)), foam = (smoothstep(b * 2.2, 0., abs(one)) + .45 * smoothstep(b * 2., 0., abs(two_))) * smoothstep(.34, .58, puff(vW.xz * 1.3 + time * .08)) * smoothstep(420., 120., l); c = mix(c, vec3(.86, .88, .86) * (mix(low, amb, .8) + sunC * max(sun.y, 0.) * .7), clamp(foam, 0., 1.) * .8); } // the last waves
  if (bare < .5) { float deep = off + 1.1 * (puff(p * .37) - .5) + .5 * (puff(p * 1.7 + 40.) - .5) + .25 * sin(time * .5 + p.x * .05), h = log2(max(deep, 0.) + 1.) * 2.4, w = max(fwidth(h), .02), rim = smoothstep(.5 - 1.9 * w - .025, .5 - .7 * w - .012, abs(fract(h) - .5)) * smoothstep(.1, .5, deep) * smoothstep(14., 5., deep);
    float run = puff(vec2(p.x * .06, p.y * .5)) * .6 + puff(vec2(p.x * .2 + 9., p.y * 1.7)) * .4, streak = smoothstep(1.9, .7, abs(run - .52) / (fwidth(run) + .003)) * smoothstep(3., 8., deep); c *= 1. - .62 * smoothstep(420., 60., l) * max(rim * smoothstep(.28, .5, puff(p * .21 + 3.)), streak * .8); } // lines along the shore and in the middle, as a pen draws water
  gl_FragColor = vec4(smog(c, vW), 1.);${END}
  gl_FragColor.rgb = mix(gl_FragColor.rgb, skin.rgb, skin.a); gl_FragColor.a = mix(1., bare, skin.a);
}`;

const CARD = "vec2((gl_VertexID & 3) == 1 || (gl_VertexID & 3) == 2, (gl_VertexID & 3) > 1)"; // the corner of a card with leaves: the points of a model come in fours
// The shadow of a model with leaves: the sun shines through between them
export const TWIG_V = /* glsl */ `attribute float _kind; uniform float time; varying vec2 vQ; flat varying float vK;
${SWAY}
void main() { vec4 p = modelMatrix * vec4(position, 1.); if (_kind == 6.) p.xyz += sway(p.xyz, .4); vQ = ${CARD}; vK = _kind; gl_Position = projectionMatrix * viewMatrix * p; }`;
export const TWIG_F = /* glsl */ `uniform sampler2DArray pics; varying vec2 vQ; flat varying float vK; void main() { float a = texture(pics, vec3(vQ, 13.)).a; if (vK == 6. && a < .5) discard; gl_FragColor = vec4(1.); }`;
// A landmark that came as a 3D model with its own picture. glow: the color that shines, shine: what match.py measured for it
export const MODEL_V = /* glsl */ `
#include <common>
#include <shadowmap_pars_vertex>
attribute vec4 _kind; varying vec3 vW, vN; varying vec2 vT, vQ; flat varying float vK; flat varying vec3 vO; uniform float time;
${SWAY}
void main() { vec4 worldPosition = modelMatrix * vec4(position, 1.); if (_kind.x == 6.) worldPosition.xyz += sway(worldPosition.xyz, .4); vQ = ${CARD}; vec3 transformedNormal = normalize(normalMatrix * normal); vec4 mvPosition = viewMatrix * worldPosition; vW = worldPosition.xyz; vN = normalize(mat3(modelMatrix) * normal); vT = _kind.x == 7. ? uv * _kind.zw : uv; vK = _kind.x; vO = pow(_kind.yzw / 255., vec3(2.2)); gl_Position = projectionMatrix * mvPosition;
  #include <shadowmap_vertex>
}`;
export const MODEL_F = /* glsl */ `
#define CRISP 1.5
#define BLUR 3.
${AIR}
${LIGHT}
${OPEN}
${COAT}
uniform sampler2DArray pics; uniform sampler2D map; uniform vec4 glow; uniform vec3 gain, shine; uniform float clear, bright, only; uniform vec3 ring; uniform vec4 stuff; uniform vec2 usual; varying vec3 vW, vN; varying vec2 vT, vQ; flat varying float vK; flat varying vec3 vO; const float keep = 1.; /* vK: a part that no mason built (wild.py): 1 the inner side of a crown of leaves, 2 natural stone, 3 a lamp, 4 smooth, 5 the bark of a tree, 6 a card with leaves, 7 the glass of a window (vO.x: how long it stays lit), 8 its frame (vO: its color), 9 metal. stuff: the surface of the walls (below 0: by color), of the roofs, how much is rock (0, 1, 2 = all of it), the direction of the walls. usual: how bright the pictures of both surfaces are. vO: the usual color of the walls of this part. clear: above 0 the solid part of a model with see-through crystals, below 0 only its crystals. ring: only what lies farther than z from this point can be see-through. only: 1 writes nothing but the distance */
${PANE}
/* brass and gold show the sky and the ground in their own color, and the sun as a bright spot */
vec3 gleam(vec3 c, vec3 t, vec3 n, float s) { vec3 r = reflect(normalize(vW - cameraPosition), n), around = mix((low + amb * .4 + sunC * .25) * vec3(.42, .38, .3), air(normalize(vec3(r.x, max(r.y, 0.) + .05, r.z))), smoothstep(-.2, .2, r.y)); around = mix(around, vec3(dot(around, vec3(.3, .55, .15))), .7); /* a blue sky would make gold green */ t /= max(max(vO.r, max(vO.g, vO.b)), .02); return c * .5 * min(1., max(t.r, t.g)) + t * (around * .45 + sunC * s * .8 * pow(max(dot(r, sun), 0.), 32.)); }
vec3 along(vec3 v) { float c = cos(stuff.w), s = sin(stuff.w); return vec3(c * v.x + s * v.z, v.y, c * v.z - s * v.x); } /* boards and blocks run along the walls */
float grain(vec3 w, float l, vec3 x, vec3 y) { vec3 p = along(vW) / 2.6; return dot(textureGrad(pics, vec3(p.zy, l), x.zy, y.zy).rgb * w.x + textureGrad(pics, vec3(p.xz, l), x.xz, y.xz).rgb * w.y + textureGrad(pics, vec3(p.xy, l), x.xy, y.xy).rgb * w.z, vec3(.333)); }
/* small bunches of leaves with dark gaps between them, 1 on average. Two layers that do not fit together hide the edges of the tile */
float rock(vec3 w, vec3 x, vec3 y) { vec3 p = along(vW) / 2.6; float a = 0., b = 0.; for (int i = 0; i < 2; i++) { float k = i > 0 ? .13 : .47; vec3 q = p * k + .31 * float(i); a = dot(textureGrad(pics, vec3(q.zy, 9.), x.zy * k, y.zy * k).rgb * w.x + textureGrad(pics, vec3(q.xz, 9.), x.xz * k, y.xz * k).rgb * w.y + textureGrad(pics, vec3(q.xy, 9.), x.xy * k, y.xy * k).rgb * w.z, vec3(.333)) / .105; b += a; } return pow(b * .5, 1.9); } /* rough stone without any blocks, in two sizes */
vec4 twig(vec3 p, vec3 w, vec3 x, vec3 y) { return textureGrad(pics, vec3(p.zy, 13.), x.zy, y.zy) * w.x + textureGrad(pics, vec3(p.xz, 13.), x.xz, y.xz) * w.y + textureGrad(pics, vec3(p.xy, 13.), x.xy, y.xy) * w.z; }
float bunch(vec3 w, vec3 x, vec3 y) { mat3 m = mat3(.64, .6, -.48, -.768, .48, -.424, -.024, .64, .768); vec4 a = twig(vW / 1.9, w, x * 1.37, y * 1.37), b = twig(m * vW / 1.37 + .37, w, m * x * 1.9, m * y * 1.9); return .4 * (1. - a.a) * (1. - b.a) + 1.28 * dot(a.rgb * (1. - b.a) + b.rgb, vec3(.333)) / .067; }
void main() { vec3 t = texture2D(map, vT).rgb, at = along(vW), dx = dFdx(at) / 2.6, dy = dFdy(at) / 2.6; if (vK == 8.) t = vO; bool lantern = vK == 3., window = vK == 7.; float g = lantern ? 1. : vK > 6. ? 0. : glow.a * smoothstep(.93, .985, dot(normalize(t + .002), normalize(glow.rgb))) * smoothstep(.2, .5, max(t.g, max(t.r, t.b)));
  if (open_(vW)) discard; bool twig = vK == 6.; vec2 qx = dFdx(vQ), qy = dFdy(vQ), px = dFdx(vT), py = dFdy(vT); if (twig) { vec4 bud = textureGrad(pics, vec3(vQ, 13.), qx, qy); if (bud.a * (1. + .3 * max(0., log2(max(length(qx), length(qy)) * 512.))) < .5) discard; t *= clamp(dot(bud.rgb, vec3(.333)) / max(bud.a, .05) / .072, .35, 2.); loose = 1.; } float soft_ = twig || vK == 1. ? .55 : 0.;
  bool gem = clear != 0. && g > .5 && length(vW.xz - ring.xy) > ring.z; lucid = gem || window && ${ROOMS} > .5 ? 1. : 0.; /* a lit window shines through the paint */ if (clear != 0. && mode < .5 && gem == (clear > 0.)) discard; if (only > .5) { gl_FragColor = vec4(0.); return; } /* crystals are not in the solid part. This comes before the paint: painted points end there */
  ${SKIN} /* read the picture first: the neighbors of a painted pixel need it to find the size of a texture */
  vec3 n = normalize(vN), a = t * gain * pow(max(dot(t, vec3(.3, .55, .15)), .012), -.5); /* the picture of a model holds painted shadows, and the light here makes its own: lift the painted ones */ float s = soft_ == 0. && dot(n, sun) < 0. ? 0. : shade(), k = lantern ? 1. : glow.a * g, see = 1.;
  if (clear < 0. && mode < .5) see = mix(min(1., -clear * mix(.55, 1.4, smoothstep(.2, .85, max(t.g, t.b)))), 1., pow(1. - abs(dot(n, normalize(cameraPosition - vW))), 2.));
  vec3 w = pow(abs(along(n)), vec3(4.)); w /= w.x + w.y + w.z; float close = 1. - smoothstep(.02, .09, length(vW - cameraPosition) / focal.y), leaf = vK > 0. ? float(vK == 1.) : smoothstep(1.02, 1.2, t.g / max(max(t.r, t.b * 1.2), .004)), glass = vK > 0. ? (vK == 8. ? .6 : float(vK == 3. || vK == 4. || vK > 5.)) : smoothstep(1.7, 2.6, t.b / max(t.r, .004)); // one point of its picture is about 10 cm wide: where a point of the screen covers less, it gets the grain of stone or leaves
  if (vK == 0. && stuff.x >= 0. && stuff.z < .5) { float even = .6 * close * (1. - k) * (1. - glass) * (1. - leaf) * (1. - smoothstep(.2, .45, n.y)), one = dot(t, vec3(.3, .55, .15)) / max(dot(vO, vec3(.3, .55, .15)), .004); a = mix(a, vO * one * gain * pow(max(dot(t, vec3(.3, .55, .15)), .012), -.5), even); } /* up close a wall has one color. The spots of other colors come from the service or the painter */
  float wood = smoothstep(2.4, 3.6, t.r / max(t.b, .004)) * bare, slope = smoothstep(.2, .45, n.y) * (1. - smoothstep(.93, .99, n.y)), rough; vec3 q = w * w * w; q /= q.x + q.y + q.z;
  if (vK > 0.) rough = vK == 5. ? grain(w, 3., dx, dy) / .073 : rock(w, dx, dy);
  else if (stuff.x < 0.) { rough = grain(w, 1., dx, dy) / .207; if (wood > .01) rough = mix(rough, mix(grain(w, 3., dx, dy) / .073, grain(q, 2., dx, dy) / .102, slope), wood); } /* brown walls are boards, brown slopes are tiles */
  else { float free = stuff.z > 1.5 ? 1. : stuff.z * smoothstep(.07, .16, abs(n.y)), wall = grain(q, stuff.x, dx, dy) / usual.x; if (stuff.x < .5) wall = mix(1., wall, ${CALM}); if (stuff.x == 14.) rough = mix(1., rock(w, dx, dy), max(.35, free)); /* metal, glass and tents: smooth, with faint stains */ else rough = free > .99 ? rock(w, dx, dy) : mix(mix(wall, grain(q, stuff.y, dx, dy) / usual.y, slope), rock(w, dx, dy), free); } /* a castle on a rock: only what stands upright is a wall */
  fine = mix(1., clamp(mix(rough, bunch(w, dx, dy), leaf), .3, 1.8), close * (1. - k) * (1. - glass) * .85); a *= fine;
  float lum = max(t.g, t.b); vec3 own = untone(min(mix(t, glow.rgb * lum / max(glow.g, max(glow.b, .01)), .35 * glow.a) * (clear < 0. ? shine : vec3(1.)), vec3(.95)), bright), c = a * light(vW, n, 1., s, soft_, 0.) * (1. - .95 * g) + own * k * mix(1., 1.1, night); /* what shines keeps the color of its light */
  if (vK == 9.) c = gleam(c, t, n, s);
  if (window) { t = pane(textureGrad(pics, vec3(vT, 10.), px, py).rgb, vO.x); c = t * (vO.x > 0. ? vec3(1.12, 1.08, 1.02) : vec3(.36, .42, .5)) * light(vW, n, 1., s, 0., 0.) + t * vec3(1., .74, .40) * vO.x * lit * 1.35 * smoothstep(late - .015, late + .015, vO.x) + mirror(n, smoothstep(.02, .08, t.g)); } // as in the houses (SOLID_F)
  gl_FragColor = vec4(smog(c, vW), see);${END}${DONE}
  gl_FragColor.rgb *= mix(1., mix(see, 1., .3), lucid * step(mode, .5)); // crystals: they shine more than they hide
  if (mode > .5 && lucid > .5) gl_FragColor.a = .25; // no paint on them
}`;

export const SKY_V = /* glsl */ `varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position = p.xyww; }`;
export const SKY_F = /* glsl */ `
${AIR}
varying vec3 vD;
void main() { vec3 d = normalize(vD); float up = max(d.y, .0); vec2 q = d.xz / (up + .16) * 1.5 + time * .004, q2 = mat2(1.68, 1.26, -1.26, 1.68) * q + 5.; /* each finer layer is turned, or its squares lie on the squares of the first one, and everybody sees them */ float n = puff(q) * .5 + puff(q2) * .27 + puff(mat2(1.2, 4.13, -4.13, 1.2) * q + 11.) * .15 + puff(mat2(-2.4, 8.36, -8.36, -2.4) * q + 2.) * .08, m = smoothstep(.45 - cloud, .60 - cloud, n) * smoothstep(.0, .16 - cloud * .8, up), s = max(dot(d, sun), 0.);
  vec3 c = air(vec3(d.x, max(d.y, 0.), d.z)); float thick = smoothstep(.50, .80, n), edge = puff(q + sun.xz * .22) * .5 + puff(q2 + sun.xz * .4) * .27 - n * .77; c = mix(c, puffs * (amb / soft * .62 + sunC * (.27 - .16 * thick - .35 * edge) + sunC * .35 * pow(s, 8.)), m * .92) + sunC * 2. * smoothstep(.9990, .9999, s) * (1. - m);
  if (night > .01 && d.y > 0.) { vec2 g = d.xz / (d.y + .45) * 75., i = floor(g); float r = spot(i), z = length(g - i - .25 - .5 * vec2(spot(i + 3.), spot(i + 8.))); c += night * (1. - m) * smoothstep(0., .25, d.y) * (smoothstep(.86, 1., r) * smoothstep(.13, .02, z) * (.7 + .3 * sin(time * (1.5 + 3. * r) + r * 90.)) * mix(vec3(1., .8, .6), vec3(.75, .87, 1.), spot(i + 1.)) * .9 + vec3(.95, .93, .82) * smoothstep(.99945, .9996, s) * (.75 + .25 * smoothstep(.45, .55, puff(d.xz * 60.)))); }
  for (int i = 0; i < 8; i++) { vec3 w = lamps[i].xyz - cameraPosition; float b = dot(w, d), h = sqrt(max(dot(w, w) - b * b, .004)); c += vec3(1., .55, .2) * (max(lamps[i].w, 0.) * lit + max(-lamps[i].w, 0.) * .3) * .0075 * (1.57 + atan(b / h)) / h; }
  gl_FragColor = vec4(c, 1.);${END}
}`;

// Chimney smoke. at: chimney and strength, age: which puff of the row
export const SMOKE_V = /* glsl */ `attribute vec4 at; attribute float age; uniform float time; varying vec2 vQ; varying float vA; varying vec3 vW;
void main() { float a = fract(age + time * .05 + at.x * .371 + at.z * .173), r = .3 + 2.6 * a; vec3 c = at.xyz + vec3(5.5 * a * a + .35 * sin(time * .6 + at.z + a * 6.), 7.5 * a, 1.6 * a * a + .3 * sin(time * .45 + at.x + a * 5.));
  vec4 p = viewMatrix * vec4(c, 1.); p.xy += position.xy * r; vQ = position.xy; vW = c; vA = at.w * smoothstep(0., .08, a) * (1. - a) * (1. - a); gl_Position = projectionMatrix * p; }`;
export const SMOKE_F = /* glsl */ `
${AIR}
varying vec2 vQ; varying float vA; varying vec3 vW;
void main() { float d = length(vQ), a = smoothstep(1., .1, d) * vA * (.45 + .75 * puff(vQ * 2.3 + vW.xz * .7 + time * .2)) * .5; vec3 c = mix(low, amb, .75) * .62 + sunC * (.16 + .2 * vQ.y * .5); gl_FragColor = vec4(smog(c, vW), a);${END}
}`;

// Everything that lives. The tables of body.mjs say how each joint moves, so there is no word about legs or wings here.
// at: place and direction. how: angle of the step, stride (0 stands, 1 walks), a free number (turn of the head, way of a wheel), how far it is from the last pose to this one. was, now: movements of legs, right arm, left arm, head
// wear: numbers of the colors of coat, lower part and hat, then skin + 10 * hair. more: clothes and tools as bits, size, 1 indoors, a number of its own
export const DYES = 44;
export const FIGURE_V = /* glsl */ `
#include <common>
#include <shadowmap_pars_vertex>
attribute vec4 S, C, at, how, was, now, wear, more; attribute vec2 T; uniform float time; uniform highp sampler2D joints, moves; uniform vec3 dye[${DYES}]; varying vec3 vW, vN; varying vec2 vT; varying vec4 vC; varying vec2 vK; flat varying float vIn;
vec2 turn(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(p.x * c + p.y * s, p.y * c - p.x * s); }
void main() {
  int j = int(S.x + .5); float ph = how.x, st = how.y; bool hide = S.z > .5 && mod(floor(more.x / exp2(S.z - 1.)), 2.) < .5, hung = false; vec3 p = position, n = normal, rest = vec3(0.);
  for (int i = 0; i < 7; i++) { vec4 A = texelFetch(joints, ivec2(j, 0), 0), B = texelFetch(joints, ivec2(j, 1), 0), D = texelFetch(joints, ivec2(j, 2), 0); if (B.w > 2.5) break;
    int g = int(B.y + .5), axis = int(A.w + .5); vec4 m = mix(texelFetch(moves, ivec2(j, int(was[g] + .5)), 0), texelFetch(moves, ivec2(j, int(now[g] + .5)), 0), how.w);
    if (B.w > 1.5) { p.yz = turn(p.yz, m.w - step(1.2, st) * .12); n.yz = turn(n.yz, m.w); p.yz += vec2(m.x + m.z * st * cos(2. * ph), m.y); break; }
    if (B.w > .5) { rest = p - A.xyz; p = A.xyz; hung = true; }
    else { float q = ph + B.z, a = m.x + st * (m.y * sin(q) + m.z * max(0., cos(q))) + m.w * sin(time * D.x * (.8 + .4 * more.w) + D.y + more.w * 6.28) + D.z * how.z; p -= A.xyz; vec3 o = hung ? vec3(0.) : n;
      if (axis == 0) { p.yz = turn(p.yz, a); o.yz = turn(o.yz, a); } else if (axis == 1) { p.xz = turn(p.xz, a); o.xz = turn(o.xz, a); } else { p.xy = turn(p.xy, -a); o.xy = turn(o.xy, -a); } p += A.xyz; if (!hung) n = o; }
    j = int(B.x + .5); }
  p = (p + rest) * more.y; float c = cos(at.w), s = sin(at.w); vec4 worldPosition = vec4(at.xyz + vec3(p.z * s - p.x * c, p.y, -p.x * s - p.z * c), 1.); n = vec3(n.z * s - n.x * c, n.y, -n.x * s - n.z * c);
  int i = int(S.y + .5); vec3 d = i == 1 ? dye[int(wear.x)] : i == 2 ? dye[int(wear.y)] : i == 3 ? dye[int(wear.z)] : i == 4 ? dye[30 + int(mod(wear.w, 10.))] : i == 5 ? dye[36 + int(wear.w / 10.)] : i == 7 ? dye[int(mod(wear.z + 7., 28.))] : vec3(1.);
  vC = vec4(C.rgb * 2. * d * (i == 1 || i == 2 || i == 7 ? .9 + .2 * more.w : 1.), C.a); vK = vec2(S.w, i == 6 ? 1. : 0.); vIn = more.z; vT = T; vW = worldPosition.xyz; vN = n; vec3 transformedNormal = normalMatrix * n; vec4 mvPosition = viewMatrix * worldPosition; gl_Position = hide ? vec4(0., 0., 2., 1.) : projectionMatrix * mvPosition;
  #include <shadowmap_vertex>
}`;
export const FIGURE_F = /* glsl */ `
${AIR}
${LIGHT}
uniform sampler2DArray pics; varying vec3 vW, vN; varying vec2 vT; varying vec4 vC; varying vec2 vK; flat varying float vIn;
void main() { vec3 a = vC.rgb * mix(vec3(1.), texture(pics, vec3(vT, 14.)).rgb / vec3(.636, .568, .449), vK.x) * (1. - .25 * rain * (1. - vIn)), n = normalize(vN) * (gl_FrontFacing ? 1. : -1.); float s = dot(n, sun) < 0. || vIn > .5 ? 0. : shade();
  vec3 c = vK.y > .5 ? vC.rgb * mix(.25, 1., min(lit, 1.)) : a * light(vW, n, vC.a * (vIn > .5 ? .3 : .8), s, .15, vIn); if (vIn > .5 && vK.y < .5) c += a * vec3(1., .56, .22) * .34 * vC.a;
  gl_FragColor = vec4(smog(c, vW), 1.);${END}
}`;
// the shadow of a person on the ground: a soft spot at the feet, and in the sun a long shape away from it. foot: place and size, more: height of the ground at the end, width
export const SHADE_V = /* glsl */ `
#include <common>
#include <shadowmap_pars_vertex>
attribute vec4 foot; attribute vec2 end; uniform vec3 sun; varying vec3 vW; varying vec4 vQ;
void main() { vec2 d = -normalize(sun.xz + vec2(1e-4)); float l = min(4.6, foot.w * 1.75 * length(sun.xz) / max(sun.y, .08)), a = mix(-.5 * end.y, l + .2, position.y), w = .55 * end.y; vec4 worldPosition = vec4(foot.xyz, 1.); worldPosition.xz += d * a + vec2(-d.y, d.x) * position.x * w; worldPosition.y += (end.x - foot.y) * clamp(a / l, -.2, 1.) + .025; vQ = vec4(position.x * w, a, l, end.y); vW = worldPosition.xyz; vec3 transformedNormal = normalMatrix * vec3(0., 1., 0.); vec4 mvPosition = viewMatrix * worldPosition; gl_Position = projectionMatrix * mvPosition;
  #include <shadowmap_vertex>
}`;
export const SHADE_F = /* glsl */ `
${AIR}
${LIGHT}
varying vec3 vW; varying vec4 vQ;
void main() { float k = vQ.y / vQ.z, w = vQ.w * (k < .5 ? mix(.13, .20, k * 2.) : k < .82 ? .22 : .11), e = .02 + .10 * max(k, 0.), body = smoothstep(w + e, w - e, abs(vQ.x)) * smoothstep(-.06, .02, k) * smoothstep(1.03, .96, k), spot = smoothstep(.46, .04, length(vQ.xy) / vQ.w) * .5, l = dot(sunC, vec3(.33)) * max(sun.y, 0.), share = l / (l + dot(amb, vec3(.33)) * .72 + .02);
  float a = max(spot, body * share * .9 * (body > .01 ? shade() : 0.)) * exp(-haze * length(vW - cameraPosition)); gl_FragColor = vec4(.02, .02, .03, a); }`;
export const RAIN_V = /* glsl */ `attribute vec4 at; uniform float time, snow; uniform vec4 pit; uniform vec2 pitS; varying float vA; varying vec3 vQ; // vQ: the place in a flake, and 1 for a flake
void main() { bool flake = fract(at.x * 61.) < snow, none = !flake && fract(at.y * 47.) > .37; /* there are more flakes than drops */ vec3 B = vec3(28., 17., 28.), v = flake ? vec3(.5, -1. - .5 * at.w, .3) : vec3(1.1, -12. - 3. * at.w, .6), q = mod(at.xyz * B + v * time - cameraPosition + B * .5, B) - B * .5, d = normalize(v), s = normalize(cross(d, q)); float l = length(q), y = position.y * 2. - 1.;
  vec3 p = cameraPosition + q + (flake ? (s * position.x + normalize(cross(s, q)) * y) * (.012 + .0019 * l) + .3 * vec3(sin(time * .8 + at.y * 40.), 0., cos(time * .7 + at.z * 40.)) : -d * position.y * .62 + s * position.x * (.004 + .0006 * l));
  vec2 h = p.xz - pit.xy; bool in_ = abs(h.x * pit.w - h.y * pit.z) < pitS.x + .3 && abs(h.x * pit.z + h.y * pit.w) < pitS.y + .3; vA = smoothstep(.6, 2., l) * smoothstep(14., flake ? 10. : 8., l); vQ = vec3(position.x, y, float(flake)); gl_Position = in_ || none ? vec4(0., 0., 2., 1.) : projectionMatrix * viewMatrix * vec4(p, 1.); }`;
export const RAIN_F = /* glsl */ `
${AIR}
uniform float fall; varying float vA; varying vec3 vQ; void main() { gl_FragColor = vec4(mix(hor, amb, .5) * mix(1.25, 1.9, vQ.z) + vec3(1., .6, .3) * lit * .04, vA * fall * mix(.30, .95 * smoothstep(1., .3, length(vQ.xy)), vQ.z));${END}
}`;
export const BEAM_V = /* glsl */ `varying vec3 vW, vN; varying float vL; void main() { vec4 p = modelMatrix * vec4(position, 1.); vW = p.xyz; vN = mat3(modelMatrix) * normal; vL = uv.y; gl_Position = projectionMatrix * viewMatrix * p; }`;
export const BEAM_F = /* glsl */ `
${AIR}
varying vec3 vW, vN; varying float vL; void main() { vec3 v = normalize(vW - cameraPosition); float a = pow(abs(dot(normalize(vN), v)), 1.6) * vL * vL * smoothstep(0., .02, 1. - vL); gl_FragColor = vec4(vec3(1., .84, .52) * a * night * (.16 + haze * 22.) * exp(-haze * .5 * length(vW - cameraPosition)), 1.);${END}
}`;
