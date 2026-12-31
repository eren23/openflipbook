import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { useMovingPages } from "./useMovingPages";

afterEach(() => vi.unstubAllGlobals());

it("lets the reader go on, and gives the clip to its page", async () => {
  let answer!: (res: Response) => void;
  const send = vi.fn(() => new Promise<Response>((done) => { answer = done; }));
  vi.stubGlobal("fetch", send);
  const onLoop = vi.fn(), onError = vi.fn(), onSpend = vi.fn();
  const { result } = renderHook(() => useMovingPages({ onLoop, onError, onSpend }));

  act(() => void result.current.move("one"));
  expect(send).toHaveBeenCalledWith("/api/nodes/one/loop", { method: "POST" });
  expect([result.current.isMaking("one"), result.current.isMaking("two"), result.current.isMaking(null)]).toEqual([true, false, false]);
  await act(async () => answer(Response.json({ loop: "s1/loops/one.mp4", session_spend_estimate: 0.29 })));
  expect(onLoop).toHaveBeenCalledWith("one", "s1/loops/one.mp4");
  expect(onSpend).toHaveBeenCalledWith(0.29); // the price meter counts the clip at once
  expect(result.current.isMaking("one")).toBe(false);

  act(() => void result.current.move("two", true));
  expect(send).toHaveBeenLastCalledWith("/api/nodes/two/loop?again=1", { method: "POST" });
  await act(async () => answer(Response.json({ error: "daily cap reached" }, { status: 429 })));
  expect(onError).toHaveBeenCalledWith("daily cap reached");
  expect(onLoop).toHaveBeenCalledOnce();
  expect(onSpend).toHaveBeenCalledOnce();
});
