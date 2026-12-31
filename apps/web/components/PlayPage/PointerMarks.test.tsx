import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

vi.mock("@/components/PlayPage/ClickDetailPopover", () => ({
  default: (p: { xPx: number; yPx: number; onConfirm: (r: string) => void; onCancel: () => void }) => (
    <div>
      view form at {p.xPx},{p.yPx}
      <button type="button" onClick={() => p.onConfirm("from the quay")}>Take this view</button>
      <button type="button" onClick={p.onCancel}>Leave</button>
    </div>
  ),
}));

import { PointerMarks } from "./PointerMarks";

function props(change: Partial<ComponentProps<typeof PointerMarks>> = {}): ComponentProps<typeof PointerMarks> {
  return {
    imgFailed: false, hoverPos: null, phase: "ready", editMode: false, clipStatus: "off", clickRipple: null, blankTap: null,
    hintPrompt: null, setHintPrompt: vi.fn(), clickDetail: null, setClickDetail: vi.fn(), imgRef: { current: null }, ...change,
  };
}
const at = { xPx: 40, yPx: 60, key: 1 };

beforeEach(() => vi.clearAllMocks());

it("shows no mark when nothing happens", () => {
  const { container } = render(<PointerMarks {...props()} />);
  expect(container.innerHTML).toBe("");
});

it("says when the picture does not load and when a tap hit nothing", () => {
  render(<PointerMarks {...props({ imgFailed: true, blankTap: at })} />);
  expect(screen.getByText(/Couldn't load this page's image/)).toBeTruthy();
  expect(screen.getByText("nothing to explore here").style.top).toBe("48px");
});

it("follows the pointer only while a tap can do something", () => {
  const p = props({ hoverPos: { xPx: 40, yPx: 60 } });
  const { container, rerender } = render(<PointerMarks {...p} />);
  expect(container.querySelector("svg")).toBeTruthy();
  expect(screen.queryByText("enter")).toBeNull();
  rerender(<PointerMarks {...p} hoverPos={{ xPx: 40, yPx: 60, enterable: true }} />);
  expect(screen.getByText("enter")).toBeTruthy();
  for (const off of [{ phase: "generating" as const }, { editMode: true }, { clipStatus: "playing" as const }]) {
    rerender(<PointerMarks {...p} {...off} />);
    expect(container.querySelector("svg")).toBeNull();
  }
});

it("rings the place of the tap while the page is made", () => {
  const { container, rerender } = render(<PointerMarks {...props({ clickRipple: at })} />);
  expect(container.innerHTML).toBe("");
  rerender(<PointerMarks {...props({ clickRipple: at, phase: "generating" })} />);
  expect(container.querySelector("span")?.style.left).toBe("40px");
});

it("gives the note of the reader back to the tap, or nothing when the reader leaves", () => {
  const resolve = vi.fn();
  const p = props({ hintPrompt: { xPx: 40, yPx: 60, resolve, question: "Which crane?" } });
  render(<PointerMarks {...p} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Click hint" }), { target: { value: " the red one " } });
  expect(screen.getByPlaceholderText("Which crane?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Submit hint" }));
  expect(resolve).toHaveBeenLastCalledWith("the red one");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(resolve).toHaveBeenLastCalledWith(null);
  expect(p.setHintPrompt).toHaveBeenCalledWith(null);
});

it("has a note field with its own words when there is no question", () => {
  render(<PointerMarks {...props({ hintPrompt: { xPx: 1, yPx: 1, resolve: vi.fn() } })} />);
  expect(screen.getByPlaceholderText(/add a note/)).toBeTruthy();
});

it("places the view form at the tap on the screen and gives its answer back", () => {
  const resolve = vi.fn();
  const img = document.createElement("img");
  vi.spyOn(img, "getBoundingClientRect").mockReturnValue({ left: 100, top: 10 } as DOMRect);
  const p = props({ clickDetail: { xPx: 40, yPx: 60, resolve } as never, imgRef: { current: img } });
  const { rerender } = render(<PointerMarks {...p} />);
  expect(screen.getByText(/view form at 140,70/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Take this view" }));
  expect(resolve).toHaveBeenLastCalledWith("from the quay");
  fireEvent.click(screen.getByRole("button", { name: "Leave" }));
  expect(resolve).toHaveBeenLastCalledWith(null);
  expect(p.setClickDetail).toHaveBeenCalledWith(null);
  rerender(<PointerMarks {...p} imgRef={{ current: null }} />);
  expect(screen.getByText(/view form at 40,60/)).toBeTruthy();
});
