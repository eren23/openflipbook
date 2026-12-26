import { describe, expect, it } from "vitest";
import { readCapped } from "./capped-body";

describe("readCapped", () => {
  it("stops at the limit, before the body ends", async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({ pull: (c) => c.enqueue(new Uint8Array(4).fill(++sent)) });
    const req = new Request("http://test", { method: "POST", body: endless, duplex: "half" } as RequestInit);
    expect(await readCapped(req, 10)).toBeNull();
    expect(sent).toBeLessThan(10);
  });

  it("returns a body within the limit", async () => {
    expect(await readCapped(new Request("http://test", { method: "POST", body: "abc" }), 3)).toBe("abc");
  });
});
