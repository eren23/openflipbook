import * as THREE from "three";
import type { UnifiedCitySpec, UnifiedHouse, UnifiedLandmark } from "../unified-world";
import { CITY_SOLID_FRAGMENT, CITY_SOLID_VERTEX, type PaintUniforms } from "./coat-shader";

export interface BuiltCityScene {
  root: THREE.Group;
  solidMaterial: THREE.ShaderMaterial;
  doors: Array<{ id: string; name: string; x: number; z: number; open: boolean; mesh: THREE.Mesh }>;
  colliders: Array<{ x: number; z: number; hw: number; hd: number }>;
  dispose: () => void;
}

function colorGeometry(geo: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const count = geo.attributes.position!.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geo;
}

function addBox(
  parent: THREE.Object3D,
  mat: THREE.Material,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  hex: string,
  ry = 0,
): THREE.Mesh {
  const geo = colorGeometry(new THREE.BoxGeometry(w, h, d), hex);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.rotation.y = ry;
  mesh.userData.solid = true;
  parent.add(mesh);
  return mesh;
}

function addLandmarkDetail(
  group: THREE.Group,
  mat: THREE.Material,
  lm: UnifiedLandmark,
): void {
  const baseH = lm.archetype === "garden" ? 1.4 : lm.height * 0.58;
  addBox(group, mat, lm.width, baseH, lm.depth, 0, baseH / 2, 0, lm.colors.walls);
  if (lm.archetype === "dome") {
    const rad = Math.min(lm.width, lm.depth) * 0.44;
    const domeGeo = colorGeometry(new THREE.SphereGeometry(rad, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), lm.colors.roof);
    const dome = new THREE.Mesh(domeGeo, mat);
    dome.position.set(0, baseH, 0);
    group.add(dome);
    const ringGeo = colorGeometry(new THREE.TorusGeometry(rad * 1.18, 0.45, 6, 18), lm.colors.accent);
    const ring = new THREE.Mesh(ringGeo, mat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, baseH + rad * 0.65, 0);
    group.add(ring);
    return;
  }
  if (lm.archetype === "tower") {
    const spireH = lm.height * 0.45;
    const coneGeo = colorGeometry(new THREE.ConeGeometry(Math.min(lm.width, lm.depth) * 0.55, spireH, 6), lm.colors.roof);
    const spire = new THREE.Mesh(coneGeo, mat);
    spire.position.set(0, baseH + spireH / 2, 0);
    group.add(spire);
    addBox(group, mat, 1.2, baseH * 0.5, 0.3, 0, baseH * 0.55, lm.depth / 2 + 0.12, lm.colors.accent);
    return;
  }
  if (lm.archetype === "citadel" || lm.archetype === "gate") {
    const turretW = Math.max(2.6, lm.width * 0.22);
    for (const sx of [-1, 1]) {
      addBox(group, mat, turretW, lm.height * 0.92, turretW, sx * (lm.width * 0.42), lm.height * 0.46, lm.depth * 0.36, lm.colors.walls);
      addBox(group, mat, turretW * 1.1, 2.4, turretW * 1.1, sx * (lm.width * 0.42), lm.height * 0.94, lm.depth * 0.36, lm.colors.roof);
    }
    return;
  }
  if (lm.archetype === "market") {
    const stalls = Math.max(2, Math.floor(lm.width / 6));
    for (let i = 0; i < stalls; i++) {
      const sx = -lm.width * 0.35 + (i / Math.max(1, stalls - 1)) * lm.width * 0.7;
      addBox(group, mat, 3.6, 0.45, 2.8, sx, 3.0, lm.depth * 0.3, i % 2 === 0 ? lm.colors.accent : lm.colors.roof);
    }
    return;
  }
  const roofH = Math.max(2.4, lm.height * 0.32);
  const roofGeo = colorGeometry(new THREE.ConeGeometry(Math.max(lm.width, lm.depth) * 0.65, roofH, 4), lm.colors.roof);
  const roof = new THREE.Mesh(roofGeo, mat);
  roof.rotation.y = Math.PI / 4;
  roof.position.set(0, baseH + roofH / 2, 0);
  group.add(roof);
}

function addHouse(
  parent: THREE.Object3D,
  mat: THREE.Material,
  h: UnifiedHouse,
): void {
  const g = new THREE.Group();
  g.position.set(h.x, 0, h.z);
  g.rotation.y = h.yaw;
  addBox(g, mat, h.width, h.height, h.depth, 0, h.height / 2, 0, h.wallColor);
  const roofH = Math.max(2.0, h.width * 0.36);
  const roofGeo = colorGeometry(new THREE.ConeGeometry(Math.max(h.width, h.depth) * 0.72, roofH, 4), h.roofColor);
  const roof = new THREE.Mesh(roofGeo, mat);
  roof.rotation.y = Math.PI / 4;
  roof.position.set(0, h.height + roofH / 2, 0);
  g.add(roof);
  // Warm window + timber door on facade
  addBox(g, mat, 1.3, 2.3, 0.18, 0, 1.15, h.depth / 2 + 0.08, "#4b3424");
  addBox(g, mat, 1.4, 1.2, 0.18, -h.width * 0.25, h.height * 0.65, h.depth / 2 + 0.08, "#f0b95b");
  addBox(g, mat, 1.4, 1.2, 0.18, h.width * 0.25, h.height * 0.65, h.depth / 2 + 0.08, "#f0b95b");
  parent.add(g);
}

function addCityWall(
  parent: THREE.Object3D,
  mat: THREE.Material,
  radius: number,
  wallHex: string,
): void {
  const segments = 24;
  for (let i = 0; i < segments; i++) {
    if (i === 6) continue; // South Harbor Gate opening
    const a1 = (i / segments) * Math.PI * 2;
    const a2 = ((i + 1) / segments) * Math.PI * 2;
    const x1 = Math.cos(a1) * radius;
    const z1 = Math.sin(a1) * radius;
    const x2 = Math.cos(a2) * radius;
    const z2 = Math.sin(a2) * radius;
    const len = Math.hypot(x2 - x1, z2 - z1);
    const angle = Math.atan2(x2 - x1, z2 - z1);
    addBox(parent, mat, 2.8, 8.5, len + 0.5, (x1 + x2) / 2, 4.25, (z1 + z2) / 2, wallHex, angle);
  }
}

export function buildUnifiedCityScene(
  spec: UnifiedCitySpec,
  paintUniforms: PaintUniforms,
): BuiltCityScene {
  const root = new THREE.Group();
  const solidMaterial = new THREE.ShaderMaterial({
    vertexColors: true,
    vertexShader: CITY_SOLID_VERTEX,
    fragmentShader: CITY_SOLID_FRAGMENT,
    uniforms: {
      ...paintUniforms,
      uSunDir: { value: new THREE.Vector3(-0.55, 0.45, 0.68).normalize() },
      uSunColor: { value: new THREE.Vector3(1.18, 0.92, 0.65) },
      uAmbColor: { value: new THREE.Vector3(0.45, 0.52, 0.64) },
      uFogColor: { value: new THREE.Vector3(0.75, 0.72, 0.68) },
      uFogDensity: { value: 0.0022 },
      uRain: { value: 0 },
    },
  });

  // Ground plane
  const groundSize = spec.wallRadiusM * 3.4;
  const groundGeo = colorGeometry(new THREE.PlaneGeometry(groundSize, groundSize, 16, 16), spec.palette.ground);
  groundGeo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(groundGeo, solidMaterial);
  ground.userData.solid = true;
  root.add(ground);

  // Paved city streets
  for (const st of spec.streets) {
    const len = Math.hypot(st.x2 - st.x1, st.z2 - st.z1);
    if (len < 1) continue;
    const angle = Math.atan2(st.x2 - st.x1, st.z2 - st.z1);
    addBox(root, solidMaterial, st.width, 0.14, len, (st.x1 + st.x2) / 2, 0.06, (st.z1 + st.z2) / 2, spec.palette.street, angle);
  }

  const doors: BuiltCityScene["doors"] = [];
  const colliders: BuiltCityScene["colliders"] = [];

  for (const lm of spec.landmarks) {
    const g = new THREE.Group();
    g.position.set(lm.x, 0, lm.z);
    g.rotation.y = lm.yaw;
    addLandmarkDetail(g, solidMaterial, lm);
    if (lm.enterable) {
      const door = addBox(g, solidMaterial, 2.4, 3.6, 0.3, 0, 1.8, lm.depth / 2 + 0.16, "#4d321f");
      doors.push({ id: lm.id, name: lm.name, x: lm.x, z: lm.z + lm.depth / 2, open: false, mesh: door });
    }
    root.add(g);
    if (lm.archetype !== "garden") {
      colliders.push({ x: lm.x, z: lm.z, hw: lm.width / 2 + 0.6, hd: lm.depth / 2 + 0.6 });
    }
  }

  for (const house of spec.houses) {
    addHouse(root, solidMaterial, house);
    colliders.push({ x: house.x, z: house.z, hw: house.width / 2 + 0.4, hd: house.depth / 2 + 0.4 });
  }

  addCityWall(root, solidMaterial, spec.wallRadiusM, spec.palette.wall);

  const dispose = () => {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.geometry.dispose();
    });
    solidMaterial.dispose();
  };

  return { root, solidMaterial, doors, colliders, dispose };
}
