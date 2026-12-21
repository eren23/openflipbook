import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Compass, Footprints, Route } from "lucide-react";
import Explore from "../../components/fieldbook/map-walk/Explore";
import Planner, { useRouteDrafts } from "../../components/fieldbook/map-walk/Planner";
import { switchExit, type Book } from "../../components/fieldbook/map-walk/route";
import "../../components/fieldbook/map-walk/walk.css";
import { download } from "../../components/fieldbook/images";

const book: Book = JSON.parse(document.getElementById("book")!.textContent!);
const sharing = document.body.dataset.share === "true";
function saveViewer() {
  const copy = document.documentElement.cloneNode(true) as HTMLElement;
  copy.querySelector("#root")!.replaceChildren();
  copy.querySelector("body")!.dataset.share = "true";
  download(new Blob(["<!doctype html>", copy.outerHTML], { type: "text/html" }), "walk.html");
}

function firstView() {
  const n = Number(new URLSearchParams(location.hash.slice(1)).get("view"));
  return Number.isInteger(n) && n > 0 && n <= book.frames.length ? n - 1 : 0;
}

function Branch({ index, active, back }: { index: number; active: boolean; back: () => void }) {
  const drafts = useRouteDrafts();
  const path = book.paths![index]!;
  const plan: Book = { source: book.source, landmarks: book.landmarks, ...path, frames: [] };
  return (
    <div hidden={!active}>
      <div className="mw-fork">
        <small>Camera plan · Edit the route on the map</small>
        <div className="mw-lineup">
          <span>{path.title}</span>
          <button onClick={back}>Back to walk</button>
        </div>
      </div>
      <Planner book={plan} drafts={drafts} />
    </div>
  );
}

function App() {
  const show = book.frames.length > 1;
  const [planning, edit] = useState(!show);
  const [at, select] = useState(firstView);
  const [walk, route] = useState(book);
  function takeOtherExit() {
    route(switchExit);
    select(book.frames.length - 1);
  }
  const drafts = useRouteDrafts();
  const [ever, load] = useState(!show);
  const [path, pick] = useState<number | null>(null);
  const [opened, remember] = useState<number[]>([]);
  function planPath(i: number) {
    if (!opened.includes(i)) remember([...opened, i]);
    pick(i);
    edit(true);
    window.scrollTo(0, 0);
  }
  return (
    <div className="mw">
      <header>
        <div className="mw-name">
          <Compass />
          <div>
            <small>OpenFlipbook · {book.source.name}</small>
            <h1>{book.title}</h1>
          </div>
        </div>
        {show && !sharing && (
          <nav>
            {!planning && <button onClick={saveViewer}>Save offline walk</button>}
            <button aria-pressed={!planning} onClick={() => edit(false)}>
              <Footprints />
              Explore
            </button>
            <button
              aria-pressed={planning && path === null}
              onClick={() => {
                pick(null);
                load(true);
                edit(true);
              }}
            >
              <Route />
              Plan a route
            </button>
          </nav>
        )}
      </header>
      {!planning && (
        <Explore
          book={walk}
          at={at}
          choose={select}
          takeOtherExit={takeOtherExit}
          {...(sharing ? {} : { planPath })}
        />
      )}
      {ever && (
        <div hidden={!planning || path !== null}>
          <Planner book={walk} drafts={drafts} />
        </div>
      )}
      {opened.map((i) => (
        <Branch key={i} index={i} active={planning && path === i} back={() => edit(false)} />
      ))}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
