import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Planner, { inspectMap, useRouteDrafts } from "./Planner";
import { camera, plan, type Book } from "./route";
import * as images from "../images";

const source = { name: "Original", width: 800, height: 400, sha256: "1".repeat(64), image: "data:image/png;base64,AA==" };
const points = [{ x: 0.25, y: 0.75 }, { x: 0.25, y: 0.25 }];
const landmarks = ["Tower", "Arch"].map((label, i) => ({
  id: label.toLowerCase(), label, source_rectangle: { left: 100 + i * 320, top: 100, width: 80, height: 60 },
}));
const book: Book = { title: "Test", source, points, landmarks, frames: [] };

function Editor({ value = book }: { value?: Book }) {
  const drafts = useRouteDrafts();
  return <Planner drafts={drafts} book={value} />;
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const upload = (label: string, file: File) =>
  fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });
const open = (data: unknown) =>
  upload("Open camera plan", new File([JSON.stringify(data)], "plan.json", { type: "application/json" }));
const sourceImage = () => {
  const art = new Image(320, 160);
  Object.defineProperties(art, { naturalWidth: { value: 320 }, naturalHeight: { value: 160 } });
  vi.spyOn(images, "decode").mockResolvedValue(art);
  return art;
};
function place(x: number, y: number) {
  const el = document.querySelector<HTMLElement>(".mw-map")!;
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 30, 800, 400));
  fireEvent.click(el, { clientX: x + 10, clientY: y + 30 });
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("adds and moves cameras, aims at another pin, and saves only the current route", async () => {
  render(<Editor value={{ ...book, points: [] }} />);
  expect(button("Save camera plan").disabled).toBe(true);
  place(-10, 5);
  expect(screen.getByText("Start a path")).toBeTruthy();
  place(200, 300);
  expect(button("Save camera plan").disabled).toBe(true);
  place(200, 300);
  expect(screen.getByText(/Keep adjacent/)).toBeTruthy();
  place(200, 100);
  click("Camera 1");
  expect(button("Move").getAttribute("aria-pressed")).toBe("true");
  place(400, 300);
  click("Aim");
  click("Camera 2");
  fireEvent.change(screen.getByLabelText("Viewpoint"), { target: { value: "Rooftop" } });
  fireEvent.change(screen.getByRole("slider"), { target: { value: "55" } });
  const save = vi.spyOn(images, "download").mockImplementation(() => {});
  click("Save camera plan");
  const [file, name] = save.mock.calls[0]!;
  expect(name).toBe("cameras-1111111111.json");
  const data = JSON.parse(await file.text());
  expect(data.shots).toHaveLength(2);
  expect(data.shots[0]).toMatchObject({
    angle: 55, height: "Rooftop", point: { x: 0.5, y: 0.75 }, aim: points[1],
  });
  expect(data.source).not.toHaveProperty("image");
  expect(data.landmarks).toEqual(landmarks);
  click("Face along the path");
  click("Remove");
  expect(button("Save camera plan").disabled).toBe(true);
  click("Undo");
  expect(button("Save camera plan").disabled).toBe(false);
  click("Clear");
  click("Undo");
  click("2");
  expect(screen.getByText("Camera 2")).toBeTruthy();
  click("Zoom in");
  click("Zoom out");
  click("Fit path");
  click("Full map");
  expect(screen.getByAltText("Original").style.width).toBe("100%");
});

it("applies directions locally, rejects bad instructions and undoes the shot change", () => {
  render(<Editor />);
  click("Take 6 views along the path");
  click("Apply");
  expect(screen.getByText(/6 \/ 12 cameras/)).toBeTruthy();
  fireEvent.click(screen.getByText(/Estimate/));
  fireEvent.click(screen.getByLabelText("Include one repair"));
  expect(screen.getByText(/7 new stills/)).toBeTruthy();
  click("Undo");
  fireEvent.click(screen.getByRole("button", { name: /^Tower ·/ }));
  expect(button("Face along the path")).toBeTruthy();
  const field = screen.getByRole("textbox");
  fireEvent.change(field, { target: { value: "Turn camera 2 left 25 degrees" } });
  click("Apply");
  expect(screen.getByText("Camera 2")).toBeTruthy();
  fireEvent.change(field, { target: { value: "Take 13 views" } });
  click("Apply");
  expect(screen.queryByText(/Draft updated/)).toBeNull();
  expect(screen.getByText(/2 \/ 12 cameras/)).toBeTruthy();
});

it("restores only a matching plan and keeps the original map landmarks", async () => {
  render(<Editor />);
  const data = plan(source, points.map(camera), []);
  upload("Open camera plan", new File(["{"], "broken.json"));
  await screen.findByText(/Choose a valid JSON/);
  upload("Open camera plan", new File([new Uint8Array(500001)], "big.json"));
  await screen.findByText(/under 500 KB/);
  open({ ...data, source: { ...data.source, sha256: "f".repeat(64) } });
  await screen.findByText("Open the matching map first.");
  click("Clear");
  open({ ...data, landmarks: [{ label: "Other" }], approved: true });
  await screen.findByText("Camera 1");
  expect(screen.queryByText("Other")).toBeNull();
  expect(screen.getByRole("button", { name: /^Tower ·/ })).toBeTruthy();
  click("Undo");
  expect(screen.getByText("Start a path")).toBeTruthy();
});

it("isolates drafts by original file bytes across map changes", async () => {
  render(<Editor />);
  click("Remove");
  upload("Open a map", new File(["x"], "map.txt", { type: "text/plain" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/PNG/);
  await expect(inspectMap("web", "https://example.test/map.png")).rejects.toThrow(/local/);
  const art = sourceImage();
  const alternate = new File(["image data"], "coast.png", { type: "image/png" });
  upload("Open a map", alternate);
  await screen.findByText("Start a path");
  place(320, 230);
  place(480, 200);
  expect(button("Save camera plan").disabled).toBe(false);
  click("Return to original map");
  expect(button("Save camera plan").disabled).toBe(true);
  upload("Open a map", alternate);
  await screen.findByText("Camera 2");
  expect(button("Save camera plan").disabled).toBe(false);
  vi.spyOn(images, "canvas").mockImplementation(() => { throw Error("No canvas"); });
  click("Find landmarks");
  await screen.findByText("Check the source picture and try again.");
  expect(images.decode).toHaveBeenLastCalledWith(await images.asData(alternate));
  expect(art.naturalWidth).toBe(320);
});

it("draws the selected viewpoint and its predecessor cue on a local PNG guide", async () => {
  const art = sourceImage();
  const canvas = document.createElement("canvas");
  const png = new Blob(["test"], { type: "image/png" });
  vi.spyOn(canvas, "toBlob").mockImplementation((done) => done(png));
  const context = {
    canvas, save: vi.fn(), restore: vi.fn(), translate: vi.fn(), beginPath: vi.fn(), rect: vi.fn(),
    clip: vi.fn(), drawImage: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn(), fillText: vi.fn(),
    rotate: vi.fn(), moveTo: vi.fn(), closePath: vi.fn(), lineTo: vi.fn(), fillRect: vi.fn(),
  };
  vi.spyOn(images, "canvas").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  const save = vi.spyOn(images, "download").mockImplementation(() => {});
  render(<Editor />);
  click("Save guide for camera 1");
  await waitFor(() => expect(save).toHaveBeenCalledWith(png, "guide-1111111111-1.png"));
  expect(context.drawImage.mock.calls[0]?.[0]).toBe(art);
  expect(context.drawImage).toHaveBeenCalledTimes(2);
  expect(context.rotate).toHaveBeenCalledWith(-Math.PI / 2);
  click("2");
  click("Save guide for camera 2");
  await waitFor(() => expect(save).toHaveBeenCalledWith(png, "guide-1111111111-2.png"));
  expect(context.fillText.mock.calls.some(([s]) => s.includes("approved view from camera 1"))).toBe(true);
  expect(context.restore.mock.calls).toHaveLength(context.save.mock.calls.length);
  vi.mocked(canvas.toBlob).mockImplementation((done) => done(null));
  click("Save guide for camera 2");
  await screen.findByText(/Check the map and save/);
});

it("updates the nearest map outlines when a camera changes and hides them without a path", () => {
  render(<Editor value={{ ...book, points: [...points, { x: 0.75, y: 0.25 }] }} />);
  const cue = () => screen.getByText(/Closest map outlines/).parentElement!.textContent;
  expect(cue()).toContain("1 → 2 · Tower (20 px) · Arch (220 px)");
  click("2");
  expect(cue()).toContain("2 → 3 · Arch (0 px) · Tower (20 px)");
  click("3");
  expect(cue()).toContain("2 → 3 · Arch (0 px)");
  click("Clear");
  expect(screen.queryByText(/Closest map outlines/)).toBeNull();
});
