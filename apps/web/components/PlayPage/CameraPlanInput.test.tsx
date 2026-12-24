import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SourceContext } from "./image-led-walk-helpers";
import CameraPlanInput, { cameraDraft, cameraSetup, type CameraDraft } from "./CameraPlanInput";

const image = { sha256: "a".repeat(64), bytes: 100, width: 1000, height: 600, content_type: "image/png" as const };
const source: SourceContext = {
  node_id: "map",
  map_frame: { bounds: { x: 0, y: 0, w: 100, h: 60 }, parent_id: null },
  image,
  image_url: "/map.png",
  landmarks: [],
  seeds: [],
};
const drawn = [{ x: 0.2, y: 0.8 }, { x: 0.5, y: 0.4 }];
// Two cameras on a level line, so the walk faces right in the picture.
const shots = [0.3, 0.7].map((x) => ({ point: { x, y: 0.1 }, aim: null, angle: 55, height: "Low", look_degrees: 11 }));
const plan = { kind: "map-camera-plan-v1", source: image, shots };

function Setup() {
  const [current, select] = useState<CameraDraft | null>(null);
  const { points, instructions } = cameraSetup(source, current, drawn, "Keep the bay windows.");
  return (
    <>
      <CameraPlanInput source={source} disabled={false} current={current} select={select} />
      <output>{JSON.stringify({ points, instructions })}</output>
    </>
  );
}
const used = () => JSON.parse(screen.getByRole("status").textContent!) as { points: unknown; instructions: string };
const open = (text: string, size = text.length) =>
  act(async () => {
    fireEvent.change(screen.getByLabelText("Use a saved camera plan"), {
      target: { files: [{ size, text: async () => text }] },
    });
  });

describe("cameraDraft", () => {
  it("calculates the directions again and drops everything else from the file", () => {
    const draft = cameraDraft(image, { ...plan, approved: true, landmarks: [{ id: "town" }] });
    expect(Object.keys(draft).sort()).toEqual(["notes", "points", "sha256"]);
    expect(draft.points).toEqual(shots.map((shot) => shot.point));
    expect(draft.notes).not.toContain("11°");
  });

  it("names each camera with the index of its checkpoint, because a request for one view gets all notes", () => {
    const aimed = [shots[0]!, { ...shots[1]!, aim: { x: 0.7, y: 0.9 }, height: "Street" }];
    const { notes } = cameraDraft(image, { ...plan, shots: aimed });
    expect(notes).toContain("Camera 1 (index 0): Low, face 90°, angle 55°. Camera 2 (index 1): Street, face 180°, angle 55°.");
    // The second camera looks away from the path. The route text of the request says the opposite.
    expect(notes).toContain("checkpoint_index");
    expect(notes).toContain("replace the route heading");
  });

  it("leaves room for a description next to the notes of twelve cameras", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => ({ ...shots[0]!, point: { x: 0.05 + i * 0.08, y: 0.1 }, height: "Rooftop", angle: 100 }));
    expect(cameraDraft(image, { ...plan, shots: twelve }).notes.length).toBeLessThan(1024 - 200);
  });
});

describe("CameraPlanInput", () => {
  it("replaces the drawn path until the person returns to it", async () => {
    render(<Setup />);
    expect(used()).toEqual({ points: drawn, instructions: "Keep the bay windows." });
    await open(JSON.stringify(plan));
    expect(used().points).toEqual(shots.map((shot) => shot.point));
    expect(used().instructions).toMatch(/^Camera directions .* Keep the bay windows\.$/);
    fireEvent.click(screen.getByText("Use the drawn path"));
    expect(used()).toEqual({ points: drawn, instructions: "Keep the bay windows." });
  });

  it.each([
    ["a plan for another map", JSON.stringify({ ...plan, source: { ...image, sha256: "b".repeat(64) } }), undefined, "Open the matching map first."],
    ["a file that is not JSON", "{", undefined, "Choose a valid JSON file."],
    ["a file over the limit", JSON.stringify(plan), 500_001, "Choose a camera plan under 500 KB."],
  ])("refuses %s and keeps the drawn path", async (_name, text, size, message) => {
    render(<Setup />);
    await open(text, size);
    expect(screen.getByRole("alert").textContent).toBe(message);
    expect(used().points).toEqual(drawn);
  });
});
