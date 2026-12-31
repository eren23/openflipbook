"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import type { WorldEntityGeo } from "@openflipbook/config";

import type { NormalizedClick } from "@/lib/image-click";

/** The question when one tap can mean more than one place. */
export function PlaceChoice({
  placeChoice,
  setPlaceChoice,
  placeIntentRef,
  dispatchTapAt,
}: {
  placeChoice: { places: WorldEntityGeo[]; click: NormalizedClick } | null;
  setPlaceChoice: Dispatch<SetStateAction<{ places: WorldEntityGeo[]; click: NormalizedClick } | null>>;
  placeIntentRef: RefObject<{ id: string; newView: boolean } | null>;
  dispatchTapAt: (xPct: number, yPct: number) => void;
}) {
  return (
    <>
      {placeChoice && <div role="dialog" aria-label="Choose a place" className="fixed bottom-4 left-1/2 z-[65] w-[min(340px,92vw)] -translate-x-1/2 rounded-lg border border-[var(--color-edge)] bg-[var(--color-canvas)] p-3 shadow-xl">
        <h2 className="mb-2 text-sm font-medium">Choose a place</h2>
        {placeChoice.places.map(p => <button key={p.id} className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-emerald-600/15" onClick={() => { placeIntentRef.current = { id: p.id, newView: false }; const point = placeChoice.click; setPlaceChoice(null); dispatchTapAt(point.x_pct, point.y_pct); }}>{p.label}</button>)}
        <button className="mt-2 text-sm" onClick={() => setPlaceChoice(null)}>Cancel</button>
      </div>}
    </>
  );
}
