import { useState, useRef } from "react";
import { Download } from "lucide-react";
import { canvas, cropImage, decode, download } from "./images";
import { options, planInputs, studies, type Goal } from "./models";
import type { Leaf } from "./book";

async function inputs(page: Leaf, goal: Goal) {
  const files: Record<string, string> = { "local:source": page.image };
  if (!page.rect) return files;
  if (goal === "object") files["local:crop"] = await cropImage(page.image, page.rect);
  if (goal === "edit") {
    const { x, y, w, h } = page.rect;
    const { width, height } = await decode(page.image);
    const ctx = canvas(width, height);
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "white";
    ctx.fillRect(Math.floor(x * width), Math.floor(y * height), Math.ceil(w * width), Math.ceil(h * height));
    files["local:selection-mask"] = ctx.canvas.toDataURL();
  }
  return files;
}
export function Study({ page, attach }: { page: Leaf; attach: (file: File) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [goal, choose] = useState<Goal>("reframe");
  const [angle, turn] = useState(45);
  const [prompt, describe] = useState(page.subject || page.title);
  const [error, warn] = useState(false);
  async function save() {
    const files = await inputs(page, goal);
    const bytes = Uint8Array.from(atob(page.image.split(",")[1]!), (c) => c.charCodeAt(0));
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    const sha256 = [...new Uint8Array(hash)].map((i) => i.toString(16).padStart(2, "0")).join("");
    const packet = {
      version: 1,
      dryRun: true,
      goal,
      sha256,
      files,
      rect: page.rect,
      cameraTracks: page.tracks,
      candidates: planInputs(page, goal, prompt, angle),
    };
    download(
      new Blob([JSON.stringify(packet)], { type: "application/json" }),
      "model-test-" + goal + ".json",
    );
  }
  return (
    <>
      <select aria-label="Model test" value={goal} onChange={(e) => choose(e.target.value as Goal)}>
        {Object.entries(studies).map(([id, title]) => (
          <option key={id} value={id}>
            {title}
          </option>
        ))}
      </select>
      <p>{options[goal]}</p>
      {goal === "reframe" && (
        <label>
          Horizontal angle · {angle}°
          <input
            type="range"
            min={0}
            max={360}
            step={15}
            value={angle}
            onChange={(e) => turn(+e.target.value)}
          />
        </label>
      )}
      {(goal === "edit" || goal === "scene") && (
        <textarea value={prompt} aria-label="Test instructions" onChange={(e) => describe(e.target.value)} />
      )}
      <p>
        The test file includes this picture, selection and saved camera paths. It stays on your device. No
        service will run or charge you.
      </p>
      <button className="fb-main" onClick={() => void save().catch(() => warn(true))}>
        <Download />
        Download test inputs
      </button>
      <input
        hidden
        ref={file}
        aria-label="Comparison picture"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          if (f) attach(f);
        }}
      />
      <button onClick={() => file.current?.click()}>Import a result to compare</button>
      {error && <p role="alert">Cannot prepare this image. Try a smaller picture.</p>}
    </>
  );
}
