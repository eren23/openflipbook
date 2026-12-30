import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { CostChip, SpeedPreset } from "./SpeedPreset";

const BALANCED = { maxAttempts: 2, verify: true };

function setup(over: Partial<Parameters<typeof SpeedPreset>[0]> = {}) {
  const setImageTier = vi.fn();
  const setKnobs = vi.fn();
  render(
    <SpeedPreset
      busy={false}
      imageTier="balanced"
      setImageTier={setImageTier}
      knobs={BALANCED}
      setKnobs={setKnobs}
      next="tap"
      {...over}
    />,
  );
  return { setImageTier, setKnobs };
}

const chip = (over: Partial<Parameters<typeof CostChip>[0]> = {}) => {
  render(<CostChip imageTier="balanced" knobs={BALANCED} next="tap" {...over} />);
  return screen.getByTestId("cost-chip");
};

describe("SpeedPreset", () => {
  it("highlights the preset the current tier+knobs amount to", () => {
    setup();
    expect(
      screen.getByRole("button", { name: "balanced" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen.getByRole("button", { name: "fast" }).getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("a preset click sets BOTH stores — tier and loop knobs", () => {
    const { setImageTier, setKnobs } = setup();
    fireEvent.click(screen.getByRole("button", { name: "quality" }));
    expect(setImageTier).toHaveBeenCalledWith("pro");
    expect(setKnobs).toHaveBeenCalledWith({ maxAttempts: 3, verify: true });
  });

  it("an off-bundle combo reads as custom", () => {
    setup({ knobs: { maxAttempts: 1, verify: true } });
    expect(screen.getByText("custom")).toBeTruthy();
  });

  it("the chip projects the balanced tap range from docs/COSTS.md", () => {
    expect(chip().textContent).toContain("$0.16–0.32/tap");
  });

  it("names the price of the next page on a page that explains", () => {
    const price = chip({ next: "page" });
    expect(price.textContent).toContain("$0.05/tap");
    expect(price.getAttribute("title")).toContain("tap $0.05");
  });

  it("names the price of a new page before the first one", () => {
    expect(chip({ next: "query" }).textContent).toContain("$0.05–0.25 for a new page");
  });

  it("quotes an edit at the whole-picture price while area selection is off", () => {
    expect(chip().getAttribute("title")).toContain("edit $0.16–0.31");
  });

  it("the chip collapses for the fast un-judged shot", () => {
    expect(chip({ imageTier: "fast", knobs: { maxAttempts: 1, verify: false } }).textContent).toMatch(/\$0\.05\/tap/);
  });

  it("the ⚙ popover exposes the knobs", () => {
    const { setKnobs } = setup();
    fireEvent.click(
      screen.getByRole("button", { name: "Advanced loop controls" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "off" }));
    expect(setKnobs).toHaveBeenCalledWith({ maxAttempts: 2, verify: false });
    fireEvent.click(screen.getByRole("button", { name: "3" }));
    expect(setKnobs).toHaveBeenCalledWith({ maxAttempts: 3, verify: true });
  });
});

describe("session spend chip", () => {
  it("shows the backend's running estimate when present", () => {
    chip({ sessionSpend: 0.48 });
    expect(screen.getByTestId("session-spend").textContent).toContain(
      "session ≈ $0.48",
    );
  });

  it("absent until the first final frame lands", () => {
    chip();
    expect(screen.queryByTestId("session-spend")).toBeNull();
  });
});

describe("dev model dropdown", () => {
  it("absent without NEXT_PUBLIC_DEV_PROVIDERS (the default build)", () => {
    const { setKnobs } = setup({ setDevModel: () => {} });
    fireEvent.click(
      screen.getByRole("button", { name: "Advanced loop controls" }),
    );
    expect(screen.queryByLabelText("Dev image model override")).toBeNull();
    void setKnobs;
  });
});
