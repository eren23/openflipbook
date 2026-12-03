import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CachedDepthParallaxPreview from "./CachedDepthParallaxPreview";

describe("CachedDepthParallaxPreview", () => {
  it("renders read-only cached-depth parallax with zero network calls and updates step/turn controls", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const w = 16, h = 12, n = w * h;
    const rgb = Uint8Array.from({ length: n * 3 }, (_, i) => (i * 17) % 256);
    const depth = new Uint8Array(n).fill(128);

    render(<CachedDepthParallaxPreview imageRgb={rgb} depthGray={depth} width={w} height={h} maxTz={0.25} maxYawDegrees={10} />);

    expect(screen.getByTestId("cached-depth-parallax-preview")).toBeTruthy();
    expect(screen.getByText(/Read-only cached depth · no model call/)).toBeTruthy();

    const stepInput = screen.getByLabelText("Preview forward step") as HTMLInputElement;
    const turnInput = screen.getByLabelText("Preview horizontal turn") as HTMLInputElement;
    // Bounds are strictly clamped to safe copy-first envelope (<= 0.12 tz, <= 3 deg).
    expect(Number(stepInput.max)).toBe(0.12);
    expect(Number(turnInput.max)).toBe(3);

    fireEvent.change(stepInput, { target: { value: "0.08" } });
    expect(screen.getByText("Step (0.08)")).toBeTruthy();

    fireEvent.change(turnInput, { target: { value: "2" } });
    expect(screen.getByText("Turn (2.0°)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByText("Step (0.00)")).toBeTruthy();
    expect(screen.getByText("Turn (0.0°)")).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
