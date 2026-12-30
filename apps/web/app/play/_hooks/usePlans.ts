import { useMemo, useRef } from "react";
import type { GeneratePlannedEvent, PlannedPage } from "@openflipbook/config";

import type { ClientGenerateBody } from "@/app/play/_lib/play-helpers";
import { PLANS_AHEAD } from "@/lib/lesson-words";

const keyOf = (nodeId: string | null, word: string) => `${nodeId}\n${word}`;

/** The next pages that are written and not painted yet. `on` is the switch "plan ahead" in Settings. */
export function usePlans(on: boolean) {
  /** Null: somebody writes the page, or that failed. Then a tap writes it. */
  const known = useRef(new Map<string, PlannedPage | null>());
  return useMemo(() => ({
    /** So many next pages are written with each page. */
    count: on ? PLANS_AHEAD : 0,
    /** Somebody writes the pages behind these words now. */
    start(from: string, words: string[]): void {
      for (const word of words) known.current.set(keyOf(from, word), null);
    },
    keep(from: string, { word, plan }: GeneratePlannedEvent): void {
      known.current.set(keyOf(from, word), plan);
    },
    isKnown: (from: string | null, word: string) => known.current.has(keyOf(from, word)),
    /** What the order of this word takes along when its page is written. */
    of(from: string | null, word: string): Partial<ClientGenerateBody> {
      const plan = known.current.get(keyOf(from, word));
      return plan ? { plan } : {};
    },
  }), [on]);
}

export type Plans = ReturnType<typeof usePlans>;
