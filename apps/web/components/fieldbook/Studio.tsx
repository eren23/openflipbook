"use client";
import { useState, useRef, useEffect } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  BookOpen,
  Camera as CameraIcon,
  Check,
  ChevronRight,
  CircleHelp,
  FolderOpen,
  ImagePlus,
  Layers,
  MapPin,
  PenLine,
  Plus,
  Redo2,
  Route,
  X,
} from "lucide-react";
import { Actions, Guide, More } from "./Actions";
import { Art } from "./Art";
import CameraStudio from "./camera/CameraStudio";
import { Draw } from "./Draw";
import { Compare, Dialog, Library, Prompt, Review, Start, Tools } from "./Panels";
import { Director } from "./Director";
import { Perspective } from "./Perspective";
import RoutePage from "./map-walk/RoutePage";
import { useRouteDrafts } from "./map-walk/Planner";
import { Study } from "./Study";
import { download } from "./images";
import { center, labels, trail, portable, type Book } from "./book";
import { subjects } from "./examples";
import { useStudio, type Workspace } from "./useStudio";
import type { Camera, Client, Panel } from "./workflow";
import "./studio.css";

function Header({ s }: { s: Workspace }) {
  return (
    <header className="fb-head">
      <div className="fb-logo">
        <BookOpen />
        OpenFlipbook
      </div>
      <div className="fb-row">
        {s.client && <a href="/">My Worlds</a>}
        <button className="fb-map-start" onClick={s.map}>
          <Layers />
          Try a city map
        </button>
        <button onClick={() => s.show("library")}>
          <FolderOpen />
          Projects
        </button>
        <button onClick={() => s.projects.art.current?.click()}>
          <ImagePlus />
          Upload
        </button>
        <button onClick={() => s.show("draw")}>
          <PenLine />
          Draw
        </button>
        <button className="fb-main" onClick={() => s.show("start")}>
          <Plus />
          New
        </button>
      </div>
      <input
        hidden
        ref={s.projects.art}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        aria-label="Upload picture"
        onChange={(e) => s.projects.upload(e.currentTarget, false)}
      />
      <input
        hidden
        ref={s.projects.file}
        type="file"
        accept=".json,application/json"
        aria-label="Open book"
        onChange={(e) => s.projects.upload(e.currentTarget, true)}
      />
    </header>
  );
}
function Details({ s }: { s: Workspace }) {
  const { page, run } = s;
  return (
    <aside className="fb-card">
      <div className="fb-kicker">
        <MapPin />
        {page.rect ? "Your selection" : "Whole picture"}
      </div>
      {page.rect ? (
        <label className="fb-subject">
          <input
            aria-label="Selection name"
            maxLength={100}
            value={page.subject ?? ""}
            placeholder="Name this area"
            onChange={(e) => s.set({ subject: e.target.value })}
          />
          <PenLine />
        </label>
      ) : (
        <h2>{page.title}</h2>
      )}
      <p>{page.note}</p>
      {page.intent === "view" && !page.tracks?.panorama && (
        <button className="fb-main" onClick={() => s.show("photo")}>
          <CameraIcon />
          Open full view
        </button>
      )}
      {page.memo && (
        <button className="fb-memo" onClick={() => run("notes")}>
          {page.memo}
        </button>
      )}
      <Actions page={page} run={run} online={!!s.client} room={s.room?.title} />
      <button onClick={() => s.show("route")}>
        <Route />
        Plan a route
      </button>
      <div className="fb-row fb-meta">
        <span>{s.client ? "Local tools are free" : "Offline · Free"}</span>
        <button onClick={() => run("guide")}>
          <CircleHelp />
          Guide
        </button>
      </div>
    </aside>
  );
}
function History({ s }: { s: Workspace }) {
  const { page, book } = s;
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el?.parentElement) el.parentElement.scrollLeft = el.offsetLeft - el.parentElement.offsetLeft - 10;
  }, [page.id]);
  return (
    <section className="fb-history">
      <div className="fb-row">
        <h3>Your pages</h3>
        <span>{book.pages.length}</span>
        <button disabled={book.pages.length === 1} onClick={() => s.show("compare")}>
          <ArrowLeftRight />
          Compare
        </button>
        {s.client && (
          <button onClick={() => s.show("tools")}>
            <Layers />
            Open in editor
          </button>
        )}
        <small>{s.status}</small>
      </div>
      <nav aria-label="All branches">
        {book.pages.map((p, i) => {
          const parent = book.pages.findIndex((a) => a.id === p.parent);
          return (
            <button
              key={p.id}
              ref={p === page ? ref : null}
              aria-current={p === page ? "page" : undefined}
              onClick={() => s.go(p.id)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.image} alt="" />
              <span>
                <small>
                  {i + 1} · {labels[p.intent]}
                  {parent >= 0 ? " from " + (parent + 1) : ""}
                </small>
                {p.title}
              </span>
            </button>
          );
        })}
      </nav>
    </section>
  );
}
function CameraPins({ s }: { s: Workspace }) {
  return s.book.pages.map((target, i) => {
    const pin = target.cameraPin;
    if (!pin || target.parent !== s.page.id) return null;
    const label = "Reopen view " + (i + 1) + " · " + target.title;
    return (
      <button
        key={target.id}
        className="fb-pin fb-saved-camera"
        style={{ left: pin.x * 100 + "%", top: pin.y * 100 + "%" }}
        aria-label={label}
        title={label}
        onClick={() => s.visit(target)}
      >
        <span>
          <CameraIcon />
        </span>
      </button>
    );
  });
}

function CanvasPage({ s }: { s: Workspace }) {
  const { book, page } = s;
  const path = trail(book);
  const next = book.pages.filter((p) => p.parent === page.id).at(-1);
  const markers = page.example ? subjects[page.example] : [];
  return (
    <>
      <Header s={s} />
      <main>
        <div className="fb-crumbs">
          <button aria-label="Back one page" disabled={!page.parent} onClick={() => s.go(page.parent!)}>
            <ArrowLeft />
          </button>
          <button aria-label="Forward one page" disabled={!next} onClick={() => s.go(next!.id)}>
            <Redo2 />
          </button>
          {path.slice(-3, -1).map((p) => (
            <button key={p.id} onClick={() => s.go(p.id)}>
              {p.title}
              <ChevronRight />
            </button>
          ))}
          <h1>{page.title}</h1>
        </div>
        <div className="fb-work">
          <div className="fb-board">
            <Art key={page.id} page={page} select={s.select}>
              <CameraPins s={s} />
            </Art>
            <div className="fb-hotspots">
              {markers.map((m, i) => (
                <button key={m.name} aria-pressed={page.marker === m.name} onClick={() => s.select(m)}>
                  {i + 1} · {m.name}
                </button>
              ))}
              {book.pages.map(
                (p) =>
                  p.parent === page.id &&
                  p.cameraPin && (
                    <button key={p.id} onClick={() => s.visit(p)}>
                      <CameraIcon />
                      {p.title}
                    </button>
                  ),
              )}
            </div>
            <p>Tap a detail or drag a box around it. A green camera opens a saved view.</p>
          </div>
          <Details s={s} />
        </div>
        <History s={s} />
      </main>
    </>
  );
}
function Notes({ s }: { s: Workspace }) {
  const [memo, set] = useState(s.page.memo || "");
  return (
    <>
      <textarea
        rows={5}
        value={memo}
        onChange={(e) => set(e.target.value)}
        aria-label="Page notes"
        maxLength={2000}
        placeholder="What did you notice?"
      />
      <button
        className="fb-main"
        onClick={() => {
          if (s.set({ memo })) s.close();
        }}
      >
        <Check />
        Save note
      </button>
    </>
  );
}
function ProjectDialog({ s }: { s: Workspace }) {
  const { projects, panel, show } = s;
  if (panel === "upload")
    return (
      <>
        <p>Choose a PNG, JPEG or WebP up to 12 MiB. A 2:1 panorama can be up to 8192 × 4096.</p>
        <button className="fb-main" onClick={() => projects.art.current?.click()}>
          <ImagePlus />
          Choose picture
        </button>
      </>
    );
  if (panel === "start")
    return (
      <Start
        idea={s.idea}
        setIdea={s.setIdea}
        online={!!s.client}
        prompt={() => (s.client ? s.run("start") : show("draw"))}
        upload={() => projects.art.current?.click()}
        draw={() => show("draw")}
        example={s.example}
        map={s.map}
        quay={s.quay}
      />
    );
  if (panel === "library")
    return <Library book={s.book} open={projects.resume} file={() => projects.file.current?.click()} />;
  if (panel === "compare") return <Compare book={s.book} />;
  if (panel === "guide") return <Guide online={!!s.client} />;

  if (panel === "study") return <Study page={s.page} attach={s.attach} />;
  if (panel === "more") return <More page={s.page} run={s.run} online={!!s.client} />;
  return (
    <Draw
      {...(panel === "mark" ? { source: s.page.image } : {})}
      idea={panel === "mark" ? "" : s.idea}
      done={s.draw}
    />
  );
}
function DraftPanel({ s, client }: { s: Workspace; client: Client }) {
  if (s.panel === "director" && s.request.intent === "view")
    return (
      <Director
        initial={s.request}
        price={client.price("view")}
        submit={s.generate}
        back={s.draft ? () => s.show("review") : undefined}
      />
    );
  return <Prompt request={s.request} price={client.price(s.request.intent)} submit={s.generate} />;
}

function reviewOptions({ request, show }: Workspace) {
  if (request.intent !== "view") return { source: request.source, adjust: undefined };
  const source = request.frame
    ? { ...request.source, image: request.frame, title: "Your camera frame" }
    : request.source;
  return { source, adjust: () => show("director") };
}

function PanelContent({ s }: { s: Workspace }) {
  if (s.panel === "notes") return <Notes s={s} />;
  if (s.panel === "tools")
    return <Tools page={s.page} save={s.publish} sketch={!!s.client?.sketch} world={!!s.client?.world} />;
  if (s.client && (s.panel === "prompt" || s.panel === "director"))
    return <DraftPanel s={s} client={s.client} />;
  if (s.panel === "review" && s.draft)
    return (
      <Review
        draft={s.draft}
        {...reviewOptions(s)}
        accept={s.accept}
        keepLocal={s.keepLocal}
        discard={s.close}
      />
    );
  return <ProjectDialog s={s} />;
}
const titles: Record<Panel, string> = {
  upload: "Upload a picture",
  start: "What would you like to explore?",
  library: "Your projects",
  more: "Explore this page",
  mark: "Draw on this picture",
  draw: "Start with a sketch",
  compare: "Compare pages",
  tools: "Continue in the app",
  director: "Generate a view",
  prompt: "Review your idea",
  review: "Keep this page?",
  notes: "Page notes",
  photo: "Full view",
  route: "Plan a route",
  guide: "From picture to film",
  study: "Compare model inputs",
};
/** A paid result stays on screen until a person keeps or discards it. */
function closing({ undecided, panel, show, close }: Workspace) {
  if (!undecided) return close;
  return panel === "review" ? undefined : () => show("review");
}
function Overlays({ s }: { s: Workspace }) {
  const { job, panel } = s;
  const error = job.error && (
    <div className="fb-error" role="alert">
      {job.error}
      <button aria-label="Dismiss" onClick={() => job.warn("")}>
        <X />
      </button>
    </div>
  );
  if (job.busy)
    return (
      <Dialog title={job.busy.name} close={job.busy.paid ? undefined : job.cancel}>
        <progress />
        {job.busy.paid && (
          <p>Keep this page open. The provider can charge for this page even if you stop.</p>
        )}
        <button onClick={job.cancel}>{job.busy.paid ? "Stop" : "Cancel"}</button>
      </Dialog>
    );
  if (s.projects.pending)
    return (
      <Dialog title="Keep a copy first" close={s.projects.stay}>
        <p>The browser could not save this project. Download a copy before you switch projects.</p>
        <button
          className="fb-main"
          onClick={() =>
            download(
              new Blob([portable(s.book)], { type: "application/json" }),
              "openflipbook-" + s.book.id.slice(0, 8) + ".json",
            )
          }
        >
          Download project
        </button>
        <button onClick={s.projects.stay}>Stay here</button>
        <button onClick={s.projects.discard}>Discard changes and switch</button>
      </Dialog>
    );
  if (!panel) return error;
  return (
    <Dialog
      key={panel}
      title={titles[panel]}
      close={closing(s)}
      wide={["draw", "mark", "compare", "review"].includes(panel)}
    >
      {error}
      <PanelContent s={s} />
    </Dialog>
  );
}
function Places({ s }: { s: Workspace }) {
  const parent = s.book.pages.find((p) => p.id === s.page.parent);
  if (!parent) return null;
  const rooms = s.book.pages.filter(
    (p) => p.parent === parent.id && (p === s.page || p.intent === "view" || p.tracks?.panorama),
  );
  return (
    <div className="fc-places">
      <button
        onClick={() => {
          s.studio.close();
          s.go(parent.id);
        }}
      >
        <MapPin />
        {parent.title}
      </button>
      {rooms.length > 1 && (
        <select
          aria-label="Change location"
          value={s.page.id}
          onChange={(e) => s.visit(rooms[e.target.selectedIndex])}
        >
          {rooms.map((room) => (
            <option key={room.id} value={room.id}>
              {room.title}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

type Props = {
  initial: Book;
  city: string;
  client?: Client;
  initialPanel?: Panel;
  idea?: string;
  start?: Camera;
};
export default function Studio({ initial, city, client, initialPanel, idea, start }: Props) {
  const s = useStudio(initial, city, client, initialPanel, idea, start);
  const { camera, change, capture, close } = s.studio;
  const drafts = useRouteDrafts();
  if (s.panel === "route") return <RoutePage key={s.page.id} page={s.page} close={s.close} drafts={drafts} />;
  if (s.panel === "photo") return <Perspective key={s.page.id} s={s} places={<Places s={s} />} />;
  return (
    <>
      <div className="fb" hidden={!!camera}>
        <CanvasPage s={s} />
        <Overlays s={s} />
      </div>
      {camera && (
        <div style={{ position: "fixed", inset: 0, zIndex: 1000 }}>
          <CameraStudio
            key={s.page.id + camera.scene}
            image={s.page.image}
            places={<Places s={s} />}
            depth={camera.depth}
            title={s.page.title}
            focus={s.page.rect ? center(s.page.rect) : { x: 0.5, y: 0.5 }}
            scene={camera.scene}
            data={s.page.tracks?.[camera.scene]}
            onImagine={s.client ? s.direct : undefined}
            onChange={change}
            onClose={() => {
              s.job.warn("");
              close();
            }}
            onCapture={capture}
          />
          {s.job.error && (
            <div role="alert" className="fb-camera-alert">
              {s.job.error}
              {s.studio.snapshot && (
                <a href={s.studio.snapshot} download="snapshot.png">
                  Download PNG
                </a>
              )}
              <button onClick={() => s.job.warn("")}>Dismiss</button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
