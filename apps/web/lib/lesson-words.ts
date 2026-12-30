import type { Lesson, SpotBox } from "@openflipbook/config";
import type { Page } from "@/lib/session-pages";

/** So many pages are painted while the reader reads one, when "paint ahead" is on. */
export const WORDS_AHEAD = 2;

/** The page that a word of this page opens, when the book has it already. */
export function wordPage(pages: Page[], parentId: string | null, word: string): Page | undefined {
  if (!parentId) return undefined;
  return pages.findLast((page) => page.nodeId && page.parentId === parentId && page.lesson?.word === word);
}

const size = ([left, top, right, bottom]: SpotBox) => (right - left) * (bottom - top);

/** The word of a spot in the picture. A printed word always counts. The thing that it names counts only when
 *  the page of the word is there: a box also holds a bit of the neighbours, and the ring on the drawing is
 *  more exact (17 of 20 taps against 19). */
export function wordAt(lesson: Lesson, at: { x_pct: number; y_pct: number }, isThere: (word: string) => boolean): string | undefined {
  const inside = ([left, top, right, bottom]: SpotBox) => at.x_pct >= left && at.x_pct <= right && at.y_pct >= top && at.y_pct <= bottom;
  const spots = lesson.spots ?? [];
  const printed = spots.find((spot) => inside(spot.word));
  if (printed) return printed.label;
  const [thing] = spots.filter((spot) => inside(spot.thing)).sort((a, b) => size(a.thing) - size(b.thing));
  return thing && isThere(thing.label) ? thing.label : undefined;
}
