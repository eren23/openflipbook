import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WaitingTime } from "./WaitingTime";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const wait = (seconds: number) => act(() => vi.advanceTimersByTime(seconds * 1000));

it("shows a clock only when the wait gets long", () => {
  render(<WaitingTime />);
  wait(9);
  expect(screen.queryByTestId("waiting-time")).toBeNull();
  wait(3);
  expect(screen.getByTestId("waiting-time").textContent).toBe("0:12");
  wait(60);
  expect(screen.getByTestId("waiting-time").textContent).toBe("1:12");
});
