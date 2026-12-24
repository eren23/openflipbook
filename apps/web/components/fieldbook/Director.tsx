import { useRef, useState, type PointerEvent } from "react";
import { Sparkles } from "lucide-react";
import { center, type Leaf, type Pin } from "./book";
import { aimAt, angles, viewRequest, type ViewRequest } from "./view-request";
import { promptLimit } from "./workflow";

type Props = {
  initial: ViewRequest;
  price: string;
  submit: (request: ViewRequest) => void;
  back: (() => void) | undefined;
};

function Framing({
  page,
  pin,
  place,
  aim,
  frame,
}: {
  page: Leaf;
  frame: string | undefined;
  pin: Pin | undefined;
  place: (pin: Pin) => void;
  aim: (pin: Pin) => void;
}) {
  const [aspect, setAspect] = useState(16 / 9);
  const target = page.rect ? center(page.rect) : { x: 0.5, y: 0.5 };
  const start = useRef<Pin | undefined>(undefined);
  function point(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const bound = (v: number) => Math.max(0, Math.min(1, v));
    return { x: bound((e.clientX - rect.left) / rect.width), y: bound((e.clientY - rect.top) / rect.height) };
  }
  function tap(e: PointerEvent<HTMLDivElement>) {
    if (frame || e.button !== 0 || !e.isPrimary) return;
    start.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
    place(point(e));
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    const p = start.current;
    if (!p || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 7) aim(point(e));
  }
  return (
    <div
      className="fb-frame"
      style={{ aspectRatio: aspect, maxWidth: "min(100%," + aspect * 31 + "dvh)" }}
      onPointerDown={tap}
      onPointerMove={drag}
      onPointerUp={drag}
      onLostPointerCapture={() => {
        start.current = undefined;
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        alt={frame ? "Current camera frame" : "Camera position and focus"}
        src={frame || page.image}
        onLoad={(e) => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
      />
      {!frame && (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          {page.rect && (
            <rect
              x={page.rect.x * 100}
              y={page.rect.y * 100}
              width={page.rect.w * 100}
              height={page.rect.h * 100}
              fill="#ffd43122"
              stroke="#ffe990"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {pin && (
            <line
              x1={pin.x * 100}
              y1={pin.y * 100}
              x2={target.x * 100}
              y2={target.y * 100}
              stroke="white"
              strokeWidth="2.5"
              strokeDasharray="5 3"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
      )}
      {!frame && <i style={{ left: target.x * 100 + "%", top: target.y * 100 + "%" }} />}
      {pin && <i className="fb-origin" style={{ left: pin.x * 100 + "%", top: pin.y * 100 + "%" }} />}
    </div>
  );
}

export function Director({ initial, price, submit, back }: Props) {
  const { frame } = initial;
  const [page, focus] = useState(initial.source);
  const [angle, choose] = useState(initial.angle);
  const [pin, place] = useState(initial.cameraPin);
  const [note, describe] = useState(initial.instructions);
  const input = viewRequest(page, angle, note, pin, frame);
  const left = promptLimit("view") - input.prompt.length;
  return (
    <>
      <Framing
        page={page}
        frame={frame}
        pin={pin}
        place={place}
        aim={(p) => focus(aimAt(initial.source, p))}
      />
      {frame ? (
        <p>This shot guides the composition. The original picture supplies visual detail.</p>
      ) : (
        <p>
          Drag from the camera position toward a subject. Tap to move just the camera. The gold dot marks the
          subject.{" "}
          {pin && (
            <button
              className="fb-link"
              onClick={() => {
                place(undefined);
                focus(initial.source);
              }}
            >
              Reset position
            </button>
          )}
        </p>
      )}
      <select
        aria-label="View type"
        value={angle}
        onChange={(e) => choose(e.target.value as keyof typeof angles)}
      >
        {Object.entries(angles)
          .filter(([id]) => id !== "frame" || frame)
          .map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
      </select>
      <textarea
        aria-label="View instructions"
        rows={2}
        placeholder="What should I see? Try a rainy evening with warm shop lights."
        value={note}
        onChange={(e) => describe(e.target.value)}
      />
      {left < 0 && <p role="alert">Remove {-left} characters from your instructions.</p>}
      {angle === "panorama" && (
        <small>
          The model can return another shape, miss the wrap or show a seam. Check the image before you keep it.
        </small>
      )}
      <small>
        One attempt · Estimated {price}. The service receives the reference images and instructions. It can
        charge for a discarded view.
      </small>
      <button className="fb-main" disabled={left < 0} onClick={() => submit(input)}>
        <Sparkles />
        {back ? "Discard the result and generate again" : "Generate this view"}
      </button>
      {back && <button onClick={back}>Back to result</button>}
    </>
  );
}
