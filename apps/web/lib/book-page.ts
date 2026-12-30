import { NextResponse } from "next/server";
import type { Lesson } from "@openflipbook/config";
import { getNode } from "@/lib/db";
import { modalAuthHeaders, modalUrl } from "@/lib/modal";
import { inlineStoredKey } from "@/lib/r2";
import { requireOwner } from "@/lib/session-owner";
import { TRACE_HEADER, newTraceId } from "@/lib/trace";

type SavedPage = NonNullable<Awaited<ReturnType<typeof getNode>>>;
export type BookPage = SavedPage & { lesson: Lesson };
type Refused = { ok: false; res: Response };

export const refuse = (error: string, status: number): Refused => ({ ok: false, res: NextResponse.json({ error }, { status }) });

/** A saved page of a book that belongs to this reader. */
export async function ownBookPage(id: string): Promise<{ ok: true; page: BookPage } | Refused> {
  const page = await getNode(id);
  if (!page?.lesson) return refuse("This page has no words.", 404);
  const owner = await requireOwner(page.session_id);
  return owner.ok ? { ok: true, page: { ...page, lesson: page.lesson } } : owner;
}

/** Send the saved picture of a page to the backend with a question. The answer, or the reason why there is none. */
export async function askAboutPicture(page: BookPage, path: string, question: object, req: Request): Promise<{ ok: true; answer: Record<string, unknown> } | Refused> {
  const backend = process.env.MODAL_API_URL;
  const picture = backend ? await inlineStoredKey(page.image_key) : null;
  if (!backend || !picture) return refuse("The picture of this page cannot be read.", 503);
  const res = await fetch(modalUrl(backend, path), {
    method: "POST",
    headers: { "Content-Type": "application/json", [TRACE_HEADER]: req.headers.get(TRACE_HEADER) || newTraceId(), ...modalAuthHeaders() },
    body: JSON.stringify({ image_data_url: picture, ...question, session_id: page.session_id }),
  }).catch(() => new Response(null, { status: 502 }));
  const answer = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && answer) return { ok: true, answer };
  return refuse(String(answer?.error ?? "The backend did not answer."), res.ok ? 502 : res.status);
}
