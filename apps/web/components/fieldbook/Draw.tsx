import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Undo2, Check } from "lucide-react";
import { decode, download } from "./images";

type Stroke = { color: string; line: [number, number][] };
function redraw(el: HTMLCanvasElement, art: HTMLImageElement | undefined, marks: Stroke[]) {
  const ctx = el.getContext("2d")!;
  ctx.fillStyle = "#fffaf0";
  ctx.fillRect(0, 0, el.width, el.height);
  if (art) ctx.drawImage(art, 0, 0, el.width, el.height);
  ctx.lineWidth = Math.max(2, el.width / 230);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const stroke of marks) {
    ctx.strokeStyle = stroke.color;
    ctx.beginPath();
    for (const [x, y] of stroke.line) ctx.lineTo(x, y);
    ctx.stroke();
  }
}
function xy(e: PointerEvent<HTMLCanvasElement>): [number, number] {
  const c = e.currentTarget,
    b = c.getBoundingClientRect();
  return [((e.clientX - b.left) * c.width) / b.width, ((e.clientY - b.top) * c.height) / b.height];
}
type Props = { source?: string; idea: string; done: (src: string, title: string) => void };
export function Draw({ source, idea, done }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const art = useRef<HTMLImageElement | undefined>(undefined);
  const marks = useRef<Stroke[]>([]);
  const [count, setCount] = useState(0);
  const [title, name] = useState(idea || (source ? "My revision" : "My drawing"));
  const [color, pick] = useState("#16453b");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    async function init() {
      const image = source ? await decode(source) : undefined;
      if (!live || !ref.current) return;
      const el = ref.current;
      if (image) {
        el.width = image.width;
        el.height = image.height;
      }
      art.current = image;
      redraw(el, image, []);
      setReady(true);
    }
    void init();
    return () => {
      live = false;
    };
  }, [source]);
  function refresh() {
    redraw(ref.current!, art.current, marks.current);
    setCount(marks.current.length);
  }
  return (
    <>
      <input
        aria-label="Drawing title"
        value={title}
        maxLength={160}
        onChange={(e) => name(e.target.value)}
      />
      <canvas
        className="fb-draw"
        width={1280}
        height={720}
        ref={ref}
        aria-label="Drawing surface"
        onPointerDown={(e) => {
          if (!ready || !e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const [x, y] = xy(e);
          marks.current.push({
            color,
            line: [
              [x, y],
              [x + 0.1, y],
            ],
          });
          refresh();
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          marks.current.at(-1)?.line.push(xy(e));
          refresh();
        }}
      />
      <div className="fb-row">
        {["#16453b", "#ad4526", "#dc9e36", "#316cb1", "#fffaf0"].map((c, i) => (
          <button
            key={c}
            className="fb-swatch"
            aria-label={["Green", "Rust", "Gold", "Blue", "Ivory"][i]}
            aria-pressed={color === c}
            style={{ background: c }}
            onClick={() => pick(c)}
          />
        ))}
        <button
          disabled={!count}
          onClick={() => {
            marks.current.pop();
            refresh();
          }}
        >
          <Undo2 />
          Undo
        </button>
        <button
          disabled={!count}
          onClick={() =>
            ref.current?.toBlob((data) => {
              if (data) download(data, "drawing.png");
            })
          }
        >
          Download PNG
        </button>
        <button
          className="fb-main"
          disabled={!count || !title.trim()}
          onClick={() => done(ref.current!.toDataURL(), title.trim())}
        >
          <Check />
          Keep drawing
        </button>
      </div>
    </>
  );
}
