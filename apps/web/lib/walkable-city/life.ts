import * as THREE from "three";
import type { UnifiedCitySpec } from "../unified-world";
import type { WalkPose } from "./walk-controller";

function pedestrian(color: number) {
  const group = new THREE.Group();
  function part(geometry: THREE.BufferGeometry, hex: number, x: number, y: number) {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: hex }));
    group.add(mesh);
    mesh.position.set(x, y, 0);
    return mesh;
  }
  part(new THREE.SphereGeometry(0.145, 8, 6), 0xbb825b, 0, 1.58);
  part(new THREE.CylinderGeometry(0.19, 0.255, 0.65, 8), color, 0, 1.11);
  const limbs = [-1, 1].map(side => ({
    side,
    leg: part(new THREE.CylinderGeometry(0.084, 0.065, 0.78, 6).translate(0, -0.39, 0), 0x392c32, side * 0.105, 0.81),
    arm: part(new THREE.CylinderGeometry(0.065, 0.05, 0.62, 6).translate(0, -0.31, 0), color, side * 0.22, 1.38),
  }));
  function stride(t: number) {
    for (const { side, leg, arm } of limbs) {
      leg.rotation.x = side * Math.sin(t * 5) * 0.46;
      arm.rotation.x = -leg.rotation.x * 0.72;
    }
  }
  return { group, stride };
}

function harbor(radius: number) {
  const waves = new THREE.ShaderMaterial({
    uniforms: { seconds: { value: 0 } },
    vertexShader: `
      varying vec3 v;
      void main() {
        v = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 v;
      uniform float seconds;
      void main() {
        float a = sin(v.y * 3.8 + seconds * 1.6 + sin(v.x * .56));
        float b = sin(v.x * 1.2 - v.y * 2. + seconds);
        float glint = pow(max(0., (a + b) * .5), 6.);
        gl_FragColor = vec4(vec3(.12,.34,.39) + .05*a + glint*vec3(.69,.51,.28),1.);
      }`,
  });
  const sea = new THREE.Mesh(new THREE.RingGeometry(radius+1, 1800, 96), waves);
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = 0.18;
  return sea;
}

export function cityLife(spec: UnifiedCitySpec) {
  const root = new THREE.Group();
  const sea = harbor(spec.wallRadiusM);
  root.add(sea);
  const people = spec.streets.slice(0, 10).map((street, i) => {
    const person = pedestrian(i % 2 ? 0x5c394b : 0x315563);
    root.add(person.group);
    const dx = street.x2 - street.x1, dz = street.z2 - street.z1;
    const length = Math.max(1, Math.hypot(dx, dz));
    return (time: number) => {
      const t = (time * 1.25 / length + i * 0.39) % 2;
      const progress = 1 - Math.abs(t - 1);
      const { group } = person;
      group.position.set(street.x1 + progress*dx, 0.13, street.z1 + progress*dz);
      group.rotation.y = Math.atan2(dx, dz) + (t > 1 ? Math.PI : 0);
      group.visible = !spec.landmarks.some(lm => Math.abs(group.position.x-lm.x) < lm.width/2 && Math.abs(group.position.z-lm.z) < lm.depth/2);
      person.stride(time + i);
    };
  });
  const points = new Float32Array(1500 * 3);
  for (let i = 0; i < points.length; i++) points[i] = Math.random() * 36 - 18;
  const rain = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ size: 0.046, color: 0xc3e6f4, transparent: true, opacity: 0.66 }));
  rain.geometry.setAttribute("position", new THREE.BufferAttribute(points, 3));
  root.add(rain);
  function frame(t: number, pose: WalkPose, wet: boolean) {
    sea.material.uniforms.seconds!.value = t;
    people.forEach(step => step(t));
    rain.visible = wet;
    rain.position.set(pose.x, pose.y + 9 - (t*16)%18, pose.z);
  }
  function dispose() {
    root.traverse(o => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
  }
  return { root, frame, dispose };
}

export function rainSound() {
  const audio = new AudioContext();
  const buffer = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() - 0.5) * 0.08;
  const noise = audio.createBufferSource();
  const filter = audio.createBiquadFilter();
  filter.frequency.value = 1400;
  noise.buffer = buffer;
  noise.loop = true;
  noise.connect(filter).connect(audio.destination);
  noise.start();
  return () => { void audio.close(); };
}
