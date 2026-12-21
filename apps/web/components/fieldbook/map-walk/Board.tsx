import type { MouseEvent } from "react";
import {
  bearing,
  directions,
  labelSide,
  normalize,
  region,
  type Camera,
  type Point,
  type Source,
  type Book,
} from "./route";

type BoardProps = {
  source: Source;
  cameras: Camera[];
  selected: number;
  zoom: number;
  center: Point;
  choose: (index: number) => void;
  place?: (point: Point) => void;
  overview?: boolean;
  landmarks?: Book["landmarks"];
};

function inside({ x, y }: Point) {
  return x >= 0 && x <= 1 && y >= 0 && y <= 1;
}

function cone(angle: number) {
  const rad = (angle * Math.PI) / 360;
  const x = Math.sin(rad) * 70,
    y = -Math.cos(rad) * 70;
  return "M0 0 L" + -x + " " + y + " A70 70 0 0 1 " + x + " " + y + " Z";
}

function Compass({ angle, heading }: { angle: number; heading: number }) {
  return (
    <svg
      className="mw-cone"
      aria-hidden="true"
      viewBox="-75 -75 150 150"
      style={{ transform: "rotate(" + heading + "deg)" }}
    >
      <path d={cone(angle)} fill="#ffc76d75" stroke="#572e16" strokeWidth="1.5" />
      <path d="M0 -46 L0 -10" stroke="#572e16" strokeWidth="5" />
      <path d="M0 -46 L0 -10" stroke="#ffda91" strokeWidth="2" />
    </svg>
  );
}

export default function Board({
  source,
  cameras,
  selected,
  zoom,
  center,
  choose,
  place,
  overview,
  landmarks,
}: BoardProps) {
  const { width, height } = source;
  const box = region(
    source,
    cameras.map((c) => c.point),
    zoom,
    center,
  );
  const route = directions(source, cameras, []);
  const heading = route?.checkpoints[selected]?.heading_degrees ?? 0;
  const ratio = (1000 * height) / width;
  const line = box.positions.map((p) => [p.x * 1000, p.y * ratio].join(",")).join(" ");
  function onMap(event: MouseEvent<HTMLElement>) {
    const b = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - b.left) / b.width,
      y = (event.clientY - b.top) / b.height;
    if (inside({ x, y })) place?.(normalize(source, box, { x, y }));
  }
  return (
    <div className="mw-map" style={{ aspectRatio: width / height }} onClick={onMap} data-edit={!!place}>
      <picture>
        <img
          draggable={false}
          src={source.image}
          alt={source.name}
          style={{
            width: zoom * 100 + "%",
            left: (-box.left / box.width) * 100 + "%",
            top: (-box.top / box.height) * 100 + "%",
          }}
        />
      </picture>
      <svg className="mw-line" aria-hidden="true" viewBox={"0 0 1000 " + ratio}>
        {landmarks?.map(({ id, source_rectangle: r }, i) => (
          <g key={id}>
            <rect
              x={((r.left - box.left) * 1000) / box.width}
              y={((r.top - box.top) * ratio) / box.height}
              width={(r.width * 1000) / box.width}
              height={(r.height * ratio) / box.height}
              fill="none"
              stroke="#146067"
              strokeDasharray="5 4"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
            {/^(roof|detail)-/.test(id) && (
              <text
                x={((r.left - box.left) * 1000) / box.width}
                y={((r.top - box.top) * ratio) / box.height}
                fontSize="30"
                fill="#fff"
                stroke="#092b2f"
                strokeWidth="6"
                paintOrder="stroke"
              >
                {i + 1}
              </text>
            )}
          </g>
        ))}
        <polyline
          points={line}
          fill="none"
          stroke="#fff1d2"
          strokeWidth={7}
          vectorEffect="non-scaling-stroke"
        />
        <polyline
          points={line}
          fill="none"
          stroke="#0c4c51"
          strokeWidth={4}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {box.positions.map((p, i) => {
        const c = cameras[i]!;
        if (overview && i !== selected) return null;
        if (!inside(p)) return null;
        return (
          <button
            type="button"
            className="mw-pin"
            data-side={labelSide(box.positions, i, overview)}
            key={i}
            style={{ left: p.x * 100 + "%", top: p.y * 100 + "%" }}
            aria-label={(overview ? "Zoom to camera " : "Camera ") + (i + 1)}
            aria-pressed={i === selected}
            onClick={(event) => {
              event.stopPropagation();
              choose(i);
            }}
          >
            {!overview && i === selected && (c.aim || route) && (
              <Compass angle={place ? c.angle : 12} heading={bearing(source, c, heading)} />
            )}
            <span>{i + 1}</span>
          </button>
        );
      })}
    </div>
  );
}
