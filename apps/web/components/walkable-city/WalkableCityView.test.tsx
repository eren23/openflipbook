import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDemoCityInput, compileUnifiedWorld } from "@/lib/unified-world";
import WalkableCityView from "./WalkableCityView";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("WalkableCityView", () => {
  it("renders landmarks, controls, and graceful WebGL fallback when canvas has no GPU", () => {
    const spec = compileUnifiedWorld(buildDemoCityInput());
    render(<WalkableCityView spec={spec} initialPlates={[]} focusLandmarkId="geo_observatory" />);

    expect(screen.getByRole("heading", { name: /Meridian Harbor/ })).toBeTruthy();
    expect(screen.getByText("Starlight Conservatory")).toBeTruthy();
    expect(screen.getByText("High Watch Spire")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /High Watch Spire/ }));
    expect(screen.getByRole("status").textContent).toContain("High Watch Spire");

    fireEvent.click(screen.getByRole("button", { name: /Fly City Overview/ }));
    expect(screen.getByRole("button", { name: /Drop to 1\.7 m Eye Level/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Painted walls: ON/ }));
    expect(screen.getByRole("button", { name: /Painted walls: OFF/ })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Time of day"), { target: { value: "night" } });
    fireEvent.click(screen.getByRole("button", { name: /Rain: OFF/ }));
    expect(screen.getByRole("button", { name: /Rain: ON/ })).toBeTruthy();

    fireEvent.keyDown(window, { code: "KeyV" });
    fireEvent.keyUp(window, { code: "KeyV" });
  });
});
