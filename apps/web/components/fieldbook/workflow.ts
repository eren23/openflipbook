import type { Addition, Leaf, Origin, ExploreIntent } from "./book";
import type { ViewRequest } from "./view-request";
import type { SceneKind } from "./camera/track";
export type PageIntent = Exclude<ExploreIntent, "camera" | "view">;
export type Request = { intent: PageIntent; prompt: string; source?: Leaf } | ViewRequest;
export function promptLimit(intent: Request["intent"]) {
  return ["start", "edit", "wider", "view"].includes(intent) ? 1000 : 240;
}
export type Draft = { page: Addition; save: (signal: AbortSignal) => Promise<Origin> };
export type Client = {
  sketch: boolean;
  world: boolean;
  source: (node: string) => Promise<Addition>;
  save: (page: Leaf, signal: AbortSignal) => Promise<Origin>;
  price: (intent: Request["intent"]) => string;
  generate: (input: Request, signal: AbortSignal, projectId: string) => Promise<Draft>;
};
export type Panel =
  | "upload"
  | "start"
  | "library"
  | "photo"
  | "route"
  | "draw"
  | "mark"
  | "compare"
  | "more"
  | "tools"
  | "director"
  | "prompt"
  | "review"
  | "notes"
  | "study"
  | "guide";
export type Camera = { scene: SceneKind; depth?: string };
export type Action =
  | "crop"
  | "layout"
  | "enter"
  | "panorama"
  | "director"
  | "visit"
  | "learn"
  | "depth"
  | "more"
  | "mark"
  | "tools"
  | "notes"
  | "study"
  | "guide"
  | PageIntent;
export function suggested(action: PageIntent, page: Leaf) {
  const detail = page.subject || page.title;
  const prompts = {
    start: "",
    explain: "Explain how " + detail + " works with an illustrated diagram. Show the important parts.",
    explore: "Explore " + detail + " in detail. Follow one interesting question raised by this page.",
    closer: "Show a closer view of " + detail + ". Preserve its shape, materials and surroundings.",
    inside: "Imagine the interior of " + detail + " using the visible architecture as a reference.",
    wider: "Imagine a wider composition around " + page.title + ". Keep the original subject visible.",
    related: "Connect " + detail + " to a different idea. Illustrate what they have in common.",
    edit: "Change " + detail + " to ",
  };
  return prompts[action];
}
export function localPage(image: string, title: string): Addition {
  return {
    image,
    title: title.trim().slice(0, 160) || "Untitled",
    intent: "start",
    note: "Tap a subject or drag a box around it. Name the selection to guide your next view.",
  };
}
export function message(e: unknown) {
  return e instanceof Error ? e.message : "Cannot open this page. Try a different file.";
}
