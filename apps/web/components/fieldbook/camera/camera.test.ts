import { describe, expect, it } from "vitest";
import { CylinderGeometry, InstancedMesh, Matrix4, PerspectiveCamera, Scene, Vector3 } from "three";
import { canStand, connect, constrain, initialTrack, parseCameraTrack, sample, step } from "./track";
import { glasshouse } from "./garden";
import { playbackPath } from "./paths";
import { reliefGeometry, reliefPoint } from "./relief";

describe("Camera track", () => {
  const track = initialTrack("garden");
  const pose = track.cameras[0]!.pose;
  const frames = connect(track.cameras);
  const saved = { ...track, takes: [{ name: "Walk", frames }] };

  it("turns in a panorama without moving the observer", () => {
    const pano = initialTrack("panorama");
    const start = pano.cameras[0]!.pose;
    expect(parseCameraTrack(JSON.parse(JSON.stringify(pano)), "panorama")).toEqual(pano);
    expect(constrain("panorama", start, { x: 2, z: 5, height: 15, yaw: 280, tilt: 98 }, false)).toMatchObject({
      x: 0,
      z: 0,
      height: 0,
      yaw: -80,
      tilt: 75,
    });
    const invalid = { ...pano, cameras: [{ name: "Offset", pose: { ...start, x: 0.1 } }] };
    expect(parseCameraTrack(invalid, "panorama")).toBeNull();
  });
  it("round trips named views, recorded paths and edits", () => {
    const data: unknown = JSON.parse(JSON.stringify(saved));
    expect(parseCameraTrack(data,"garden")).toEqual(saved);
    expect(parseCameraTrack(initialTrack("depth"),"depth")).not.toBeNull();
    expect(parseCameraTrack(data,"depth")).toBeNull();
  });

  it.each([
    null,
    { ...track, version: 2 },
    { ...track, cameras: [] },
    { ...track, selected: 0.1 },
    { ...track, selected: 3 },
    { ...track, cameras: [{name:" ",pose}] },
    { ...track, cameras: [{name:"A",pose:{...pose,x:NaN}}] },
    { ...track, edits: { ...track.edits, citrus: "true" } },
    { ...track, cameras: Array(25).fill(track.cameras[0]) },
    { ...track, takes: [{name: "A", frames: frames.slice(1)}] },
    { ...track, takes: [{name: "A", frames: [...frames,frames[2]]}] },
    { ...track, takes: [{name: "A", frames: [...frames,{pose,at:47}]}] },
    { ...track, extra: "unused" },
  ])("rejects malformed or out-of-range data %#", value => {
    expect(parseCameraTrack(value, "garden")).toBeNull();
  });

  it("honors timestamps, endpoints and the short turn across 180 degrees", () => {
    const a = { ...pose, yaw:170, fov:40 };
    const b = { ...pose, yaw:-170, fov:60 };
    const timed = [{ pose:a,at:0 },{pose:b,at:2}];
    expect(sample(timed,-1)).toEqual(a);
    expect(sample(timed,0.5)).toMatchObject({yaw:175,fov:45});
    expect(sample(timed,3)).toEqual(b);
    expect(sample(frames,3).height).toBeCloseTo(track.cameras[1]!.pose.height);
  });

  it("walks in the lens direction and blocks the rim, glass, trees and plinth", () => {
    expect(step({...pose,x:0,z:0,yaw:90},0,1).x).toBeCloseTo(1);
    expect(canStand(0,0,false)).toBe(false);
    expect(canStand(0,6,true)).toBe(true);
    expect(canStand(6,0,true)).toBe(false);
    expect(canStand(4.9,0,true)).toBe(false);
    expect(canStand(4.9,0,false)).toBe(true);
    expect(constrain("garden",pose,{x:11,z:11},true)).toEqual(pose);
  });

  it("bounds relative displacement and lens angles", () => {
    const home = initialTrack("depth").cameras[0]!.pose;
    const p = constrain("depth",home,{x:2,z:-1,height:0.1,yaw:90,tilt:-44,fov:87},true);
    expect(p).toEqual({ x:0.075,z:-0.12,height:0.07,yaw:10,tilt:-9,fov:50 });
  });
});

describe("Depth mesh", () => {
  it("projects samples at different depths back to their original pixels", () => {
    for (const aspect of [0.55,1,1.8]) {
      const camera = new PerspectiveCamera(50,aspect,0.02,10);
      camera.updateMatrixWorld();
      for (const light of [0,0.5,1]) {
        const coords = reliefPoint(0.31,0.87,light,aspect);
        const point = new Vector3().fromArray(coords).project(camera);
        expect(point.x).toBeCloseTo(-0.38,6);
        expect(point.y).toBeCloseTo(-0.74,6);
      }
    }
    expect(reliefPoint(0,0,1,1)[2]).toBeGreaterThan(reliefPoint(0,0,0,1)[2]!);
  });

  it("does not join a foreground edge to a distant face", () => {
    const pixels = new Uint8ClampedArray(16);
    const plain = reliefGeometry(2,2,pixels,1);
    expect(plain.index?.count).toBe(6);
    pixels[0] = 255;
    const split = reliefGeometry(2,2,pixels,1);
    expect(split.index?.count).toBe(3);
    expect(split.index?.array).not.toContain(0);
    split.dispose();
    plain.dispose();
  });
});

describe("Conservatory routes", () => {
  const track = initialTrack("garden");
  const pose = track.cameras[0]!.pose;

  it("builds glass and sills on both sides of the house", () => {
    const group = glasshouse(new Scene());
    const sections = group.children.filter(child => child instanceof InstancedMesh
      && child.geometry instanceof CylinderGeometry && child.geometry.parameters.openEnded);
    expect(sections).toHaveLength(2);
    for (const mesh of sections) {
      if (!(mesh instanceof InstancedMesh)) throw new Error("Missing glasshouse section.");
      const sides: number[] = [];
      for (let i = 0; i < mesh.count; i++) {
        const transform = new Matrix4();
        mesh.getMatrixAt(i,transform);
        const mid = new Vector3(6,0,0).applyMatrix4(transform);
        sides.push(Math.sign(mid.x));
      }
      expect(sides.sort()).toEqual(mesh.count === 2 ? [-1,1] : [-1,-1,-1,1,1,1]);
    }
  });

  it.each([
    [0,3,0,-3],
    [3,0,8,0],
    [3.65,2,3.65,4.1],
    [0,8,0,-8],
    [0,3,0,8],
  ])("keeps all seek and playback positions clear between (%i,%i) and (%i,%i)", (x,z,bx,bz) => {
    const frames = [{at:0,pose:{...pose,x,z}},{at:3,pose:{...pose,x:bx,z:bz}}];
    const restored = parseCameraTrack({...track,takes:[{name:"Walk",frames}]},"garden")!;
    const path = playbackPath(restored.takes[0]!.frames,"garden",true)!;
    expect(path).not.toBeNull();
    expect(path[0]).toEqual(frames[0]);
    expect(path.at(-1)).toEqual(frames[1]);
    for (let i = 0; i <= 300; i++) {
      const p = sample(path,i/100);
      expect(canStand(p.x,p.z,true)).toBe(true);
    }
  });

  it("preserves the default path and the depth mesh path", () => {
    const path = connect(track.cameras);
    expect(playbackPath(path,"garden",true)).toEqual(path);
    const depth = connect(initialTrack("depth").cameras);
    expect(playbackPath(depth,"depth",true)).toEqual(depth);
  });

  it("rejects stranded camera positions in saved views and recorded paths", () => {
    const trapped = {...pose,x:4.9,z:0};
    const frames = [{at:0,pose:trapped},{at:1,pose}];
    const data = {...track,takes:[{name:"Walk",frames}]};
    expect(parseCameraTrack(data,"garden")).toBeNull();
    expect(parseCameraTrack({...track,cameras:[{name:"Tree",pose:trapped}]},"garden")).toBeNull();
    expect(playbackPath(frames,"garden",true)).toBeNull();
    expect(parseCameraTrack({...data,edits:{...track.edits,citrus:false}},"garden")).not.toBeNull();
  });
});
