"use client";

import type { Dispatch, SetStateAction } from "react";
import { Aperture, BookOpen, Library, Pencil } from "lucide-react";

import type { usePlayUploadsAndEdits } from "@/app/play/_hooks/usePlayUploadsAndEdits";
import type { Phase } from "@/app/play/_lib/play-helpers";
import { createStudioEnabled } from "@/lib/create-studio-enabled";
import type { Page } from "@/lib/session-pages";

const sketchEnabled = () =>
  process.env.NEXT_PUBLIC_SKETCH_ENABLED === "1" || (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_SKETCH_ENABLED !== "0");

interface Props {
  page: Page | null;
  creatorOwned: boolean;
  closeInspector: () => boolean;
  setNotebookOpen: Dispatch<SetStateAction<boolean>>;
  worldEnabled: boolean;
  planWorld: ReturnType<typeof usePlayUploadsAndEdits>["planWorld"];
  input: string;
  phase: Phase;
  beforeFirstPage: boolean;
}

function DescribePlace({ worldEnabled, planWorld, input, phase }: Pick<Props, "worldEnabled" | "planWorld" | "input" | "phase">) {
  return (
    <>
      {worldEnabled && (
        <button
          type="button"
          onClick={() => void planWorld()}
          disabled={!input.trim() || phase === "generating"}
          title="Turn the text above into a logical object layout (asks if it's contradictory)"
          className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-40"
        >
          ✍ Describe a place
        </button>
      )}
    </>
  );
}

function SketchLink({ page, creatorOwned, closeInspector, setNotebookOpen }: Pick<Props, "page" | "creatorOwned" | "closeInspector" | "setNotebookOpen">) {
  return (
    <>
      {sketchEnabled() && <a href={page?.nodeId ? `/sketch?source=${encodeURIComponent(page.nodeId)}` : "/sketch"} className="flex items-center gap-2 rounded border border-[var(--color-edge)] px-3 py-1 text-xs"><Pencil size={15} />{page?.nodeId ? "Draw to Edit" : "Sketch"}</a>}
      {page?.sceneOutdated && <span className="text-xs text-amber-700">Saved illustration: world geometry has changed</span>}
      {creatorOwned && <button className="flex items-center gap-2 rounded border border-[var(--color-edge)] px-3 py-1 text-xs" onClick={() => { if (closeInspector()) setNotebookOpen(true); }}><BookOpen size={15} />Notebook</button>}
      {/* Always-on gallery entrance: the published-worlds feed at /gallery
          was only reachable AFTER you publish (window.open on success), so a
          first-time visitor could never discover other people's worlds — the
          reach loop (explore others → make your own → share) had no front
          door. Opens in a new tab so an in-progress session isn't lost. */}
      <a
        href="/gallery"
        target="_blank"
        rel="noopener noreferrer"
        title="Browse worlds other people have published"
        className="rounded-full border border-[var(--color-ink)]/25 bg-[var(--color-paper)]/70 px-3 py-1 text-xs font-medium text-[var(--color-ink)]/80 transition hover:bg-[var(--color-ink)]/10"
      >
        🖼️ Gallery
      </a>
    </>
  );
}

/** The links of the page: my worlds, the studio, sketch, the notebook and the gallery. */
export function TopLinks(props: Props) {
  const {
    page,
    beforeFirstPage,
  } = props;
  return (
    <>
      <div className={`-mt-2 flex gap-2 overflow-x-auto sm:flex-wrap sm:justify-end [&>*]:shrink-0 ${beforeFirstPage ? "order-first" : ""}`}>
        <a href="/" className="mr-auto flex items-center gap-2 rounded border border-[var(--color-edge)] px-3 py-1 text-xs"><Library size={15} />My Worlds</a>
        {createStudioEnabled() && page?.nodeId && <a href={`/create?node=${encodeURIComponent(page.nodeId)}`} className="flex items-center gap-2 rounded border border-[var(--color-edge)] px-3 py-1 text-xs"><Aperture size={15} />Create &amp; film</a>}
        <SketchLink {...props} />
        <DescribePlace {...props} />
      </div>
    </>
  );
}
