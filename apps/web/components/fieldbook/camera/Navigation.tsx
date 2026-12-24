import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, LocateFixed, RotateCcw } from "lucide-react";
import { useEffect, useRef, type PointerEvent } from "react";
import { step, type Pose, type SceneKind } from "./track";

type Props = {
  scene: SceneKind;
  nudge: (change: (p: Pose) => Partial<Pose>) => void;
  home: () => void;
  aim: () => void;
};

const arrows = [
  ["w", "Move forward", ArrowUp, 0, 1],
  ["a", "Move left", ArrowLeft, -1, 0],
  ["s", "Move backward", ArrowDown, 0, -1],
  ["d", "Move right", ArrowRight, 1, 0],
] as const;
type Arrow = (typeof arrows)[number];

export function Navigation({ scene, nudge, home, aim }: Props) {
  const active = useRef(new Set<Arrow>());
  const distance = { panorama: 90, garden: 1.8, depth: 0.075, layout: 5 }[scene];
  function walk(arrow: Arrow, dt: number) {
    nudge((pose) =>
      scene === "panorama"
        ? { yaw: pose.yaw + arrow[3] * dt * distance, tilt: pose.tilt + arrow[4] * dt * distance }
        : step(pose, arrow[3] * dt * distance, arrow[4] * dt * distance),
    );
  }
  const latest = useRef(walk);
  useEffect(() => { latest.current = walk; });
  useEffect(() => {
    const keys = active.current;
    function press(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.matches?.("input,textarea,select,[contenteditable=true]")) return;
      const arrow = arrows.find(([key]) => key === e.key.toLowerCase());
      if (!arrow || e.repeat) return;
      keys.add(arrow);
      latest.current(arrow,0.08);
    }
    function release(e: KeyboardEvent) {
      const arrow = arrows.find(([key]) => key === e.key.toLowerCase());
      if (arrow) keys.delete(arrow);
    }
    function clear() { keys.clear(); }
    let previous = performance.now(), frame = 0;
    function tick(now: number) {
      keys.forEach(arrow => latest.current(arrow,Math.min(0.06,(now-previous)/1000)));
      previous = now;
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    window.addEventListener("keydown", press);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", clear);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", press);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", clear);
    };
  }, []);
  function start(e: PointerEvent<HTMLButtonElement>, arrow: Arrow) {
    e.currentTarget.setPointerCapture(e.pointerId);
    active.current.add(arrow);
    walk(arrow,0.08);
  }
  return <div className="fc-nav">
    <div className="fc-keys" role="group" aria-label="Move the camera">
      {arrows.map(arrow => {
        const [key, move, Icon] = arrow;
        const name = scene==="panorama" ? ({w:"Look up",a:"Turn left",s:"Look down",d:"Turn right"})[key] : move;
        return <button key={key} title={name+" ("+key.toUpperCase()+")"} aria-label={name}
          onPointerDown={e => start(e,arrow)}
          onLostPointerCapture={() => active.current.delete(arrow)}
          onClick={e => { if (!e.detail) walk(arrow,0.1); }}><Icon/></button>;
      })}
    </div>
    <div className="fc-row">
      <button onClick={aim} aria-label={scene === "garden" ? "Aim at orrery" : "Aim at focus"} title={scene === "garden" ? "Aim at orrery" : "Aim at focus"}><LocateFixed/></button>
      <button onClick={home} aria-label="Reset view" title="Reset view"><RotateCcw/></button>
    </div>
  </div>;
}
