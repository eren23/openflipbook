import type { Lesson, LessonSpot, SpotBox } from "@openflipbook/config";
import type { Page } from "@/lib/session-pages";

/** So many pages are painted while the reader reads one, when "paint ahead" is on. */
export const WORDS_AHEAD = 2;

/** So many next pages are written with each page, when "plan ahead" is on. The writer puts the most interesting words first. */
export const PLANS_AHEAD = 2;

/** The page that a word of this page opens, when the book has it already. */
export function wordPage(pages: Page[], parentId: string | null, word: string): Page | undefined {
  if (!parentId) return undefined;
  return pages.findLast((page) => page.nodeId && page.parentId === parentId && page.lesson?.word === word);
}

/** What the picture of a page shows, for a reader who cannot see it. */
export const altText = (query: string, lesson?: Lesson | null): string =>
  lesson?.scene ? `Generated illustration: ${lesson.scene}` : `Generated illustration for ${query}`;

/** The names that the app writes on the picture. In an older picture the names are in the paint. */
export const namedSpots = (spots?: LessonSpot[]) => (spots ?? []).filter((spot): spot is LessonSpot & Required<Pick<LessonSpot, "point">> => !!spot.point);

const size = ([left, top, right, bottom]: SpotBox) => Math.max(right - left, 0) * Math.max(bottom - top, 0);

/** How much of two boxes is the same place: 0 to 1. From SAME_PLACE on, two words name one thing. */
const SAME_PLACE = 0.7;
function overlap(a: SpotBox, b: SpotBox): number {
  const shared = size([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
  return shared / (size(a) + size(b) - shared);
}

/** How well this spot fits the thing: a bell over its box, two standard deviations to each side. The middle of a thing
 *  is then always this thing, also when a neighbour has a smaller box there. A small thing wins over the big one around it. */
function fits(box: SpotBox, at: { x_pct: number; y_pct: number }): number {
  const [left, top, right, bottom] = box;
  const across = (at.x_pct - (left + right) / 2) / (right - left);
  const down = (at.y_pct - (top + bottom) / 2) / (bottom - top);
  return Math.exp(-8 * (across ** 2 + down ** 2)) / size(box);
}

/** A tap so near to the end of a name's line means this name. In widths of the picture. */
const NEAR = 0.03;

/** The word of a spot in the picture. A name always counts, and so does the end of its line. The thing that it names
 *  counts only when the page of the word is there or written: a box also holds a bit of the neighbours, and the ring on
 *  the drawing is more exact (17 of 20 taps against 19). Two words can name one place, for example a pipe and what
 *  rises in it. Then the word with a page counts. */
export function wordAt(lesson: Lesson, at: { x_pct: number; y_pct: number }, isThere: (word: string) => boolean): string | undefined {
  const inside = ([left, top, right, bottom]: SpotBox) => at.x_pct >= left && at.x_pct <= right && at.y_pct >= top && at.y_pct <= bottom;
  const spots = lesson.spots ?? [];
  const away = ({ point }: LessonSpot) => (point ? Math.hypot(at.x_pct - point[0], (at.y_pct - point[1]) * 9 / 16) : 1);
  const named = spots.find((spot) => inside(spot.word)) ?? spots.filter((spot) => away(spot) < NEAR).sort((a, b) => away(a) - away(b))[0];
  if (named) return named.label;
  const things = spots.filter((spot) => inside(spot.thing)).sort((a, b) => fits(b.thing, at) - fits(a.thing, at));
  return things.find((spot) => isThere(spot.label) && overlap(spot.thing, things[0]!.thing) >= SAME_PLACE)?.label;
}
