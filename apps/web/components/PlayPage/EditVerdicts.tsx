"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";

import { isFailedCheckPage, type Page } from "@/lib/session-pages";

interface Props {
  editVerdictChip: { text: string; revertTo: string | null } | null;
  setEditVerdictChip: Dispatch<SetStateAction<{ text: string; revertTo: string | null } | null>>;
  selectFromMap: (nodeId: string) => void;
  page: Page;
  setPage: Dispatch<SetStateAction<Page | null>>;
  setHistory: Dispatch<SetStateAction<{ items: Page[]; trail: string[]; trailIdx: number }>>;
  setError: Dispatch<SetStateAction<string | null>>;
}

function WaiveCheckButton({ page, setEditVerdictChip, setPage, setHistory, setError }: Pick<Props, "page" | "setEditVerdictChip" | "setPage" | "setHistory" | "setError">) {
  // The owner's way out of a failed check: lift the mark and save that on the page.
  const waiveCheck = useCallback(() => {
    const nodeId = page?.nodeId;
    if (!nodeId) return;
    setEditVerdictChip(null);
    setPage((prev) => (prev?.nodeId === nodeId ? { ...prev, checkWaived: true } : prev));
    setHistory((prev) => ({
      ...prev,
      items: prev.items.map((p) => (p.nodeId === nodeId ? { ...p, checkWaived: true } : p)),
    }));
    const notSaved = () => setError("Could not save that choice. It holds only until you reload.");
    void fetch(`/api/nodes/${nodeId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ check_waived: true }),
    }).then((res) => (res.ok ? undefined : notSaved()), notSaved);
  }, [page?.nodeId, setEditVerdictChip, setPage, setHistory, setError]);
  if (!isFailedCheckPage(page) || !page?.nodeId) return null;
  return (
    <button
      type="button"
      className="rounded-full bg-white/15 px-2.5 py-0.5 font-medium hover:bg-white/25"
      onClick={waiveCheck}
    >
      Use it anyway
    </button>
  );
}

function VerdictNote({ editVerdictChip, setEditVerdictChip, selectFromMap, page, setPage, setHistory, setError }: Pick<Props, "editVerdictChip" | "setEditVerdictChip" | "selectFromMap" | "page" | "setPage" | "setHistory" | "setError">) {
  return (
    <>
      {editVerdictChip && (
        // Toast corner (UI_AUDIT #12): the old top-centre nowrap pill
        // overflowed narrow screens and overlapped the toolbar chips.
        <div className="absolute bottom-3 left-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-full bg-black/70 px-3 py-1 text-xs text-white">
          <span>{editVerdictChip.text}</span>
          <WaiveCheckButton {...{ page, setEditVerdictChip, setPage, setHistory, setError }} />
          {editVerdictChip.revertTo && (
            <button
              type="button"
              className="rounded-full bg-white/15 px-2 py-0.5 hover:bg-white/25"
              title="Go back to the page as it was before this edit"
              onClick={() => {
                const id = editVerdictChip.revertTo;
                setEditVerdictChip(null);
                if (id) selectFromMap(id);
              }}
            >
              ↩ revert
            </button>
          )}
          <button
            type="button"
            aria-label="Dismiss edit verdict"
            className="opacity-60 hover:opacity-100"
            onClick={() => setEditVerdictChip(null)}
          >
            ✕
          </button>
        </div>
      )}
    </>
  );
}

function FailedCheckNote({ editVerdictChip, setEditVerdictChip, selectFromMap, page, setPage, setHistory, setError }: Pick<Props, "editVerdictChip" | "setEditVerdictChip" | "selectFromMap" | "page" | "setPage" | "setHistory" | "setError">) {
  return (
    <>
      {!editVerdictChip && isFailedCheckPage(page) && (
        <div
          role="alert"
          className="absolute bottom-3 left-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-full border border-amber-400/60 bg-amber-950/85 px-3 py-1 text-xs text-amber-50"
        >
          <span>Consistency check failed. This view does not match the map.</span>
          {page?.parentId && (
            <button
              type="button"
              className="rounded-full bg-white/15 px-2.5 py-0.5 font-medium hover:bg-white/25"
              onClick={() => {
                if (page.parentId) selectFromMap(page.parentId);
              }}
            >
              ↩ Retry from previous view
            </button>
          )}
          <WaiveCheckButton {...{ page, setEditVerdictChip, setPage, setHistory, setError }} />
        </div>
      )}
    </>
  );
}

/** The note about the last edit, or about a view that failed its check. */
export function EditVerdicts(props: Props) {
  return (
    <>
      <VerdictNote {...props} />
      <FailedCheckNote {...props} />
    </>
  );
}
