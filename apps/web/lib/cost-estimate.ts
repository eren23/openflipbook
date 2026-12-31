// The cost projection behind the speed preset's chip — the number you see
// BEFORE you spend it. Price constants are mirrored from docs/COSTS.md
// (June 2026, fal model pages + OpenRouter); the vitest next door pins the
// projections to that doc's headline per-operation numbers so the two can't
// silently drift apart. Honest ranges, not false precision: `low` is the
// accept-at-one outcome, `high` is every retry spent.

import type { ImageTier } from "@openflipbook/config";

import { PLANS_AHEAD, WORDS_AHEAD } from "@/lib/lesson-words";

/** "page" is the next page of a page that explains, and "ahead" is the same with paint ahead.
 *  "tap" is a step into a place. */
export type CostAction = "tap" | "edit" | "query" | "page" | "ahead";

export interface CostBundle {
  tier: ImageTier;
  /** What an edit repaints. An area goes to the fill model, a whole picture to the image model of the tier. */
  editScope?: "region" | "whole";
  /** Judged-loop attempts, clamped server-side to [1, 4]. */
  maxAttempts: number;
  /** false -> the judged loops are skipped (one un-judged shot). */
  verify: boolean;
  /** "Plan ahead": the next pages of a page that explains are written with it. */
  planAhead?: boolean;
}

export interface CostRange {
  low: number;
  high: number;
}

// fal — the dollar driver (docs/COSTS.md "The models we call").
const IMAGE_PRICE: Record<ImageTier, number> = {
  fast: 0.039, // nano-banana
  balanced: 0.15, // nano-banana-pro
  pro: 0.24, // riverflow-v2.5-pro
};
// A typed text paints a new picture: a map or scene, or a page that explains.
const FRESH_PRICE: Record<ImageTier, number> = { ...IMAGE_PRICE, balanced: 0.0675 }; // seedream v5 pro
const PAGE_PRICE: Record<ImageTier, number> = { ...IMAGE_PRICE, balanced: 0.04 }; // gpt-image-2.6 flare, over the pencil plan
/** The writer of a page and its pencil plan: gemini-3.8-flash, about 2000 tokens. */
export const WRITER = 0.0075;
/** A better model draws the plan of a first page: claude-sonnet-5.6, $0.02 more (18 real plans). */
const FIRST_PLAN: Record<ImageTier, number> = { fast: 0, balanced: 0.02, pro: 0 };
// flux-pro/v1/fill $0.05/MP ≈ $0.10 per mask edit at 16:9.
const INPAINT_PRICE = 0.1;
// One Gemini Flash round-trip (judge / VLM / planner) — pennies that stack
// up in COUNT, not dollars.
const VLM_CALL = 0.0015;
/** A page moves: 5 s of minimax/h3-max-turbo at 768P, ordered once. */
export const LOOP_PRICE = 0.2;
// A typed place gets a plan in meters ($0.16) and another painter (~$0.08).
const PLANNED_PLACE_PRICE = 0.24;

// Per-operation call counts (docs/COSTS.md "What each operation costs").
const TAP_VLM_FIRST = 9; // click + plan + 4 judges + 3 extraction
const TAP_VLM_RETRY = 4; // 4 more judges per extra attempt
const TAP_VLM_UNJUDGED = 5; // click + plan + 3 extraction, no judges
const EDIT_VLM_FIRST = 5; // polish + 2 judges + 2 extraction
const EDIT_VLM_RETRY = 2; // 2 more judges per extra attempt
const EDIT_VLM_UNJUDGED = 3; // polish + 2 extraction
const QUERY_VLM = 4; // plan + extract + detect + view

/** A typed text is never looped. Its range goes from a page that explains to a planned place. */
function freshCost(tier: ImageTier, plans: number): CostRange {
  const place = tier === "fast" ? 0 : PLANNED_PLACE_PRICE;
  const low = PAGE_PRICE[tier] + WRITER + FIRST_PLAN[tier] + plans;
  return { low, high: Math.max(low, Math.max(FRESH_PRICE[tier], place) + QUERY_VLM * VLM_CALL) };
}

/** A picture that judges look at: the first attempt can be good, or all attempts are used. */
function judgedCost(bundle: CostBundle, price: number, first: number, retry: number, unjudged: number): CostRange {
  if (!bundle.verify) return point(price + unjudged * VLM_CALL);
  const attempts = Math.max(1, Math.min(4, Math.round(bundle.maxAttempts)));
  return { low: price + first * VLM_CALL, high: attempts * price + (first + (attempts - 1) * retry) * VLM_CALL };
}

/** Projected dollar range for one action under the bundle. */
export function projectCost(bundle: CostBundle, action: CostAction): CostRange {
  const image = IMAGE_PRICE[bundle.tier];
  const nextPage = PAGE_PRICE[bundle.tier] + WRITER;
  const plansOf = (words: number) => (bundle.planAhead ? words * WRITER : 0);
  switch (action) {
    case "page":
      return point(nextPage + plansOf(PLANS_AHEAD));
    case "ahead":
      // Pages ahead, and one look for the words in the picture. The page itself can be there already.
      return { low: WORDS_AHEAD * nextPage + VLM_CALL, high: (WORDS_AHEAD + 1) * nextPage + plansOf(PLANS_AHEAD - WORDS_AHEAD) + VLM_CALL };
    case "query":
      return freshCost(bundle.tier, plansOf(PLANS_AHEAD));
    case "tap":
      return judgedCost(bundle, image, TAP_VLM_FIRST, TAP_VLM_RETRY, TAP_VLM_UNJUDGED);
    case "edit":
      return judgedCost(bundle, bundle.editScope === "whole" ? image : INPAINT_PRICE, EDIT_VLM_FIRST, EDIT_VLM_RETRY, EDIT_VLM_UNJUDGED);
  }
}

/** "$0.16–0.32", or "$0.05" when the range collapses. Two decimals — the
 * projection is honest to about a cent, no further. */
export function formatCostRange(range: CostRange): string {
  const lo = dollars(range.low);
  const hi = dollars(range.high);
  return lo === hi ? `$${lo}` : `$${lo}–${hi}`;
}

function point(value: number): CostRange {
  return { low: value, high: value };
}

function dollars(value: number): string {
  return value.toFixed(2);
}
