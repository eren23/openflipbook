import type { ReactNode } from "react";
import type { Lesson } from "@openflipbook/config";

import { WaitingTime } from "./WaitingTime";

interface Props {
  title: string | null;
  /** The words of the page. Null: the page is a place, or its words are not written yet. */
  lesson: Lesson | null;
  number: number;
  /** The next page is made: no word can be tapped. */
  busy?: boolean;
  onWord: (word: string) => void;
  /** Show the sheet also while its words are missing. */
  empty?: boolean;
  /** The picture. */
  children: ReactNode;
}

/** A page of the book: title, picture, a short text, the words that open the next page, and the page number.
 *  A place has none of these and shows only its picture. */
export function BookPage({ title, lesson, number, busy = false, onWord, empty = false, children }: Props) {
  const sheet = lesson !== null || empty;
  return (
    <article className={sheet ? "rounded-lg border border-[var(--color-edge)] bg-white/55 px-4 pb-4 pt-6 shadow-lg sm:px-8 sm:pt-8 dark:bg-white/5" : "contents"}>
      {sheet && (
        <h1 className="mb-4 min-h-9 text-balance text-center text-2xl font-semibold leading-tight sm:mb-6 sm:min-h-11 sm:text-4xl">
          {title}
        </h1>
      )}
      {children}
      {sheet && (
        <div className="mx-auto mt-5 max-w-2xl" aria-live="polite">
          <p className="min-h-24 text-pretty text-lg leading-relaxed">{lesson?.text}</p>
          <ul aria-label="Open one of these" className="mt-3 flex min-h-11 flex-wrap justify-center gap-x-5 gap-y-1">
            {lesson?.labels.map((word) => (
              <li key={word}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onWord(word)}
                  className="min-h-11 cursor-pointer border-b border-dotted border-current px-1 italic transition hover:border-solid disabled:cursor-default disabled:opacity-50"
                >
                  {word}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-center text-sm tabular-nums opacity-60">{number}</p>
        </div>
      )}
    </article>
  );
}

/** The place of the picture while it is painted. */
export function EmptyPicture() {
  return (
    <div role="status" className="absolute inset-0 z-40 flex items-center justify-center gap-3 bg-[var(--color-canvas)] text-sm">
      <span aria-hidden className="inline-block h-2 w-2 animate-pulse rounded-full bg-current motion-reduce:animate-none" />
      <span className="italic opacity-70">The picture is being painted</span>
      <WaitingTime />
    </div>
  );
}
