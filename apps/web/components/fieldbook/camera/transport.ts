import { useCallback, useEffect, useRef, useState } from "react";
import { clamp, MAX_TIME, sample, type Frame, type Pose } from "./track";

type Session =
  | { kind: "stopped" }
  | { kind: "play"; start: number }
  | { kind: "record"; start: number; frames: Frame[] };

export function useTransport(path: Frame[] | null, pose: Pose, move: (p: Pose) => void, save: (frames: Frame[]) => void) {
  const [session, setSession] = useState<Session>({kind: "stopped"});
  const [time, setTime] = useState(0);
  const current = useRef(pose);
  const duration = path?.at(-1)?.at ?? 0;
  useEffect(() => { current.current = pose; }, [pose]);
  const stop = useCallback(() => {
    if (session.kind === "record") {
      const frames = session.frames;
      const at = clamp((performance.now() - session.start) / 1000, 0.01, MAX_TIME);
      if (at > frames.at(-1)!.at) frames.push({ at, pose: current.current });
      save(frames);
      setTime(0);
    }
    setSession({kind: "stopped"});
  }, [session, save]);
  useEffect(() => {
    if (session.kind === "stopped") return;
    let frame = 0;
    function tick(now: number) {
      if (session.kind === "stopped") return;
      const at = Math.max(0, (now - session.start) / 1000);
      if (session.kind === "record") {
        if (at >= MAX_TIME) return stop();
        if (at - session.frames.at(-1)!.at >= 1 / 15) session.frames.push({ at, pose: current.current });
      } else {
        if (!path) return stop();
        move(sample(path, at));
        if (at >= duration) {
          setTime(duration);
          return stop();
        }
      }
      setTime(at);
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [session, path, duration, stop, move]);
  function pause() {
    if (session.kind === "play") setSession({kind:"stopped"});
  }
  function seek(t: number) {
    if (!path) return;
    pause();
    setTime(t);
    move(sample(path,t));
  }
  function play() {
    if (!path) return;
    const at = time >= duration ? 0 : time;
    setSession({kind: "play", start: performance.now() - at * 1000});
  }
  function record() {
    setSession({kind:"record", start:performance.now(), frames:[{at:0,pose}]});
    setTime(0);
  }
  function reset() { pause(); setTime(0); }
  return { kind: session.kind, duration, time, play, pause, seek, stop, record, reset };
}
