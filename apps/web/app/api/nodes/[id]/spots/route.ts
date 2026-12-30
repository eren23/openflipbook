import { NextResponse } from "next/server";
import { getNode, setLessonSpots } from "@/lib/db";
import { cleanSpots } from "@/lib/lesson";
import { modalAuthHeaders, modalUrl } from "@/lib/modal";
import { inlineStoredKey } from "@/lib/r2";
import { requireOwner } from "@/lib/session-owner";
import { TRACE_HEADER, newTraceId } from "@/lib/trace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Ask the backend where these words are in the picture of a page. */
async function look(page: NonNullable<Awaited<ReturnType<typeof getNode>>>, labels: string[], trace: string) {
  const backend = process.env.MODAL_API_URL;
  const picture = backend ? await inlineStoredKey(page.image_key) : null;
  if (!backend || !picture) return refuse("The picture of this page cannot be read.", 503);
  const answer = await fetch(modalUrl(backend, "/find-labels"), {
    method: "POST",
    headers: { "Content-Type": "application/json", [TRACE_HEADER]: trace, ...modalAuthHeaders() },
    body: JSON.stringify({ image_data_url: picture, labels, session_id: page.session_id }),
  }).catch(() => null);
  if (!answer?.ok) return refuse("Nobody could look for the words of this page.", answer?.status ?? 502);
  const { spots } = (await answer.json().catch(() => ({}))) as { spots?: unknown };
  return cleanSpots(spots, labels);
}

/** Where the words of a saved page are in its picture. The backend looks once (about 6 s, $0.002). The
 *  answer is saved with the page, so a second call costs nothing. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const page = await getNode((await params).id);
  if (!page?.lesson) return refuse("This page has no words.", 404);
  const owner = await requireOwner(page.session_id);
  if (!owner.ok) return owner.res;
  const { labels, spots: known } = page.lesson;
  if (known || labels.length === 0) return NextResponse.json({ spots: known ?? [] });

  const spots = await look(page, labels, req.headers.get(TRACE_HEADER) || newTraceId());
  if (!Array.isArray(spots)) return spots;
  await setLessonSpots(page.id, spots);
  return NextResponse.json({ spots });
}
