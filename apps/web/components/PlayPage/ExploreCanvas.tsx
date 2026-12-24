"use client";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { Maximize, Minus, Plus, MapPin, DoorOpen } from "lucide-react";
import type { EntityBBox } from "@openflipbook/config";
import { fit, imagePoint, move, region, viewport, type Camera, type Point, type Size } from "@/lib/explore-camera";
import { center, hits, type Landmark } from "@/lib/exploration";
import type { Page } from "@/lib/session-pages";

interface Props {
  page: Page; list: Landmark[]; saved: Page[];
  camera: Camera; onCamera: (camera: Camera) => void;
  choose: (list: Landmark[]) => void; open: (id: string) => void;
  marking: boolean; box: EntityBBox | null; onBox: (box: EntityBBox | null) => void;
}

function gesture(points: Map<number, Point>) {
  const [a, b] = Array.from(points.values());
  if (!a || !b) return { mid: a!, span: 0 };
  return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, span: Math.hypot(a.x - b.x, a.y - b.y) };
}

function local(e: PointerEvent<HTMLDivElement>) {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function Selection({ box }: { box: EntityBBox }) {
  return <div className="city-selection" style={{ left: box.x_pct * 100 + "%", top: box.y_pct * 100 + "%",
    width: box.w_pct * 100 + "%", height: box.h_pct * 100 + "%" }} />;
}

function visiblePins(list: Landmark[], saved: Page[], pin: string | null, size: Size) {
  const priority = (m: Landmark) => {
    if (pin === m.geo.id) return 2;
    return Number(saved.some(p => p.sceneView?.focus_id === m.geo.id));
  };
  const visible: Landmark[] = [];
  for (const item of [...list].sort((a,b) => priority(b) - priority(a))) {
    const p = center(item.box);
    const overlap = visible.some(other => {
      const q = center(other.box);
      return Math.hypot((p.x - q.x) * size.width, (p.y - q.y) * size.height) < 30;
    });
    if (!overlap) visible.push(item);
  }
  return visible;
}

// The panel lists the same landmarks and saved views. The pins are for a pointer, not extra keyboard stops.
function Markers({ list, saved, choose, open, camera, size }: Props & { size: Size }) {
  const entrance = saved.filter(p => p.clickInParent && !list.some(m => m.geo.id === p.sceneView?.focus_id));
  return <>
    {visiblePins(list, saved, camera.pin, size).map(item => {
      const p = center(item.box);
      const known = saved.some(child => child.sceneView?.focus_id === item.geo.id);
      return <button key={item.geo.id} type="button" className="city-pin" data-saved={known} tabIndex={-1}
        aria-label={"Locate " + item.geo.label} aria-pressed={camera.pin === item.geo.id} title={item.geo.label}
        style={{ left: p.x * 100 + "%", top: p.y * 100 + "%" }}
        onClick={() => choose([item])}><MapPin size={14} /></button>;
    })}
    {entrance.map(p => <button key={p.nodeId} className="city-pin" data-saved="true" tabIndex={-1} title={p.title}
      aria-label={"Open " + p.title} onClick={() => open(p.nodeId!)}
      style={{ left: p.clickInParent!.xPct * 100 + "%", top: p.clickInParent!.yPct * 100 + "%" }}><DoorOpen size={16} /></button>)}
  </>;
}

export default function ExploreCanvas(props: Props) {
  const { page, camera, onCamera, choose, list, marking, box, onBox } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [image, setImage] = useState({ width: 16, height: 9 });
  const [failed, setFailed] = useState(false);
  const [pins, setPins] = useState(true);
  const pinLabel = pins ? "Hide pins" : "Show pins";
  const points = useRef(new Map<number, Point>());
  const start = useRef<Point | null>(null);
  const moved = useRef(false);
  const rect = viewport(size, image, camera);
  const middle = { x: size.width / 2, y: size.height / 2 };
  const zoom = (factor: number) => onCamera(move(camera, size, image, middle, middle, factor));

  useEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      if (width && height) setSize({ width, height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current!;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const bounds = el.getBoundingClientRect();
      const p = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      onCamera(move(camera, size, image, p, p, Math.exp(-event.deltaY * 0.0025)));
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [camera, size, image, onCamera]);

  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    const p = local(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    points.current.set(e.pointerId, p);
    moved.current = points.current.size > 1;
    start.current = p;
    if (marking) onBox(null);
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (!points.current.has(e.pointerId) || !start.current) return;
    const before = gesture(points.current), p = local(e);
    points.current.set(e.pointerId, p);
    const after = gesture(points.current);
    if (Math.hypot(start.current.x - p.x, start.current.y - p.y) > 4) moved.current = true;
    if (marking) {
      onBox(region(imagePoint(rect, start.current), imagePoint(rect, p)));
      return;
    }
    if (moved.current) onCamera(move(camera, size, image, before.mid, after.mid, before.span ? after.span / before.span : 1));
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    if (!points.current.delete(e.pointerId)) return;
    if (!moved.current && !marking && e.type === "pointerup") {
      const choices = hits(list, imagePoint(rect, local(e)));
      if (choices.length) choose(choices);
    }
    if (!points.current.size) start.current = null;
  }
  const near = (dx: number, dy: number) => ({ x: middle.x + dx, y: middle.y + dy });
  const pan = (dx: number, dy: number) => onCamera(move(camera, size, image, middle, near(dx, dy), 1));
  const keys: Record<string, () => void> = {
    ArrowLeft: () => pan(60, 0), ArrowRight: () => pan(-60, 0), ArrowUp: () => pan(0, 60), ArrowDown: () => pan(0, -60),
    "+": () => zoom(1.5), "=": () => zoom(1.5), "-": () => zoom(1 / 1.5), "0": () => onCamera(fit),
    Enter: () => onBox(region(imagePoint(rect, near(-40, -40)), imagePoint(rect, near(40, 40)))),
  };
  function key(e: KeyboardEvent) {
    const action = keys[e.key];
    // Leave the shortcuts of the browser alone, for example its own zoom and back.
    if (!action || e.ctrlKey || e.metaKey || e.altKey) return;
    // Enter marks a place. The buttons in the map keep their own Enter.
    if (e.key === "Enter" && !(marking && e.target === e.currentTarget)) return;
    e.preventDefault();
    action();
  }
  const highlight = marking ? box : list.find(m => m.geo.id === camera.pin)?.box;
  return <div className="city-canvas" ref={ref} tabIndex={0} role="region" aria-label="Explore view"
    data-marking={marking} onKeyDown={key} onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up}>
    <div className="city-image" style={{ width: rect.width, height: rect.height, left: rect.left, top: rect.top }}>
      {/* Private blobs and local PNG files need the original pixels for hit testing. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {page.imageDataUrl && <img src={page.imageDataUrl} alt={page.title} draggable={false} onError={() => setFailed(true)}
        onLoad={e => setImage({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} />}
      {highlight && <Selection box={highlight} />}
      {pins && !marking && !failed && <Markers {...props} size={rect} />}
    </div>
    {failed && <p role="alert">Could not load this image. Open another saved view or reload the page.</p>}
    <div className="city-tools">
      <button aria-label="Zoom out" onClick={() => zoom(1 / 1.5)}><Minus size={17} /></button>
      <output>{Math.round(camera.zoom * 100)}%</output>
      <button aria-label="Zoom in" onClick={() => zoom(1.5)}><Plus size={17} /></button>
      <button aria-label={pinLabel} title={pinLabel}
        aria-pressed={pins} onClick={() => { setPins(!pins); if (pins) onCamera({ ...camera, pin: null }); }}><MapPin size={16} /></button>
      <button aria-label="Fit image" onClick={() => onCamera(fit)}><Maximize size={16} /></button>
    </div>
  </div>;
}
