"use client";
import { useEffect, useState } from "react";
import { loadCreatorSession } from "@/lib/creator-resume";
import type { City } from "@/lib/exploration";
import { exploreUrl } from "@/lib/play-url";
import { exploreActions } from "@/app/play/_lib/explore-actions";
import ExploreWorld from "./ExploreWorld";

async function load(id: string, node: string | null, signal: AbortSignal): Promise<City> {
  // This request checks the owner. Its error is clearer than a failed read of the saved views.
  const response = await fetch("/api/creator/worlds/" + encodeURIComponent(id) + "/explore", { signal, cache: "no-store" });
  const { places, canGenerate, walks = {}, error } = await response.json().catch(() => ({}));
  if (!response.ok || !places) throw new Error(error || "Could not open this world. Please try again.");
  const session = await loadCreatorSession(id, node, signal);
  const pages = session.history.items;
  const selected = pages.find(p => p.nodeId === node)?.nodeId ?? pages.find(p => !p.parentId)?.nodeId ?? session.page.nodeId!;
  if (node !== selected) history.replaceState(null, "", exploreUrl(id, selected));
  return { pages, places, selected, canGenerate, walks };
}

export default function ExploreSession({ sessionId }: { sessionId: string }) {
  const [city, setCity] = useState<City>();
  const [error, setError] = useState("");
  useEffect(() => {
    const ac = new AbortController();
    const node = new URLSearchParams(location.search).get("node");
    load(sessionId, node, ac.signal).then(result => { if (!ac.signal.aborted) setCity(result); })
      .catch(e => { if (!ac.signal.aborted) setError(e.message); });
    return () => ac.abort();
  }, [sessionId]);
  if (city) return <ExploreWorld initial={city} actions={exploreActions} />;
  return <main className="p-8">{error ? <p role="alert">{error} <a href="/">My Worlds</a></p> : <p role="status">Opening your world…</p>}</main>;
}
