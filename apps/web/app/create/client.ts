import type { GenerateEvent, GenerateFinalEvent, GenerateRequestBody } from "@openflipbook/config";
import { projectCost } from "@/lib/cost-estimate";
import { buildMaskPng } from "@/lib/edit-mask";
import { placeScenesEnabled } from "@/lib/place-scene-enabled";
import { sseData } from "@/lib/sse";
import { newTraceId } from "@/lib/trace";
import { center, type Addition, type Leaf } from "@/components/fieldbook/book";
import { panoramaTrack } from "@/components/fieldbook/camera/track";
import { cropImage, decode, importArt } from "@/components/fieldbook/images";
import { localPage, promptLimit, type Client, type Request } from "@/components/fieldbook/workflow";
import { newSessionId, persistNode, EDIT_REGION_ENABLED, type PersistBody } from "../play/_lib/play-helpers";
import { buildPersistPayload, fetchGenerateStream } from "../play/_lib/generate-stream";

function mode(intent: Request["intent"]) {
  if (intent === "start") return "query";
  if (intent === "edit" || intent === "wider" || intent === "view") return "edit";
  return "tap";
}

function render(intent: Request["intent"]) {
  if (intent === "inside") return "place_scene";
  if (intent === "closer") return "place_closeup";
  return "explainer";
}
function viewBody(
  input: Extract<Request, { intent: "view" }>,
  parent: GenerateRequestBody,
): GenerateRequestBody {
  const body = { ...parent, query: input.title, edit_instruction: input.prompt };
  if (input.frame)
    return {
      ...body,
      image: input.frame,
      condition_image_urls: [input.source.image],
      condition_roles: ["style"],
    };
  return body;
}

export function generateBody(input: Request, projectId: string): GenerateRequestBody {
  const { source, intent, prompt } = input;
  if (prompt.length > promptLimit(intent))
    throw new Error("Shorten the instructions before you generate this page.");
  const origin = source?.origin ?? { session: "session_" + projectId, node: "" };
  const base: GenerateRequestBody = {
    mode: mode(intent),
    query: prompt,
    session_id: origin.session,
    current_node_id: origin.node,
    aspect_ratio: "16:9",
    image_tier: "balanced",
    verify: true,
    skip_draft: true,
    max_attempts: 1,
    web_search: false,
  };
  if (!source) return base;
  const parent = { ...base, image: source.image, parent_title: source.title, parent_query: source.title };
  if (intent === "view") return viewBody(input, parent);
  if (base.mode === "edit") return { ...parent, edit_instruction: prompt };
  const { x, y } = source.rect ? center(source.rect) : { x: 0.5, y: 0.5 };
  return { ...parent, click: { x_pct: x, y_pct: y }, click_hint: prompt, render_mode: render(intent) };
}
async function withReferences(body: GenerateRequestBody, input: Request) {
  const rect = input.source?.rect;
  if (input.intent === "view" && rect && !input.frame)
    return {
      ...body,
      condition_image_urls: [await cropImage(input.source.image, rect)],
      condition_roles: ["style"],
    };
  if (!EDIT_REGION_ENABLED || !body.image || input.intent !== "edit" || !rect) return body;
  const image = await decode(body.image);
  return { ...body, edit_region: rect, edit_mask: await buildMaskPng(image.width, image.height, rect) };
}
export async function readResult(stream: ReadableStream<Uint8Array>, session: string) {
  for await (const data of sseData(stream)) {
    const event = JSON.parse(data) as GenerateEvent;
    if (event.type === "error") throw new Error(event.message);
    if (event.type !== "final") continue;
    if (event.session_id !== session) throw new Error("Cannot match the result to this project.");
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(event.image_data_url)) break;
    return event;
  }
  throw new Error("The service did not return a picture.");
}
async function store(payload: PersistBody, key: string, signal: AbortSignal) {
  const result = await persistNode(payload, key, signal);
  if (!result?.id) throw new Error("Cannot save this page. Check My Worlds before you try again.");
  return { node: result.id, session: payload.session_id };
}
async function save(page: Leaf, signal: AbortSignal) {
  return store(
    {
      session_id: newSessionId(),
      parent_id: null,
      query: page.title,
      page_title: page.title,
      image_data_url: page.image,
      image_model: "user-upload",
      prompt_author_model: "user-upload",
      aspect_ratio: "16:9",
      final_prompt: "",
    },
    newTraceId(),
    signal,
  );
}
async function source(node: string) {
  const id = encodeURIComponent(node);
  const [meta, image] = await Promise.all([fetch("/api/nodes/" + id), fetch("/api/image/" + id)]);
  if (!meta.ok || !image.ok) throw new Error("Cannot open this picture. Check your access in My Worlds.");
  const item = await meta.json();
  if (item.id !== node || !item.session_id) throw new Error("Cannot match this picture to its world.");
  return {
    ...localPage(await importArt(await image.blob()), item.page_title),
    origin: { node, session: item.session_id },
  };
}
function savedDirection(input: Extract<Request, { intent: "view" }>) {
  if (!input.cameraPin) return {};
  const rect = input.source.rect;
  return { cameraPin: input.cameraPin, cameraAim: rect ? center(rect) : { x: 0.5, y: 0.5 } };
}
function resultPage(input: Request, final: GenerateFinalEvent): Addition {
  const title = input.intent === "view" ? input.title : final.page_title;
  const page = { ...localPage(final.image_data_url, title), intent: input.intent, note: input.prompt };
  if (input.intent !== "view") return page;
  const panorama = input.angle === "panorama";
  return {
    ...page,
    space: "generated",
    ...savedDirection(input),
    ...(panorama ? { tracks: { panorama: panoramaTrack() } } : {}),
    note: panorama
      ? "Look around the generated panorama. Check the edges before you film a pan."
      : "This is a new image from your reference. Select a detail or generate another view from this picture.",
  };
}

export const client: Client = {
  source,
  save,
  sketch:
    process.env.NEXT_PUBLIC_SKETCH_ENABLED === "1" ||
    (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_SKETCH_ENABLED !== "0"),
  world: placeScenesEnabled(),
  price(intent) {
    const range = projectCost(
      { tier: "balanced", verify: true, maxAttempts: 1, editScope: "whole" },
      mode(intent),
    );
    return "$" + (Math.ceil(range.high * 100) / 100).toFixed(2);
  },
  async generate(input, signal, projectId) {
    const body = await withReferences(generateBody(input, projectId), input);
    signal.throwIfAborted();
    const trace = newTraceId();
    const final = await readResult(await fetchGenerateStream(body, trace, signal), body.session_id);
    signal.throwIfAborted();
    const payload: PersistBody = buildPersistPayload(final, body, final.sources ?? [], null);
    if (input.intent === "related" && payload.parent_id) {
      payload.relation = "expand";
      payload.scale = "peer";
    }
    const page = resultPage(input, final);
    if (input.intent === "view") payload.page_title = page.title;
    return { page, save: (ac) => store(payload, trace, ac) };
  },
};
