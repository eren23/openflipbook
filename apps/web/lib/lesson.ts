import type { Lesson, LessonSpot, SpotBox, TrailPage } from "@openflipbook/config";
import { getNode } from "@/lib/db";

const MAX_LABELS = 6;
const MAX_TRAIL = 6;
/** A plan has 20 to 60 lines. */
const MAX_DRAWING = 12_000;
const short = (value: unknown, most: number): string => (typeof value === "string" ? value.trim().slice(0, most) : "");

function cleanBox(value: unknown): SpotBox | null {
  const [left, top, right, bottom] = Array.isArray(value) && value.length === 4 ? value.map(Number) : [];
  const fits = left! >= 0 && top! >= 0 && right! <= 1 && bottom! <= 1 && left! < right! && top! < bottom!;
  return fits ? [left!, top!, right!, bottom!] : null;
}

/** Where the labels are in the picture: one spot for each label, and only real boxes. */
export function cleanSpots(value: unknown, labels: string[]): LessonSpot[] {
  const found = (Array.isArray(value) ? value : []) as (Record<string, unknown> | null)[];
  return labels.flatMap((label) => {
    const raw = found.find((spot) => spot?.label === label);
    const word = cleanBox(raw?.word), thing = cleanBox(raw?.thing);
    return word && thing ? [{ label, word, thing }] : [];
  });
}

/** The words of a page that explains: only the known fields, within limits. Null when there are none.
 *  A clip (`loop`) is no field of a client: only the server stores one. */
export function cleanLesson(value: unknown): Lesson | null {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const text = short(raw.text, 600);
  if (!text) return null;
  const all = (Array.isArray(raw.labels) ? raw.labels : []).map((label) => short(label, 40)).filter(Boolean);
  const labels = [...new Set(all)].slice(0, MAX_LABELS);
  const word = short(raw.word, 40);
  const drawing = short(raw.drawing, MAX_DRAWING);
  return {
    text, labels, style: short(raw.style, 320),
    ...(word ? { word } : {}),
    ...(drawing ? { drawing } : {}),
    ...(Array.isArray(raw.spots) ? { spots: cleanSpots(raw.spots, labels) } : {}),
  };
}

/** A page as the writer of the next one reads it. Only the last page also shows its pencil plan. */
const asRead = (title: string, { text, labels, drawing }: Lesson, isLast: boolean): TrailPage =>
  ({ title, text, labels, ...(isLast && drawing ? { drawing } : {}) });

/** What the reader has read on the way to this saved page, the first page first, the look of the book, and
 *  the stored picture of this page. The way ends at the first page that has no lesson. Null when this page has none. */
export async function readTrail(
  nodeId: string,
  sessionId: string,
): Promise<{ trail: TrailPage[]; style: string; imageKey: string } | null> {
  const trail: TrailPage[] = [];
  let style = "", imageKey = "";
  for (let id: string | null = nodeId; id && trail.length < MAX_TRAIL; ) {
    const page = await getNode(id);
    if (!page?.lesson || page.session_id !== sessionId) break;
    trail.unshift(asRead(page.page_title, page.lesson, !trail.length));
    style ||= page.lesson.style;
    imageKey ||= page.image_key;
    id = page.parent_id;
  }
  return trail.length ? { trail, style, imageKey } : null;
}
