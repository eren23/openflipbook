import { describe, it, expect } from "vitest";
import { generateBody as bodyForProject, readResult, client } from "@/app/create/client";
import { current, makeBook, area } from "@/components/fieldbook/book";
import { aimAt, viewRequest } from "@/components/fieldbook/view-request";
import { localPage } from "@/components/fieldbook/workflow";

const generateBody = (request: Parameters<typeof bodyForProject>[0]) =>
  bodyForProject(request, "stable-project");
const image = "data:image/png;base64,AAAA";
const source = current(
  makeBook({
    ...localPage(image, "Bridge"),
    rect: area(0.4, 0.6, 0.1, 0.2),
    origin: { session: "s1", node: "node-1" },
  }),
);
const event = { type: "final", session_id: "s1", image_data_url: image };
function stream(...events: unknown[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const e of events)
        controller.enqueue(new TextEncoder().encode("data: " + JSON.stringify(e) + "\n\n"));
      controller.close();
    },
  });
}
describe("Create generation", () => {
  it("keeps local retries in the same billing session", () => {
    const input = { intent: "start" as const, prompt: "same" };
    expect(generateBody(input).session_id).toBe("session_stable-project");
    expect(generateBody({ ...input, prompt: "retry" }).session_id).toBe(generateBody(input).session_id);
    expect(bodyForProject(input, "another").session_id).not.toBe(generateBody(input).session_id);
    expect(generateBody({ intent: "edit", prompt: "new", source }).session_id).toBe("s1");
  });
  it("quotes the whole image cost before an edit or a wider view", () => {
    expect(client.price("edit")).toBe("$0.16");
    expect(client.price("wider")).toBe("$0.16");
  });
  it("stops oversized tap instructions before any provider call", () => {
    expect(generateBody({ source, intent: "inside", prompt: "x".repeat(240) }).click_hint).toHaveLength(240);
    expect(() => generateBody({ source, intent: "inside", prompt: "x".repeat(241) })).toThrow("Shorten");
  });
  it("projects one verified attempt and does not request automatic retries", () => {
    const request = generateBody({ intent: "start", prompt: "Ocean" });
    expect(request).toMatchObject({
      mode: "query",
      verify: true,
      max_attempts: 1,
      image_tier: "balanced",
      current_node_id: "",
    });
    expect(request.image).toBeUndefined();
    expect(client.price("start")).toMatch(/^\$0\.\d\d$/);
  });
  it.each(["explain", "explore", "related", "inside", "closer"] as const)(
    "sends the source and focus for %s",
    (intent) => {
      const body = generateBody({ intent, source, prompt: "target" });
      expect(body).toMatchObject({
        mode: "tap",
        click: { x_pct: 0.4, y_pct: 0.6 },
        image,
        current_node_id: "node-1",
        session_id: "s1",
        click_hint: "target",
      });
      expect(body.render_mode).toBe(
        {
          inside: "place_scene",
          closer: "place_closeup",
          explain: "explainer",
          explore: "explainer",
          related: "explainer",
        }[intent],
      );
    },
  );
  it.each(["edit", "wider"] as const)(
    "keeps %s as a new composition without reparenting a saved world",
    (intent) => {
      expect(generateBody({ intent, source, prompt: "another sky" })).toMatchObject({
        mode: "edit",
        edit_instruction: "another sky",
        image,
      });
    },
  );
  it("sends a map pin and a separate subject with one whole-picture attempt", () => {
    const input = viewRequest(source, "panorama", "Preserve the iron arch.", { x: 0.1, y: 0.95 });
    expect(input.angle).toBe("panorama");
    expect(input.cameraPin).toEqual({ x: 0.1, y: 0.95 });
    const body = generateBody(input);
    expect(body).toMatchObject({
      mode: "edit",
      session_id: "s1",
      current_node_id: "node-1",
      image,
      verify: true,
      max_attempts: 1,
    });
    expect(body.edit_instruction).toContain("10% across and 95% down");
    expect(body.edit_instruction).toContain("40% across and 60% down");
    expect(body.edit_instruction).toContain("equirectangular");
    expect(body.edit_instruction).toContain("Preserve the iron arch.");
    expect(body.edit_region).toBeUndefined();
    expect(client.price("view")).toBe(client.price("edit"));
  });
  it("aims a full frame along a corridor without changing the map selection", () => {
    const other = aimAt(source, { x: 0.67, y: 0.4 });
    const input = viewRequest(other, "along", "A covered arcade", { x: 0.12, y: 0.8 });
    const body = generateBody(input);
    expect(body.edit_instruction).toContain("67% across and 40% down");
    expect(body.edit_instruction).toContain("12% across and 80% down");
    expect(body.edit_instruction).toContain("Follow its bends");
    expect(body.edit_instruction).not.toContain("equirectangular");
    expect(source.rect).toEqual(area(0.4, 0.6, 0.1, 0.2));
    expect(body.max_attempts).toBe(1);
  });
  it("uses the current camera frame as composition and its source as a separate reference", () => {
    const frame = "data:image/png;base64,BBBB";
    const body = generateBody(viewRequest(source, "frame", "Blue hour", undefined, frame));
    expect(body).toMatchObject({
      image: frame,
      condition_image_urls: [source.image],
      condition_roles: ["style"],
    });
    expect(body.edit_instruction).toContain("Preserve this camera angle");
    expect(body.edit_instruction).not.toContain("across and");
    expect(() => generateBody(viewRequest(source, "room", "x".repeat(1000)))).toThrow("Shorten");
  });
  it("only accepts one final picture for the active session", async () => {
    await expect(readResult(stream({ type: "phase" }, event), "s1")).resolves.toEqual(event);
    await expect(readResult(stream(event), "other")).rejects.toThrow();
    await expect(readResult(stream({ type: "error", message: "blocked" }), "s1")).rejects.toThrow("blocked");
    await expect(
      readResult(stream({ ...event, image_data_url: "https://example.org" }), "s1"),
    ).rejects.toThrow();
    await expect(readResult(stream(), "s1")).rejects.toThrow();
  });
  it("keeps a picture when the connection breaks after it", async () => {
    const broken = new ReadableStream<Uint8Array>({
      start: (c) => c.enqueue(new TextEncoder().encode("data: " + JSON.stringify(event) + "\n\n")),
      pull: (c) => c.error(new Error("reset")),
    });
    await expect(readResult(broken, "s1")).resolves.toEqual(event);
    await expect(readResult(stream(event, { type: "error", message: "late" }), "s1")).resolves.toEqual(event);
  });
});
