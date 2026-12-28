"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { onWalls, type CityPaint } from "@/lib/city-build-types";
import { newTraceId } from "@/lib/trace";

type Frame = RefObject<HTMLIFrameElement | null>;
type EngineMessage = { type?: string; what?: string; why?: string; name?: string; id?: string; view?: object };

/** What the owner of a place needs to paint a view. */
export interface PaintOffer { url: string; expected_usd: string; max_usd: string; views: CityPaint[] }

/** looking: the 3D page takes the view. sending: the order is on its way. waiting: the list of views tells the end. hanging: the 3D page puts the paint on the walls. */
interface Work { id: string; step: "looking" | "sending" | "waiting" | "hanging" }

const PAINTING = "Painting. You can go on walking.";
const LINES = { looking: "Looking...", sending: PAINTING, waiting: PAINTING, hanging: PAINTING };
const POLL_MS = 4000;
const PILL = "rounded-2xl bg-black/70 px-3 py-1 text-xs text-white";
const BUTTON = `${PILL} hover:bg-black disabled:opacity-60`;

const fromEngine = (event: MessageEvent, frame: HTMLIFrameElement | null) =>
  event.origin === window.location.origin && event.source === frame?.contentWindow;

/** Without this the walk keys do nothing until the first click into the picture. */
const giveKeys = (frame: HTMLIFrameElement | null) => {
  if (document.activeElement === document.body) frame?.focus();
};

/** Calls `hear` for each message of the 3D page. Only the own frame counts, and only from this site. */
function useEngine(frame: Frame, hear: (message: EngineMessage) => void) {
  useEffect(() => {
    const on = (event: MessageEvent<EngineMessage | null>) => {
      if (fromEngine(event, frame.current) && event.data?.type === "city") hear(event.data);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  });
}

const tell = (frame: Frame, message: { what: "take"; id: string } | { what: "hang"; plate: CityPaint["plate"] }) =>
  frame.current?.contentWindow?.postMessage({ type: "app", ...message }, window.location.origin);

/** What the app says, or null when the answer got lost on the way. */
const ask = (url: string, init?: RequestInit): Promise<{ views?: CityPaint[]; error?: string } | null> =>
  fetch(url, init).then(response => response.json()).catch(() => null);

/** The view that the owner asked for, from the press on the button until its paint is on the walls. */
function usePaint(frame: Frame, ready: boolean, { url, max_usd, views: first }: PaintOffer) {
  const [views, setViews] = useState(first);
  const last = views.at(-1);
  // A reload during the painting goes on here.
  const [work, setWork] = useState<Work | null>(last?.state === "painting" ? { id: last.id, step: "waiting" } : null);
  const [said, setSaid] = useState(last?.again ? last.message : "");
  const end = (text: string) => { setWork(null); setSaid(text); };

  const press = () => {
    const id = last?.again ? last.id : `view-${newTraceId().replaceAll("-", "")}`;
    setWork({ id, step: "looking" });
    frame.current?.focus();
    // The 3D page draws in this same thread. The browser must first show that it looks.
    requestAnimationFrame(() => setTimeout(() => tell(frame, { what: "take", id })));
  };
  const send = async (id: string, view?: object) => {
    setWork({ id, step: "sending" });
    const body = JSON.stringify({ max_usd, view: { ...view, id } });
    const got = await ask(url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    if (got?.error) return end(got.error);
    // Without an answer nobody knows if the order arrived. The next read finds out.
    if (got?.views) setViews(got.views);
    setWork({ id, step: "waiting" });
  };
  useEngine(frame, ({ what, id, view, why }) => {
    if (!work || work.id !== id) return;
    if (what === "view" && work.step === "looking") void send(work.id, view);
    if (what === "hung") end("Painted. It stays on the walls.");
    if (what === "cannot") end(String(why ?? ""));
  });

  const waiting = work?.step === "waiting" ? work.id : null;
  const mine = views.find(v => v.id === waiting);
  const open = !mine || mine.state === "painting" ? waiting : null;
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(async () => {
      const got = await ask(url);
      if (got?.views && !got.views.some(v => v.id === open)) { setWork(null); setSaid("The order did not arrive. Try again."); }
      setViews(old => got?.views ?? [...old]); // without an answer it is a new list too, so this effect asks again
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [open, views, url]);
  useEffect(() => {
    if (!mine || mine.state === "painting") return;
    if (mine.state !== "painted") { setWork(null); setSaid(mine.message); }
    else if (ready) { setWork({ id: mine.id, step: "hanging" }); tell(frame, { what: "hang", plate: mine.plate }); }
  }, [mine, ready, frame]);

  /** Takes the last paint off. The result is true when the 3D page has to open again. */
  const undo = async () => {
    frame.current?.focus();
    const got = await ask(`${url}&view=${onWalls(views).at(-1)!.id}`, { method: "DELETE" });
    if (got?.views) setViews(got.views);
    setSaid(got ? got.error ?? "" : "The app did not answer. Try again.");
    return Boolean(got?.views);
  };
  return { busy: Boolean(work), line: work ? LINES[work.step] : said, painted: onWalls(views).length > 0, press, undo };
}

function Paint({ frame, ready, offer, reopen }: { frame: Frame; ready: boolean; offer: PaintOffer; reopen: () => void }) {
  const { busy, line, painted, press, undo } = usePaint(frame, ready, offer);
  return (
    <>
      {!busy && (
        <button type="button" className={BUTTON} disabled={!ready} title={`At most $${offer.max_usd}, if it needs a second try.`} onClick={press}>
          Paint this view · about ${offer.expected_usd}
        </button>
      )}
      {!busy && painted && (
        <button type="button" className={BUTTON} disabled={!ready} onClick={async () => { if (await undo()) reopen(); }}>Take the last paint off</button>
      )}
      <div aria-live="polite">{line && <p className={`${PILL} max-w-sm`}>{line}</p>}</div>
    </>
  );
}

/** The engine in a full window. It shows only what its own frame says. */
export function WalkFrame({ src, title, back, paint }: { src: string; title: string; back: string; paint?: PaintOffer | undefined }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState("");
  const [visit, setVisit] = useState("");
  const [turn, setTurn] = useState(0);
  useEngine(frame, ({ what, why, name }) => {
    if (what === "ready") {
      setReady(true);
      giveKeys(frame.current);
    }
    if (what === "failed") setFailed(String(why ?? ""));
    if (what === "visit") setVisit(String(name ?? ""));
  });
  const reopen = () => { setReady(false); setVisit(""); setTurn(n => n + 1); };
  return (
    <>
      <iframe key={turn} ref={frame} src={src} title={title} allow="fullscreen" className="h-full w-full border-0" />
      <div className="absolute left-2 top-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <a href={back} className={BUTTON}>Back to the picture</a>
        {paint && <Paint frame={frame} ready={ready} offer={paint} reopen={reopen} />}
      </div>
      {/* The engine shows all this on its own page. These lines are for screen readers. */}
      {!failed && <p role="status" className="sr-only">{ready ? visit : "Opening the place..."}</p>}
      {failed && <p role="alert" className="sr-only">This place could not open: {failed}</p>}
    </>
  );
}
