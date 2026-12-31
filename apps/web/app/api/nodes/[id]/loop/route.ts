import { NextResponse } from "next/server";
import { askAboutPicture, type BookPage, ownBookPage, refuse } from "@/lib/book-page";
import { LOOP_PRICE } from "@/lib/cost-estimate";
import { getNode, setLessonLoop, type NodeRow } from "@/lib/db";
import { clipResponse, downloadDescentVideo } from "@/lib/descent-video-store";
import { claimIdempotencyKey, releaseIdempotencyKey } from "@/lib/idempotency";
import { getStoredBytes, uploadJpeg } from "@/lib/r2";
import { recordSpend, spendOverCap } from "@/lib/spend-ledger";
import { worldReadHeaders, worldReadResponse } from "@/lib/world-read-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
const IN_THE_ANSWER = "data:video/mp4;base64,"; // the free answers of a test

/** Order the clip and put it into the own store. */
async function make(page: BookPage, req: Request) {
  const full = await spendOverCap(page.session_id);
  if (full) return refuse(`Spend cap reached: ${full}. Raise or unset MAX_DAILY_SPEND / MAX_SESSION_SPEND.`, 429);
  await recordSpend(page.session_id, LOOP_PRICE);
  const made = await askAboutPicture(page, "/animate", { prompt: page.lesson.text, loop: true }, req);
  if (!made.ok) return made;
  const url = String(made.answer.video_url);
  const clip = url.startsWith(IN_THE_ANSWER) ? Buffer.from(url.slice(IN_THE_ANSWER.length), "base64") : await downloadDescentVideo(url);
  // A new clip has a new address: a copy of the book keeps the old one.
  const loop = `${page.session_id}/loops/${page.id}-${Date.now()}.mp4`;
  await uploadJpeg(loop, clip, "video/mp4", AbortSignal.timeout(90_000));
  await setLessonLoop(page.id, loop);
  return { ok: true as const, res: NextResponse.json({ loop, session_spend_estimate: made.answer.session_spend_estimate }) };
}

/** Make the drawing of a page move: a short loop that starts and ends with its picture. It is ordered once
 *  (about 15 s, $0.20) and kept with the page. `?again=1`: the reader wants another clip and pays again. */
export async function POST(req: Request, { params }: Params) {
  const own = await ownBookPage((await params).id);
  if (!own.ok) return own.res;
  const { id, lesson } = own.page;
  const again = new URL(req.url).searchParams.has("again");
  if (lesson.loop && !again) return NextResponse.json({ loop: lesson.loop });
  // Press, reload, press again: one order. The hour in the key lets a page try again after a crash.
  const order = `loop:${id}:${lesson.loop ?? ""}:${new Date().toISOString().slice(0, 13)}`;
  if ((await claimIdempotencyKey(order)) === "duplicate") return refuse("This page starts to move in a few seconds. Open it again then.", 409).res;
  const made = await make(own.page, req).catch(() => refuse("The clip is made, but the app could not store it.", 502));
  if (!made.ok) await releaseIdempotencyKey(order);
  return made.res;
}

/** The film of a walk lies beside its first picture. The page of a book has its own clip. */
const clipOf = (page: NodeRow) => page.film ? page.image_key.replace(/\.jpg$/, ".mp4") : page.lesson?.loop;

/** The clip, for everybody who can read the page. */
export async function GET(req: Request, { params }: Params) {
  const page = await getNode((await params).id);
  const key = page && clipOf(page);
  if (!key) return refuse("This page does not move.", 404).res;
  const closed = await worldReadResponse(page.session_id);
  if (closed) return closed;
  const clip = await getStoredBytes(key, AbortSignal.timeout(30_000));
  return clip ? clipResponse(clip.bytes, req, worldReadHeaders) : refuse("The app cannot read the clip of this page.", 404).res;
}
