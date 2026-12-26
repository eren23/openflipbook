import type { GenerateEvent } from "@openflipbook/config";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { usePlayClipAndDescent, type UsePlayClipAndDescentOptions } from "@/app/play/_hooks/usePlayClipAndDescent";
import { keepFailedMark } from "@/app/play/_hooks/usePlayGenerate";
import { buildStrokeTapBody, type UsePlayImageInteractionsOptions } from "@/app/play/_hooks/usePlayImageInteractions";
import { usePlayWorldActions, type UsePlayWorldActionsOptions } from "@/app/play/_hooks/usePlayWorldActions";
import { FAILED_CHECK_MSG, type Page } from "@/lib/session-pages";

const failed = {
  nodeId: "bad", sessionId: "s", query: "q", title: "t", imageDataUrl: "data:image/png;base64,AA==",
  parentId: "p", viewVerdict: { accepted: false } as NonNullable<Page["viewVerdict"]>,
} satisfies Page;
const anyOptions = <T,>(known: Partial<T>) => new Proxy(known as object, {
  get: (target, key: string) => key in target ? (target as Record<string, unknown>)[key]
    : key.endsWith("Ref") ? { current: new Set() } : key.startsWith("set") ? vi.fn() : undefined,
}) as T;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a picture that failed its check is not a source", () => {
  const chip = { text: FAILED_CHECK_MSG, revertTo: "p" };

  it("is not expanded or zoomed out", () => {
    const setEditVerdictChip = vi.fn();
    const startBloom = vi.fn();
    const { result } = renderHook(() => usePlayWorldActions(anyOptions<UsePlayWorldActionsOptions>({
      page: failed, phase: "ready", setEditVerdictChip, startBloom, sessionId: "s",
      history: { items: [], trail: [], trailIdx: 0 }, worldEntities: [], geoEntities: [],
    })));
    result.current.triggerExpand();
    result.current.handleAscend();
    expect(startBloom).not.toHaveBeenCalled();
    expect(setEditVerdictChip.mock.calls).toEqual([[chip], [chip]]);
  });

  it("makes no clip", async () => {
    const fetched = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetched);
    const setEditVerdictChip = vi.fn();
    const startObjectClipRef: UsePlayClipAndDescentOptions["startObjectClipRef"] = { current: null };
    const { result } = renderHook(() => usePlayClipAndDescent(anyOptions<UsePlayClipAndDescentOptions>({
      page: failed, sessionId: "s", historyItems: [{ ...failed, nodeId: "p", viewVerdict: null }],
      setEditVerdictChip, startObjectClipRef,
    })));
    result.current.descendClip();
    result.current.connectStream();
    startObjectClipRef.current!({ x_pct: 0.5, y_pct: 0.5, subject: "a", action: "b" }, "data:x", "t");
    expect(fetched).not.toHaveBeenCalled();
    expect(setEditVerdictChip).toHaveBeenCalledWith(chip);
  });

  it("stays marked after an edit until a check passes", () => {
    const evt = { type: "final" } as GenerateEvent;
    const edit = { mode: "edit", current_node_id: "bad" } as Parameters<typeof keepFailedMark>[1];
    expect(keepFailedMark(evt, edit, failed)).toMatchObject({ view_verdict: failed.viewVerdict });
    const passed = { ...evt, view_verdict: { accepted: true } } as GenerateEvent;
    expect(keepFailedMark(passed, edit, failed)).toBe(passed);
    expect(keepFailedMark(evt, edit, { ...failed, checkWaived: true })).toBe(evt);
  });
});

it("tells the backend what kind of picture a drawn stroke was made on", () => {
  const body = buildStrokeTapBody(
    { ...failed, viewVerdict: null }, "data:a", { x_pct: 0.5, y_pct: 0.5 }, "data:b",
    anyOptions<UsePlayImageInteractionsOptions>({ history: { items: [], trail: [], trailIdx: 0 }, styleAnchor: null, loopWire: {} }),
  );
  expect(body.source_kind).toBe("ground");
});
