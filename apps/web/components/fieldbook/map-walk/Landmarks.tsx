import { useState } from "react";
import type { Book } from "./route";

export default function Landmarks({
  book,
  at,
  choose,
}: {
  book: Book;
  at: number;
  choose: (i: number) => void;
}) {
  const [index, select] = useState(0);
  const target = book.landmarks[index];
  if (!target) return null;
  const { left, top, width, height } = target.source_rectangle;
  const frames = book.frames;
  return (
    <details className="mw-record">
      <summary>Track a landmark across views</summary>
      <div className="mw-lineup">
        {book.landmarks.map((ref, i) => (
          <button key={ref.id} aria-pressed={i === index} onClick={() => select(i)}>
            {ref.label}
          </button>
        ))}
      </div>
      <div className="mw-record-row">
        <figure>
          <svg
            viewBox={[left, top, width, height].join(" ")}
            role="img"
            aria-label={"Map detail of " + target.label}
          >
            <image href={book.source.image} width={book.source.width} height={book.source.height} />
          </svg>
          <figcaption>{target.label} · original map</figcaption>
        </figure>
        <article>
          <small>
            {at + 1} / {frames.length} · {frames[at]!.name}
          </small>
          <p>{frames[at]!.observations?.[target.id] || "Check this landmark against the original map."}</p>
          <div className="mw-lineup">
            {frames.map((frame, i) => (
              <button key={i} onClick={() => choose(i)} aria-pressed={i === at}>
                {i + 1} · {frame.name}
              </button>
            ))}
          </div>
        </article>
      </div>
    </details>
  );
}
