// The line of a walk, drawn on the painting. In the street it is gone.
import * as THREE from "three";
import { clamp, ease } from "./rules.mjs";

const STEP = 1.5; // metres between two points of the ribbon

/** height(x, z): the ground. wide: half the width of the line in metres */
export function trail(scene, height, wide) {
  const uniforms = { grown: { value: 0 }, strength: { value: 0 }, run: { value: 0 } },
    ribbon = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: "attribute vec2 at; varying vec2 v; void main() { v = at; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
        fragmentShader: `uniform float grown, strength, run; varying vec2 v;
        void main() { if (v.x > grown) discard; float a = abs(v.y), step_ = fract(v.x / ${(wide * 7).toFixed(1)} - run);
          vec3 gold = mix(vec3(1., .78, .25), vec3(1., .95, .72), smoothstep(.35, .5, step_) * smoothstep(1., .85, step_));
          gl_FragColor = vec4(mix(gold, vec3(.24, .11, .03), smoothstep(.62, .7, a)), strength * smoothstep(1., .92, a)); }`,
      }),
    );
  ribbon.frustumCulled = false;
  ribbon.renderOrder = 99;
  ribbon.visible = false;
  scene.add(ribbon);
  let long = 0;

  function show(line) {
    const some = [],
      place = [],
      at = [];
    line.slice(1).forEach((b, i) => {
      const a = line[i],
        n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP));
      for (let k = i ? 1 : 0; k <= n; k++) some.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    });
    const soft = some.map((_, i) => {
        const r = Math.min(3, i, some.length - 1 - i),
          part = some.slice(i - r, i + r + 1);
        return [0, 1].map((k) => part.reduce((s, p) => s + p[k], 0) / part.length);
      }), // round corners
      put = (x, z, along, side) => {
        place.push(x, height(x, z) + 0.4, z);
        at.push(along, side);
      },
      dot = ([x, z], along) => {
        for (let k = 0; k < 24; k++)
          for (const [s, r] of [
            [0, 0],
            [k, 1],
            [k + 1, 1],
          ])
            put(x + Math.cos((s * Math.PI) / 12) * r * wide * 2.3, z + Math.sin((s * Math.PI) / 12) * r * wide * 2.3, along, r);
      };
    let run = 0;
    const edges = soft.map((p, i) => {
      const [a, b] = [soft[Math.max(0, i - 1)], soft[Math.min(soft.length - 1, i + 1)]],
        l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      if (i) run += Math.hypot(p[0] - soft[i - 1][0], p[1] - soft[i - 1][1]);
      return [-1, 1].map((s) => [p[0] - ((b[1] - a[1]) / l) * s * wide, p[1] + ((b[0] - a[0]) / l) * s * wide, run, s]);
    });
    for (let i = 1; i < edges.length; i++) {
      const [[a, b], [c, d]] = [edges[i - 1], edges[i]];
      for (const p of [a, b, c, c, b, d]) put(...p);
    }
    dot(soft[0], 0);
    dot(soft.at(-1), run);
    ribbon.geometry.dispose();
    ribbon.geometry = new THREE.BufferGeometry()
      .setAttribute("position", new THREE.Float32BufferAttribute(place, 3))
      .setAttribute("at", new THREE.Float32BufferAttribute(at, 2));
    if (!ribbon.visible || run < long) uniforms.grown.value = Math.min(uniforms.grown.value, run);
    long = run;
    ribbon.visible = true;
  }
  return {
    show,
    hide() {
      ribbon.visible = false;
      uniforms.grown.value = long = 0;
    },
    /** k: 0 at the painter's place, 1 in the street */
    tick(dt, k) {
      uniforms.run.value = (uniforms.run.value + dt * 0.5) % 1;
      uniforms.grown.value = clamp(uniforms.grown.value + Math.max(long, 60) * dt * 2.2, 0, long);
      uniforms.strength.value = 1 - ease(0.3, 0.8, k);
    },
  };
}
