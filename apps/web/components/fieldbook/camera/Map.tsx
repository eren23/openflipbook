import { DEG, limits, pots, type CameraTrack, type Frame, type Pose } from "./track";
import type { PointerEvent } from "react";

type Props = {
  track: CameraTrack;
  path: Frame[];
  pose: Pose;
  place: (point: Partial<Pose>) => void;
  choose: (index: number) => void;
};

function FloorPlan({ citrus }: { citrus: boolean }) {
  return <>
    <circle cx="145" cy="96" r="90" fill="#f3ede0" stroke="#88a69a" strokeWidth="2"/>
    <path d="M129 47 A52 52 0 0 0 129 145 M161 47 A52 52 0 0 1 161 145" stroke="#76958b" strokeWidth="3" fill="none"/>
    <circle cx="145" cy="96" r="10.6" fill="#e1c98d" stroke="#af6f37"/>
    <circle cx="145" cy="96" r="6" fill="none" stroke="#af6f37"/>
    {citrus && pots.map(({ x,z }) => <circle key={x+","+z} cx={145+x*8.6} cy={96+z*8.6} r="6" fill="#699677" />)}
  </>;
}

export default function CameraMap({ track, path, pose, place, choose }: Props) {
  const garden = track.scene === "garden";
  const bounds = limits[track.scene];
  const sx = garden ? 8.6 : 114 / bounds.x;
  const sz = garden ? 8.6 : 76 / bounds.z;
  const x = (n: number) => 145 + n * sx;
  const z = (n: number) => 96 + n * sz;
  const points = path.map(p => x(p.pose.x)+","+z(p.pose.z)).join(" ");
  function move(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const scale = Math.min(rect.width / 290,rect.height / 192);
    place({ x: (e.clientX - rect.left - rect.width / 2) / (scale*sx), z: (e.clientY - rect.top - rect.height / 2) / (scale*sz) });
  }
  const half = Math.tan(pose.fov*DEG/2)*45;
  return <svg className="fc-map" viewBox="0 0 290 192" aria-label="Camera map"
    onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); move(e); }}
    onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e); }}>
    {garden ? <FloorPlan citrus={track.edits.citrus}/> : <rect x="31" y="20" width="228" height="152" fill="#fffdf579" stroke="#668577" strokeDasharray="4 4"/>}
    <path d="M145 4V188 M6 96H284" fill="none" stroke="#80a39a" strokeDasharray="2 5"/>
    <polyline points={points} strokeWidth="1.8" fill="none" stroke="#b24721" strokeDasharray="4 3"/>
    <g transform={`translate(${x(pose.x)} ${z(pose.z)}) rotate(${pose.yaw})`}>
      <path d={`M0 0 L${-half} -45 H${half}Z`} fill="#bc501e35" stroke="#b24721" strokeWidth="1"/>
    </g>
    {track.cameras.map((camera, i) => <g key={i} transform={`translate(${x(camera.pose.x)} ${z(camera.pose.z)})`}
      onPointerDown={e => {e.stopPropagation(); choose(i);}}>
      <title>{camera.name}</title>
      <circle r="10" stroke="#fff9ee" strokeWidth="1.5" fill={i === track.selected ? "#b24721" : "#133e36"}/>
      <text fill="white" textAnchor="middle" y="3.8" fontSize="11" fontWeight="600">{i + 1}</text>
    </g>)}
    <path transform={`translate(${x(pose.x)} ${z(pose.z)}) rotate(${pose.yaw})`}
      d="M0 -20 L-6 -10 L0 -12 L6 -10 Z" fill="#b24721" stroke="#fff9ee" pointerEvents="none"/>
    <circle cx={x(pose.x)} cy={z(pose.z)} r="11.5" fill="none" stroke="#b24721" strokeWidth="2" pointerEvents="none"/>
    <path d="M17 25L21 10L25 25L21 22Z" fill="#326157"/>
    <text x="21" y="37" fontSize="9" fill="#326157" textAnchor="middle">{garden ? "SEA" : "IN"}</text>
  </svg>;
}
