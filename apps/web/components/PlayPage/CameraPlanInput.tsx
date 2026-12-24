import { useState } from "react";
import { plan, restore, type Source } from "../fieldbook/map-walk/route";
import type { SourceContext } from "./image-led-walk-helpers";
import type { ImageLedPoint } from "@/lib/image-led-walk";
import styles from "./ImageLedWalk.module.css";

export function cameraDraft(image: SourceContext["image"], value: unknown) {
  const source: Source = { ...image, name: "Original map", image: "" };
  const cameras = restore(source, value);
  const draft = plan(source, cameras, []);
  // Each request draws one view, but it gets all notes and the drawn route. The route counts from 0.
  const lines = draft.shots.map(
    (c, i) => `Camera ${c.position} (index ${i}): ${c.height}, face ${Math.round(c.look_degrees)}°, angle ${c.angle}°.`,
  );
  const notes = [
    "Camera directions clockwise from the top of the original map, one for each checkpoint_index.",
    "They replace the route heading. Use them as drawing cues only.",
    ...lines,
  ].join(" ");
  return { sha256: image.sha256, points: cameras.map((c) => c.point), notes };
}
export type CameraDraft = ReturnType<typeof cameraDraft>;
export function cameraSetup(
  source: SourceContext | null,
  imported: CameraDraft | null,
  drawn: ImageLedPoint[],
  prompt: string,
) {
  const draft = imported && source?.image.sha256 === imported.sha256 ? imported : null;
  return {
    draft,
    points: draft?.points ?? drawn,
    instructions: draft ? (draft.notes + " " + prompt).trim() : prompt,
  };
}
type Props = {
  source: SourceContext | null;
  disabled: boolean;
  current: CameraDraft | null;
  select: (draft: CameraDraft | null) => void;
};

export default function CameraPlanInput({ source, disabled, current, select }: Props) {
  const [message, warn] = useState("");
  const [busy, reading] = useState(false);
  async function load(file: File) {
    if (!source) return;
    reading(true);
    try {
      if (file.size > 500000) throw Error("Choose a camera plan under 500 KB.");
      select(cameraDraft(source.image, JSON.parse(await file.text())));
      warn("");
    } catch (error) {
      warn(
        error instanceof SyntaxError
          ? "Choose a valid JSON file."
          : String(error instanceof Error ? error.message : error),
      );
    } finally {
      reading(false);
    }
  }
  if (!source) return null;
  return (
    <section className="my-3 space-y-2">
      <label className={styles.fileButton}>
        Use a saved camera plan
        <input
          type="file"
          className="sr-only"
          accept=".json,application/json"
          disabled={busy || disabled}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void load(file);
            event.target.value = "";
          }}
        />
      </label>
      {message && <p role="alert">{message}</p>}
      {current && (
        <>
          <p>Added to your description: {current.notes}</p>
          <p>Check the places and source crops below. The file supplies no approvals.</p>
          <button type="button" disabled={disabled || busy} onClick={() => select(null)}>
            Use the drawn path
          </button>
        </>
      )}
    </section>
  );
}
