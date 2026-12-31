import { NextResponse } from "next/server";
import { askAboutPicture, ownBookPage } from "@/lib/book-page";
import { setLessonSpots } from "@/lib/db";
import { cleanSpots } from "@/lib/lesson";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Where the things of a saved page are in its painting, and where their names go. The backend looks once (about
 *  6 s, $0.002). The answer is saved with the page, so a second call costs nothing. A page without `scene` is an
 *  older one: the painter has written the names on its picture. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const own = await ownBookPage((await params).id);
  if (!own.ok) return own.res;
  const { labels, text, scene, spots: known } = own.page.lesson;
  if (known || !scene || labels.length === 0) return NextResponse.json({ spots: known ?? [] });
  const look = await askAboutPicture(own.page, "/find-labels", { labels, text, scene }, req);
  if (!look.ok) return look.res;
  const spots = cleanSpots(look.answer.spots, labels);
  await setLessonSpots(own.page.id, spots);
  return NextResponse.json({ spots });
}
