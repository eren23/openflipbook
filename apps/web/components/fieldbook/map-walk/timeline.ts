import type { Book } from "./route";

export const introSeconds = 3;
export const viewSeconds = 2.25;

export function timeline(book: Book, time: number) {
  const duration = introSeconds + book.frames.length * viewSeconds;
  const local = Math.max(0, Math.min(time, duration) - introSeconds);
  const index = Math.min(book.frames.length - 1, Math.floor(local / viewSeconds));
  const progress = Math.max(0, Math.min(1, (time / introSeconds - 0.15) / 0.7));
  return {
    duration,
    local,
    index,
    intro: time < introSeconds,
    zoom: progress * progress * (3 - 2 * progress),
  };
}
