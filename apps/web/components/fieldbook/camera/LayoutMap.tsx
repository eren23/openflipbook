import { useEffect, useRef, useState, type PointerEvent, type SVGProps } from "react";
import RoofReview from "./RoofReview";
import { ScanLine, Expand, Minimize2, Navigation, SquareDashed, Trash2, Undo2 } from "lucide-react";
import {
  heading,
  mapCoords,
  mapPoint,
  mapSize,
  MAX_BUILDINGS,
  outline,
  resizeBuilding,
  shift,
  unit,
  type Building,
  type Point,
} from "./plan";
import { clamp, type Frame, type Pose } from "./track";

type Props = {
  buildings: Building[];
  image: string;
  aspect: number;
  pose: Pose;
  path: Frame[];
  preview: (boxes: Building[] | null) => void;
  change: (next: Building[]) => void;
  place: (next: Partial<Pose>) => void;
};
type Drag = { from: Point } & (
  { kind: "camera" } | { kind: "draw" } | { kind: "move" | "resize"; index: number; box: Building }
);
type MapEvent = PointerEvent<SVGSVGElement>;

function point(e: MapEvent, aspect: number) {
  const pos = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse());
  const { width, depth } = mapSize(aspect);
  if (e.type === "pointerdown" && (pos.x < 0 || pos.y < 0 || pos.x > width || pos.y > depth)) return null;
  return mapCoords(pos.x / width, pos.y / depth);
}

function roomFor(d: Drag, count: number) {
  return d.kind !== "draw" || count < MAX_BUILDINGS;
}

function hit(box: Building, p: Point) {
  return p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;
}

function patch(boxes: Building[], index: number, box: Building) {
  return boxes.map((b, i) => (i === index ? box : b));
}

function cameraPosition(from: Point, to: Point, aspect: number) {
  const a = mapPoint(from, aspect),
    b = mapPoint(to, aspect);
  if (Math.hypot(a.x - b.x, a.z - b.z) < 0.6) return a;
  return { ...a, yaw: heading(a, b) };
}

function CameraMarker({ pose, path, aspect }: Pick<Props, "pose" | "path" | "aspect">) {
  const { width, depth } = mapSize(aspect);
  const x = clamp(width / 2 + pose.x, 0, width),
    y = clamp(depth / 2 + pose.z, 0, depth);
  const dots = path.map((p) => width / 2 + p.pose.x + "," + (depth / 2 + p.pose.z)).join(" ");
  return (
    <>
      <polyline points={dots} stroke="#fffbea" strokeWidth=".42" fill="none" strokeDasharray=".6 .5" />
      <polyline points={dots} stroke="#973916" strokeWidth=".22" fill="none" strokeDasharray=".6 .5" />
      <g
        transform={`translate(${x} ${y}) rotate(${pose.yaw})`}
        stroke="white"
        strokeWidth=".22"
        fill="#b24721"
      >
        <path d="M0 0 L-4 -6.5 H4Z" fillOpacity=".42" />
        <path d="M0 -2.4 L1.5 1.65 L0 1.12 L-1.5 1.65Z" />
      </g>
    </>
  );
}

type FootprintProps = { box: Building; active: boolean; aspect: number } & SVGProps<SVGRectElement>;
function Footprint({ box, active, aspect, ...props }: FootprintProps) {
  const { width, depth } = mapSize(aspect);
  return (
    <rect
      {...props}
      x={(box.x * width) / unit}
      y={(box.y * depth) / unit}
      width={(box.w * width) / unit}
      height={(box.h * depth) / unit}
      stroke={active ? "#fff7bd" : "#163a34"}
      fill={box.roof}
      fillOpacity={active ? 0.78 : 0.5}
      strokeWidth={active ? 3 : 1.5}
      vectorEffect="non-scaling-stroke"
    />
  );
}

function Corner({ box, aspect, apply }: { box: Building; aspect: number; apply: (next: Building) => void }) {
  const { width, depth } = mapSize(aspect);
  const keys: Record<string, Point> = {
    ArrowLeft: { x: -5, y: 0 },
    ArrowRight: { x: 5, y: 0 },
    ArrowDown: { x: 0, y: 5 },
    ArrowUp: { x: 0, y: -5 },
  };
  return (
    <g
      transform={
        "translate(" + ((box.x + box.w) * width) / unit + " " + ((box.y + box.h) * depth) / unit + ")"
      }
      className="fc-resize"
    >
      <title>Drag to resize or use the arrow keys</title>
      <circle r=".61" fill="#fffae5" stroke="#113e33" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      <circle r=".18" fill="#b24721" />
      <circle
        r=".86"
        fill="transparent"
        data-grip="resize"
        tabIndex={0}
        aria-label="Resize building"
        onKeyDown={(e) => {
          const delta = keys[e.key];
          if (!delta) return;
          e.preventDefault();
          apply(resizeBuilding(box, delta.x, delta.y));
        }}
      />
    </g>
  );
}

function draftBuilding(d: Exclude<Drag, { kind: "camera" }>, to: Point) {
  if (d.kind === "draw") return outline(d.from, to);
  if (d.kind === "resize") return resizeBuilding(d.box, to.x - d.from.x, to.y - d.from.y);
  return shift(d.box, d.from, to);
}

function Plan(props: Props & { camera: boolean; selected: number; select: (index: number) => void }) {
  const { aspect, buildings, change, camera, selected, select, place } = props;
  const { width, depth } = mapSize(aspect);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<Building | null>(null);
  function start(e: MapEvent) {
    if (!e.isPrimary || e.button !== 0) return;
    const from = point(e, aspect);
    if (!from) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (camera) {
      drag.current = { kind: "camera", from };
      return place(mapPoint(from, aspect));
    }
    const current = buildings[selected];
    if (current && e.target instanceof Element && e.target.hasAttribute("data-grip")) {
      drag.current = { kind: "resize", index: selected, box: current, from };
      return;
    }
    const index = buildings.findLastIndex((box) => hit(box, from));
    const box = buildings[index];
    drag.current = box ? { kind: "move", index, box, from } : { kind: "draw", from };
  }
  function apply(d: Exclude<Drag, { kind: "camera" }>, box: Building) {
    if (d.kind !== "draw") {
      select(d.index);
      if (box.x !== d.box.x || box.y !== d.box.y || box.w !== d.box.w || box.h !== d.box.h)
        change(patch(buildings, d.index, box));
      return;
    }
    select(buildings.length);
    change([...buildings, box]);
  }
  function update(e: MapEvent, finish: boolean) {
    const d = drag.current;
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const to = point(e, aspect);
    if (!to) return;
    if (finish) {
      drag.current = null;
      setPreview(null);
    }
    if (d.kind === "camera") return place(cameraPosition(d.from, to, aspect));
    if (!roomFor(d, buildings.length)) return;
    const box = draftBuilding(d, to);
    if (!finish || !box) return setPreview(box);
    apply(d, box);
  }
  const active = buildings[selected];
  return (
    <svg
      className="fc-plan"
      aria-label="Layout map"
      viewBox={`0 0 ${width} ${depth}`}
      style={{ aspectRatio: aspect }}
      onPointerDown={start}
      onPointerMove={(e) => update(e, false)}
      onPointerUp={(e) => update(e, true)}
      onLostPointerCapture={() => {
        drag.current = null;
        setPreview(null);
      }}
    >
      <image href={props.image} width={width} height={depth} />
      {buildings.map((box, i) => (
        <Footprint
          key={i}
          box={box}
          aspect={aspect}
          active={i === selected}
          role="button"
          aria-label={"Building " + (i + 1)}
          aria-pressed={i === selected}
          tabIndex={camera ? -1 : 0}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            select(i);
          }}
        />
      ))}
      {preview && <Footprint box={preview} aspect={aspect} active />}
      <CameraMarker {...props} />
      {!camera && active && (
        <Corner
          box={preview ?? active}
          aspect={aspect}
          apply={(next) => change(patch(buildings, selected, next))}
        />
      )}
    </svg>
  );
}

function Swatch({ label, color, commit }: { label: string; color: string; commit: (color: string) => void }) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = field.current!;
    function finish() {
      if (color !== input.value) commit(input.value);
    }
    input.addEventListener("change", finish);
    return () => input.removeEventListener("change", finish);
  }, [color, commit]);
  return (
    <label>
      {label}
      <input key={color} ref={field} aria-label={label + " color"} type="color" defaultValue={color} />
    </label>
  );
}

function Settings({
  box,
  replace,
  remove,
}: {
  box: Building;
  replace: (box: Building) => void;
  remove: () => void;
}) {
  const [height, setHeight] = useState<number | null>(null);
  function commit(value: number) {
    setHeight(null);
    if (value !== box.height) replace({ ...box, height: value });
  }
  return (
    <div className="fc-building">
      <label>
        Height{" "}
        <input
          type="range"
          min="1"
          max="18"
          step=".25"
          aria-label="Building height"
          value={height ?? box.height}
          onChange={(e) => setHeight(e.target.valueAsNumber)}
          onPointerUp={(e) => commit(e.currentTarget.valueAsNumber)}
          onKeyUp={(e) => commit(e.currentTarget.valueAsNumber)}
          onBlur={(e) => commit(e.currentTarget.valueAsNumber)}
          onPointerCancel={() => setHeight(null)}
        />
        <output>{height ?? box.height}</output>
      </label>
      <div className="fc-row">
        <select
          aria-label="Roof shape"
          value={box.shape}
          onChange={(e) => replace({ ...box, shape: e.target.value as Building["shape"] })}
        >
          <option value="gable">Gable</option>
          <option value="hip">Hip</option>
          <option value="flat">Flat</option>
        </select>
        <Swatch label="Wall" color={box.wall} commit={(wall) => replace({ ...box, wall })} />
        <Swatch label="Roof" color={box.roof} commit={(roof) => replace({ ...box, roof })} />
        <button onClick={remove} aria-label="Delete building" title="Delete building">
          <Trash2 />
        </button>
      </div>
    </div>
  );
}

function Find({
  count,
  box,
  setReview,
}: {
  count: number;
  box: Building | undefined;
  setReview: (mode: Building | "auto") => void;
}) {
  return (
    <>
      {count < MAX_BUILDINGS && (
        <div className="fc-row fc-discover">
          <button className="fc-find" onClick={() => setReview("auto")}>
            <ScanLine />
            Find roofs
          </button>
          {box && <button onClick={() => setReview(box)}>Match this roof</button>}
        </div>
      )}
      <p className="fc-note">
        {box
          ? "Drag the corner to resize. Drag the building to move it."
          : "Drag a rectangle to draw a building. Tap a building to edit it or find similar roofs."}
      </p>
    </>
  );
}

export default function LayoutMap(props: Props) {
  const { buildings, change } = props;
  const [review, setReview] = useState<"auto" | Building | null>(buildings.length ? null : "auto");
  const [camera, setCamera] = useState(false);
  const [expanded, expand] = useState(false);
  const [history, remember] = useState<Building[][]>([]);
  const [selected, select] = useState(-1);
  const box = buildings[selected];
  useEffect(() => {
    if (!expanded) return;
    function close(e: KeyboardEvent) {
      if (e.key === "Escape") expand(false);
    }
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [expanded]);
  function edit(next: Building[]) {
    remember((old) => [...old.slice(-29), buildings]);
    change(next);
  }
  function undo() {
    change(history.at(-1)!);
    remember(history.slice(0, -1));
    select(-1);
  }
  function dismiss() {
    props.preview(null);
    setReview(null);
  }
  const action = expanded ? "Close map" : "Expand map";
  const expandButton = (
    <button onClick={() => expand(!expanded)} aria-label={action} title={action}>
      {expanded ? <Minimize2 /> : <Expand />}
    </button>
  );
  if (review) {
    return (
      <section className="fc-layout" data-expanded={expanded}>
        <RoofReview
          search={review}
          buildings={buildings}
          image={props.image}
          expandButton={expandButton}
          cancel={dismiss}
          preview={props.preview}
          add={(next) => {
            edit([...buildings, ...next]);
            select(-1);
            setCamera(false);
            expand(false);
            dismiss();
          }}
        />
      </section>
    );
  }
  return (
    <section className="fc-layout" data-expanded={expanded}>
      <div className="fc-row">
        <button aria-pressed={!camera} onClick={() => setCamera(false)}>
          <SquareDashed />
          Draw
        </button>
        <button aria-pressed={camera} onClick={() => setCamera(true)}>
          <Navigation />
          Place camera
        </button>
        <button aria-label="Undo" title="Undo" disabled={!history.length} onClick={undo}>
          <Undo2 />
        </button>
        {expandButton}
      </div>
      {camera ? (
        <p className="fc-note">Tap to place the camera. Drag from that point to aim.</p>
      ) : (
        <Find count={buildings.length} box={box} setReview={setReview} />
      )}
      <Plan {...props} camera={camera} selected={selected} select={select} change={edit} />
      {!camera && box && (
        <Settings
          key={selected}
          box={box}
          replace={(b) => edit(patch(buildings, selected, b))}
          remove={() => {
            edit(buildings.filter((_, i) => i !== selected));
            select(-1);
          }}
        />
      )}
      {buildings.length === MAX_BUILDINGS && (
        <p className="fc-note">This plan has 80 buildings. Delete one to add another.</p>
      )}
    </section>
  );
}
