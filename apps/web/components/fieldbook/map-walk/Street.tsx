import { useEffect, useRef, useState, type PointerEvent } from "react";
import { ArrowUp, ChevronLeft, ChevronRight, Expand, ScanEye, Undo2, X } from "lucide-react";
import { type Book, type Frame, type Point } from "./route";

type Props = {
  book: Book;
  at: number;
  choose: (index: number) => void;
  enlarge: () => void;
  blocked: boolean;
  takeOtherExit?: (() => void) | undefined;
};

const center = { x: 0.5, y: 0.5 };
const clamp = (n: number) => Math.min(1, Math.max(0, n));
function move(p: Point, dx: number, dy: number) {
  return { x: clamp(p.x + dx), y: clamp(p.y + dy) };
}
function useLook() {
  const [look, set] = useState<Point | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; from: Point } | null>(null);
  function start(e: PointerEvent<HTMLElement>) {
    if (!look || !e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, from: look };
  }
  function pan(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!look || !d || d.id !== e.pointerId) return;
    const el = e.currentTarget;
    const scale = Number(getComputedStyle(el).getPropertyValue("--magnify")) - 1;
    set(
      move(
        d.from,
        (d.x - e.clientX) / (scale * el.clientWidth),
        (d.y - e.clientY) / (scale * el.clientHeight),
      ),
    );
  }
  function stop() {
    drag.current = null;
  }
  function glance(x: number, y = 0) {
    set((p) => move(p ?? center, x, y));
  }
  return { look, set, glance, start, pan, stop };
}

function command(key: string, view: ReturnType<typeof useLook>) {
  if (key === "a") view.glance(-0.3);
  else if (key === "d") view.glance(0.3);
  else if (!view.look) return false;
  else if (key === "arrowleft") view.glance(-0.3);
  else if (key === "arrowright") view.glance(0.3);
  else if (key === "arrowup") view.glance(0, -0.3);
  else if (key === "arrowdown") view.glance(0, 0.3);
  else if (key === "escape") view.set(null);
  else return false;
  return true;
}

function skip(e: KeyboardEvent) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.defaultPrevented) return true;
  return e.target instanceof Element && !!e.target.closest("input,textarea,select,[contenteditable]");
}

function Exit({
  book,
  point,
  end,
  go,
}: {
  book: Book;
  point: Point;
  end: Frame;
  go: () => void;
}) {
  const turn = book.paths?.findIndex(
    (route) => route.points[1]?.x === point.x && route.points[1]?.y === point.y,
  );
  const format = book.otherExit ? "Still view" : undefined;
  return (
    <button
      className="mw-ahead"
      aria-label={"Continue to " + end.name}
      aria-description={format}
      onClick={go}
      data-turn={turn}
    >
      <ArrowUp />
      <span>
        {end.name}
        {format && <small>{format}</small>}
      </span>
    </button>
  );
}

function StreetExits({
  book,
  at,
  choose,
  takeOtherExit,
}: Pick<Props, "book" | "at" | "choose" | "takeOtherExit">) {
  const next = book.frames[at + 1];
  if (!next && book.otherExit && at > 0) {
    return (
      <button className="mw-ahead" onClick={() => choose(at - 1)}>
        <Undo2 /> Back to {book.frames[at - 1]!.name}
      </button>
    );
  }
  if (!next) return null;
  const other = at === book.frames.length - 2 ? book.otherExit : undefined;
  return (
    <>
      {other && takeOtherExit && (
        <Exit book={book} point={other.point} end={other.frame} go={takeOtherExit} />
      )}
      <Exit book={book} point={book.points[at + 1]!} end={next} go={() => choose(at + 1)} />
    </>
  );
}

export default function Street({ book, at, choose, enlarge, blocked, takeOtherExit }: Props) {
  const frame = book.frames[at]!;
  const view = useLook();
  const { look, set, glance } = view;
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (blocked || skip(e)) return;
      const k = e.key.toLowerCase();
      if (command(k, view)) e.preventDefault();
      else if (k === "w" || k === "arrowright") choose(Math.min(book.frames.length - 1, at + 1));
      else if (k === "s" || k === "arrowleft") choose(Math.max(0, at - 1));
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <div className="mw-scene">
      <div
        className="mw-window"
        data-looking={!!look}
        onPointerDown={view.start}
        onPointerMove={view.pan}
        onLostPointerCapture={view.stop}
      >
        <picture>
          <img
            src={frame.image}
            alt={frame.name}
            draggable={false}
            style={look ? { transformOrigin: look.x * 100 + "% " + look.y * 100 + "%" } : undefined}
          />
        </picture>
      </div>
      <div className="mw-tools">
        <button aria-pressed={!!look} onClick={() => set(look ? null : center)}>
          {look ? <X /> : <ScanEye />}
          {look ? "Done looking" : "Look around"}
        </button>
        <button aria-label="Enlarge view" onClick={enlarge}>
          <Expand />
        </button>
      </div>
      {look && (
        <div className="mw-pan">
          <button aria-label="Look left" disabled={look.x === 0} onClick={() => glance(-0.4)}>
            <ChevronLeft />
          </button>
          <span>Drag to look around</span>
          <button aria-label="Look right" disabled={look.x === 1} onClick={() => glance(0.4)}>
            <ChevronRight />
          </button>
        </div>
      )}
      {!look && <StreetExits book={book} at={at} choose={choose} takeOtherExit={takeOtherExit} />}
    </div>
  );
}
