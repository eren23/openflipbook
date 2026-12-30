import { useCallback, useEffect, useRef } from "react";
import type { GenerateFinalEvent, LessonSpot } from "@openflipbook/config";

import { buildPersistPayload, eventsOf, fetchGenerateStream, type OrderError } from "@/app/play/_lib/generate-stream";
import { persistNode, type ClientGenerateBody, type PersistedNodeResult } from "@/app/play/_lib/play-helpers";
import { WORDS_AHEAD, wordPage } from "@/lib/lesson-words";
import type { Page } from "@/lib/session-pages";
import { newTraceId } from "@/lib/trace";
import { buildPersistedPage, type Made } from "./usePlayGenerate";

/** A reader who stays this long reads the page. */
const READING_MS = 3000;

interface Args {
  /** The switch in Settings. */
  on: boolean;
  /** The page on the screen. Null while another one is made. */
  page: Page | null;
  /** All pages of the book. */
  pages: Page[];
  /** The order that a tap on this word sends. */
  order: (page: Page, word: string) => ClientGenerateBody;
  /** A page is painted and saved. */
  onPage: (page: Page) => void;
  onSpend: (session: number) => void;
  /** Somebody looked where the words of a page are in its picture. */
  onSpots: (nodeId: string, spots: LessonSpot[]) => void;
  /** The spending limit is reached. */
  onLimit: (why: string) => void;
}

interface Ahead {
  /** The answer from its first letter, also when the reader comes late. */
  answer: Promise<ReadableStream<Uint8Array>>;
  saved: Promise<PersistedNodeResult | null>;
}

const keyOf = (nodeId: string | null, word: string) => `${nodeId}\n${word}`;

/** Read an order to its end and save its page, as if the reader had opened it. */
async function keep(answer: ReadableStream<Uint8Array>, body: ClientGenerateBody, traceId: string) {
  for await (const evt of eventsOf(answer)) {
    if (evt.type === "error") throw new Error(evt.message);
    if (evt.type === "final") return { evt, saved: await save(evt, body, traceId) };
  }
  throw new Error("The order ended without a page.");
}

const save = (evt: GenerateFinalEvent, body: ClientGenerateBody, traceId: string) =>
  persistNode(buildPersistPayload(evt, body, evt.sources ?? [], null), traceId);

/** While somebody reads a page of a book, the pages of its first words are painted: the writer puts the
 *  most interesting words first. No page is ordered twice, and each order counts for the spending limits.
 *  It goes on when the reader turns to another page. */
export function usePaintAhead(args: Args) {
  const now = useRef(args);
  useEffect(() => { now.current = args; });
  /** Null: the page came, or it failed. Nobody orders it ahead again. */
  const orders = useRef(new Map<string, Ahead | null>());
  const looked = useRef(new Set<string>());

  const paint = useCallback((key: string, body: ClientGenerateBody) => {
    const traceId = newTraceId();
    const both = fetchGenerateStream(body, traceId, new AbortController().signal).then((answer) => answer.tee());
    const kept = both.then(([mine]) => keep(mine, body, traceId));
    const ahead: Ahead = { answer: both.then(([, later]) => later), saved: kept.then(({ saved }) => saved, () => null) };
    ahead.answer.catch(() => {});
    orders.current.set(key, ahead);
    kept.then(({ evt, saved }) => {
      if (typeof evt.session_spend_estimate === "number") now.current.onSpend(evt.session_spend_estimate);
      if (!saved) return; // A tap still shows it from here.
      now.current.onPage(buildPersistedPage(saved, evt, body, evt.sources ?? [], null));
      orders.current.set(key, null);
    }).catch((error: OrderError) => {
      orders.current.set(key, null);
      if (error.status === 429) now.current.onLimit(error.message);
    });
  }, []);

  const nodeId = args.page?.lesson ? args.page.nodeId : null;
  useEffect(() => {
    if (!args.on || !nodeId) return;
    const timer = window.setTimeout(() => {
      const { page, pages, order } = now.current;
      if (!page?.lesson) return;
      for (const word of page.lesson.labels.slice(0, WORDS_AHEAD)) {
        const key = keyOf(nodeId, word);
        if (!orders.current.has(key) && !wordPage(pages, nodeId, word)) paint(key, order(page, word));
      }
      if (page.lesson.spots || looked.current.has(nodeId)) return;
      looked.current.add(nodeId);
      void fetch(`/api/nodes/${nodeId}/spots`, { method: "POST" })
        .then((res) => (res.ok ? res.json() : null))
        .then((found: { spots: LessonSpot[] } | null) => { if (found) now.current.onSpots(nodeId, found.spots); })
        .catch(() => {}); // The ring on the drawing works without it.
    }, READING_MS);
    return () => window.clearTimeout(timer);
  }, [args.on, nodeId, paint]);

  /** The order that already runs for this word. The reader sees it from its start. */
  const take = useCallback((from: string | null, word: string): Made | undefined => {
    const ahead = orders.current.get(keyOf(from, word));
    if (!ahead) return undefined;
    const both = ahead.answer.then((answer) => answer.tee());
    ahead.answer = both.then(([, later]) => later);
    ahead.answer.catch(() => {});
    return { events: eventsOf(both.then(([mine]) => mine)), saved: ahead.saved };
  }, []);
  const isPainting = useCallback((from: string | null, word: string) => Boolean(orders.current.get(keyOf(from, word))), []);
  return { take, isPainting };
}
