import type { Lesson, TrailPage } from "@openflipbook/config";
import { getNode } from "@/lib/db";

const MAX_LABELS = 6;
const MAX_TRAIL = 6;
const short = (value: unknown, most: number): string => (typeof value === "string" ? value.trim().slice(0, most) : "");

/** The words of a page that explains: only the known fields, within limits. Null when there are none. */
export function cleanLesson(value: unknown): Lesson | null {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const text = short(raw.text, 600);
  if (!text) return null;
  const labels = (Array.isArray(raw.labels) ? raw.labels : []).map((label) => short(label, 40)).filter(Boolean);
  return { text, labels: [...new Set(labels)].slice(0, MAX_LABELS), style: short(raw.style, 320) };
}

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
    trail.unshift({ title: page.page_title, text: page.lesson.text, labels: page.lesson.labels });
    style ||= page.lesson.style;
    imageKey ||= page.image_key;
    id = page.parent_id;
  }
  return trail.length ? { trail, style, imageKey } : null;
}
