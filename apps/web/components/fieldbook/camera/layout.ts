import * as T from "three";
import { mapPoint, mapSize, unit, type Building } from "./plan";
import { sky } from "./pigments";
import { decode } from "./relief";

type Vec = [number, number, number];
type Block = { color:string; center:Vec; size:Vec };

function blocks(parts: Block[]) {
  const mesh = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshLambertMaterial(), parts.length);
  parts.forEach(({color,center,size},i) => {
    mesh.setMatrixAt(i, new T.Matrix4().makeScale(...size).setPosition(...center));
    mesh.setColorAt(i, new T.Color(color));
  });
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

function facade(parts: Block[], width: number, depth: number, height: number, side: number, across: boolean) {
  function panel(x:number,y:number,w:number,h:number,thickness:number,color:string) {
    const z = side*depth/2;
    parts.push({ color, center:across ? [z,y,x] : [x,y,z], size:across ? [thickness,h,w] : [w,h,thickness] });
  }
  const floors = Math.max(1,Math.round(height/3));
  const bays = Math.min(10,Math.max(1,Math.floor(width/1.65)));
  const w = Math.min(1.05, 0.56*width/bays), h = height/floors;
  const entrance = !across && side > 0 ? Math.floor(bays/2) : -1;
  function opening(x:number,y:number,door:boolean) {
    const mid = door ? h*0.35 : y;
    const span = door ? h*0.7 : h*0.45;
    panel(x,mid,w*1.14,span+0.12,0.07,"#fff0c8");
    panel(x,mid,w,span,0.115,door?"#78442d":"#305965");
    if (door) {
      panel(x,span+0.12,w*1.25,0.10,0.48,"#ab7146");
      panel(x,span*0.73,w*0.78,span*0.34,0.14,"#325863");
      panel(x+w*0.34,span*0.46,0.08,0.08,0.19,"#f1bc60");
      return;
    }
    panel(x,y+h*0.04,w,0.05,0.15,"#ecd5ac");
    panel(x,y,0.045,span,0.15,"#ecd5ac");
    panel(x,y-span/2-0.05,w*1.25,0.09,0.28,"#fff1c9");
  }
  for (let floor=0; floor<floors; floor++) {
    for (let col=0; col<bays; col++) {
      opening(width*((col+0.5)/bays-0.5),h*(floor+0.49),!floor && col === entrance);
    }
  }
}

function pitchedRoof(box:Building, width:number, depth:number) {
  const x = width/2+0.12, z = depth/2+0.12;
  const h = Math.min(3,box.height*0.55,Math.min(x,z)*0.7);
  const a:Vec = [-x,0,z], b:Vec = [x,0,z], c:Vec = [x,0,-z], d:Vec = [-x,0,-z];
  const inset = box.shape === "hip" ? Math.min(x,z) : 0;
  const u:Vec = width >= depth ? [inset-x,h,0] : [0,h,z-inset];
  const v:Vec = [-u[0],h,-u[2]];
  const triangles = [a,b,u,b,v,u,b,c,v,c,d,v,d,u,v,d,a,u];
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position",new T.Float32BufferAttribute(triangles.flat(),3));
  geometry.computeVertexNormals();
  const cap = new T.Mesh(geometry,new T.MeshLambertMaterial({color:box.roof,side:T.DoubleSide}));
  cap.position.y = box.height+0.12;
  cap.castShadow = cap.receiveShadow = true;
  return cap;
}

export function house(box:Building, aspect:number) {
  const {width,depth} = mapSize(aspect);
  const center = mapPoint({ x:box.x+box.w/2, y:box.y+box.h/2 },aspect);
  const w = width*box.w/unit, d = depth*box.h/unit, h = box.height;
  const parts:Block[] = [
    { center:[0,h/2,0], size:[w,h,d], color:box.wall },
    { center:[0,0.09,0], size:[w+0.1,0.18,d+0.1], color:"#93765a" },
    { center:[0,h-0.09,0], size:[w+0.12,0.18,d+0.12], color:"#ffebc5" },
    { center:[0,h+0.06,0], size:[w+0.24,0.12,d+0.24], color:box.roof },
  ];
  for (const side of [-1,1]) {
    facade(parts,w,d,h,side,false);
    facade(parts,d,w,h,side,true);
  }
  const group = new T.Group();
  group.position.set(center.x,0,center.z);
  group.add(blocks(parts));
  if (box.shape !== "flat") group.add(pitchedRoof(box,w,d));
  return group;
}

function lighting(scene:T.Scene) {
  const sun = new T.DirectionalLight(0xffebcc,2.1);
  sun.position.set(-27,49,21);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1536,1536);
  Object.assign(sun.shadow.camera, { left:-36,right:36,bottom:-36,top:36,near:1,far:106 });
  sun.shadow.normalBias = 0.035;
  sun.shadow.bias = -0.0004;
  scene.add(sun,new T.HemisphereLight(0xfff9ec,0xffd5a2,1.8));
  scene.add(new T.Mesh(new T.SphereGeometry(110,36,24),new T.MeshBasicMaterial({map:sky(),side:T.BackSide,fog:false})));
  scene.fog = new T.Fog(0xfff0cc,58,115);
}

export async function makeLayout(scene:T.Scene, image:string) {
  const art = await decode(image);
  const aspect = art.naturalWidth/art.naturalHeight;
  const { width,depth } = mapSize(aspect);
  const map = new T.Texture(art);
  map.needsUpdate = true;
  map.anisotropy = 4;
  map.colorSpace = T.SRGBColorSpace;
  const plan = new T.Mesh(new T.PlaneGeometry(width,depth),new T.MeshBasicMaterial({map}));
  const shade = new T.Mesh(plan.geometry,new T.ShadowMaterial({opacity:0.31,color:0x493438}));
  shade.position.y = 0.008;
  shade.receiveShadow = true;
  plan.rotation.x = shade.rotation.x = -Math.PI/2;
  const table = blocks([
    { center:[0,-0.23,0],size:[width+0.58,0.44,depth+0.58],color:"#fff1ca" },
    { center:[0,-0.53,0],size:[width+0.35,0.16,depth+0.35],color:"#9c6137" },
    { center:[0,-0.77,0],size:[220,0.3,220],color:"#99beb0" },
  ]);
  scene.add(plan,shade,table);
  lighting(scene);
  let models = new Map<Building,T.Group>();
  function edit({ buildings }:{buildings:Building[]}) {
    const next = new Map<Building,T.Group>();
    for (const box of buildings) {
      const model = models.get(box) ?? house(box,aspect);
      if (!model.parent) scene.add(model);
      next.set(box,model);
    }
    for (const [box,model] of models) {
      if (next.has(box)) continue;
      scene.remove(model);
      model.traverse(part => {
        if (part instanceof T.InstancedMesh) part.dispose();
        if (part instanceof T.Mesh) { part.geometry.dispose(); part.material.dispose(); }
      });
    }
    models = next;
  }
  return { aspect,edit };
}
