import { useState, useEffect, useRef } from "react";
import { ArrowLeft, ArrowRight, Columns2, Map as MapIcon, X } from "lucide-react";
import Street from "./Street";
import { camera, directions, focus, type Book, type Frame } from "./route";
import Board from "./Board";
import Tour, { PlayBar } from "./Tour";
import Landmarks from "./Landmarks";

function Image({ frame }: { frame: Frame }) {
  return (
    <picture>
      <img src={frame.image} alt={frame.name} draggable={false} />
    </picture>
  );
}
function Pair({ book, at, close }: { book: Book; at: number; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [first, choose] = useState(Math.max(0, at - 1));
  const other = at || 1;
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog ref={ref} onCancel={close} aria-label="Compare views">
      <header>
        <h2>Compare viewpoints</h2>
        <button aria-label="Close comparison" onClick={close}>
          <X />
        </button>
      </header>
      <div className="mw-pair">
        {[first, other].map((i) => (
          <figure key={i}>
            <Image frame={book.frames[i]!} />
            <figcaption>
              {i + 1} · {book.frames[i]!.name}
            </figcaption>
          </figure>
        ))}
      </div>
      <div className="mw-lineup">
        Compare with{" "}
        {book.frames.map((f, i) =>
          i === other ? null : (
            <button key={i} onClick={() => choose(i)} aria-pressed={i === first}>
              {i + 1} · {f.name}
            </button>
          ),
        )}
      </div>
    </dialog>
  );
}
function Single({ frame, close }: { frame: Frame; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog ref={ref} className="mw-full" aria-label="Full view" onCancel={close}>
      <button onClick={close} aria-label="Close full view">
        <X />
      </button>
      <Image frame={frame} />
    </dialog>
  );
}
function describe(book: Book, i: number) {
  if (book.otherExit && i === book.frames.length - 2) return "Choose a street";
  const step = directions(book.source, book.points.map(camera), book.landmarks)!.checkpoints[i]!;
  if (step.turn === "start") return "Starting view";
  if (step.turn === "end") return "Last position";
  if (step.turn === "continue") return "Continue ahead";
  return "Turn " + step.turn + " · " + Math.round(Math.abs(step.turn_from_previous_degrees)) + "° on map";
}
function Controls({ book, at, choose }: { book: Book; at: number; choose: (i: number) => void }) {
  const last = at === book.frames.length - 1;
  const frame = book.frames[at]!;
  return (
    <div className="mw-nav">
      <button aria-label="Previous view" disabled={!at} onClick={() => choose(at - 1)}>
        <ArrowLeft />
      </button>
      <div aria-live="polite">
        <small>
          {at + 1} / {book.frames.length} · {describe(book, at)}
        </small>
        <h2>{frame.name}</h2>
      </div>
      <button className="mw-gold" onClick={() => choose(last ? 0 : at + 1)}>
        {last ? "Restart" : "Step forward"}
        <ArrowRight />
      </button>
    </div>
  );
}
type PathProps = { book: Book; at: number; planPath: (i: number) => void };
function Paths({ book, at, planPath }: PathProps) {
  const first = book.paths?.[0]?.points[0];
  if (!book.paths || !first || first.x !== book.points[at]!.x || first.y !== book.points[at]!.y) return null;
  return (
    <section className="mw-fork">
      <small>Plan a longer route on the map</small>
      <div className="mw-lineup">
        {book.paths.map((path, i) => (
          <button key={path.title} onClick={() => planPath(i)}>
            {i === 0 && <ArrowLeft />} {path.title} {i === 1 && <ArrowRight />}
          </button>
        ))}
      </div>
    </section>
  );
}

export default function Explore({
  book,
  at,
  choose,
  planPath,
  takeOtherExit,
}: {
  book: Book;
  at: number;
  choose: (index: number) => void;
  planPath?: (index: number) => void;
  takeOtherExit?: () => void;
}) {
  const [modal, open] = useState<"compare" | "single" | "tour" | null>(null);
  const [overview, full] = useState(false);
  const { source, frames, points } = book;
  const frame = frames[at]!;
  const fit = focus(source, points);
  return (
    <>
      <main className="mw-photo">
        <PlayBar book={book} play={() => open("tour")} />
        <Street
          key={at}
          book={book}
          at={at}
          choose={choose}
          enlarge={() => open("single")}
          blocked={!!modal}
          takeOtherExit={takeOtherExit}
        />
        <Controls book={book} at={at} choose={choose} />
        {planPath && <Paths book={book} at={at} planPath={planPath} />}
      </main>
      <section className="mw-row">
        <aside className="mw-chart">
          <div className="mw-lineup">
            <span>{source.name}</span>
            <button aria-pressed={overview} onClick={() => full(!overview)}>
              <MapIcon />
              {overview ? "Zoom to route" : "Full map"}
            </button>
          </div>
          <Board
            source={source}
            cameras={points.map(camera)}
            selected={at}
            choose={overview ? () => full(false) : choose}
            zoom={overview ? 1 : fit.zoom}
            center={fit.center}
            overview={overview}
          />
        </aside>
        <article className="mw-thumbs">
          <div className="mw-lineup">
            <span>Street views</span>
            <button onClick={() => open("compare")}>
              <Columns2 />
              Compare
            </button>
          </div>
          <div>
            {frames.map((f, i) => (
              <button onClick={() => choose(i)} key={i} aria-pressed={at === i} aria-label={"Show " + f.name}>
                <Image frame={f} />
                <span>
                  {i + 1} · {f.name}
                </span>
              </button>
            ))}
          </div>
        </article>
      </section>
      <Landmarks book={book} at={at} choose={choose} />
      {modal === "compare" && <Pair book={book} at={at} close={() => open(null)} />}
      {modal === "single" && <Single frame={frame} close={() => open(null)} />}
      {modal === "tour" && (
        <Tour
          book={book}
          close={(index) => {
            open(null);
            if (index !== undefined) choose(index);
          }}
        />
      )}
    </>
  );
}
