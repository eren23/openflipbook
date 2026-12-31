import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import { PlaceChoice } from "./PlaceChoice";

const choice = { places: [{ id: "g1", label: "Crane" }, { id: "g2", label: "Shed" }] as never, click: { x_pct: 0.3, y_pct: 0.4 } };

function props(change: Partial<ComponentProps<typeof PlaceChoice>> = {}): ComponentProps<typeof PlaceChoice> {
  return { placeChoice: choice, setPlaceChoice: vi.fn(), placeIntentRef: { current: null }, dispatchTapAt: vi.fn(), ...change };
}

beforeEach(() => vi.clearAllMocks());

it("taps the same point again for the place that the reader picks", () => {
  const p = props();
  render(<PlaceChoice {...p} />);
  expect(screen.getByRole("dialog", { name: "Choose a place" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Shed" }));
  expect(p.placeIntentRef.current).toEqual({ id: "g2", newView: false });
  expect(p.setPlaceChoice).toHaveBeenCalledWith(null);
  expect(p.dispatchTapAt).toHaveBeenCalledWith(0.3, 0.4);
});

it("closes without a tap on cancel", () => {
  const p = props();
  render(<PlaceChoice {...p} />);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(p.setPlaceChoice).toHaveBeenCalledWith(null);
  expect(p.dispatchTapAt).not.toHaveBeenCalled();
});

it("asks nothing when there is one place only", () => {
  render(<PlaceChoice {...props({ placeChoice: null })} />);
  expect(screen.queryByRole("dialog")).toBeNull();
});
