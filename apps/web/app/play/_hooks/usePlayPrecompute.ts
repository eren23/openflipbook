import { useEffect, useRef } from "react";
import type { MutableRefObject } from "react";
import { resolveOutputLocale, type SupportedLocale } from "@/lib/i18n";
import type { Page } from "@/lib/session-pages";
import { TRACE_HEADER, emit as hudEmit, newTraceId, nowMs } from "@/lib/trace";
import type { Phase } from "@/app/play/_lib/play-helpers";
import {
  PRECOMPUTE_PER_PAGE,
  PREFETCH_LRU_MAX,
  type PrefetchEntry,
} from "@/hooks/usePrefetchCache";

interface PrecomputeCandidate {
  x_pct: number;
  y_pct: number;
  subject: string;
  style: string;
  salience: number;
  enter_as?: string;
  place_form?: string;
}

function toPrefetchEntry(c: PrecomputeCandidate): PrefetchEntry {
  return {
    subject: c.subject,
    style: c.style,
    ...(typeof c.enter_as === "string" ? { enter_as: c.enter_as } : {}),
    ...(typeof c.place_form === "string" && c.place_form
      ? { place_form: c.place_form }
      : {}),
  };
}

function storeCandidates(
  nodeId: string,
  candidates: PrecomputeCandidate[],
  cache: Map<string, PrefetchEntry>,
  counts: Map<string, number>,
  bucketKey: (nodeId: string, x: number, y: number) => string,
): void {
  for (const c of candidates) {
    const count = counts.get(nodeId) ?? 0;
    if (count >= PRECOMPUTE_PER_PAGE) break;
    const key = bucketKey(nodeId, c.x_pct, c.y_pct);
    if (cache.has(key)) continue;
    cache.set(key, toPrefetchEntry(c));
    counts.set(nodeId, count + 1);
    if (cache.size > PREFETCH_LRU_MAX) {
      const oldestKey = cache.keys().next().value;
      if (typeof oldestKey === "string") cache.delete(oldestKey);
    }
  }
}

export function usePlayPrecompute(args: {
  phase: Phase;
  worldEnabled: boolean;
  page: Page | null;
  outputLocale: SupportedLocale;
  bucketKey: (nodeId: string, x: number, y: number) => string;
  prefetchCacheRef: MutableRefObject<Map<string, PrefetchEntry>>;
  prefetchCandidateCountRef: MutableRefObject<Map<string, number>>;
}): void {
  const {
    phase,
    worldEnabled,
    page,
    outputLocale,
    bucketKey,
    prefetchCacheRef,
    prefetchCandidateCountRef,
  } = args;
  const precomputedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const imageDataUrl = page?.imageDataUrl;
    const nodeId = page?.nodeId;
    if (phase !== "ready" || worldEnabled || !imageDataUrl || !nodeId) return;
    if (!imageDataUrl.startsWith("data:") || precomputedRef.current.has(nodeId)) {
      return;
    }
    precomputedRef.current.add(nodeId);
    const ac = new AbortController();
    void (async () => {
      try {
        const trace = newTraceId();
        const res = await fetch("/api/precompute-candidates", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [TRACE_HEADER]: trace,
          },
          body: JSON.stringify({
            image_data_url: imageDataUrl,
            parent_title: page.title,
            parent_query: page.query,
            output_locale: resolveOutputLocale(outputLocale),
            max_candidates: 8,
          }),
          signal: ac.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as { candidates?: PrecomputeCandidate[] };
        if (!Array.isArray(data.candidates)) return;
        storeCandidates(
          nodeId,
          data.candidates,
          prefetchCacheRef.current,
          prefetchCandidateCountRef.current,
          bucketKey,
        );
        hudEmit("precompute:candidates", {
          node_id: nodeId,
          count: data.candidates.length,
          trace_id: trace,
          t: nowMs(),
        });
      } catch {
        // Best-effort — clicks fall back to on-demand resolution.
      }
    })();
    return () => ac.abort();
  }, [
    phase,
    page?.imageDataUrl,
    page?.nodeId,
    page?.title,
    page?.query,
    outputLocale,
    bucketKey,
    worldEnabled,
    prefetchCacheRef,
    prefetchCandidateCountRef,
  ]);
}
