import * as T from "three";
import { DEG, pots, type Edits } from "./track";
import { compass, dial, randomSeed, sea, sky, TAU, tiles } from "./pigments";

const brass = 0xd89540, bronze = 0x7d482c, verdigris = 0x2a645d, cream = 0xffe6af;
const copper = 0xc7683b, gold = 0xffc859, navy = 0x163c4c;
type V = [number, number, number];
type Batch = { shape: T.BufferGeometry; surface: T.Material; matrices: T.Matrix4[] };

function metal(color: number) {
  return new T.MeshPhongMaterial({ color, specular: 0xffda85, shininess: 28 });
}

function builder(parent: T.Scene) {
  const group = new T.Group();
  parent.add(group);
  const cache = new Map<string, Batch>();
  function part(id: string, shape: () => T.BufferGeometry, color: number | T.Material, pos: V, size: V, rot: V) {
    const key = id + "/" + (typeof color === "number" ? color : color.uuid);
    let batch = cache.get(key);
    if (!batch) {
      batch = { shape: shape(), surface: typeof color === "number" ? metal(color) : color, matrices: [] };
      cache.set(key, batch);
    }
    const matrix = new T.Matrix4().makeRotationFromEuler(new T.Euler(...rot));
    matrix.scale(new T.Vector3(...size)).setPosition(...pos);
    batch.matrices.push(matrix);
  }
  function finish() {
    cache.forEach(({ shape, surface, matrices }) => {
      const mesh = new T.InstancedMesh(shape, surface, matrices.length);
      matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.castShadow = !surface.transparent && !(surface instanceof T.MeshBasicMaterial);
      mesh.receiveShadow = true;
      group.add(mesh);
    });
    return group;
  }
  function globe(pos: V, size: V, color: number | T.Material, rot: V = [0, 0, 0], n = 12) {
    part("ball" + n, () => new T.SphereGeometry(1, n, Math.max(5, n / 2)), color, pos, size, rot);
  }
  function rod(a: V, b: V, r: number, color: number | T.Material, top = 1, n = 10) {
    const dir = new T.Vector3(...b).sub(new T.Vector3(...a));
    const height = dir.length();
    const rot = new T.Euler().setFromQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize()));
    const pos: V = [(a[0]+b[0])/2, (a[1]+b[1])/2, (a[2]+b[2])/2];
    part("rod" + top + "/" + n, () => new T.CylinderGeometry(top, 1, 1, n), color, pos, [r, height, r], [rot.x, rot.y, rot.z]);
  }
  function ring(pos: V, radius: number, wire: number, color: number, rot: V = [Math.PI / 2, 0, 0]) {
    part("ring" + wire / radius, () => new T.TorusGeometry(1, wire / radius, 6, 64), color, pos, [radius, radius, radius], rot);
  }
  return { globe, rod, ring, part, finish };
}
type Kit = ReturnType<typeof builder>;

function terrace(scene: T.Scene, kit: Kit) {
  const floor = new T.Mesh(new T.CircleGeometry(10.55, 96), new T.MeshLambertMaterial({ map: tiles() }));
  const medallion = new T.Mesh(new T.CircleGeometry(2.42, 96), new T.MeshLambertMaterial({ map: compass() }));
  floor.rotation.x = medallion.rotation.x = -Math.PI / 2;
  medallion.position.y = 0.005;
  floor.receiveShadow = medallion.receiveShadow = true;
  scene.add(floor, medallion);
  kit.rod([0,-1.7,0], [0,-0.01,0], 10.55, cream, 1, 96);
  kit.ring([0,0.06,0], 10.4, 0.1, cream);
  kit.ring([0,0.88,0], 10.4, 0.055, verdigris);
  for (let i = 0; i < 80; i++) {
    const x = 10.4 * Math.cos(i * TAU / 80), z = 10.4 * Math.sin(i * TAU / 80);
    kit.rod([x,0,z],[x,0.9,z],0.035,verdigris);
    if (!(i % 5)) kit.globe([x,0.94,z],[0.085,0.1,0.085],brass);
  }
}

function coast(scene: T.Scene, kit: Kit) {
  const dome = new T.Mesh(new T.SphereGeometry(120, 48, 24), new T.MeshBasicMaterial({ map: sky(), side: T.BackSide, fog: false }));
  const water = new T.Mesh(new T.PlaneGeometry(148,148), new T.MeshBasicMaterial({ map: sea() }));
  water.position.y = -1.6;
  water.rotation.x = -Math.PI / 2;
  scene.add(dome, water);
  scene.fog = new T.Fog(0xffecc9, 14, 89);
  const rand = randomSeed(7);
  for (let i = 0; i < 42; i++) {
    const a = i * TAU / 42, r = 30 + rand() * 22;
    const h = 2 + rand() * 9;
    if (Math.cos(a) < -0.91) continue;
    kit.globe([Math.sin(a)*r,-2.7,Math.cos(a)*r], [10,h,7], i % 2 ? 0x509588 : 0x529c9b, [0,a,0], 9);
  }
  for (let i = 0; i < 18; i++) {
    const a = i * TAU / 18;
    kit.globe([Math.sin(a)*46,7+rand()*12,Math.cos(a)*46], [4+rand()*11,0.5+rand(),4], 0xfff6df, [0,a,0], 9);
  }
  for (const x of [-14, 5, 17]) {
    kit.globe([x,-1.48,-26],[1.3,0.36,0.6],bronze);
    kit.rod([x,-1.5,-26],[x,2.95,-26],0.047,bronze);
    kit.rod([x+0.4,-0.9,-26],[x,2.8,-26],0.89,cream,0,3);
  }
}

const wall = 3.9;
export function glasshouse(scene: T.Scene) {
  const kit = builder(scene);
  const sill = metal(verdigris);
  sill.side = T.DoubleSide;
  const pane = new T.MeshPhongMaterial({
    color: 0x9fe5db, opacity: 0.15, transparent: true, depthWrite: false, side: T.DoubleSide, shininess: 60,
  });
  kit.part("roof", () => new T.SphereGeometry(1, 48, 16, 0, TAU, 0, Math.PI/2), pane, [0,wall,0], [6,4.4,6], [0,0,0]);
  for (let i=0; i<24; i++) {
    const a = i*TAU/24;
    const point = (t: number): V => [6*Math.sin(a)*Math.cos(t),wall+4.4*Math.sin(t),6*Math.cos(a)*Math.cos(t)];
    for (let j=0; j<14; j++) kit.rod(point(j*TAU/56),point((j+1)*TAU/56),0.048,bronze);
    if (i%12 === 0) continue;
    const [x,,z] = point(0);
    kit.rod([x,0,z],[x,wall,z],0.073,bronze);
    kit.rod([x,0,z],[x,0.37,z],0.17,verdigris);
    kit.rod([x,3.54,z],[x,wall,z],0.1,brass,2.1);
  }
  for (let j=0; j<6; j++) {
    const t = j*TAU/24;
    kit.ring([0,wall+4.4*Math.sin(t),0],6*Math.cos(t),j ? 0.036 : 0.11,bronze);
  }
  kit.ring([0,wall-0.18,0],6,0.043,brass);
  for (const side of [-1,1]) {
    const z = side*5.79;
    kit.part("arch", () => new T.TorusGeometry(1.55,0.083,8,36,Math.PI),brass,[0,2.24,z],[1,1,1],[0,0,0]);
    for (const x of [-1.55,1.55]) kit.rod([x,0,z],[x,2.24,z],0.09,brass);
    const rotation: V = [0, side === 1 ? 0 : Math.PI, 0];
    kit.part("window", () => new T.CylinderGeometry(6,6,wall,24,1,true,TAU/24,TAU*10/24),pane,[0,wall/2,0],[1,1,1],rotation);
    for (const y of [0.14, 1, 2.98]) {
      kit.part("sill", () => new T.CylinderGeometry(6,6,0.08,24,1,true,TAU/24,TAU*10/24),sill,[0,y,0],[1,1,1],rotation);
    }
  }
  kit.globe([0,8.35,0],[0.76,0.24,0.76],brass);
  kit.rod([0,8.36,0],[0,9.43,0],0.38,verdigris,0.03);
  kit.globe([0,9.43,0],[0.13,0.13,0.13],gold);
  return kit.finish();
}

function orrery(kit: Kit) {
  const engraved = new T.MeshPhongMaterial({ map: dial(), shininess: 60, specular: 0xffcc88 });
  const tier = (y: number, h: number, r: number, tint: number|T.Material, ratio=1) =>
    kit.rod([0,y,0],[0,y+h,0],r,tint,ratio,64);
  tier(0.01,0.14,0.87,navy);
  tier(0.15,0.09,0.8,brass,0.92);
  tier(0.24,0.61,0.66,verdigris,0.77);
  tier(0.85,0.1,0.61,bronze,1.3);
  tier(0.95,0.18,0.83,engraved);
  tier(1.13,0.05,0.87,brass);
  tier(1.18,0.21,0.56,navy,0.44);
  tier(1.35,1.58,0.055,brass);
  for (let i=0; i<32; i++) {
    const x = Math.sin(i*TAU/32), z = Math.cos(i*TAU/32);
    kit.rod([x*0.655,0.25,z*0.655],[x*0.5,0.83,z*0.5],0.019,brass);
    kit.globe([x*0.85,1.19,z*0.85],[0.032,0.032,0.032],gold);
  }
  const center: V = [0,2.07,0];
  kit.globe(center,[0.315,0.315,0.315],new T.MeshPhongMaterial({color:0xffae29,emissive:0xc96006,specular:0xfff5bc}),[0,0,0],40);
  kit.ring(center,0.914,0.035,brass,[0,0,0]);
  kit.ring(center,0.86,0.028,gold,[0.4,0.9,0]);
  kit.ring(center,0.925,0.027,gold,[-0.5,-0.85,0]);
  kit.globe([0,3.04,0],[0.075,0.12,0.075],gold);
  for (const [i,color] of [0xad5221,0x126e87,0x692d35,0x3e9d8b,0x305b83].entries()) {
    const a=i*2.35, r=0.46+i*0.153, y=1.77+i*0.12;
    const x=r*Math.cos(a), z=r*Math.sin(a);
    const s = [0.086,0.143,0.104,0.155,0.11][i]!;
    kit.ring([0,y,0],r,0.014,brass);
    kit.rod([0,y,0],[x,y,z],0.018,bronze);
    kit.globe([x,y,z],[s,s,s],color,[0,0,0],24);
    kit.ring([x,y,z],s*(i===3?1.6:1),0.011,gold,[1.3,0.2,0.35]);
  }
  return kit.finish();
}

function leaves(kit: Kit, p: V, rand: () => number) {
  for (let j=0; j<14; j++) {
    const b = j*2.4;
    const leaf: V = [p[0]+Math.sin(b)*0.43,p[1]+rand()*0.53-0.25,p[2]+Math.cos(b)*0.43];
    kit.globe(leaf,[0.095,0.038,0.22],j%2 ? 0x78a336 : 0x367542,[rand()-0.35,b,0],7);
    if (j === 0 || j === 6) kit.globe([leaf[0],leaf[1]-0.14,leaf[2]],[0.117,0.124,0.117],0xff7907);
  }
}

function trees(kit: Kit) {
  const rand = randomSeed(522);
  for (const {x,z} of pots) {
    kit.rod([x,0,z],[x,0.79,z],0.34,copper,1.43,24);
    kit.rod([x,0.69,z],[x,0.82,z],0.52,copper,1,24);
    kit.ring([x,0.58,z],0.46,0.039,cream);
    kit.rod([x,0.8,z],[x,0.825,z],0.44,bronze,1,24);
    kit.rod([x,0.8,z],[x,2.2,z],0.095,bronze,0.4);
    for (let i=0; i<18; i++) {
      const a=i*2.4, r=0.31+rand()*0.49;
      const p: V = [x+Math.sin(a)*r,1.77+rand()*1.25,z+Math.cos(a)*r];
      kit.rod([x,1.33, z],p,0.038,bronze,0.45);
      kit.globe(p,[0.43,0.42,0.36],i%2 ? 0x286449 : 0x458243,[0,a,0],8);
      leaves(kit,p,rand);
      kit.globe([x+Math.sin(a)*0.4,0.93,z+Math.cos(a)*0.4],[0.075,0.064,0.42],verdigris,[-rand(),a,0],8);
    }
  }
  return kit.finish();
}

export function makeGarden(scene: T.Scene) {
  const kit = builder(scene);
  coast(scene,kit);
  terrace(scene,kit);
  kit.finish();
  glasshouse(scene);
  const planets = orrery(builder(scene));
  const citrus = trees(builder(scene));
  const light = new T.DirectionalLight(0xffe6b9,2.25);
  light.castShadow = true;
  light.shadow.mapSize.set(1024,1024);
  Object.assign(light.shadow.camera, { left:-9, right:9, top:9, bottom:-9, near:0.1, far:45 });
  light.shadow.normalBias = 0.024;
  light.shadow.bias = -0.0004;
  const ambient = new T.HemisphereLight(0xfffbed,0xf5c58b,1.7);
  scene.add(light,ambient);
  return (edits: Edits) => {
    planets.rotation.y = edits.angle * DEG;
    citrus.visible = edits.citrus;
    light.position.set(-7,edits.sunset?3:12,-7);
    light.color.setHex(edits.sunset ? 0xff9158 : 0xffe6b9);
    ambient.intensity = edits.sunset ? 1.04 : 1.7;
  };
}
