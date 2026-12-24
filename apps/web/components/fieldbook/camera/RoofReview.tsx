import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { Pipette } from "lucide-react";
import { mapCoords, MAX_BUILDINGS, unit, type Building } from "./plan";
import { detectRoofs, matchRoofs, roofColor, roofMap } from "./roofs";

type Raster = Awaited<ReturnType<typeof roofMap>>;
type Props = {
  search: "auto" | Building;
  buildings: Building[];
  image: string;
  expandButton: ReactNode;
  cancel: () => void;
  add: (boxes: Building[]) => void;
  preview: (boxes: Building[] | null) => void;
};

function withHeight(box: Building, floors: number) {
  const size = Math.sqrt(box.w * box.h);
  const levels = floors || (size < 86 ? 1 : size < 125 ? 2 : 3);
  const sand = ["#ecc595", "#f5e1b4", "#e3b699", "#eadbc4", "#edcba9"];
  return { ...box, height: Math.round(levels * 27) / 10, wall: sand[(box.x + box.y) % sand.length]! };
}

function Mark({
  box,
  map,
  checked,
  toggle,
  index,
}: {
  box: Building;
  map: Raster;
  checked: boolean;
  toggle: () => void;
  index: number;
}) {
  const x = (box.x * map.width) / unit,
    y = (box.y * map.height) / unit;
  const w = (box.w * map.width) / unit,
    h = (box.h * map.height) / unit;
  return (
    <rect
      role="checkbox"
      aria-label={"Roof " + (index + 1)}
      aria-checked={checked}
      tabIndex={0}
      x={x}
      y={y}
      width={w}
      height={h}
      rx={Math.min(w, h) * 0.07}
      onClick={toggle}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          toggle();
        }
      }}
    />
  );
}

function Suggestions({
  map,
  image,
  buildings,
  expandButton,
  cancel,
  add,
  preview,
  search,
}: Props & { map: Raster }) {
  const [picked, pick] = useState<number[]>();
  const [picking, sample] = useState(false);
  const [excluded, exclude] = useState<number[]>([]);
  const [floors, setFloors] = useState(0);
  const matches = useMemo(
    () => (search === "auto" ? detectRoofs(map, buildings, picked) : matchRoofs(map, buildings, search)),
    [map, buildings, picked, search],
  );
  const choices = useMemo(
    () => (search === "auto" ? matches.map((box) => withHeight(box, floors)) : matches),
    [matches, floors, search],
  );
  const kept = useMemo(() => choices.filter((_, i) => !excluded.includes(i)), [choices, excluded]);
  useEffect(() => {
    preview([...buildings, ...kept]);
  }, [buildings, kept, preview]);

  function selectColor(color?: number[]) {
    pick(color);
    sample(false);
    exclude([]);
  }
  function read(e: MouseEvent<SVGSVGElement>) {
    if (!picking) return;
    const pos = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse());
    if (pos.x < 0 || pos.x >= map.width || pos.y < 0 || pos.y >= map.height) return;
    selectColor(roofColor(map, mapCoords(pos.x / map.width, pos.y / map.height)));
  }
  function flip(i: number) {
    exclude((old) => (old.includes(i) ? old.filter((j) => i !== j) : [...old, i]));
  }
  return (
    <>
      <div className="fc-row fc-choices">
        <strong role="status">
          {kept.length} of {choices.length} roofs
        </strong>
        {choices.length > 0 && (
          <button onClick={() => exclude(kept.length ? choices.map((_, i) => i) : [])}>
            {kept.length ? "Clear" : "Select all"}
          </button>
        )}
        {expandButton}
      </div>
      <p className="fc-note">{instructions(picking, choices.length, buildings.length, search !== "auto")}</p>
      <svg
        className="fc-plan fc-roofs"
        aria-label="Roof suggestions"
        data-picking={picking}
        viewBox={"0 0 " + map.width + " " + map.height}
        style={{ aspectRatio: map.width / map.height }}
        onClick={read}
      >
        <image href={image} width={map.width} height={map.height} />
        {buildings.map((box, i) => (
          <rect
            key={i}
            x={(box.x * map.width) / unit}
            y={(box.y * map.height) / unit}
            width={(box.w * map.width) / unit}
            height={(box.h * map.height) / unit}
            fill="#143a36"
            fillOpacity=".52"
          />
        ))}
        {!picking &&
          matches.map((box, i) => (
            <Mark
              key={i}
              map={map}
              box={box}
              checked={!excluded.includes(i)}
              index={i}
              toggle={() => flip(i)}
            />
          ))}
      </svg>
      {search === "auto" && (
        <div className="fc-row">
          <button onClick={() => (picked ? selectColor() : sample(!picking))} aria-pressed={picking}>
            {picked ? <i style={{ background: "rgb(" + picked.join(",") + ")" }} /> : <Pipette />}
            {picked ? "All colors" : picking ? "Stop picking" : "Pick color"}
          </button>
          <select
            aria-label="Building floors"
            value={floors}
            onChange={(e) => setFloors(Number(e.target.value))}
          >
            <option value="0">Mixed heights</option>
            <option value="1">1 floor</option>
            <option value="2">2 floors</option>
            <option value="3">3 floors</option>
          </select>
        </div>
      )}
      <Commit
        search={search}
        count={choices.length}
        kept={kept}
        picking={picking}
        add={add}
        cancel={cancel}
      />
    </>
  );
}

function Commit({
  count,
  kept,
  search,
  picking,
  cancel,
  add,
}: Pick<Props, "search" | "cancel" | "add"> & {
  count: number;
  kept: Building[];
  picking: boolean;
}) {
  return (
    <div className="fc-row fc-commit">
      <button onClick={cancel}>{count || search !== "auto" ? "Cancel" : "Draw by hand"}</button>
      {count > 0 && (
        <button className="fc-primary" disabled={picking || !kept.length} onClick={() => add(kept)}>
          Add {kept.length} {kept.length === 1 ? "building" : "buildings"}
        </button>
      )}
    </div>
  );
}

function instructions(picking: boolean, count: number, existing: number, matched: boolean) {
  if (matched)
    return count
      ? "Tap to skip false matches. Each copy uses the size, height and colors of your building."
      : "No clear repeats. Try a different building or use Find roofs.";
  if (picking) return "Tap a roof on the map to find similar colors. This starts a new selection.";
  if (!count) return "No new rectangles found. Pick a roof color, draw buildings or crop a smaller area.";
  if (count + existing === MAX_BUILDINGS)
    return "The plan can hold 80 buildings. Tap a roof to remove it from this preview.";
  return "Tap a roof to keep or skip it. The 3D view shows your selection. You can change the heights.";
}

export default function RoofReview(props: Props) {
  const [data, setData] = useState<Raster | "error">();
  const { image, cancel } = props;
  useEffect(() => {
    let current = true;
    void roofMap(image).then(
      (map) => {
        if (current) setData(map);
      },
      () => {
        if (current) setData("error");
      },
    );
    return () => {
      current = false;
    };
  }, [image]);
  if (data && data !== "error") return <Suggestions {...props} map={data} />;
  return (
    <>
      <p className="fc-note" role="status">
        {data === "error"
          ? "Cannot read this map. Draw the buildings by hand."
          : "Looking for roofs on this device…"}
      </p>
      <button onClick={cancel}>Draw by hand</button>
    </>
  );
}
