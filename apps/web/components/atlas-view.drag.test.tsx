import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import AtlasView, { type AtlasNode } from "./atlas-view";

const nodes = [
  {
    id: "root", parentId: null, title: "Harbor", query: "Harbor", imageUrl: "data:,", clickInParent: null,
    createdAt: "2026-06-01T00:00:00.000Z", imageModel: "test", promptAuthorModel: "test",
  } as AtlasNode,
];

function open() {
  const location = { href: "" };
  vi.stubGlobal("location", location);
  render(<AtlasView sessionId="s1" nodes={nodes} latestNodeId="root" rootTitle="Harbor" />);
  const picture = screen.getByAltText("Harbor");
  const wall = picture.closest<HTMLElement>("[data-tile]")!.parentElement!;
  return { location, picture, wall };
}

const at = (x: number) => ({ clientX: x, clientY: 10, pointerId: 1 });
function drag(from: Element, dx: number, end: "pointerUp" | "pointerCancel" = "pointerUp") {
  fireEvent.pointerDown(from, at(10));
  fireEvent.pointerMove(from, at(10 + dx));
  fireEvent[end](from, at(10 + dx));
}

describe("atlas drag", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("moves the wall from a picture and does not open it", () => {
    const { location, picture, wall } = open();
    const before = wall.style.transform;
    drag(picture, 80);
    fireEvent.click(picture, { detail: 1 });
    expect(wall.style.transform).not.toBe(before);
    expect(location.href).toBe("");
  });

  it("opens a picture on a press without a move", () => {
    const { location, picture } = open();
    drag(picture, 0);
    fireEvent.click(picture, { detail: 1 });
    expect(location.href).toBe("/n/root");
  });

  it("does neither on a press on a control", () => {
    const { location, wall } = open();
    const before = wall.style.transform;
    drag(screen.getByRole("button", { name: "show taps" }), 80);
    expect(wall.style.transform).toBe(before);
    expect(location.href).toBe("");
  });

  it.each(["pointerUp", "pointerCancel"] as const)("lets Enter open a picture after a drag ended by %s", (end) => {
    const { location, picture, wall } = open();
    drag(wall, 80, end);
    // A keyboard click has detail 0 and no pointer events.
    fireEvent.click(picture.closest("button")!, { detail: 0 });
    expect(location.href).toBe("/n/root");
  });

  it("stops a drag on pointer cancel and keeps touch for itself", () => {
    const { picture, wall } = open();
    drag(picture, 80, "pointerCancel");
    const after = wall.style.transform;
    fireEvent.pointerMove(picture, at(300));
    expect(wall.style.transform).toBe(after);
    expect(wall.parentElement!.className).toContain("touch-none");
  });
});
