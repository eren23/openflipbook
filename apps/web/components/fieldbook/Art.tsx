import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { area, center, selectMarker, type Marker, type Leaf, type Region } from "./book";
import { subjects } from "./examples";

function coords(e: PointerEvent<HTMLDivElement>) {
  const r = e.currentTarget.getBoundingClientRect();
  const ratio = (n: number) => Math.min(1, Math.max(0, n));
  return { x: ratio((e.clientX - r.left) / r.width), y: ratio((e.clientY - r.top) / r.height) };
}
type Point = ReturnType<typeof coords>;
function between(a: Point, b: Point) {
  return area((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}
const pct = (n: number) => n * 100 + "%";
export function Art({
  page,
  select,
  children,
}: {
  page: Leaf;
  select: (m: Marker) => void;
  children?: ReactNode;
}) {
  const [aspect, setAspect] = useState(16 / 9);
  const [drag, setDrag] = useState<Region>();
  const anchor = useRef<Point | null>(null);
  const rect = drag ?? page.rect;
  const markers = page.example ? subjects[page.example] : [];
  function start(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    anchor.current = coords(e);
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    const from = anchor.current;
    if (!from || !e.isPrimary) return;
    const to = coords(e);
    const small = Math.hypot(to.x - from.x, to.y - from.y) < 0.022;
    select(
      small
        ? selectMarker(markers, to.x, to.y)
        : {
            name: "Selected area",
            rect: between(from, to),
            note: "Name this area or choose what to do next.",
          },
    );
    setDrag(undefined);
    anchor.current = null;
  }
  return (
    <div
      className="fb-art"
      style={{ aspectRatio: aspect, maxWidth: "calc((100dvh - 254px) * " + aspect + ")" }}
      onPointerDown={start}
      onPointerUp={finish}
      onPointerCancel={() => {
        anchor.current = null;
        setDrag(undefined);
      }}
      onPointerMove={(e) => {
        if (anchor.current && e.isPrimary) setDrag(between(anchor.current, coords(e)));
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        alt={page.title}
        draggable={false}
        src={page.image}
        onLoad={(e) => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
      />
      {rect && (
        <div
          className="fb-region"
          style={{ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) }}
        />
      )}
      {markers.map((m, i) => {
        const c = center(m.rect);
        return (
          <button
            key={m.name}
            aria-pressed={page.marker === m.name}
            aria-label={m.name}
            title={m.name}
            className="fb-pin"
            style={{ left: pct(c.x), top: pct(c.y) }}
            onClick={() => select(m)}
          >
            <span>{i + 1}</span>
          </button>
        );
      })}
      {children}
    </div>
  );
}
