"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { onWalls, type CityFilm, type CityPaint } from "@/lib/city-build-types";
import { playNodeUrl } from "@/lib/play-url";
import { newTraceId } from "@/lib/trace";

type Frame = RefObject<HTMLIFrameElement | null>;
/** The pictures of a walk, as the 3D page took them. */
interface Shots { about: object; film: Blob }
interface EngineMessage extends Partial<Shots> { type?: string; what?: string; why?: string; name?: string; id?: string; view?: object; metres?: number; done?: number }

interface Price { expected_usd: string; max_usd: string }
/** What the owner of a place needs to paint a view. */
export interface PaintOffer extends Price { url: string; views: CityPaint[] }
/** What a person needs for the films of a place. Only the owner has a price, and only with a price somebody can make a film. */
export interface FilmOffer { url: string; session: string; films: CityFilm[]; price: Price | null }

/** looking: the 3D page takes the view or the pictures of the walk. sending: the order is on its way. waiting: the list of orders tells the end. hanging: the 3D page puts the paint on the walls. */
interface Work { id: string; step: "looking" | "sending" | "waiting" | "hanging" }

const PAINTING = "Painting. You can go on walking.";
const LINES = { looking: "Looking...", sending: PAINTING, waiting: PAINTING, hanging: PAINTING };
const SHORT = 8; // metres. A shorter way is no film
const POLL_MS = 4000;
const PILL = "rounded-2xl bg-black/70 px-3 py-1 text-xs text-white";
const BUTTON = `${PILL} hover:bg-black disabled:opacity-60`;
const MAIN = "rounded-2xl bg-amber-300 px-4 py-2 text-sm font-semibold text-black shadow-lg hover:bg-amber-200";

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

const tell = (frame: Frame, message: { what: "take" | "film"; id: string } | { what: "hang"; plate: CityPaint["plate"] } | { what: "painting" }) =>
  frame.current?.contentWindow?.postMessage({ type: "app", ...message }, window.location.origin);

const newId = (kind: "view" | "film") => `${kind}-${newTraceId().replaceAll("-", "")}`;

/** What the app says, or null when the answer got lost on the way. */
const ask = <T,>(url: string, init?: RequestInit): Promise<{ list?: T[]; error?: string } | null> =>
  fetch(url, init).then(response => response.json()).then(got => ({ list: got.views ?? got.films, error: got.error })).catch(() => null);

/** The views or the films of this place, and the work on one of them: from the press on the button until `end`. */
function useOrders<T extends CityPaint | CityFilm>(frame: Frame, url: string, first: T[]) {
  const [orders, setOrders] = useState(first);
  const last = orders.at(-1);
  // A reload during the work goes on here.
  const [work, setWork] = useState<Work | null>(last?.state === "painting" ? { id: last.id, step: "waiting" } : null);
  const [said, setSaid] = useState(last?.again ? last.message : "");
  const end = useCallback((text: string) => { setWork(null); setSaid(text); }, []);

  const look = (what: "take" | "film", id: string) => {
    setWork({ id, step: "looking" });
    frame.current?.focus();
    // The 3D page draws in this same thread. The browser must first show that it looks.
    requestAnimationFrame(() => setTimeout(() => tell(frame, { what, id })));
  };
  const send = async (id: string, order: RequestInit, more = "") => {
    setWork({ id, step: "sending" });
    const got = await ask<T>(url + more, { method: "POST", ...order });
    if (got?.error) return end(got.error);
    // Without an answer nobody knows if the order arrived. The next read finds out.
    if (got?.list) setOrders(got.list);
    setWork({ id, step: "waiting" });
  };
  useEngine(frame, ({ what, id, why }) => {
    if (what === "cannot" && work?.id === id) end(String(why ?? ""));
  });

  const waiting = work?.step === "waiting" ? work.id : null;
  const mine = orders.find(o => o.id === waiting);
  const open = !mine || mine.state === "painting" ? waiting : null;
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(async () => {
      const got = await ask<T>(url);
      if (got?.list && !got.list.some(o => o.id === open)) end("The order did not arrive. Try again.");
      setOrders(old => got?.list ?? [...old]); // without an answer it is a new list too, so this effect asks again
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [open, orders, url, end]);
  return { orders, setOrders, last, work, setWork, said, end, look, send, done: open ? undefined : mine };
}

/** The view that the owner asked for, until its paint is on the walls. */
function usePaint(frame: Frame, ready: boolean, { url, max_usd, views: first }: PaintOffer) {
  const { orders: views, setOrders, last, work, setWork, said, end, look, send, done } = useOrders(frame, url, first);
  const press = () => look("take", last?.again ? last.id : newId("view"));
  useEngine(frame, ({ what, id, view }) => {
    if (!work || work.id !== id) return;
    if (what === "view" && work.step === "looking") {
      void send(work.id, { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ max_usd, view: { ...view, id } }) });
    }
    if (what === "hung") end("Painted. It stays on the walls.");
  });
  useEffect(() => {
    if (!done) return;
    if (done.state !== "painted") end(done.message);
    else if (ready) { setWork({ id: done.id, step: "hanging" }); tell(frame, { what: "hang", plate: done.plate }); }
  }, [done, ready, frame, end, setWork]);

  /** Takes the last paint off. The result is true when the 3D page has to open again. */
  const undo = async () => {
    frame.current?.focus();
    const got = await ask<CityPaint>(`${url}&view=${onWalls(views).at(-1)!.id}`, { method: "DELETE" });
    if (got?.list) setOrders(got.list);
    end(got ? got.error ?? "" : "The app did not answer. Try again.");
    return Boolean(got?.list);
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

/** A film of the last line that the owner drew. */
function useFilm(frame: Frame, { url, price, films: first }: FilmOffer) {
  const { orders: films, last, work, said, end, look, send, done } = useOrders(frame, url, first);
  const [way, setWay] = useState(false);
  const [part, setPart] = useState(0); // how much of the walk has its pictures
  const [shown, setShown] = useState(false);

  const press = () => { setPart(0); look("film", newId("film")); };
  /** Without pictures it goes on with an order that has them already. */
  const order = (id: string, shots?: Shots) => {
    const told = new URLSearchParams({ id, max_usd: price!.max_usd, ...(shots && { about: JSON.stringify(shots.about) }) });
    void send(id, shots ? { headers: { "Content-Type": "video/x-motion-jpeg" }, body: shots.film } : {}, `&${told}`);
  };
  useEngine(frame, message => {
    const { what, id } = message;
    if (what === "way") setWay(Number(message.metres) >= SHORT);
    if (what === "ready") setWay(false); // a 3D page that opens again knows no line
    if (work?.step !== "looking") return;
    if (what === "ready") end("The film stopped because the place opened again. Draw the line once more.");
    if (what === "filming") setPart(Number(message.done));
    if (what === "filmed" && work.id === id) order(work.id, message as Shots);
  });
  useEffect(() => {
    if (!done) return;
    end(done.message);
    setShown(done.state === "painted");
  }, [done, end]);

  return {
    step: work?.step, part, said, price: work ? null : price, way, press, again: last?.again, goOn: () => order(last!.id),
    film: films.findLast(f => f.state === "painted")?.node_id, shown, setShown,
  };
}

/** What happens with the film now, or how the last one ended. */
function FilmLine({ step, part, said }: { step: Work["step"] | undefined; part: number; said: string }) {
  // A screen reader says the sentence once, and not each step of the number.
  if (step === "looking") return <p className={PILL}>Filming the walk…<span aria-hidden> {Math.floor(part * 100)}%</span></p>;
  const line = step === "sending" ? "Sending the pictures. Keep this page open for a moment."
    : step ? "Making the film. This takes a few minutes. You can go on walking."
    : said;
  return line && <p className={`${PILL} max-w-sm`}>{line}</p>;
}

function Film({ frame, ready, offer, place }: { frame: Frame; ready: boolean; offer: FilmOffer; place: string }) {
  const { step, part, said, price, way, press, again, goOn, film, shown, setShown } = useFilm(frame, offer);
  return (
    <>
      {price && way && (
        <button type="button" className={MAIN} title={`At most $${price.max_usd}, if its pictures need a second try.`} onClick={press}>
          Make it a film · about ${price.expected_usd}
        </button>
      )}
      {price && !way && (
        <button type="button" className={BUTTON} disabled={!ready} onClick={() => { frame.current?.focus(); tell(frame, { what: "painting" }); }}>
          Draw a line to make a film
        </button>
      )}
      {price && again && <button type="button" className={BUTTON} onClick={goOn}>Go on with the film</button>}
      {film && <button type="button" className={BUTTON} onClick={() => setShown(true)}>Show the film</button>}
      <div aria-live="polite"><FilmLine step={step} part={part} said={said} /></div>
      {film && shown && <Player node={film} session={offer.session} place={place} close={() => setShown(false)} />}
    </>
  );
}

/** The film over the walk. The browser gives Escape, and the focus goes back to the walk. */
function Player({ node, session, place, close }: { node: string; session: string; place: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const src = `/api/nodes/${encodeURIComponent(node)}/loop`;
  return (
    <dialog ref={dialog} onClose={close} aria-label="The film of the walk" className="m-auto w-full max-w-5xl bg-transparent p-2 backdrop:bg-black/70">
      <video src={src} controls loop muted playsInline autoPlay={!window.matchMedia("(prefers-reduced-motion: reduce)").matches} className="max-h-[80dvh] w-full rounded-lg bg-black" />
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        <a href={playNodeUrl(session, node)} className={BUTTON}>Open its page</a>
        <a href={src} download={`${place}.mp4`} className={BUTTON}>Download</a>
        <button type="button" className={BUTTON} onClick={() => dialog.current?.close()}>Close</button>
      </div>
    </dialog>
  );
}

/** The engine in a full window. It shows only what its own frame says. */
export function WalkFrame({ src, title, back, paint, film }: { src: string; title: string; back: string; paint: PaintOffer | null; film: FilmOffer }) {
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
        <Film frame={frame} ready={ready} offer={film} place={title} />
      </div>
      {/* The engine shows all this on its own page. These lines are for screen readers. */}
      {!failed && <p role="status" className="sr-only">{ready ? visit : "Opening the place..."}</p>}
      {failed && <p role="alert" className="sr-only">This place could not open: {failed}</p>}
    </>
  );
}
