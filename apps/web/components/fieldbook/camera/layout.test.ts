import { describe,expect,it } from "vitest";
import { InstancedMesh } from "three";
import { house } from "./layout";
import { heading, mapCoords, mapPoint, outline, resizeBuilding, shift } from "./plan";
import { connect, constrain, initialTrack, parseCameraTrack } from "./track";
import { playbackPath } from "./paths";

describe("Illustrative layout",()=>{
  const track = initialTrack("layout");
  const a = mapCoords(0.1,0.2), b = mapCoords(0.4,0.6);
  const box = outline(b,a)!;
  const data = (buildings:unknown)=>({...track,edits:{buildings}});
  it("starts empty and restores only validated layouts",()=>{
    expect(track.edits).toEqual({buildings:[]});
    const saved = data([box]);
    expect(parseCameraTrack(JSON.parse(JSON.stringify(saved)),"layout")).toEqual(saved);
    expect(parseCameraTrack(saved,"depth")).toBeNull();
    expect(parseCameraTrack({...initialTrack("garden"),scene:"layout"},"layout")).toBeNull();
  });
  it.each([
    null, {}, [null], Array(81).fill(box), [ {...box, x:-1} ], [{...box, y:601}],
    [{...box,h:1}], [{...box,w:0.1}], [{...box,height:Infinity}], [{...box,height:NaN}],
    [{...box,wall:"yellow"}], [{...box,roof:"#012"}], [{...box,shape:"cube"}], [{...box,extra:true}],
  ])("rejects malformed or oversized buildings %#",buildings=>{
    expect(parseCameraTrack(data(buildings),"layout")).toBeNull();
  });
  it("draws in both directions and keeps the footprint on the plan",()=>{
    expect(box).toEqual(outline(a,b));
    expect(outline(a,a)).toBeNull();
    expect(shift(box,a,mapCoords(2,2))).toMatchObject({x:700,y:600,w:300,h:400});
    expect(mapPoint(mapCoords(1,0),2)).toEqual({x:24,z:-12});
    expect(mapPoint(mapCoords(1,0),0.5)).toEqual({x:12,z:-24});
    expect(heading(mapPoint(a,2),mapPoint(b,2))).toBeCloseTo(123.69,2);
  });
  it("resizes from the far corner and preserves the building style",()=>{
    const original = {...box,height:8,roof:"#112233"};
    expect(resizeBuilding(original,130,-120)).toEqual({...original,w:430,h:280});
    expect(resizeBuilding(original,1000,1000)).toEqual({...original,w:900,h:800});
    expect(resizeBuilding(original,-500,-500)).toEqual({...original,w:10,h:10});
  });
  it("builds each roof over the corresponding plan position",()=>{
    for (const shape of ["flat","gable","hip"] as const) {
      const group = house({...box,shape},2);
      expect(group.position.x).toBeCloseTo(-12);
      expect(group.position.z).toBeCloseTo(-2.4);
      expect(group.children[0]).toBeInstanceOf(InstancedMesh);
      expect(group.children).toHaveLength(shape==="flat"?1:2);
    }
  });
  it("supports free flight, full turns and recorded paths",()=>{
    const frames = connect(track.cameras);
    expect(playbackPath(frames,"layout",true)).toBe(frames);
    expect(constrain("layout",frames[0]!.pose,{yaw:190,height:120},true)).toMatchObject({yaw:-170,height:60});
    expect(parseCameraTrack({...track,takes:[{name:"Flight",frames}]},"layout")).not.toBeNull();
  });
});
