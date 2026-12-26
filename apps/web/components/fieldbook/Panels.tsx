import { useWorldMap } from "@/hooks/useWorldMap";
import { hasWalkableMap, walkUrl } from "@/lib/play-url";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  CloudUpload,
  Download,
  FileUp,
  ImagePlus,
  Landmark,
  Orbit,
  PenLine,
  Sparkles,
  X,
} from "lucide-react";
import { current, portable, type Book, type Leaf } from "./book";
import { download } from "./images";
import { titles } from "./library";
import { promptLimit, type Request, type Draft } from "./workflow";

export function Dialog({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  /** Without this, the dialog has no close button and stays open until its content changes. */
  close: (() => void) | undefined;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className={wide ? "fb-modal fb-wide" : "fb-modal"}
      ref={ref}
      onCancel={(e) => {
        // A file input inside the dialog sends the same event.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close?.();
      }}
      onClose={() => {
        // A second Escape closes the dialog even after preventDefault.
        if (ref.current?.open) return;
        if (close) close();
        else ref.current?.showModal();
      }}
      aria-label={title}
    >
      <header className="fb-row">
        <h2>{title}</h2>
        {close && (
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        )}
      </header>
      {children}
    </dialog>
  );
}
type StartProps = {
  map: () => void;
  quay: () => void;
  idea: string;
  setIdea: (s: string) => void;
  prompt: () => void;
  upload: () => void;
  draw: () => void;
  example: (name: NonNullable<Leaf["example"]>) => void;
  online: boolean;
};
export function Start({ map, quay, idea, setIdea, prompt, draw, upload, online, example }: StartProps) {
  return (
    <>
      <p>
        {online
          ? "Describe a place, a question or an idea. You can check the price before you generate a page."
          : "Start with a picture or a sketch. This offline edition works without an account."}
      </p>
      <form
        className="fb-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (idea.trim()) prompt();
        }}
      >
        <input
          maxLength={160}
          placeholder={online ? "How does a mechanical clock work?" : "Give your sketch a title"}
          aria-label="Your idea"
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
        />
        <button className="fb-main" disabled={!idea.trim()}>
          {online ? (
            <>
              <Sparkles />
              Review idea
            </>
          ) : (
            <>
              <PenLine />
              Sketch idea
            </>
          )}
        </button>
      </form>
      <div className="fb-grid">
        <button onClick={upload}>
          <ImagePlus />
          Upload a picture
        </button>
        <button onClick={draw}>
          <PenLine />
          Draw from scratch
        </button>
      </div>
      <p className="fb-kicker">Try a complete example</p>
      <button onClick={() => example("bellwater")}>
        <Landmark />
        <span>
          Bellwater<small>Explore two street and interior views and two panoramas.</small>
        </span>
      </button>
      <button onClick={() => example("harbor")}>
        <Landmark />
        <span>
          Port of Tides<small>Visit the glasshouse and film a walk.</small>
        </span>
      </button>
      <button onClick={quay}>
        <Landmark />
        <span>
          Saffron Quay<small>Find roofs on a map and build a 3D street.</small>
        </span>
      </button>
      <button onClick={map}>
        <Landmark />
        <span>
          Ankh-Morpork<small>Shape a city block from the original map.</small>
        </span>
      </button>
      <button onClick={() => example("wheel")}>
        <Orbit />
        <span>
          How water turns a machine<small>Follow an explanation from waterwheel to planets.</small>
        </span>
      </button>
      <button onClick={() => example("sketch")}>
        <PenLine />
        <span>
          Sketch to brass<small>Compare the sketch with its hand-built 3D model.</small>
        </span>
      </button>
    </>
  );
}

export function Library({ book, open, file }: { book: Book; open: (id: string) => void; file: () => void }) {
  const [entries, list] = useState<Awaited<ReturnType<typeof titles>>>([]);
  useEffect(() => {
    void titles()
      .then(list)
      .catch(() => list([]));
  }, []);
  return (
    <>
      <p>
        Your browser keeps local copies on this device. Download the project to keep the pictures, branches,
        notes and camera paths together.
      </p>
      <div className="fb-grid">
        <button
          onClick={() =>
            download(
              new Blob([portable(book)], { type: "application/json" }),
              "openflipbook-" + book.id.slice(0, 8) + ".json",
            )
          }
        >
          <Download />
          Download project
        </button>
        <button onClick={file}>
          <FileUp />
          Open project file
        </button>
      </div>
      <p className="fb-kicker">On this device</p>
      {entries.map((e) => (
        <button key={e.id} onClick={() => open(e.id)} disabled={e.id === book.id}>
          <span>
            {e.name}
            <small>
              {e.count} {e.count === 1 ? "page" : "pages"} · {new Date(e.time).toLocaleString()}
            </small>
          </span>
        </button>
      ))}
    </>
  );
}

function SavedWalkLink({ session }: { session: string }) {
  const map = useWorldMap(session);
  if (map.snapshot?.session_id !== session || !hasWalkableMap(map.entities)) return null;
  return (
    <a href={walkUrl(session)}>
      <ArrowUpRight />
      <span>Walk the saved world<small>Use the last saved 3D layout.</small></span>
    </a>
  );
}

export function Tools({
  page,
  save,
  sketch,
  world,
}: {
  page: Leaf;
  save: () => void;
  sketch: boolean;
  world: boolean;
}) {
  if (!page.origin)
    return (
      <>
        <p>
          Save a copy of this picture and title to My Worlds to use Sketch, the 3D world editor and Play. Your
          local history stays here.
        </p>
        <button className="fb-main" onClick={save}>
          <CloudUpload />
          Save picture to My Worlds
        </button>
      </>
    );
  const source = encodeURIComponent(page.origin.node);
  return (
    <>
      <a href={"/play?continue=" + encodeURIComponent(page.origin.session) + "&node=" + source}>
        <ArrowUpRight />
        <span>
          Explore in Play<small>Explore landmarks, enter places and extend the map.</small>
        </span>
      </a>
      {sketch && (
        <a href={"/sketch?source=" + source}>
          <ArrowUpRight />
          <span>
            Draw in Sketch<small>Use the picture as a guide for your drawing.</small>
          </span>
        </a>
      )}
      {world && <SavedWalkLink session={page.origin.session} />}
      {world && (
        <a href={"/sketch/world?source=" + source}>
          <ArrowUpRight />
          <span>
            Build a 3D world<small>Lay out objects, set materials and lights, and adjust physics.</small>
          </span>
        </a>
      )}
    </>
  );
}
export function Pair({ first, last }: { first: Leaf; last: Pick<Leaf, "image" | "title"> }) {
  return (
    <div className="fb-pair">
      {[first, last].map((p, i) => (
        <figure key={i}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt={p.title} src={p.image} />
          <figcaption>
            {i === 0 ? "Before" : "After"} · {p.title}
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
export function Compare({ book }: { book: Book }) {
  const page = current(book);
  const [id, choose] = useState(page.parent ?? book.pages.find((p) => p.id !== page.id)?.id);
  const first = book.pages.find((p) => p.id === id)!;
  return (
    <>
      <select aria-label="Compare with" value={id} onChange={(e) => choose(e.target.value)}>
        {book.pages.map(
          (p, i) =>
            p !== page && (
              <option key={p.id} value={p.id}>
                {i + 1} · {p.title}
              </option>
            ),
        )}
      </select>
      <Pair first={first} last={page} />
    </>
  );
}
const generationLabels: Record<Request["intent"], string> = {
  view: "Generate this view",
  start: "Generate a page",
  explore: "Explore this question",
  explain: "Generate an explanation",
  closer: "Generate a close-up",
  inside: "Imagine the interior",
  wider: "Generate a wider view",
  related: "Illustrate a related idea",
  edit: "Generate the edit",
};
export function Prompt({
  request,
  price,
  submit,
}: {
  request: Request;
  price: string;
  submit: (input: Request) => void;
}) {
  const [text, change] = useState(request.prompt);
  const limit = promptLimit(request.intent);
  return (
    <>
      <textarea
        aria-label="Generation instructions"
        rows={4}
        maxLength={limit}
        value={text}
        onChange={(e) => change(e.target.value)}
      />
      <small>
        {text.length} / {limit} characters
      </small>
      <p>
        {request.source
          ? "This sends the selected picture and instructions to the generation service."
          : "This sends your idea to the generation service."}{" "}
        Review the result before you keep it. The provider can charge for a discarded result.
      </p>
      <p>Balanced · One attempt · Estimated {price}</p>
      <button
        className="fb-main"
        disabled={!text.trim() || text.length > limit}
        onClick={() => submit({ ...request, prompt: text.trim() })}
      >
        <Sparkles />
        {generationLabels[request.intent]}
      </button>
    </>
  );
}
export function Review({
  draft,
  source,
  accept,
  keepLocal,
  adjust,
  discard,
}: {
  draft: Draft;
  source: Leaf | undefined;
  accept: () => void;
  keepLocal: () => void;
  adjust: (() => void) | undefined;
  discard: () => void;
}) {
  return (
    <>
      {source ? (
        <Pair first={source} last={draft.page} />
      ) : (
        <figure>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={draft.page.image} alt={draft.page.title} />
          <figcaption>{draft.page.title}</figcaption>
        </figure>
      )}
      <div className="fb-row">
        <button className="fb-main" onClick={accept}>
          Keep in My Worlds
        </button>
        <button onClick={keepLocal}>Keep on this device</button>
        <a download={"picture." + draft.page.image.split(";")[0]!.slice(11)} href={draft.page.image}>
          Download picture
        </a>
        {adjust && <button onClick={adjust}>Adjust view</button>}
        <button onClick={discard}>Discard</button>
      </div>
    </>
  );
}
