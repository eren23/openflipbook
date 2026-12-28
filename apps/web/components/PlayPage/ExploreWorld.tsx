"use client";
import { useEffect, useRef, useState } from "react";
import type { EntityBBox, ViewVerdict, WorldEntityGeo } from "@openflipbook/config";
import { ArrowLeft, ArrowUpRight, Check, ChevronRight, Compass, MapPinned, Search, X } from "lucide-react";
import { buildBreadcrumb } from "@/lib/breadcrumb";
import { projectCost } from "@/lib/cost-estimate";
import { readCamera, type Camera } from "@/lib/explore-camera";
import { center, landmarks, mapFrame, savedView, type City, type Landmark, type Destination } from "@/lib/exploration";
import type { Page } from "@/lib/session-pages";
import { exploreUrl, playNodeUrl, walkUrl } from "@/lib/play-url";
import ExploreCanvas from "./ExploreCanvas";
import "./explore.css";

interface RejectedCandidate {
  reason: string;
  verdict?: ViewVerdict | undefined;
  candidateImageUrl?: string | undefined;
}

function readRejectedCandidate(err: unknown): RejectedCandidate | null {
  if (!err || typeof err !== "object") return null;
  const e = err as { message?: string; verdict?: ViewVerdict; candidateImageUrl?: string };
  if (!e.verdict && !e.candidateImageUrl) return null;
  return {
    reason: e.message || "The view failed verification.",
    verdict: e.verdict,
    candidateImageUrl: e.candidateImageUrl,
  };
}

function RejectedCandidateCard({
  rejected,
  onDismiss,
}: {
  rejected: RejectedCandidate;
  onDismiss: () => void;
}) {
  return (
    <section className="city-feature" aria-label="Rejected candidate">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong>Rejected candidate (world unchanged)</strong>
        <button aria-label="Dismiss rejected candidate" onClick={onDismiss}>
          <X size={14} />
        </button>
      </div>
      <p>{rejected.reason}</p>
      {rejected.candidateImageUrl && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={rejected.candidateImageUrl}
          alt="Rejected candidate view"
          style={{ width: "100%", borderRadius: 6, marginTop: 6 }}
        />
      )}
    </section>
  );
}

export interface ExploreActions {
  resume: (page: Page) => Promise<void>;
  mark: (page: Page, box: EntityBBox, name: string) => Promise<{ id: string; places: WorldEntityGeo[] }>;
  generate: (page: Page, item: Landmark, kind: Destination, signal: AbortSignal) => Promise<Page>;
}

type Visit = (id: string) => void;
type Create = (item: Landmark, kind: Destination) => void;
const estimate = projectCost({ tier: "balanced", maxAttempts: 1, verify: true }, "tap").low;
const labels = { scene: "Create street view", interior: "Enter building", map: "Create district detail" };
const savedLabels = { scene: "Open street view", interior: "Enter building", map: "Open district detail" };

function DestinationActions({ page, city, item, open, create }: {
  page: Page; city: City; item: Landmark; open: Visit; create: Create;
}) {
  const map = mapFrame(page), at = center(item.box);
  const walk = map && city.walks[page.nodeId!];
  const kinds: Destination[] = map ? ["scene", "map"] : ["interior"];
  // A finished 3D place shows each street for free. So nobody has to buy a street view there.
  const options = kinds.map(kind => ({ kind, saved: savedView(city.pages, page, item.geo.id, kind) }))
    .filter(o => o.saved || o.kind !== "scene" || !walk);
  const enabled = city.canGenerate && !page.sceneOutdated;
  return <section className="city-feature" aria-label="Selected place">
    <strong>{item.geo.label}</strong>{item.geo.visual !== item.geo.label && <p>{item.geo.visual}</p>}
    {walk && <a className="city-primary" href={walkUrl(walk, { x_pct: at.x, y_pct: at.y })}>Walk here in 3D</a>}
    {options.map(({ kind, saved }) => saved ?
      <button key={kind} className="city-primary" onClick={() => open(saved)}>{savedLabels[kind]} <span>Saved</span></button> :
      <button key={kind} className="city-action" disabled={!enabled} onClick={() => create(item, kind)}>
        {labels[kind]} <span>~${estimate.toFixed(2)}</span>
      </button>)}
    {!enabled && options.some(o => !o.saved) && <small>{page.sceneOutdated ?
      "Open a current view to generate." : "Generation needs a backend with strict world identity enabled."}</small>}
  </section>;
}

function PlaceList({ list, saved, choose, pin }: {
  list: Landmark[]; saved: Page[]; choose: (list: Landmark[]) => void; pin: string | null;
}) {
  const [query, setQuery] = useState("");
  const matches = list.filter(m => m.geo.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  if (!list.length) return null;
  return <section className="city-list">
    <label><Search size={16} /><input type="search" aria-label="Search landmarks" placeholder="Search landmarks" value={query}
      onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && matches.length) choose([matches[0]!]); }} /></label>
    {!matches.length && <p>No matching landmarks.</p>}
    {matches.map(item => <button key={item.geo.id} aria-pressed={item.geo.id === pin} onClick={() => choose([item])}>
      {item.geo.label}
      {saved.some(p => p.sceneView?.focus_id === item.geo.id && p.relation !== "edit") ? <span><Check size={12} /> Saved</span> : <MapPinned size={15} />}
    </button>)}
  </section>;
}

function SavedViews({ saved, open }: { saved: Page[]; open: Visit }) {
  if (!saved.length) return null;
  return <section className="city-list">
    <h3>Saved views</h3>
    {saved.map(p => <button key={p.nodeId} onClick={() => open(p.nodeId!)}>
      {p.title}<span>{p.relation === "edit" ? "Revision" : "Open"}<ChevronRight size={14} /></span>
    </button>)}
  </section>;
}

function currentFocus(page: Page, places: WorldEntityGeo[]): Landmark | undefined {
  if (mapFrame(page) || page.sceneView?.place_form === "interior") return;
  const geo = places.find(g => g.id === page.sceneView?.focus_id);
  if (!geo?.identity_anchor) return;
  return { geo, box: geo.identity_anchor.bbox };
}

function ExplorePanel({ city, page, selected, saved, open, create, list, choose, pin, startMark }: {
  city: City; page: Page; selected: Landmark | undefined; saved: Page[]; open: Visit; create: Create;
  list: Landmark[]; choose: (list: Landmark[]) => void; pin: string | null; startMark: () => void;
}) {
  const showReturn = !list.length && !saved.length && page.parentId;
  return <>
        {selected && <DestinationActions {...{ page, city, open, create }} item={selected} />}
        {!selected && mapFrame(page) && <p>Choose a pin or search the map. Drag to pan and pinch or scroll to zoom.</p>}
        <SavedViews saved={saved} open={open} />
        {mapFrame(page) && !page.sceneOutdated && <button className="city-action" onClick={startMark}>Mark a place</button>}
        <PlaceList list={list} saved={saved} choose={choose} pin={pin} />
        {showReturn && <button className="city-primary" onClick={() => open(page.parentId!)}>Return to previous view</button>}
  </>;
}

function ExploreView({ city, page, open, create, mark }: {
  city: City; page: Page; open: Visit; create: Create;
  mark: (box: EntityBBox, name: string) => Promise<string | null>;
}) {
  const storage = "ofb.camera." + page.sessionId + "." + page.nodeId;
  const [camera, setCamera] = useState(() => readCamera(storage));
  const [choices, setChoices] = useState<Landmark[]>([]);
  const [marking, setMarking] = useState(false);
  const [box, setBox] = useState<EntityBBox | null>(null);
  const panel = useRef<HTMLElement>(null);
  const list = landmarks(page, city.pages, city.places);
  const saved = city.pages.filter(p => p.parentId === page.nodeId && p.nodeId && !p.sceneOutdated);
  const selected = list.find(m => m.geo.id === camera.pin) ?? currentFocus(page, city.places);
  function change(c: Camera) {
    setCamera(c);
    try { sessionStorage.setItem(storage, JSON.stringify(c)); } catch { /* The view still works without storage. */ }
  }
  function choose(matches: Landmark[]) {
    setChoices(matches.length > 1 ? matches : []);
    if (matches.length === 1) {
      const first = matches[0]!;
      const zoom = Math.max(2, Math.min(5, 0.6 / Math.max(first.box.w_pct, first.box.h_pct)));
      change({ ...center(first.box), zoom, pin: first.geo.id });
    }
    if (panel.current) panel.current.scrollTop = 0;
  }
  async function submit(name: string) {
    if (!box || !name.trim()) return;
    const id = await mark(box, name);
    if (!id) return;
    change({ ...camera, pin: id });
    setMarking(false);
    setBox(null);
  }
  return <div className="city-layout">
    <ExploreCanvas {...{ page, list, camera, choose, saved, open, marking, box }} onBox={setBox} onCamera={change} />
    <aside ref={panel} className="city-panel">
      <h2>{page.title}</h2>
      {choices.length > 1 && <div className="city-list"><h3>Choose a landmark</h3>
        {choices.map(m => <button key={m.geo.id} onClick={() => choose([m])}>{m.geo.label}</button>)}</div>}
      {marking ? <form className="city-feature" onSubmit={e => { e.preventDefault(); void submit(String(new FormData(e.currentTarget).get("label"))); }}>
        <p>Drag a box around a building or district. With the keyboard, move the map and press Enter to mark its center.</p>
        <input aria-label="Place name" name="label" placeholder="Place name" required maxLength={160} />
        <button className="city-primary" disabled={!box || box.w_pct < 0.002 || box.h_pct < 0.002}>Save landmark</button>
        <button className="city-action" type="button" onClick={() => { setMarking(false); setBox(null); }}>Cancel</button>
      </form> : <>
        <ExplorePanel {...{ city, page, selected, saved, open, create, list, choose }} pin={camera.pin}
          startMark={() => { setMarking(true); setChoices([]); }} />
      </>}
    </aside>
  </div>;
}

const currentNode = () => new URLSearchParams(location.search).get("node");

function useExploreNavigation(initial: City, actions: ExploreActions) {
  const [city, setCity] = useState(initial);
  const [error, setError] = useState("");
  const [rejected, setRejected] = useState<RejectedCandidate | null>(null);
  const [busy, setBusy] = useState("");
  const pending = useRef<AbortController | null>(null);
  const resume = useRef(Promise.resolve());
  const page = city.pages.find(p => p.nodeId === city.selected)!;
  useEffect(() => {
    resume.current = resume.current.then(() => actions.resume(page)).catch(() => setError("Could not save your position."));
  }, [page, actions]);
  useEffect(() => {
    function back() {
      const id = currentNode();
      setCity(prev => id && prev.pages.some(p => p.nodeId === id) ? { ...prev, selected: id } : prev);
    }
    window.addEventListener("popstate", back);
    return () => { window.removeEventListener("popstate", back); pending.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!busy) return;
    // A new view costs money. Ask before the page closes and its result is lost.
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  function open(id: string) {
    setError("");
    setRejected(null);
    history.pushState(null, "", exploreUrl(page.sessionId, id));
    setCity(prev => ({ ...prev, selected: id }));
  }
  async function run<T,>(message: string, task: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    if (pending.current) return null;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(message); setError(""); setRejected(null);
    try {
      const result = await task(controller.signal);
      return controller.signal.aborted ? null : result;
    } catch (e) {
      if (!controller.signal.aborted) {
        setError((e as Error).message);
        setRejected(readRejectedCandidate(e));
      }
      return null;
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(""); }
    }
  }
  async function create(item: Landmark, kind: Destination) {
    const saved = savedView(city.pages, page, item.geo.id, kind);
    if (saved) return open(saved);
    const child = await run("Creating and checking the new view…", signal => actions.generate(page, item, kind, signal));
    if (!child?.nodeId) return;
    setCity(prev => ({ ...prev, pages: [...prev.pages, child] }));
    // A person who went back stays there. The map lists the new view.
    if (currentNode() === page.nodeId) open(child.nodeId);
  }
  async function mark(box: EntityBBox, name: string) {
    const result = await run("Saving landmark…", () => actions.mark(page, box, name));
    if (!result) return null;
    setCity(prev => ({ ...prev, places: result.places }));
    return result.id;
  }
  return { city, page, open, create, mark, error, setError, rejected, setRejected, busy };
}

export default function ExploreWorld({ initial, actions }: { initial: City; actions: ExploreActions }) {
  const { city, page, open, create, mark, error, setError, rejected, setRejected, busy } = useExploreNavigation(initial, actions);
  const crumbs = buildBreadcrumb(city.selected, city.pages);
  return <main className="city" aria-busy={!!busy}>
    <header>
      <a href="/" title="My Worlds"><Compass size={23} /> <span>My Worlds</span></a>
      <nav aria-label="Path">
        {page.parentId && <button aria-label="Back to parent" onClick={() => open(page.parentId!)}><ArrowLeft size={17} /></button>}
        {crumbs.map(c => <button key={c.nodeId} aria-current={c.nodeId === city.selected ? "page" : undefined} onClick={() => open(c.nodeId)}>{c.title}</button>)}
      </nav>
      <a href={playNodeUrl(page.sessionId, city.selected)}>Editor <ArrowUpRight size={15} /></a>
    </header>
    {error && <div className="city-alert" role="alert">{error}<button aria-label="Dismiss error" onClick={() => setError("")}><X size={15} /></button></div>}
    {rejected && <RejectedCandidateCard rejected={rejected} onDismiss={() => setRejected(null)} />}
    <ExploreView key={city.selected} {...{ city, page, open, create, mark }} />
    {busy && <div className="city-busy" role="status">{busy}</div>}
  </main>;
}
