import { beforeEach, expect, it, vi } from "vitest";

import { EXAMPLES, examplePicture } from "@/lib/examples";

import { openExample, startQuestion } from "./start-question";

const page = EXAMPLES[1]!;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Blob(["paint"], { type: "image/jpeg" }))));
});

it("reads what the start page asked for", () => {
  expect(startQuestion("?q=%20How%20do%20magnets%20work%3F%20")).toEqual({ question: "How do magnets work?", example: undefined });
  expect(startQuestion(`?example=${page.id}`)).toEqual({ question: page.question, example: page });
  expect(startQuestion("?example=nothing")).toEqual({ question: "", example: undefined });
  expect(startQuestion("")).toEqual({ question: "", example: undefined });
});

it("opens an example as a finished page of a new book", async () => {
  expect(await openExample(page, "s")).toMatchObject({
    type: "final", session_id: "s", page_title: page.title, lesson: page.lesson, image_data_url: "data:image/jpeg;base64,cGFpbnQ=",
  });
  expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([examplePicture(page)]);
});

it("says so when the picture is not there", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response("gone", { status: 404 }));
  await expect(openExample(page, "s")).rejects.toThrow("Could not open this example");
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  await expect(openExample(page, "s")).rejects.toThrow("Could not open this example");
});
