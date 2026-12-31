import { useRef, type CSSProperties, type ReactNode, type TouchEvent } from "react";
import type { Lesson, SpotBox } from "@openflipbook/config";

import type { NearThing } from "@/app/play/_hooks/usePlayGenerate";
import { namedSpots } from "@/lib/lesson-words";

import { WaitingTime } from "./WaitingTime";

interface Props {
  title: string | null;
  /** The words of the page. Null: the page is a place, or its words are not written yet. */
  lesson: Lesson | null;
  number: number;
  /** The next page is made: no word can be tapped. */
  busy?: boolean;
  /** How to go on. Only the first page says it. */
  hint?: string;
  /** The page of this word is there: it opens at once. */
  isReady?: (word: string) => boolean;
  /** The page of this word is painted now, before a tap. */
  isPainting?: (word: string) => boolean;
  onWord: (word: string) => void;
  /** A finger turns the page: to the right goes back, to the left goes on. */
  onBack?: (() => void) | undefined;
  onForward?: (() => void) | undefined;
  /** Show the sheet also while its words are missing. */
  empty?: boolean;
  /** The picture. */
  children: ReactNode;
}

/** How far a finger goes, in pixels, until it turns the page. */
const SWIPE = 60;

function useSwipe({ onBack, onForward }: Pick<Props, "onBack" | "onForward">) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart(e: TouchEvent) {
      const finger = e.touches.length === 1 ? e.touches[0] : undefined;
      start.current = finger ? { x: finger.clientX, y: finger.clientY } : null;
    },
    onTouchEnd(e: TouchEvent) {
      const from = start.current, finger = e.changedTouches[0];
      start.current = null;
      if (!from || !finger) return;
      const across = finger.clientX - from.x, along = finger.clientY - from.y;
      if (Math.abs(across) < Math.max(SWIPE, 2 * Math.abs(along))) return;
      (across > 0 ? onBack : onForward)?.();
    },
  };
}

/** What a word shows about its page. */
function signOf(ready = false, painting = false) {
  if (ready) return { "data-ready": true, title: "This page is ready" };
  return painting ? { "data-painting": true, title: "This page is being painted" } : {};
}

/** What stands under the picture: the text, the words that open the next page, and the page number.
 *  The two buttons of a clip lie at the end of this place. Where there is no room beside the text, it starts below them. */
function Words({ lesson, number, busy, hint, isReady, isPainting, onWord }: Pick<Props, "lesson" | "number" | "busy" | "hint" | "isReady" | "isPainting"> & { onWord: (word: string, byKey: boolean) => void }) {
  const named = namedSpots(lesson?.spots).map(({ label }) => label);
  return (
    <div className={`mx-auto mt-5 max-w-2xl ${lesson?.loop ? "@max-[52.5rem]:mt-12" : ""}`} aria-live="polite">
      <p className="min-h-24 text-pretty text-lg leading-relaxed">{lesson?.text}</p>
      <ul aria-label="Open one of these" className="mt-3 flex min-h-11 flex-wrap justify-center gap-x-5 gap-y-1">
        {lesson?.labels.map((word) => (
          <li key={word}>
            <button
              type="button"
              disabled={busy}
              onClick={(e) => onWord(word, e.detail === 0)}
              {...signOf(isReady?.(word), isPainting?.(word))}
              className="book-word cursor-pointer disabled:cursor-default disabled:opacity-50 data-painting:animate-pulse motion-reduce:animate-none"
            >
              {named.includes(word) && <i aria-hidden className="picture-number" data-n={named.indexOf(word) + 1} />}
              {word}
            </button>
          </li>
        ))}
      </ul>
      {hint && lesson && number === 1 && <p className="mt-3 text-center text-sm opacity-70">{hint}</p>}
      <p className="mt-4 text-center text-sm tabular-nums opacity-60">{number}</p>
    </div>
  );
}

/** A page of the book: title, picture, a short text, the words that open the next page, and the page number.
 *  A place has none of these and shows only its picture. */
export function BookPage({ title, onBack, onForward, onWord, empty = false, children, ...words }: Props) {
  const swipe = useSwipe({ onBack, onForward }), heading = useRef<HTMLHeadingElement>(null);
  /** The pressed word is gone with its page. A reader with a keyboard goes on from the top of the new page. */
  const open = (word: string, byKey: boolean) => {
    if (byKey) heading.current?.focus();
    onWord(word);
  };
  const sheet = words.lesson !== null || empty;
  return (
    <article {...(sheet ? swipe : {})} className={sheet ? "book-sheet px-4 pb-4 pt-6 sm:px-8 sm:pt-8" : "contents"}>
      {sheet && (
        <h1 ref={heading} tabIndex={-1} className="mb-4 min-h-9 text-balance text-center text-2xl font-semibold leading-tight sm:mb-6 sm:min-h-11 sm:text-4xl">
          {title}
        </h1>
      )}
      {children}
      {sheet && <div className="@container"><Words {...words} onWord={open} /></div>}
    </article>
  );
}

/** The app works on this picture. The sign lies in the corner, or in the middle while there is nothing to see. */
export function AtWork({ alone = false, children }: { alone?: boolean; children: ReactNode }) {
  return (
    <div
      role="status"
      className={`pointer-events-none absolute flex items-center justify-center gap-3 text-sm ${alone ? "inset-0" : "bottom-2 end-2 rounded-full bg-black/60 px-3 py-1 text-white"}`}
    >
      <span aria-hidden className="inline-block h-2 w-2 animate-pulse rounded-full bg-current motion-reduce:animate-none" />
      <span className={alone ? "italic opacity-70" : ""}>{children}</span>
      <WaitingTime />
    </div>
  );
}

/** How the last picture moves until the tapped thing is in the middle and fills most of the sheet. */
function closer([left, top, right, bottom]: SpotBox): CSSProperties {
  const times = Math.min(Math.max(0.7 / Math.max(right - left, bottom - top), 1.5), 3.5);
  const shift = (from: number, to: number) => Math.min(Math.max(50 - 50 * times * (from + to), 100 - 100 * times), 0);
  return { "--near": `translate(${shift(left, right)}%, ${shift(top, bottom)}%) scale(${times})` } as CSSProperties;
}

/** The place of the picture while it is painted. After a tap, the reader comes closer to the tapped thing. */
export function EmptyPicture({ near }: { near: NearThing | null }) {
  return (
    <div className="absolute inset-0 z-40 overflow-hidden bg-[var(--color-canvas)]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {near && <img src={near.image} alt="" className="come-closer h-full w-full object-cover" style={closer(near.box)} />}
      <AtWork alone={!near}>The picture is being painted</AtWork>
    </div>
  );
}
