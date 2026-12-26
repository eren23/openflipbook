import { useState } from "react";
import { direct, estimate, nearestOutlines, scan, subjects } from "./instructions";
import type { Book, Camera, Source } from "./route";

type Props = {
  source: Source;
  cameras: Camera[];
  active: number;
  targets: Book["landmarks"];
  apply: (cameras: Camera[], active: number) => void;
  identify: (targets: Book["landmarks"]) => void;
};

function Suggestions({ source, identify }: Pick<Props, "source" | "identify">) {
  const [message, set] = useState("");
  async function find() {
    try {
      const items = await scan(source);
      if (!items.length) return set("No clear details. Place cameras on the map.");
      identify(items);
    } catch {
      set("Check the source picture and try again.");
    }
  }
  return (
    <div>
      <button onClick={() => void find()}>Find landmarks</button>
      <p role="status">{message || "Check the outlines before you use them."}</p>
    </div>
  );
}

function Budget({ count }: { count: number }) {
  const [repairs, extra] = useState(false);
  const { art, motion, pictures } = estimate(count, Number(repairs));
  return (
    <details>
      <summary>
        Estimate · ${art.toFixed(2)} for {pictures} new stills{motion !== null ? " + $0.785 for video" : ""}
      </summary>
      <p>
        Planning costs $0. The art estimate uses the pilot reservation of $0.15 per Nano Banana 3 image.
        Actual cost depends on token use.
      </p>
      <label>
        <input type="checkbox" checked={repairs} onChange={(e) => extra(e.target.checked)} />
        Include one repair
      </label>
      <p>
        {motion === null ? "Use 3 to 10 views for one film." : "Kling 4 · 5 seconds at 720p."} Check the live
        quote and the available balance before you generate.
      </p>
    </details>
  );
}

function MapGaps(props: Props) {
  const leg = nearestOutlines(props);
  if (!leg) return null;
  return (
    <p aria-live="polite">
      <strong>Closest map outlines to path {leg.from} → {leg.to}</strong>
      {" · " + leg.matches.map(({ label, gap }) => label + " (" + Math.round(gap) + " px)").join(" · ")}
    </p>
  );
}

export default function Director(props: Props) {
  const [text, write] = useState("");
  const [message, feedback] = useState("");
  const { cameras, active, targets } = props;
  function run(instruction: string) {
    try {
      const next = direct(props, instruction);
      props.apply(next.cameras, next.active);
      feedback("Draft updated. Check the path on the map. Undo restores the previous draft.");
    } catch (e) {
      feedback(e instanceof Error ? e.message : "Check the instruction.");
    }
  }
  const landmarks = cameras.length ? subjects(props) : targets.map((t) => ({ ...t, relative: "" }));
  return (
    <section className="mw-director" aria-label="Route assistant">
      <h2>Describe a shot</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(text);
        }}
      >
        <input
          type="text"
          maxLength={180}
          aria-label="Camera instruction"
          placeholder="Turn camera 2 left 25 degrees"
          value={text}
          onChange={(e) => write(e.target.value)}
        />
        <button className="mw-gold" disabled={!text.trim()}>
          Apply
        </button>
      </form>
      <div className="mw-lineup">
        {[
          "Take 6 views along the path",
          "Step right 8 pixels",
          "Look back",
          "Return to start",
          ...(targets.length >= 2
            ? ["Walk from " + targets[0]!.label + " to " + targets[1]!.label + " in 4 views"]
            : []),
        ].map((s) => (
          <button
            key={s}
            onClick={() => {
              write(s);
              feedback("");
            }}
          >
            {s}
          </button>
        ))}
      </div>
      <p role="status">{message || "Use the examples or select a landmark to aim the current camera."}</p>
      {!targets.length ? (
        <Suggestions source={props.source} identify={props.identify} />
      ) : (
        <>
          {targets[0]?.id === "detail-1" && (
            <p>The map has no clear roof outlines. The numbers mark areas of high contrast.</p>
          )}
          <div className="mw-lineup mw-subjects">
            {landmarks.map((t) => (
              <button key={t.id} disabled={!cameras.length} onClick={() => run("Look at " + t.label)}>
                {t.label}
                {t.relative ? " · " + t.relative : ""}
              </button>
            ))}
          </div>
          <MapGaps {...props} />
          <p>Angles use the map and camera {active + 1}. A landmark can be out of sight at street level.</p>
        </>
      )}
      {cameras.length >= 2 && <Budget count={cameras.length} />}
    </section>
  );
}
