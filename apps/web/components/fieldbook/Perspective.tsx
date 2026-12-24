import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ArrowLeft, Maximize, Sparkles, ZoomIn } from "lucide-react";
import type { Leaf, Pin } from "./book";
import type { Workspace } from "./useStudio";
import "./perspective.css";

function Bearing({ page, parent, go }: { page: Leaf; parent: Leaf; go: (id: string) => void }) {
  const { cameraPin: pin, cameraAim: aim } = page;
  if (!pin || !aim) return null;
  return (
    <button className="fp-bearing" onClick={() => go(parent.id)} aria-label="Show camera on source">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img alt="" src={parent.image} />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <line
          x1={pin.x * 100}
          y1={pin.y * 100}
          x2={aim.x * 100}
          y2={aim.y * 100}
          vectorEffect="non-scaling-stroke"
          stroke="#fff9db"
          strokeWidth="3"
        />
      </svg>
      <i style={{ left: pin.x * 100 + "%", top: pin.y * 100 + "%" }} />
      <i style={{ left: aim.x * 100 + "%", top: aim.y * 100 + "%" }} />
    </button>
  );
}

function useMagnify() {
  const [choice, set] = useState<boolean>();
  const [portrait, orient] = useState(false);
  const zoom = choice ?? portrait;
  const surface = useRef<HTMLDivElement>(null);
  const anchor = useRef<Pin | undefined>(undefined);
  useEffect(() => {
    const box = surface.current!;
    const size = new ResizeObserver(() => {
      orient(box.clientHeight > box.clientWidth);
      box.scrollTo((box.scrollWidth - box.clientWidth) / 2, (box.scrollHeight - box.clientHeight) / 2);
    });
    size.observe(box);
    size.observe(box.firstElementChild!);
    return () => size.disconnect();
  }, []);
  function start(e: PointerEvent<HTMLDivElement>) {
    if (!zoom || e.button !== 0 || !e.isPrimary) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    anchor.current = { x: el.scrollLeft + e.clientX, y: el.scrollTop + e.clientY };
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const point = anchor.current;
    if (!point || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.scrollTo(point.x - e.clientX, point.y - e.clientY);
  }
  return { zoom, toggle: () => set(!zoom), surface, start, move };
}

export function Perspective({ s, places }: { s: Workspace; places: ReactNode }) {
  const { page, book, close } = s;
  const parent = book.pages.find((p) => p.id === page.parent);
  const [size, measure] = useState("");
  const { zoom, toggle, surface, start, move } = useMagnify();
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close]);
  return (
    <section className="fp" aria-label="Full perspective view">
      <header>
        <button onClick={close} aria-label="Back to page">
          <ArrowLeft />
          <span>Back to page</span>
        </button>
        <div className="fp-title">
          <small>Perspective · {size}</small>
          <h1>{page.title}</h1>
        </div>
        {s.client && parent && (
          <button
            className="fp-imagine"
            aria-label="Generate another angle"
            onClick={() => s.redirect(parent)}
          >
            <Sparkles />
            <span>Generate another angle</span>
          </button>
        )}
        <button aria-pressed={zoom} onClick={toggle}>
          {zoom ? (
            <>
              <Maximize />
              Fit
            </>
          ) : (
            <>
              <ZoomIn />
              Detail
            </>
          )}
        </button>
      </header>
      <div
        className="fp-stage"
        data-zoom={zoom}
        ref={surface}
        onPointerDown={start}
        onPointerMove={move}
        onDoubleClick={toggle}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          alt={page.title}
          src={page.image}
          draggable={false}
          onLoad={(e) => measure(e.currentTarget.naturalWidth + " × " + e.currentTarget.naturalHeight)}
        />
      </div>
      <footer>
        {parent && <Bearing page={page} parent={parent} go={s.go} />}
        {places}
        <p>
          {zoom
            ? "Drag the picture to inspect details."
            : page.cameraAim
              ? "Green marks the camera. Gold marks its subject."
              : "Select Detail to inspect the picture."}
        </p>
      </footer>
    </section>
  );
}
