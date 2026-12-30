"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Pause, Play, Volume2, VolumeX } from "lucide-react";

const BUTTON = "pointer-events-auto flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white opacity-60 hover:opacity-100 focus-visible:opacity-100";
const press = (act: () => void) => (e: MouseEvent) => {
  e.stopPropagation(); // The button lies on the drawing, and a tap on the drawing opens a page.
  act();
};

/** The drawing of a page moves: a loop that starts and ends with the picture below it. It plays by itself and
 *  without a sound. A tap goes through it to the drawing. Give it the key of its page.
 *  Its two buttons stand below the drawing, because on it they hide a word. `inside`: nothing is below. */
export function MovingPicture({ nodeId, inside = false }: { nodeId: string; inside?: boolean }) {
  const clip = useRef<HTMLVideoElement>(null);
  const [moves, setMoves] = useState(false);
  const [sound, setSound] = useState(false);
  const start = () => void clip.current?.play().catch(() => {});
  useEffect(() => {
    if (clip.current) clip.current.muted = !sound;
  }, [sound]);
  useEffect(() => {
    // People who switched off motion start it themselves.
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) start();
  }, []);
  return (
    <div className="pointer-events-none absolute inset-0">
      <video
        ref={clip}
        src={`/api/nodes/${encodeURIComponent(nodeId)}/loop`}
        loop
        playsInline
        aria-hidden
        onPlay={() => setMoves(true)}
        onPause={() => setMoves(false)}
        className="h-full w-full object-contain"
      />
      <div className={`absolute flex gap-1 ${inside ? "bottom-2 end-2" : "end-0 top-full pt-1"}`}>
        <button type="button" aria-label={moves ? "Pause" : "Play"} onClick={press(moves ? () => clip.current?.pause() : start)} className={BUTTON}>
          {moves ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
        </button>
        <button type="button" aria-label="Sound" aria-pressed={sound} onClick={press(() => setSound((on) => !on))} className={BUTTON}>
          {sound ? <Volume2 size={16} aria-hidden /> : <VolumeX size={16} aria-hidden />}
        </button>
      </div>
    </div>
  );
}
