import type { LessonSpot } from "@openflipbook/config";

import { namedSpots } from "@/lib/lesson-words";

const WIDE = 1600, HIGH = 900;
const within = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** The names of the things on a painting. The painter writes no words: the app puts them on quiet places, with a
 *  thin line to each thing. In a small window each thing has a number instead (globals.css), and the same number
 *  stands with its word below the picture. Lay it over the picture, exactly. */
export function PictureWords({ spots }: { spots: LessonSpot[] | undefined }) {
  const named = namedSpots(spots);
  if (!named.length) return null;
  return (
    <div aria-hidden className="picture-words">
      <svg viewBox={`0 0 ${WIDE} ${HIGH}`} preserveAspectRatio="none">
        {named.map(({ label, word: [left, top, right, bottom], point: [x, y], light }) => {
          const line = { x1: WIDE * within(x, left, right), y1: HIGH * within(y, top, bottom), x2: WIDE * x, y2: HIGH * y };
          return (
            <g key={label} data-light={light}>
              <line {...line} className="halo" />
              <line {...line} />
              <circle cx={line.x2} cy={line.y2} r={6} />
            </g>
          );
        })}
      </svg>
      {named.map(({ label, word: [left, top, right, bottom], light }) => (
        <b key={label} data-light={light} style={{ left: `${100 * left}%`, top: `${100 * top}%`, width: `${100 * (right - left)}%`, height: `${100 * (bottom - top)}%` }}>
          {label}
        </b>
      ))}
      {named.map(({ label, point: [x, y] }, i) => (
        <i key={label} className="picture-number" data-n={i + 1} style={{ left: `${100 * x}%`, top: `${100 * y}%` }} />
      ))}
    </div>
  );
}

/** What the numbers mean, below a picture that has no list of its words. Only a small window shows it. */
export function WordKey({ spots }: { spots: LessonSpot[] | undefined }) {
  const named = namedSpots(spots);
  if (!named.length) return null;
  return (
    <ol className="word-key">
      {named.map(({ label }, i) => <li key={label}><i className="picture-number" data-n={i + 1} />{label}</li>)}
    </ol>
  );
}
