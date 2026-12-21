import { useState } from "react";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Explore from "./Explore";
import { switchExit, type Book } from "./route";

const points = [{ x: 0.3, y: 0.7 }, { x: 0.3, y: 0.45 }, { x: 0.55, y: 0.4 }];
const frame = (name: string) => ({
  name,
  image: "data:image/png;base64,",
  sha256: name,
  observations: { tower: "Tower from " + name },
});
const book: Book = {
  title: "Test walk",
  source: { width: 640, height: 360, image: "data:image/png;base64,AA==", name: "Map", sha256: "1".repeat(64) },
  points,
  frames: ["Bridge", "Square", "Lane"].map(frame),
  landmarks: ["gate", "tower"].map((id, i) => ({
    id, label: id, source_rectangle: { left: 10 + i * 120, top: 20, width: 100, height: 70 },
  })),
  otherExit: { point: { x: 0.1, y: 0.4 }, frame: frame("Garden") },
  paths: [
    { title: "Left turn", points: [points[1]!, { x: 0.1, y: 0.4 }] },
    { title: "Right turn", points: points.slice(1) },
  ],
};

function Walk({ plan }: { plan?: (i: number) => void }) {
  const [route, setRoute] = useState(book);
  const [at, choose] = useState(0);
  return (
    <Explore
      book={route}
      at={at}
      choose={choose}
      {...(plan && { planPath: plan })}
      takeOtherExit={() => {
        setRoute(switchExit);
        choose(2);
      }}
    />
  );
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const key = (key: string) => fireEvent.keyDown(window, { key });
const active = () => document.querySelector(".mw-window img")?.getAttribute("alt");
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("changes the street and the last map point together and keeps both paths available", () => {
  const plan = vi.fn();
  render(<Walk plan={plan} />);
  expect(active()).toBe("Bridge");
  fireEvent.keyDown(window, { key: "w", ctrlKey: true });
  fireEvent.keyDown(window, { key: "w", repeat: true });
  expect(active()).toBe("Bridge");
  key("w");
  expect(screen.getByText(/Choose a street/)).toBeTruthy();
  click("Left turn");
  expect(plan).toHaveBeenCalledWith(0);
  click("Continue to Garden");
  expect(active()).toBe("Garden");
  const x = screen.getByRole("button", { name: "Camera 3" }).style.left;
  click("Back to Square");
  click("Right turn");
  expect(plan).toHaveBeenCalledWith(1);
  click("Continue to Lane");
  expect(active()).toBe("Lane");
  expect(screen.getByRole("button", { name: "Camera 3" }).style.left).not.toBe(x);
  click("Restart");
  key("ArrowRight");
  click("Continue to Lane");
  expect(active()).toBe("Lane");
  key("s");
  click("Previous view");
  expect(active()).toBe("Bridge");
  expect(document.querySelector("video")).toBeNull();
});

it("tracks the selected landmark and restores the correct point from the full map", () => {
  render(<Walk />);
  click("Show Lane");
  click("Full map");
  expect(document.querySelectorAll(".mw-pin")).toHaveLength(1);
  click("Zoom to camera 3");
  click("Camera 2");
  expect(active()).toBe("Square");
  expect(screen.queryByText("Left turn")).toBeNull();
  fireEvent.click(screen.getByText("Track a landmark across views"));
  click("tower");
  const detail = screen.getByLabelText("Map detail of tower");
  expect(detail.getAttribute("viewBox")).toBe("130 20 100 70");
  expect(screen.getByText("Tower from Square")).toBeTruthy();
  click("3 · Lane");
  expect(screen.getByText("Tower from Lane")).toBeTruthy();
  click("gate");
  expect(screen.getByText(/Check this landmark/)).toBeTruthy();
});

it("keeps the active view still while comparing, enlarging and looking around", () => {
  render(<Walk />);
  click("Compare");
  key("w");
  const pair = screen.getByRole("dialog", { name: "Compare views" });
  fireEvent.click(within(pair).getByRole("button", { name: "3 · Lane" }));
  expect(within(pair).getAllByRole("img").map((image) => image.getAttribute("alt"))).toEqual(["Lane", "Square"]);
  click("Close comparison");
  click("Enlarge view");
  key("ArrowRight");
  click("Close full view");
  expect(active()).toBe("Bridge");
  click("Look around");
  const picture = document.querySelector<HTMLImageElement>(".mw-window img")!;
  click("Look left");
  key("ArrowLeft");
  key("ArrowUp");
  expect(picture.style.transformOrigin).toBe("0% 20%");
  click("Look right");
  key("ArrowDown");
  key("ArrowRight");
  expect(active()).toBe("Bridge");
  key("Escape");
  expect(picture.style.transformOrigin).toBe("");
  key("a");
  key("d");
  click("Done looking");
  click("Step forward");
  expect(active()).toBe("Square");
  key("ArrowLeft");
  expect(active()).toBe("Bridge");
});

it("supports seeking, replay and resuming exploration at a storyboard stop", async () => {
  render(<Walk />);
  click("Play storyboard");
  const dialog = within(screen.getByRole("dialog", { name: "Guided walk" }));
  const seek = dialog.getByRole<HTMLInputElement>("slider", { name: "Seek through walk" });
  await waitFor(() => expect(seek.valueAsNumber).toBeGreaterThan(0));
  click("Pause");
  click("Skip map");
  expect(dialog.getByRole("heading").textContent).toBe("Bridge");
  fireEvent.change(seek, { target: { value: seek.max } });
  expect(dialog.getByRole("heading").textContent).toBe("Lane");
  click("Replay");
  expect(dialog.getByRole("heading").textContent).toBe("Map");
  fireEvent.click(dialog.getByRole("button", { name: "Camera 2" }));
  click("Back to map");
  click("Resume");
  fireEvent.change(seek, { target: { value: "5.5" } });
  click("Explore here");
  expect(active()).toBe("Square");
  expect(screen.queryByRole("dialog")).toBeNull();
  click("Play storyboard");
  click("Close player");
  expect(active()).toBe("Square");
});
