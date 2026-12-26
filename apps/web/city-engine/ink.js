// Draws the finished picture of the city again with a pen and thin washes of color on paper, like the map that the city came from.
// The lines come from the distances of the picture (edges of walls and roofs) and from its colors (beams, windows). The shade gets strokes that stay on the walls.
import * as THREE from "three";

const V = /* glsl */ `varying vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
const F = /* glsl */ `
precision highp float; varying vec2 v;
uniform sampler2D pic; uniform highp sampler2D dep; uniform mat4 back; uniform vec3 paper, pen, isle; /* isle: the middle of the city and its radius */ uniform vec2 dot1, plane; uniform float line, focal, night, wash, lift, hatch, fine, sea, high; /* high: metres of the eye above the ground. A map is drawn with the same line near and far */
float spot(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float puff(vec2 p) { vec2 i = floor(p), f = fract(p); f *= f * (3. - 2. * f); return mix(mix(spot(i), spot(i + vec2(1., 0.)), f.x), mix(spot(i + vec2(0., 1.)), spot(i + 1.), f.x), f.y); }
float D(vec2 p) { return texture2D(dep, p).r; }
vec3 at(vec2 p, float d) { vec4 q = back * vec4(vec3(p, d) * 2. - 1., 1.); return q.xyz / q.w; }
float luma(vec3 c) { return dot(c, vec3(.3, .59, .11)); }
vec2 L(vec2 p) { vec4 c = texture2D(pic, p); return vec2(luma(c.rgb), c.a); }
/* strokes of one direction: h counts the strokes, px = points per stroke, dark 0 to 1 = how thick */
float strokes(float h, float px, float dark) { float s = abs(fract(h) - .5) * 2., w = clamp(dark, 0., .95), a = 1.6 / max(px, 2.); return smoothstep(1. - w - a, 1. - w + a, s) * smoothstep(0., .12, dark); }
void main() {
  vec2 r = v / dot1, u = v + dot1 * line * .7 * (vec2(puff(r / 34. / line), puff(r / 34. / line + 71.)) - .5); // the hand is not quite steady
  vec2 m = (floor(u / dot1) + .5) * dot1; /* distances are compared between whole points with the same step to both sides, else flat ground gets lines */
  vec4 c4 = texture2D(pic, u); vec3 c = c4.rgb; float d = D(m), near = max(1. - d, 1e-7), z = plane.x * plane.y / (plane.y - d * (plane.y - plane.x)); bool sky = d > .999999;
  vec2 x = vec2(dot1.x * line, 0.), y = vec2(0., dot1.y * line);
  float l = D(m - x), r1 = D(m + x), b = D(m - y), t = D(m + y), e = max(abs(l + r1 - 2. * d), abs(b + t - 2. * d)) / near * focal / 750. / line;
  float edge = smoothstep(.0016, .0052, e); // on a flat surface 1 / distance changes evenly from point to point, so this is 0 there
  vec3 p = at(m, d), px = abs(l - d) < abs(r1 - d) ? p - at(m - x, l) : at(m + x, r1) - p, py = abs(b - d) < abs(t - d) ? p - at(m - y, b) : at(m + y, t) - p, n = normalize(cross(px, py)); float flat_ = smoothstep(.8, .95, abs(n.y));
  vec2 s0 = L(u - x - y), s1 = L(u + x - y), s2 = L(u - x + y), s3 = L(u + x + y); float a0 = s0.x, a1 = s1.x, a2 = s2.x, a3 = s3.x, leafy = 1. - smoothstep(.55, .95, max(.45, min(c4.a, min(min(s0.y, s1.y), min(s2.y, s3.y))))), g = length(vec2(a1 + a3 - a0 - a2, a2 + a3 - a0 - a1)) * .5, own = luma(c);
  float detail = sky ? 0. : smoothstep(.10, .34, g / (.25 + own)) * fine * mix(1., .25, flat_) * smoothstep(260., 40., z) * (1. - .9 * leafy); edge *= 1. - .6 * leafy; // leaves: a light outline, not a line around each leaf
  vec2 w = r * dot1.y * 900.; /* the sheet has the same size in every window */ float grain = puff(w / 210.) * .5 + puff(w / 60. + 9.) * .3 + puff(w / 3.1) * .2; vec3 sheet = paper * (.93 + .10 * grain) * (1. - .04 * smoothstep(.62, .80, puff(w / 330. + 5.))) * mix(1., .80, smoothstep(.55, 1.05, length((v - .5) * vec2(1.05, 1.25))));
  vec3 day = sheet * mix(vec3(1. - wash), vec3(1.02), pow(clamp(c / paper, 0., 1.), vec3(lift))); /* paint can only make the paper darker: what is white or has the color of the paper stays empty */
  float gone = sky ? 0. : smoothstep(1.10, 1.70, length(p.xz - isle.xy) / isle.z); day = mix(day, sheet, gone); /* the land far outside is empty paper */
  float ink = 0.;
  if (sky) { float top = max(c.r, max(c.g, c.b)), w = min(c.r, min(c.g, c.b)) / max(top, .01); day = sheet * mix(vec3(.93, .945, .93), vec3(1.03), smoothstep(.62, .9, w)); ink = .33 * smoothstep(1.3, .2, abs(w - .80) / max(fwidth(w), 1e-4)) * smoothstep(.55, .75, top); }
  else {
    float turn = z / focal * 9., level = floor(log2(turn)), mixer = log2(turn) - level, k = exp2(-level) * .55, tone = own + .05 * (puff(r / 7.) - .5); vec2 q = abs(n.y) > .72 ? p.xz : vec2(abs(n.x) > abs(n.z) ? p.z : p.x, p.y);
    float dry = 1. - step(p.y, sea) * flat_, shade = smoothstep(.36, .05, tone) * mix(1., .55, flat_) * hatch * dry, deep = smoothstep(.17, .01, tone) * hatch * dry, h = q.x + q.y, i = q.x * .35 - q.y, pt = focal / z / k * .7;
    ink = mix(strokes(h * k, pt, shade * .5), strokes(h * k * .5, pt * 2., shade * .5), mixer); ink = max(ink, mix(strokes(i * k * 1.1, pt, deep * .5), strokes(i * k * .55, pt * 2., deep * .5), mixer));
    float far = exp(-z / (480. + 40. * max(high - 12., 0.))); ink = max(ink * .46, max(edge * (.8 * far + .2), detail * .7)) * (1. - .88 * gone); }
  ink *= .82 + .3 * puff(r / 5.); vec3 o = mix(day, pen, clamp(ink, 0., 1.) * .93);
  o = mix(o, o * vec3(.42, .47, .70) + c * vec3(.75, .62, .45), night * .85); // at night the paper is blue, and lamps still give light
  gl_FragColor = vec4(mix(c, o, smoothstep(.05, .4, c4.a)), 1.); // where the painting itself lies on the city, it is already drawn
}`;

export function inking(renderer, U) {
  const target = new THREE.WebGLRenderTarget(2, 2, {
    samples: 4,
    type: THREE.HalfFloatType,
    colorSpace: THREE.SRGBColorSpace,
    depthTexture: new THREE.DepthTexture(2, 2, THREE.FloatType),
  });
  target.isXRRenderTarget = true; // so three.js writes finished colors, as on the screen
  const u = {
    pic: { value: target.texture },
    dep: { value: target.depthTexture },
    back: { value: new THREE.Matrix4() },
    isle: { value: new THREE.Vector3(0, 0, 1e9) },
    paper: { value: new THREE.Vector3(0.93, 0.84, 0.67) },
    pen: { value: new THREE.Vector3(0.17, 0.115, 0.07) },
    dot1: { value: new THREE.Vector2() },
    plane: { value: new THREE.Vector2() },
    line: { value: 1 },
    focal: U.focal2 ?? { value: 750 },
    night: U.night,
    sea: { value: -1.2 },
    high: { value: 2 },
    wash: { value: 0.72 },
    lift: { value: 0.65 },
    hatch: { value: 1 },
    fine: { value: 1 },
  };
  const sheet = new THREE.Scene(),
    eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    size = new THREE.Vector2();
  sheet.add(
    new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({ uniforms: u, vertexShader: V, fragmentShader: F, depthTest: false, depthWrite: false, toneMapped: false }),
    ),
  );
  return {
    u,
    draw(scene, camera) {
      renderer.getDrawingBufferSize(size);
      if (target.width !== size.x || target.height !== size.y) target.setSize(size.x, size.y);
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      u.dot1.value.set(1 / size.x, 1 / size.y);
      u.plane.value.set(camera.near, camera.far);
      u.line.value = Math.max(1, Math.round(size.y / 900));
      u.focal.value = size.y / 2 / Math.tan((camera.fov * Math.PI) / 360);
      u.high.value = camera.position.y;
      u.back.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      const map = renderer.toneMapping;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.render(sheet, eye);
      renderer.toneMapping = map;
    },
  };
}
