import type { GenerateFinalEvent } from "@openflipbook/config";

import { readFileAsDataUrl } from "@/app/play/_lib/play-helpers";
import { EXAMPLES, examplePicture, type ExamplePage } from "@/lib/examples";

/** What the start page asked for: a typed question (?q=) or a finished page (?example=). */
export function startQuestion(address: string): { question: string; example?: ExamplePage | undefined } {
  const params = new URLSearchParams(address);
  const example = EXAMPLES.find((page) => page.id === params.get("example"));
  return { question: example?.question ?? params.get("q")?.trim() ?? "", example };
}

/** A finished page as the first page of a new book. No model works for it. */
export async function openExample(page: ExamplePage, sessionId: string): Promise<GenerateFinalEvent> {
  const picture = await fetch(examplePicture(page)).catch(() => null);
  if (!picture?.ok) throw new Error("Could not open this example. Load the page again.");
  return {
    type: "final",
    session_id: sessionId,
    page_title: page.title,
    lesson: page.lesson,
    image_data_url: await readFileAsDataUrl(await picture.blob()),
    // The first examples were painted from words, and the newer ones over a pencil plan.
    image_model: `openai/gpt-image-2.6/flare/${page.lesson.drawing ? "edit" : "text-to-image"}`,
    prompt_author_model: `google/gemini-${page.lesson.drawing ? "3.8" : "3.7"}-flash`,
    final_prompt: "",
  };
}
