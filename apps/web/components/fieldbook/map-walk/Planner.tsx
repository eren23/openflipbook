import { useState } from "react";
import { asData, decode, download as saveFile } from "../images";
import { Download, LocateFixed, MapPinPlus, Move, RotateCcw, Trash2, Upload } from "lucide-react";
import {
  camera,
  change,
  valid,
  focus,
  limit,
  plan,
  restore,
  importedTargets,
  type Action,
  type Book,
  type Point,
  type Camera,
  type Source,
} from "./route";
import Board from "./Board";
import Director from "./Director";
import { saveGuide } from "./guide";

export async function inspectMap(name: string, image: string): Promise<Source> {
  if (!/^data:image\/(png|webp|jpeg);base64,/.test(image)) throw Error("Choose a local PNG, JPEG or WebP.");
  const picture = await decode(image);
  const width = picture.naturalWidth,
    height = picture.naturalHeight;
  if (Math.min(width, height) < 32 || Math.max(width, height) > 4096)
    throw Error("Use a picture with 32 to 4096 pixels per side.");
  const bytes = Uint8Array.from(atob(image.split(",")[1]!), (c) => c.charCodeAt(0));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("");
  return { image, width, height, sha256, name };
}
async function openFile(file: File): Promise<Source> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 32 * 1024 * 1024)
    throw Error("Choose a PNG, JPEG or WebP under 32 MB.");
  return inspectMap(file.name, await asData(file));
}
function download(file: ReturnType<typeof plan>) {
  saveFile(
    new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }),
    "cameras-" + file.source.sha256.slice(0, 10) + ".json",
  );
}
const tools = [
  {
    key: "add",
    name: "Add",
    Icon: MapPinPlus,
    help: "Tap the map to add a camera. Select a number to adjust it.",
  },
  { key: "move", name: "Move", Icon: Move, help: "Tap a new location for the selected camera." },
  { key: "aim", name: "Aim", Icon: LocateFixed, help: "Tap the place you want the selected camera to face." },
] as const;
type Draft = { cameras: Camera[]; active: number; targets: Book["landmarks"] };
export function useRouteDrafts() {
  const [byMap, update] = useState<Record<string, Draft>>({});
  function save(key: string, value: Draft) {
    update((all) => ({ ...all, [key]: value }));
  }
  return { byMap, save };
}
export type PlannerProps = { book: Book; drafts: ReturnType<typeof useRouteDrafts> };

function Editor({ source, book, drafts }: PlannerProps & { source: Source }) {
  const original = source.sha256 === book.source.sha256;
  const { cameras, active, targets } = drafts.byMap[source.sha256] ?? {
    cameras: original ? book.points.map(camera) : [],
    targets: original ? book.landmarks : [],
    active: 0,
  };
  const set = (draft: Draft) => drafts.save(source.sha256, draft);
  const [history, remember] = useState<Draft[]>([]);
  const [mode, tool] = useState<Action>(cameras.length ? "move" : "add");
  const [fit] = useState(() =>
    focus(
      source,
      cameras.map((c) => c.point),
    ),
  );
  const [view, viewAs] = useState(fit);
  const [message, warn] = useState("");
  const selected = cameras[active];
  function edit(next: Camera[], index = active, refs = targets) {
    if ((next === cameras && refs === targets) || !valid(next))
      return warn("Keep adjacent positions and the aim point separate.");
    remember([...history.slice(-39), { cameras, active, targets }]);
    set({ cameras: next, active: index, targets: refs });
    if (!next.length) tool("add");
    warn("");
  }
  function place(point: Point) {
    if (mode === "add" && cameras.length >= limit)
      return warn("The route has 12 cameras. Remove one to add another.");
    edit(change(cameras, active, mode, point), mode === "add" ? cameras.length : active);
  }
  function select(index: number) {
    set({ cameras, active: index, targets });
    if (mode === "add") tool("move");
    warn("");
  }
  function adjust(fields: Partial<Camera>) {
    edit(cameras.map((c, i) => (i === active ? { ...c, ...fields } : c)));
  }
  function undo() {
    const previous = history.at(-1);
    if (!previous) return;
    set(previous);
    remember(history.slice(0, -1));
    warn("");
    if (!previous.cameras.length) tool("add");
  }
  function zoom(factor: number) {
    const z = Math.min(24, Math.max(1, view.zoom * factor));
    viewAs({ zoom: z, center: selected?.point ?? view.center });
  }
  async function importFile(file: File) {
    try {
      if (file.size > 500000) throw Error("Choose a camera plan under 500 KB.");
      const input = JSON.parse(await file.text());
      const next = restore(source, input);
      const refs =
        original && book.landmarks.length ? book.landmarks : importedTargets(source, input.landmarks, next);
      edit(next, 0, refs);
      tool("move");
      viewAs(
        focus(
          source,
          next.map((c) => c.point),
        ),
      );
    } catch (e) {
      warn(
        e instanceof SyntaxError ? "Choose a valid JSON file." : String(e instanceof Error ? e.message : e),
      );
    }
  }
  const info = tools.find((t) => t.key === mode)!;
  return (
    <section className="mw-draft">
      <article>
        <div className="mw-lineup">
          <span>{source.name}</span>
          <button onClick={() => viewAs({ zoom: 1, center: fit.center })}>Full map</button>
          <button
            disabled={!selected}
            onClick={() =>
              viewAs(
                focus(
                  source,
                  cameras.map((c) => c.point),
                ),
              )
            }
          >
            Fit path
          </button>
          <button onClick={() => zoom(0.5)} aria-label="Zoom out">
            −
          </button>
          <button onClick={() => zoom(2)} aria-label="Zoom in">
            +
          </button>
        </div>
        <Board
          source={source}
          landmarks={targets}
          cameras={cameras}
          selected={active}
          {...view}
          choose={(i) => (mode === "aim" ? place(cameras[i]!.point) : select(i))}
          place={place}
        />
        <div className="mw-lineup mw-steps">
          {cameras.map((c, i) => (
            <button
              key={i}
              aria-pressed={i === active}
              onClick={() => {
                select(i);
                viewAs({ ...view, center: c.point });
              }}
            >
              {i + 1}
            </button>
          ))}
          {cameras.length >= 2 && (
            <button
              onClick={() =>
                void saveGuide(source, cameras, active).catch(() =>
                  warn("Check the map and save the guide again."),
                )
              }
            >
              <Download />
              Save guide for camera {active + 1}
            </button>
          )}
        </div>
        <Director
          source={source}
          cameras={cameras}
          targets={targets}
          active={active}
          identify={(items) => edit(cameras, active, items)}
          apply={(next, index) => {
            edit(next, index);
            tool("move");
            viewAs(
              focus(
                source,
                next.map((c) => c.point),
              ),
            );
          }}
        />
      </article>
      <aside>
        <small>
          Draft · {cameras.length} / {limit} cameras
        </small>
        <h2>{selected ? "Camera " + (active + 1) : "Start a path"}</h2>
        <div className="mw-lineup">
          {tools.map((t) => (
            <button
              key={t.key}
              disabled={!selected && t.key !== "add"}
              aria-pressed={t.key === mode}
              onClick={() => {
                tool(t.key);
                warn("");
              }}
            >
              <t.Icon />
              {t.name}
            </button>
          ))}
        </div>
        <p role="status">{message || info.help}</p>
        {selected && (
          <>
            <label>
              Viewpoint
              <select
                value={selected.height}
                onChange={(e) => adjust({ height: e.target.value as Camera["height"] })}
              >
                <option>Low</option>
                <option>Street</option>
                <option>Rooftop</option>
              </select>
            </label>
            <label>
              View angle · {selected.angle}°
              <input
                type="range"
                min="35"
                max="105"
                step="5"
                value={selected.angle}
                onChange={(e) => adjust({ angle: e.target.valueAsNumber })}
              />
            </label>
            {selected.aim && <button onClick={() => adjust({ aim: null })}>Face along the path</button>}
          </>
        )}
        <div className="mw-lineup">
          <button onClick={undo} disabled={!history.length}>
            <RotateCcw />
            Undo
          </button>
          <button
            disabled={!selected}
            onClick={() =>
              edit(
                cameras.filter((_, i) => i !== active),
                Math.max(0, active - 1),
              )
            }
          >
            <Trash2 />
            Remove
          </button>
          <button
            disabled={!selected}
            onClick={() => {
              edit([], 0);
              viewAs({ ...fit, zoom: 1 });
            }}
          >
            Clear
          </button>
        </div>
        <button
          className="mw-gold"
          disabled={cameras.length < 2}
          onClick={() => download(plan(source, cameras, targets))}
        >
          <Download />
          Save camera plan
        </button>
        <label className="mw-upload">
          <Upload />
          Open camera plan
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importFile(f);
              e.target.value = "";
            }}
          />
        </label>
        <p>
          Keep the original map with the plan. Open both files here to resume. You can also use the plan for
          an illustrated walk in Play, on the same map. Planning uses no credits.
        </p>
      </aside>
    </section>
  );
}

export default function Planner({ book, drafts }: PlannerProps) {
  const [source, setSource] = useState(book.source);
  const [error, warn] = useState("");
  const [busy, loading] = useState(false);
  async function load(file: File) {
    loading(true);
    warn("");
    try {
      const next = await openFile(file);
      setSource(next);
    } catch (e) {
      warn(e instanceof Error ? e.message : "Choose another picture.");
    } finally {
      loading(false);
    }
  }
  return (
    <>
      <div className="mw-lineup mw-note">
        <span>Choose a map, place cameras, then save the path.</span>
        {source.sha256 !== book.source.sha256 && (
          <button
            disabled={busy}
            onClick={() => {
              setSource(book.source);
              warn("");
            }}
          >
            Return to original map
          </button>
        )}
        <label className="mw-upload">
          <Upload />
          Open a map
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void load(f);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      <Editor key={source.sha256} source={source} book={book} drafts={drafts} />
    </>
  );
}
