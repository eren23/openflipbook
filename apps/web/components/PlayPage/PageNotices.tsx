"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { RotateCcw, Upload, X } from "lucide-react";

import type { usePlayWorldActions } from "@/app/play/_hooks/usePlayWorldActions";
import type { ClientGenerateBody, Phase } from "@/app/play/_lib/play-helpers";
import CreatorNotebook from "@/components/creator-notebook";
import { DragDropOverlay } from "@/components/PlayPage/DragDropOverlay";
import type { useSpatialNavigation } from "@/hooks/useSpatialNavigation";
import type { Page } from "@/lib/session-pages";

type Spatial = ReturnType<typeof useSpatialNavigation>;
type World = ReturnType<typeof usePlayWorldActions>;

interface Props {
  isDraggingFile: boolean;
  resuming: boolean;
  resumeError: string | null;
  setResumeAttempt: Dispatch<SetStateAction<number>>;
  page: Page | null;
  uploadRequested: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  notebookOpen: boolean;
  sessionId: string;
  setNotebookOpen: Dispatch<SetStateAction<boolean>>;
  spatialError: Spatial["error"];
  spatialRetry: Spatial["retry"];
  spatialCancel: Spatial["cancel"];
  phase: Phase;
  error: string | null;
  lastGenerateRef: RefObject<ClientGenerateBody | null>;
  retryLast: () => void;
  setFailedCandidate: Dispatch<SetStateAction<string | null>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setPhase: Dispatch<SetStateAction<Phase>>;
  failedCandidate: string | null;
  ascendCandidate: World["ascendCandidate"];
  ascendError: World["ascendError"];
  handleAscend: World["handleAscend"];
  ascendPending: World["ascendPending"];
  dismissAscend: World["dismissAscend"];
}

function DropTarget({ isDraggingFile }: Pick<Props, "isDraggingFile">) {
  return (
    <>
      {isDraggingFile && <DragDropOverlay />}
    </>
  );
}

function Resuming({ resuming }: Pick<Props, "resuming">) {
  return (
    <>
      {resuming && <p role="status" className="py-3 text-sm">Opening saved world...</p>}
    </>
  );
}

function ResumeFailed({ resumeError, setResumeAttempt }: Pick<Props, "resumeError" | "setResumeAttempt">) {
  return (
    <>
      {resumeError && <div role="alert" className="flex items-center gap-3 py-3 text-sm text-red-700">{resumeError}<button className="rounded border px-3 py-2" onClick={() => setResumeAttempt(v => v + 1)}>Retry saved world</button></div>}
    </>
  );
}

function ChooseMap({ resuming, resumeError, page, uploadRequested, fileInputRef }: Pick<Props, "resuming" | "resumeError" | "page" | "uploadRequested" | "fileInputRef">) {
  return (
    <>
      {!page && uploadRequested && <div className="flex justify-center border-y border-[var(--color-edge)] py-8"><button disabled={resuming || !!resumeError} className="flex items-center gap-2 rounded border border-[var(--color-edge)] px-4 py-3" onClick={() => fileInputRef.current?.click()}><Upload size={18} />Choose map image</button></div>}
    </>
  );
}

function Notebook({ page, notebookOpen, sessionId, setNotebookOpen }: Pick<Props, "page" | "notebookOpen" | "sessionId" | "setNotebookOpen">) {
  return (
    <>
      {notebookOpen && <CreatorNotebook sessionId={sessionId} title={page?.title || "World notes"} onClose={() => setNotebookOpen(false)} />}
    </>
  );
}

function TransitionError({ spatialError, spatialRetry, spatialCancel }: Pick<Props, "spatialError" | "spatialRetry" | "spatialCancel">) {
  return (
    <>
      {spatialError && <div role="alert" className="flex items-center gap-3 border-b border-red-400 py-2 text-sm">
        <span>{spatialError}</span>
        <button type="button" title="Retry image" aria-label="Retry transition image" className="p-2" onClick={() => void spatialRetry()}><RotateCcw size={18} /></button>
        <button type="button" title="Dismiss" aria-label="Dismiss transition error" className="p-2" onClick={spatialCancel}><X size={18} /></button>
      </div>}
    </>
  );
}

function GenerationError({ page, phase, error, lastGenerateRef, retryLast, setFailedCandidate, setError, setPhase }: Pick<Props, "page" | "phase" | "error" | "lastGenerateRef" | "retryLast" | "setFailedCandidate" | "setError" | "setPhase">) {
  return (
    <>
      {(phase === "error" || error) && (
        <div role="alert" className="sticky top-2 z-50 flex items-center justify-between gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-sm text-red-900">
          <span className="min-w-0 break-words">
            {(error ?? "Generation failed.").slice(0, 220)}
          </span>
          {(phase === "error" || page?.unpainted) && lastGenerateRef.current && (
            <button
              type="button"
              onClick={retryLast}
              className="shrink-0 rounded-full border border-red-300 bg-white px-3 py-1 text-xs font-medium text-red-900 hover:bg-red-100"
            >
              ↻ Try again
            </button>
          )}
          <button aria-label="Dismiss generation error" title="Dismiss" onClick={() => { setFailedCandidate(null); setError(null); setPhase("ready"); }} className="shrink-0 p-2"><X size={18} /></button>
        </div>
      )}
    </>
  );
}

function RejectedPicture({ failedCandidate }: Pick<Props, "failedCandidate">) {
  return (
    <>
      {failedCandidate && <section aria-label="Unpublished candidate" className="flex flex-wrap items-center gap-3 border-b border-[var(--color-edge)] py-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- rejected render, never installed on the canvas */}
        <img src={failedCandidate} alt="Unpublished candidate" className="h-24 w-40 rounded object-contain" />
        <span className="text-sm">Not added to your world</span>
      </section>}
    </>
  );
}

function RejectedWiderView({ ascendCandidate, ascendError, handleAscend, ascendPending, dismissAscend }: Pick<Props, "ascendCandidate" | "ascendError" | "handleAscend" | "ascendPending" | "dismissAscend">) {
  return (
    <>
      {ascendCandidate && <section aria-label="Unpublished wider view" className="flex flex-wrap items-center gap-3 border-b border-[var(--color-edge)] py-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- rejected candidate */}
        <img src={ascendCandidate} alt="Unpublished wider view" className="h-24 w-40 rounded object-contain" />
        <span className="min-w-0 flex-1 text-sm">{ascendError}</span>
        <button onClick={handleAscend} disabled={ascendPending} className="rounded border px-3 py-2 text-sm">Retry</button>
        <button aria-label="Dismiss wider view" title="Dismiss" onClick={dismissAscend} className="p-2"><X size={18} /></button>
      </section>}
    </>
  );
}

/** The messages above the page: saved worlds, uploads, errors and pictures that were not added. */
export function PageNotices(props: Props) {
  return (
    <>
      <DropTarget {...props} />
      <Resuming {...props} />
      <ResumeFailed {...props} />
      <ChooseMap {...props} />
      <Notebook {...props} />
      <TransitionError {...props} />
      <GenerationError {...props} />
      <RejectedPicture {...props} />
      <RejectedWiderView {...props} />
    </>
  );
}
