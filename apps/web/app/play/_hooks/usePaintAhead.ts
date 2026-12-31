import { useCallback, useEffect, useRef, useState } from "react";
import type { GenerateFinalEvent, LessonSpot } from "@openflipbook/config";

import { buildPersistPayload, eventsOf, fetchGenerateStream, type OrderError } from "@/app/play/_lib/generate-stream";
import { persistNode, type ClientGenerateBody, type PersistedNodeResult } from "@/app/play/_lib/play-helpers";
import { WORDS_AHEAD, wordPage } from "@/lib/lesson-words";
import type { Page } from "@/lib/session-pages";
import { newTraceId } from "@/lib/trace";
import type { Plans } from "./usePlans";
import { buildPersistedPage, type Made } from "./usePlayGenerate";

/** A reader who stays this long reads the page. */
const READING_MS = 3000;

interface Args {
  /** The switch "paint ahead" in Settings. */
  on: boolean;
  /** The next pages that are written already. */
  plans: Plans;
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

/** While somebody reads a page of a book, the next pages are made. "Plan ahead" writes the pages of the first
 *  words: their tap shows the words at once and orders the painting. A new page brings these plans along
 *  (`plan_next`), so this order is for a saved page that somebody opens again. "Paint ahead" also paints pages.
 *  No page is ordered twice, and each order counts for the spending limits. It goes on when the reader turns to
 *  another page. It also asks once where the things of a new picture are, because the app writes their names. */
export function usePaintAhead(args: Args) {
  const now = useRef(args);
  useEffect(() => { now.current = args; });
  /** Null: the page came, or it failed. Nobody orders it ahead again. */
  const orders = useRef(new Map<string, Ahead | null>());
  const looked = useRef(new Set<string>());
  const [painting, setPainting] = useState<readonly string[]>([]);

  const look = useCallback((nodeId: string) => {
    if (looked.current.has(nodeId)) return;
    looked.current.add(nodeId);
    void fetch(`/api/nodes/${nodeId}/spots`, { method: "POST" })
      .then((res) => (res.ok ? res.json() : null))
      .then((found: { spots: LessonSpot[] } | null) => { if (found) now.current.onSpots(nodeId, found.spots); })
      .catch(() => {}); // The words stand below the picture, too.
  }, []);
  const { nodeId: open = null, lesson } = args.page ?? {};
  const unnamed = lesson?.scene && !lesson.spots ? open : null;
  useEffect(() => { if (unnamed) look(unnamed); }, [unnamed, look]);

  /** One order for all words, because a browser has few lines to the server and the next tap needs one. */
  const write = useCallback((nodeId: string, words: string[], order: ClientGenerateBody) => {
    const { plans } = now.current;
    plans.start(nodeId, words);
    const { prefetched_subject: _each, ...body } = order;
    const answer = fetchGenerateStream({ ...body, plan_words: words }, newTraceId(), new AbortController().signal);
    void (async () => {
      for await (const evt of eventsOf(answer)) {
        if (evt.type !== "planned") continue;
        plans.keep(nodeId, evt);
        if (evt.session_spend_estimate) now.current.onSpend(evt.session_spend_estimate);
      }
    })().catch(() => {}); // The tap itself says what is wrong, for example a spending limit.
  }, []);

  const paint = useCallback((key: string, body: ClientGenerateBody) => {
    const traceId = newTraceId();
    const both = fetchGenerateStream(body, traceId, new AbortController().signal).then((answer) => answer.tee());
    const kept = both.then(([mine]) => keep(mine, body, traceId));
    const ahead: Ahead = { answer: both.then(([, later]) => later), saved: kept.then(({ saved }) => saved, () => null) };
    ahead.answer.catch(() => {});
    orders.current.set(key, ahead);
    setPainting((keys) => [...keys, key]);
    kept.then(({ evt, saved }) => {
      if (typeof evt.session_spend_estimate === "number") now.current.onSpend(evt.session_spend_estimate);
      if (!saved) return; // A tap still shows it from here.
      now.current.onPage(buildPersistedPage(saved, evt, body, evt.sources ?? [], null));
      orders.current.set(key, null);
      if (evt.lesson?.scene) look(saved.id);
    }).catch((error: OrderError) => {
      orders.current.set(key, null);
      if (error.status === 429) now.current.onLimit(error.message);
    }).finally(() => setPainting((keys) => keys.filter((other) => other !== key)));
  }, [look]);

  const nodeId = lesson ? open : null, writes = args.plans.count;
  useEffect(() => {
    if (!nodeId || !(args.on || writes)) return;
    const timer = window.setTimeout(() => {
      const { page, pages, order, on, plans } = now.current;
      if (!page?.lesson) return;
      const { labels } = page.lesson;
      const missing = labels.filter((word) => !orders.current.has(keyOf(nodeId, word)) && !wordPage(pages, nodeId, word));
      const first = on ? missing.filter((word) => labels.indexOf(word) < WORDS_AHEAD) : [];
      for (const word of first) paint(keyOf(nodeId, word), { ...order(page, word), ...plans.of(nodeId, word) });
      const rest = missing.filter((word) => !first.includes(word) && labels.indexOf(word) < plans.count && !plans.isKnown(nodeId, word));
      if (rest[0]) write(nodeId, rest, order(page, rest[0]));
    }, READING_MS);
    return () => window.clearTimeout(timer);
  }, [args.on, writes, nodeId, paint, write]);

  /** The order that already runs for this word. The reader sees it from its start. */
  const take = useCallback((from: string | null, word: string): Made | undefined => {
    const ahead = orders.current.get(keyOf(from, word));
    if (!ahead) return undefined;
    const both = ahead.answer.then((answer) => answer.tee());
    ahead.answer = both.then(([, later]) => later);
    ahead.answer.catch(() => {});
    return { events: eventsOf(both.then(([mine]) => mine)), saved: ahead.saved };
  }, []);
  /** The page of this word is written, or somebody paints it now. */
  const isMade = useCallback((from: string | null, word: string) => Boolean(orders.current.get(keyOf(from, word)) || now.current.plans.of(from, word).plan), []);
  const isPainting = (from: string | null, word: string) => painting.includes(keyOf(from, word));
  return { take, isMade, isPainting };
}
