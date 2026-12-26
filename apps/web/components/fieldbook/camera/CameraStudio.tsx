"use client";

import { ArrowLeft, Aperture, Camera, Circle, Pause, Play, Plus, Save, Square, Trash2 } from "lucide-react";
import { useCallback, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import ViewportRecorder from "../../sketch/viewport-recorder";
import CameraMap from "./Map";
import LayoutMap from "./LayoutMap";
import { heading, mapCoords, mapPoint, type Building } from "./plan";
import { Navigation } from "./Navigation";
import {
  canStand, clamp, connect, constrain, DEG, eyeLevel, initialTrack, layoutViews, limits, MAX_CAMERAS, MAX_TAKES,
  parseCameraTrack, validPositions, type CameraTrack, type Frame, type Pose, type SceneKind,
} from "./track";
import { playbackPath } from "./paths";
import { useTransport } from "./transport";
import { useViewport } from "./viewport";
import type { Detail } from "./panorama";
import "./camera.css";

type Props = {
  image: string;
  places: ReactNode;
  depth?: string | undefined;
  title: string;
  focus: { x: number; y: number };
  scene: SceneKind;
  data?: unknown;
  onChange: (data: unknown) => void;
  onClose: () => void;
  onCapture: (png: string, name: string) => void;
  onImagine?: ((frame: string) => void) | undefined;
};

function useStudio({ scene, data, onChange }: Props) {
  const [track, setTrack] = useState(() => parseCameraTrack(data, scene) ?? initialTrack(scene));
  const [preview, show] = useState<Building[] | null>(null);
  const station = track.cameras[track.selected]!;
  const [pose, move] = useState(station.pose);
  const [name, rename] = useState(station.name);
  const [take, setTake] = useState(-1);
  const raw = useMemo(() => track.takes[take]?.frames ?? connect(track.cameras), [track.takes, track.cameras, take]);
  const citrus = track.scene === "garden" && track.edits.citrus;
  const route = useMemo(() => playbackPath(raw,scene,citrus),[raw,scene,citrus]);
  const path = route ?? raw;
  const commit = useCallback((next: CameraTrack) => {
    setTrack(next);
    onChange(next);
  }, [onChange]);
  const saveTake = useCallback((frames: Frame[]) => {
    const next = { name: (track.scene==="panorama" ? "Pan " : "Walk ") + (track.takes.length + 1), frames };
    setTake(track.takes.length);
    commit({ ...track, takes: [...track.takes,next] });
  }, [track, commit]);
  const transport = useTransport(route, pose, move, saveTake);
  function nudge(change: (p: Pose) => Partial<Pose>) {
    transport.pause();
    move(p => constrain(scene, p, change(p), citrus));
  }
  function select(index: number, cameras = track.cameras) {
    transport.reset();
    const camera = cameras[index]!;
    rename(camera.name);
    move(camera.pose);
    commit({ ...track, cameras, selected:index });
    setTake(-1);
  }
  function add() {
    const cameras = [...track.cameras, { name: "Camera " + (track.cameras.length+1), pose }];
    select(cameras.length-1, cameras);
  }
  function save() {
    const next = { pose, name: name.trim() || station.name };
    select(track.selected,track.cameras.map((camera, i) => i === track.selected ? next : camera));
  }
  function remove() {
    select(Math.max(0, track.selected-1), track.cameras.filter((_,i) => i !== track.selected));
  }
  function deleteTake() {
    transport.reset();
    commit({ ...track, takes: track.takes.filter((_,i) => i !== take) });
    setTake(-1);
  }
  function switchTake(i: number) {
    transport.reset();
    setTake(i);
    move(track.takes[i]?.frames[0]?.pose ?? track.cameras[0]!.pose);
  }
  return { track, station, pose, name, rename, path, take, switchTake, deleteTake, preview, show,
    transport, commit, nudge, select, add, save, remove, blocked: !route };
}

type Studio = ReturnType<typeof useStudio>;
type LensKey = "height" | "yaw" | "tilt" | "fov";

function lensRows(scene: SceneKind): [LensKey, string, number, number, number][] {
  const b = limits[scene];
  const rows: [LensKey, string, number, number, number][] = [
    ["height", "Height", b.height[0], b.height[1], scene === "depth" ? 0.001 : 0.01],
    ["yaw", "Heading", -b.yaw, b.yaw, 0.1],
    ["tilt", "Tilt", -b.tilt, b.tilt, 0.1],
    ["fov", "Field of view", b.fov[0], b.fov[1], 1],
  ];
  return scene==="panorama" ? rows.slice(1) : rows;
}

function Lens({ studio }: { studio: Studio }) {
  const { track, pose, nudge } = studio;
  return <div className="fc-lens">
    {lensRows(track.scene).map(([key,title,min,max,step]) => <label key={key}>{title}
      <input type="range" aria-label={title} min={min} max={max} step={step} value={pose[key]}
        onChange={e => { const value = Number(e.target.value); nudge(() => ({ [key]:value })); }}/>
      <output>{key === "height" ? pose.height.toFixed(track.scene === "depth" ? 3 : 2) : Math.round(pose[key])+"°"}</output>
    </label>)}
  </div>;
}

function Citrus({ studio }: { studio: Studio }) {
  const { track, pose, commit, transport } = studio;
  if (track.scene !== "garden") return null;
  const { edits } = track;
  const clear = edits.citrus || (canStand(pose.x,pose.z,true) && validPositions(track,true));
  return <>
    <label><input type="checkbox" checked={edits.citrus} disabled={!clear || transport.kind !== "stopped"}
      onChange={() => commit({ ...track, edits:{ ...edits, citrus:!edits.citrus } })}/> Citrus trees</label>
    {!clear && <p className="fc-note">Move cameras and paths away from the pots to show the trees.</p>}
  </>;
}

function Details({ studio }: { studio: Studio }) {
  const { track, commit } = studio;
  if (track.scene === "layout" || track.scene === "panorama") return null;
  const { edits } = track;
  if (track.scene === "depth") return <p className="fc-note">This view uses relative depth. Movement is limited. Hidden areas can repeat or stretch near edges.</p>;
  return <div className="fc-details">
    <strong>Conservatory</strong>
    <div className="fc-row">
      <Citrus studio={studio}/>
      <label><input type="checkbox" checked={edits.sunset} onChange={() => commit({ ...track, edits:{ ...edits, sunset:!edits.sunset } })}/> Sunset</label>
    </div>
    <label>Orrery angle <select value={edits.angle} onChange={e => commit({ ...track, edits:{ ...edits, angle:Number(e.target.value) } })}>
      {[0,45,90,135,180,225,270,315].map(a => <option key={a} value={a}>{a}°</option>)}
    </select></label>
    <p className="fc-note">An artist’s interpretation. The plan shows relative positions.</p>
  </div>;
}

function PanoramaStrip({ studio, image }: { studio: Studio; image: string }) {
  const { pose, nudge } = studio;
  function point(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const yaw = ((e.clientX - rect.left) / rect.width) * 360 - 180;
    const tilt = 90 - ((e.clientY - rect.top) / rect.height) * 180;
    nudge(() => ({ yaw, tilt }));
  }
  return (
    <>
      <svg
        className="fc-panorama"
        aria-label="Panorama directions"
        viewBox="0 0 360 180"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          point(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e);
        }}
      >
        <image href={image} width="360" height="180" preserveAspectRatio="none" />
        <circle
          cx={pose.yaw + 180}
          cy={90 - pose.tilt}
          r={8}
          fill="#b24721"
          stroke="#fffbea"
          strokeWidth={3}
        />
      </svg>
      <p className="fc-note">
        Tap the panorama to aim. The camera turns in place. The image can stretch at the poles or show a seam.
      </p>
    </>
  );
}

function CameraGuide({ studio, image }: { studio: Studio; image: string }) {
  const { track, path, pose, nudge, select, transport } = studio;
  if (track.scene === "layout") return null;
  if (track.scene === "panorama") return <PanoramaStrip studio={studio} image={image} />;
  const recording = transport.kind === "record";
  return (
    <>
      <CameraMap
        track={track}
        path={path}
        pose={pose}
        place={(point) => nudge(() => point)}
        choose={(i) => {
          if (!recording) select(i);
        }}
      />
      <p className="fc-note">Tap the plan to place the camera. Drag the view to aim.</p>
    </>
  );
}

function RoomLinks({ studio, places }: { studio: Studio; places: ReactNode }) {
  if (studio.track.scene !== "panorama" || studio.transport.kind === "record") return null;
  return places;
}

function Panel({ studio, image, aspect, imagine, places }: { places:ReactNode; studio: Studio; image:string; aspect:number; imagine:(()=>void)|undefined }) {
  const { track, station, select, pose, path, nudge, transport, commit } = studio;
  const recording = transport.kind === "record";
  const dirty = pose !== station.pose || studio.name !== station.name;
  return <aside aria-label="Camera settings">
    <RoomLinks studio={studio} places={places}/>
    {track.scene === "layout" && <>
      <div className="fc-row fc-heading"><h2>Map layout</h2>
        {studio.preview ? <output>Preview</output> :
          <output>{track.edits.buildings.length} {track.edits.buildings.length === 1 ? "building" : "buildings"}</output>}
      </div>
      <LayoutMap preview={studio.show} buildings={track.edits.buildings} image={image} aspect={aspect} pose={pose} path={path}
        place={point=>nudge(()=>point)} change={buildings=>commit({...track,edits:{buildings}})}/>
      <p className="fc-note">The map gives approximate positions. You choose the heights. The camera can pass through buildings.</p>
    </>}
    <div className="fc-row fc-heading">
      <h2>Cameras</h2>
      <button onClick={studio.add} disabled={recording || track.cameras.length >= MAX_CAMERAS} aria-label="Add camera"><Plus/>Add camera</button>
    </div>
    <div className="fc-row">
      <select aria-label="Active camera" value={track.selected} disabled={recording} onChange={e => select(Number(e.target.value))}>
        {track.cameras.map((camera,i) => <option value={i} key={i}>{i+1} · {camera.name}</option>)}
      </select>
      <button onClick={studio.remove} aria-label="Delete camera" title="Delete camera" disabled={recording || track.cameras.length < 2}><Trash2/></button>
    </div>
    <CameraGuide studio={studio} image={image}/>
    <div className="fc-row">
      <input type="text" aria-label="Camera name" value={studio.name} maxLength={40} onChange={e => studio.rename(e.target.value)}/>
      <button className="fc-primary" onClick={studio.save} disabled={recording || !dirty}><Save/>Save view</button>
    </div>
    {imagine && <button className="fc-imagine" disabled={recording || !!studio.preview} onClick={imagine}><Aperture/>Generate from this camera</button>}
    <Lens studio={studio}/>
    <Details studio={studio}/>
  </aside>;
}

function RecordButton({ studio }: { studio: Studio }) {
  const { track, transport: t } = studio;
  const recording = t.kind === "record";
  return <button className="fc-rec" aria-label={recording ? "Stop path recording" : "Record path"} onClick={recording ? t.stop : t.record}
      title="Record camera movement for up to 45 seconds" disabled={!recording && track.takes.length >= MAX_TAKES}>
      {recording ? <><Square/> Stop path</> : <><Circle/> Record path</>}
    </button>;
}

function Timeline({ studio }: { studio: Studio }) {
  const { track, take, switchTake, deleteTake, transport: t } = studio;
  const recording = t.kind === "record", playing = t.kind === "play";
  return <footer>
    <div className="fc-row fc-tracks">
      <select value={take} onChange={e => switchTake(Number(e.target.value))} aria-label="Camera path" disabled={recording}>
        <option value={-1}>Camera path · {track.cameras.length} views</option>
        {track.takes.map((p,i) => <option key={i} value={i}>{p.name}</option>)}
      </select>
      {take >= 0 && <button aria-label="Delete path" title="Delete path" onClick={deleteTake} disabled={recording}><Trash2/></button>}
    </div>
    <div className="fc-row fc-scrub">
      <button className="fc-primary" aria-label={playing ? "Pause path" : "Play path"} disabled={recording || !t.duration}
        onClick={playing ? t.stop : t.play}>{playing ? <Pause/> : <Play/>}</button>
      <input aria-label="Path position" type="range" min="0" max={recording ? 45 : t.duration} step="0.01" value={t.time}
        disabled={recording || !t.duration} onChange={e => t.seek(Number(e.target.value))}/>
      <output>{t.time.toFixed(1)} / {recording ? 45 : t.duration.toFixed(1)}s</output>
    </div>
    <RecordButton studio={studio}/>
  </footer>;
}

function useAim(studio: Studio, focus: Props["focus"], aspect:number) {
  const drag = useRef<{ x:number; y:number; yaw:number; tilt:number } | null>(null);
  const { nudge, pose, track } = studio;
  function start(e: PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x:e.clientX, y:e.clientY, yaw:pose.yaw, tilt:pose.tilt };
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const from = drag.current;
    if (!from || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const gain = (track.scene === "depth" ? 22 : 110) / Math.max(300,e.currentTarget.clientHeight);
    const yaw = from.yaw + gain * (e.clientX-from.x);
    const tilt = from.tilt - gain * (e.clientY-from.y);
    nudge(() => ({ yaw, tilt }));
  }
  function aim() {
    if(track.scene==="panorama") return nudge(()=>({yaw:360*(focus.x-0.5),tilt:180*(0.5-focus.y),fov:48}));
    if (track.scene === "layout") {
      const target = mapPoint(mapCoords(focus.x,focus.y),aspect);
      nudge(p=>({yaw:heading(p,target),tilt:Math.atan2(-p.height,Math.hypot(target.x-p.x,target.z-p.z))/DEG}));
    } else if (track.scene === "garden") nudge(p => ({
      yaw: Math.atan2(-p.x,p.z)/DEG,
      tilt: Math.atan2(2.07-p.height, Math.hypot(p.x,p.z))/DEG,
    }));
    else nudge(() => ({ yaw: (clamp(focus.x,0,1)-0.5)*20, tilt: (0.5-clamp(focus.y,0,1))*18, fov:36 }));
  }
  return { start, move, aim };
}

const titles = { panorama:"360° panorama", garden:"3D conservatory (sample room)", depth:"Depth mesh", layout:"Illustrative layout" };

function ViewTag({studio,aspect}:{studio:Studio;aspect:number}) {
  if (studio.track.scene !== "layout") return <div className="fc-tag"><i/>{studio.station.name}</div>;
  return <div className="fc-row fc-levels">
    <button onClick={()=>studio.nudge(()=>layoutViews()[0]!.pose)}>Aerial</button>
    <button onClick={()=>studio.nudge(p=>eyeLevel(p,aspect))}>Eye level</button>
  </div>;
}

function DetailSwitch({ detail }: { detail: Detail | undefined }) {
  if (!detail) return null;
  if (detail.kind === "ready") return (
    <button className="fc-clarity" aria-label="Enhance panorama" aria-pressed={detail.enabled}
      title="Compare local super-resolution with the original panorama" onClick={detail.toggle}>
      {detail.enabled ? "AI 3×" : "Original"} · {detail.width}px
    </button>
  );
  return <span className="fc-clarity" role="status">
    {detail.kind === "working" ? "Enhancing locally…" : "Original · " + detail.width + "px"}
  </span>;
}

function Snapshot({ studio, save }: { studio: Studio; save: () => void }) {
  const preview = !!studio.preview;
  const title = preview ? "Add the buildings or cancel the preview first." : "Save this view as a page";
  return <button className="fc-primary" disabled={studio.transport.kind === "record" || preview} title={title} onClick={save}><Camera/>Snapshot</button>;
}

export default function CameraStudio(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const studio = useStudio(props);
  const { track, pose, nudge } = studio;
  const edits = useMemo(() => studio.preview ? { buildings:studio.preview } : track.edits, [studio.preview,track.edits]);
  const {status,aspect,detail} = useViewport(canvas,props,pose,edits);
  const aim = useAim(studio, props.focus, aspect);
  const ready = status === "ready";
  const [failure, setFailure] = useState(false);
  function capture(imagine=false) {
    if (!canvas.current) return;
    try {
      const png=canvas.current.toDataURL("image/png");
      if(imagine) props.onImagine?.(png);
      else props.onCapture(png, studio.name.trim() || studio.station.name);
    } catch { setFailure(true); }
  }
  function leave() {
    studio.transport.stop(); // This saves a path that is still recording.
    props.onClose();
  }
  return <section className="fb-camera" data-preview={!!studio.preview} data-ready={ready} aria-label="Camera studio">
    <header>
      <button onClick={leave} aria-label="Back to page" title="Back to page"><ArrowLeft/><span>Back to page</span></button>
      <div className="fc-title"><Aperture/><div><small>{titles[track.scene]}</small><h1>{props.title}</h1></div></div>
      {ready && <div className="fc-row fc-actions">
        <ViewportRecorder canvas={() => canvas.current} viewKey={props.scene} boundary={props.image}/>
        <Snapshot studio={studio} save={()=>capture()}/>
      </div>}
    </header>
    <div className="fc-viewport">
      <canvas aria-label="Camera view" ref={canvas} onPointerDown={aim.start} onPointerMove={aim.move}/>
      {ready ? <>
        <ViewTag studio={studio} aspect={aspect}/>
        <DetailSwitch detail={detail}/>
        <div className="fc-hint">{track.scene==="panorama" ? "Drag to look around" : "Drag to aim · WASD to move"}</div>
        <Navigation scene={props.scene} nudge={nudge} aim={aim.aim} home={() => nudge(() => initialTrack(props.scene).cameras[0]!.pose)}/>
        {studio.blocked && <p role="alert">The path is blocked. Move a camera or record a new path.</p>}
        {failure && <p role="alert">Could not save this view. Try another camera.</p>}
      </> : <div className="fc-fallback" role="status">{status === "loading" ? "Preparing the view…" :
        "The camera view could not open. Check the image and use a browser with WebGL 2."}</div>}
    </div>
    {ready && <><Panel studio={studio} places={props.places} image={props.image} aspect={aspect} imagine={props.onImagine ? ()=>capture(true) : undefined}/><Timeline studio={studio}/></>}
  </section>;
}
