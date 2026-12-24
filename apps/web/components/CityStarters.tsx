"use client";
import { useState, type CSSProperties } from "react";
import { ArrowRight } from "lucide-react";
import { creatorWorldUrl, type WorldSummary } from "@/lib/creator-types";
import { exploreUrl } from "@/lib/play-url";
import { cityExplorerEnabled, starterIds, STARTERS, type Starter } from "@/lib/starters";
import s from "./creator-workspace.module.css";

async function create(path: string) {
  const res = await fetch("/api/creator/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "Could not open the city.");
  return result;
}

function CityStarter({ id, saved }: { id: Starter; saved: WorldSummary | undefined }) {
  const { title, text, art } = STARTERS[id];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function open() {
    setBusy(true);
    setError("");
    try {
      await create("identity");
      const { session_id, node } = await create("starters/" + id);
      window.location.assign(exploreUrl(session_id, node));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <section className={s.starter} style={{ "--city-art": `url(${art})` } as CSSProperties} aria-label={title}>
      <h2>{title}</h2>
      <p>{text}</p>
      {saved ? (
        <a className={s.button} href={creatorWorldUrl(saved)}>Resume {title} <ArrowRight size={16} /></a>
      ) : (
        <button type="button" className={s.button} disabled={busy} onClick={open}>
          {busy ? "Opening your city…" : `Explore ${title}`} <ArrowRight size={16} />
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

/** Starter cities belong to the active library. A search or the archive shows only saved worlds. */
export default function CityStarters({ worlds, archived, query }: { worlds: WorldSummary[]; archived: boolean; query: string }) {
  if (archived || query || !cityExplorerEnabled()) return null;
  return starterIds.map(id => <CityStarter key={id} id={id} saved={worlds.find(world => world.starter === id)} />);
}
