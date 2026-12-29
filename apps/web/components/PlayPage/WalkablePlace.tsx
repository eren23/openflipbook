"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CityPlace, CityView } from "@/lib/city-build-types";
import { walkUrl } from "@/lib/play-url";

/** The 3D place that was built from a picture. */
export interface BuiltPlace { nodeId: string; cityId: string }

interface Props {
  sessionId: string;
  nodeId: string;
  onBuilt: (place: BuiltPlace | null) => void;
}

const POLL_MS = 4000;
const MAIN = "rounded-full bg-[var(--color-ink)] px-3 py-1 font-medium text-[var(--color-canvas)] hover:opacity-85";
const BUTTON = "rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5 disabled:opacity-40";

async function request(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(body.error ?? "Something went wrong. Please try again.");
  return body;
}

/** The state of this picture's place. It asks again while a build runs and the tab is visible. */
function useCity(sessionId: string, nodeId: string) {
  const base = `/api/sessions/${encodeURIComponent(sessionId)}/city`;
  const url = `${base}?node=${encodeURIComponent(nodeId)}`;
  const [view, setView] = useState<CityView | null>(null);
  const [tick, setTick] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setView(await request(url) as CityView); } catch { /* The next read tries again. */ }
    setTick(n => n + 1);
  }, [url]);
  useEffect(() => { void load(); }, [load]);

  const running = view?.place?.state === "running";
  useEffect(() => {
    if (!running) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const plan = () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible") timer = setTimeout(() => void load(), POLL_MS);
    };
    plan();
    document.addEventListener("visibilitychange", plan);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", plan); };
  }, [running, tick, load]);

  const act = async (target: string, init: RequestInit) => {
    setBusy(true); setError("");
    try { await request(target, init); } catch (e) { setError((e as Error).message); }
    await load();
    setBusy(false);
  };
  /** `again` makes a finished place again from its saved answers, for free. */
  const build = (max_usd: string, again = false) => act(base, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ node_id: nodeId, max_usd, confirmed: true, ...(again && { again }) }),
  });
  const stop = () => act(url, { method: "DELETE" });
  const map = view?.quote?.planned ? `${base}/map?node=${encodeURIComponent(nodeId)}` : null;
  return { view, error, busy, build, stop, map };
}

function Steps({ view, place }: { view: CityView; place: CityPlace }) {
  return (
    <ol className="flex flex-col gap-0.5">
      {view.steps.map(step => {
        const done = place.done.includes(step.id), current = !done && step.id === (place.step || view.steps[0]?.id);
        return (
          <li key={step.id} aria-current={current ? "step" : undefined} className={current ? "font-medium" : done ? "" : "opacity-50"}>
            {step.label}{done && <span className="text-emerald-700"> (done)</span>}
          </li>
        );
      })}
    </ol>
  );
}

type City = ReturnType<typeof useCity>;

/** A place that was planned before somebody painted it has a map from straight above. */
const MapLink = ({ city }: { city: City }) => city.map && <a href={city.map} target="_blank" rel="noreferrer" className={BUTTON}>Map from above</a>;

function Offer({ city, onClose }: { city: City; onClose: () => void }) {
  const quote = city.view!.quote;
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  if (!quote) return null;
  return (
    <>
      <p>{quote.planned
        ? "This place was planned in meters before it was painted. The walk uses the same plan, so each street and building stands where the picture shows it."
        : "Builds this place in 3D from the picture. Works best when the picture shows a whole place from above, at an angle."}</p>
      <p>About ${quote.expected_usd}. At most ${quote.max_usd}.</p>
      <div className="flex gap-2">
        <button ref={first} type="button" className={BUTTON} disabled={city.busy} onClick={() => void city.build(quote.max_usd)}>Build it</button>
        <MapLink city={city} />
        <button type="button" className={BUTTON} onClick={onClose}>Not now</button>
      </div>
    </>
  );
}

function Progress({ city, place }: { city: City; place: CityPlace }) {
  return (
    <>
      <p>Building. You can go on using Play or close this tab.</p>
      <div aria-live="polite">
        <Steps view={city.view!} place={place} />
        {place.message && <p>{place.message}</p>}
        <p>Spent so far: ${place.spent_usd} of at most ${place.max_usd}.</p>
      </div>
      <button type="button" className={`${BUTTON} self-start`} disabled={city.busy} onClick={() => void city.stop()}>Stop</button>
    </>
  );
}

function Halted({ city, place, onClose }: { city: City; place: CityPlace; onClose: () => void }) {
  return (
    <>
      <p role="status">{place.message || "The build did not finish."}</p>
      <p>Spent so far: ${place.spent_usd}. At most ${place.max_usd} in total.</p>
      <div className="flex gap-2">
        <button type="button" className={BUTTON} disabled={city.busy || !city.view!.enabled} onClick={() => void city.build(place.max_usd)}>Go on</button>
        <button type="button" className={BUTTON} onClick={onClose}>Not now</button>
      </div>
    </>
  );
}

function Panel({ city, onClose }: { city: City; onClose: () => void }) {
  const place = city.view!.place;
  if (!place) return <Offer city={city} onClose={onClose} />;
  if (place.state === "running") return <Progress city={city} place={place} />;
  return <Halted city={city} place={place} onClose={onClose} />;
}

/** The button. Its panel takes a line of its own below the row. */
function Build({ city }: { city: City }) {
  // null: the person has not chosen. The panel then shows while a build runs or waits.
  const [open, setOpen] = useState<boolean | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const shown = open ?? Boolean(city.view!.place);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  return (
    <>
      <button ref={trigger} type="button" className={MAIN} aria-expanded={shown} onClick={() => setOpen(!shown)}>Walk in this place</button>
      {shown && (
        <section aria-label="Walk in this place" className="basis-full">
          <div className="flex w-full max-w-md flex-col gap-2 rounded-lg border border-[var(--color-edge)] p-3">
            <Panel city={city} onClose={close} />
            {city.error && <p role="alert" className="text-red-700">{city.error}</p>}
          </div>
        </section>
      )}
    </>
  );
}

/** One press goes into the place. A place from an older builder can get everything that the builder has learned since. */
function Ready({ city, place }: { city: City; place: CityPlace }) {
  return (
    <>
      <a href={walkUrl(place.id)} className={MAIN}>Walk in this place</a>
      <MapLink city={city} />
      {place.older && (
        <button type="button" className={BUTTON} disabled={city.busy} onClick={() => void city.build(place.max_usd, true)}
          title="The builder has changed since it made this place. It makes the place again from the saved answers. That takes about a minute.">
          Build again (free)
        </button>
      )}
      {place.message && <p role="status">{place.message}</p>}
      {city.error && <p role="alert" className="text-red-700">{city.error}</p>}
    </>
  );
}

/** Stands in the row of buttons above the picture. One press goes into a place that is ready. */
export function WalkablePlace({ sessionId, nodeId, onBuilt }: Props) {
  const city = useCity(sessionId, nodeId);
  const place = city.view?.place;
  const cityId = place?.state === "ready" ? place.id : null;
  useEffect(() => { onBuilt(cityId ? { nodeId, cityId } : null); }, [nodeId, cityId, onBuilt]);
  if (place && cityId) return <Ready city={city} place={place} />;
  return city.view && (city.view.enabled || place) ? <Build city={city} /> : null;
}
