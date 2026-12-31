import { flushSync } from "react-dom";

/** "next" and "back" turn the sheet. "ink" brings words or a picture onto it. */
export type Turn = "next" | "back" | "ink";

/** What moves now. */
let moving: { turn: Turn; end: Promise<void> } | null = null;

const theSheet = () => document.querySelector(".book-sheet");

/** Change what is on the paper or above it, and leave the paper where it is. Somebody reads it. */
export function holdPaper(change: () => void): void {
  const was = theSheet()?.getBoundingClientRect().top;
  flushSync(change);
  const is = theSheet()?.getBoundingClientRect().top;
  if (was !== undefined && is !== undefined && was !== is) window.scrollBy(0, is - was);
}

/** Change the open page of the book the way paper does. The browser makes the movement (data-turn in
 *  globals.css). An older browser, or a reader who wants no motion, gets the plain change.
 *  A new turn takes over from the one that runs. Ink waits until the paper lies flat.
 *  `opens`: the reader asked for this page, and now it is there for the first time.
 *  The promise resolves when the new page is there. The movement can still run. */
export async function turnPage(turn: Turn, change: () => void, opens = false): Promise<void> {
  const show = () => {
    if (turn === "ink") holdPaper(change);
    else flushSync(change);
    if (turn !== "ink" || opens) showTop(opens);
  };
  if (typeof document.startViewTransition !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    show();
    return;
  }
  while (turn === "ink" && moving && moving.turn !== "ink") await moving.end;
  const root = document.documentElement;
  root.dataset.turn = turn;
  const movement = document.startViewTransition(show);
  movement.ready.catch(() => {}); // a newer turn, or a window in the background, skips the movement
  const mine: typeof moving = {
    turn,
    end: movement.finished.catch(() => {}).then(() => {
      if (moving !== mine) return;
      moving = null;
      delete root.dataset.turn;
    }),
  };
  moving = mine;
  await movement.updateCallbackDone;
}

/** When the paper lies flat. */
export const paperIsFlat = (): Promise<void> => moving?.end ?? Promise.resolve();

/** A tapped word is at the foot of the page. The next page starts at its title.
 *  On a phone the buttons above a page fill half of the screen. A page that opens comes up over them. */
function showTop(opens: boolean): void {
  const sheet = theSheet();
  if (!sheet) return;
  const { top } = sheet.getBoundingClientRect();
  if (top < 0 || (opens && top > (innerWidth < 640 ? 0 : innerHeight / 3))) sheet.scrollIntoView();
}
