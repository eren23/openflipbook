import { useState, useRef, useEffect } from "react";
import { Pause, Play, RotateCcw, X } from "lucide-react";
import { camera, focus, type Book } from "./route";
import { introSeconds, timeline, viewSeconds } from "./timeline";
import Board from "./Board";

export function PlayBar({ book, play }: { book: Book; play: () => void }) {
  return (
    <div className="mw-playbar">
      <button className="mw-gold" onClick={play}>
        <Play />
        Play storyboard
      </button>
      <span>
        {book.frames.length} stills ·{" "}
        {timeline(book, 0).duration.toFixed(1)} s
      </span>
      <span className="mw-keys">W / S to walk · A / D to look</span>
    </div>
  );
}

function useMovie(book: Book) {
  const [time, tick] = useState(0);
  const [playing, play] = useState(true);
  const state = timeline(book, time);
  const { duration } = state;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now(),
      frame = 0;
    function next(now: number) {
      const elapsed = Math.max(0, Math.min(now - last, 100)) / 1000;
      last = now;
      tick((t) => Math.min(t + elapsed, duration));
      frame = requestAnimationFrame(next);
    }
    frame = requestAnimationFrame(next);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration]);
  useEffect(() => {
    if (time >= duration) play(false);
  }, [time, duration]);
  function seek(t: number) {
    play(false);
    tick(t);
  }
  function toggle() {
    if (time >= duration) seek(0);
    play(!playing);
  }
  return { time, playing, seek, toggle, ...state };
}
type Player = ReturnType<typeof useMovie>;
function Stage({ book, movie }: { book: Book; movie: Player }) {
  const { intro, index, zoom } = movie;
  const { source, points, frames } = book;
  const fit = focus(source, points);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return (
    <div className="mw-screen">
      {intro && (
        <Board
          source={source}
          cameras={points.map(camera)}
          selected={0}
          choose={() => movie.seek(introSeconds)}
          overview={!reduced && zoom < 0.92}
          zoom={reduced ? fit.zoom : Math.pow(fit.zoom, zoom)}
          center={fit.center}
        />
      )}
      {!intro && (
        <picture>
          <img src={frames[index]!.image} alt={frames[index]!.name} />
        </picture>
      )}
    </div>
  );
}

function Transport({ movie }: { movie: Player }) {
  const { time, duration, toggle, playing, seek } = movie;
  const done = time >= duration;
  return (
    <div className="mw-transport">
      <button
        className="mw-gold"
        onClick={toggle}
        aria-label={done ? "Replay" : playing ? "Pause" : "Resume"}
      >
        {done ? <RotateCcw /> : playing ? <Pause /> : <Play />}
      </button>
      <input
        aria-label="Seek through walk"
        min={0}
        max={duration}
        value={time}
        type="range"
        step="any"
        onChange={(e) => seek(e.target.valueAsNumber)}
      />
      <span>
        {time.toFixed(1)} / {duration.toFixed(1)} s
      </span>
    </div>
  );
}
export default function Tour({ book, close }: { book: Book; close: (index?: number) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const movie = useMovie(book);
  const { index, intro, seek } = movie;
  const { source, points, frames } = book;
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const at = (i: number) => seek(introSeconds + i * viewSeconds);
  return (
    <dialog ref={dialog} className="mw-tour" onCancel={() => close()} aria-label="Guided walk">
      <header>
        <div>
          <small>
            {book.title} · Storyboard
          </small>
          <h2>{intro ? source.name : frames[index]!.name}</h2>
        </div>
        <button onClick={() => close()} aria-label="Close player">
          <X />
        </button>
      </header>
      <Stage book={book} movie={movie} />
      <Transport movie={movie} />
      <div className="mw-chapters">
        <Board
          source={source}
          cameras={points.map(camera)}
          selected={index}
          choose={at}
          {...focus(source, points)}
        />
        <div>
          <small>
            {intro
              ? "Original map"
              : "View " + (index + 1) + " of " + points.length}
          </small>
          <div className="mw-lineup">
            {intro ? (
              <button onClick={() => at(0)}>Skip map</button>
            ) : (
              <button onClick={() => seek(0)}>Back to map</button>
            )}
            <button onClick={() => close(index)}>Explore here</button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
