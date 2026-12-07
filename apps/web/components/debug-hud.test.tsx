import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { emit } from "@/lib/trace";
import DebugHud from "./debug-hud";

describe("DebugHud", () => {
  afterEach(() => {
    cleanup();
    window.localStorage.removeItem("flipbookDebug");
  });

  it("stays hidden when debug flag is off", () => {
    const { container } = render(<DebugHud />);
    expect(container.textContent).toBe("");
  });

  it("renders telemetry events when enabled and can be turned off", () => {
    window.localStorage.setItem("flipbookDebug", "1");
    render(<DebugHud />);
    expect(screen.getByText("debug HUD")).toBeTruthy();

    act(() => {
      emit("trace:set", { id: "trace-abc" });
      emit("sse:status", { stage: "plan", subject: "Harbor", page_title: "Old Harbor", t: 100 });
      emit("sse:final", { t: 250 });
      emit("sse:error", {});
      emit("image:decode", { ms: 42.4 });
      emit("morph:end", { duration_ms: 118.2 });
      emit("prefetch:hit", {});
      emit("prefetch:miss", {});
      emit("prefetch:inflight", { n: 2 });
      emit("layout:suppressed", {});
      emit("world:extracted", {
        added: 2,
        updated: 1,
        added_entities: [{ name: "Tower" }, { name: "Dock" }],
        updated_entities: [{ name: "Pier" }],
        dur_ms: 88,
        t: 300,
      });
      emit("world:extract_error", { status: 502, t: 350 });
    });

    expect(screen.getByText("trace-abc")).toBeTruthy();
    expect(screen.getByText("decode 42ms")).toBeTruthy();
    expect(screen.getByText("morph 118ms")).toBeTruthy();
    expect(screen.getByText("prefetch 50% (1/2)")).toBeTruthy();
    expect(screen.getByText("inflight 2")).toBeTruthy();
    expect(screen.getByText("steer-drop 1")).toBeTruthy();
    expect(screen.getByText(/Tower, Dock, Pier/)).toBeTruthy();
    expect(screen.getByText("extract err: HTTP 502")).toBeTruthy();

    fireEvent.click(screen.getByText("off"));
    expect(window.localStorage.getItem("flipbookDebug")).toBe("0");
    expect(screen.queryByText("debug HUD")).toBeNull();
  });
});
