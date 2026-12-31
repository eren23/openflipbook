"use client";

import type { CSSProperties, Dispatch, SetStateAction } from "react";
import type { ClipPlaybackState } from "@openflipbook/config";

import type { PendingSheet } from "@/app/play/_hooks/usePlayGenerate";
import type { usePlayUploadsAndEdits } from "@/app/play/_hooks/usePlayUploadsAndEdits";
import type { Phase } from "@/app/play/_lib/play-helpers";
import { EmptyPicture } from "@/components/PlayPage/BookPage";
import { BranchBeacons } from "@/components/PlayPage/BranchBeacons";
import { EditForm } from "@/components/PlayPage/EditForm";
import { GeneratingBanner } from "@/components/PlayPage/GeneratingBanner";
import { TapHint } from "@/components/PlayPage/TapHint";
import type { LocaleStrings } from "@/lib/i18n";
import type { Page } from "@/lib/session-pages";

interface Props {
  page: Page;
  beaconsHidden: boolean;
  clipStatus: ClipPlaybackState["status"];
  history: { items: Page[] };
  selectFromMap: (nodeId: string) => void;
  pending: PendingSheet | null;
  phase: Phase;
  statusMsg: string | null;
  localizeStatus: { nodeId: string; status: "running" | "failed" } | null;
  localizeCurrentNode: () => Promise<unknown>;
  setLocalizeStatus: Dispatch<SetStateAction<{ nodeId: string; status: "running" | "failed" } | null>>;
  clipState: ClipPlaybackState;
  editMode: boolean;
  editInstruction: string;
  setEditInstruction: Dispatch<SetStateAction<string>>;
  submitEdit: ReturnType<typeof usePlayUploadsAndEdits>["submitEdit"];
  t: LocaleStrings;
  editFormStyle: CSSProperties | undefined;
}

function Beacons({ page, beaconsHidden, clipStatus, history, selectFromMap }: Pick<Props, "page" | "beaconsHidden" | "clipStatus" | "history" | "selectFromMap">) {
  return (
    <>
      {page?.nodeId &&
        !beaconsHidden &&
        (clipStatus === "off" || clipStatus === "error") && (
          <BranchBeacons
            beacons={history.items
              .filter(
                (
                  p,
                ): p is Page & {
                  nodeId: string;
                  clickInParent: { xPct: number; yPct: number };
                } =>
                  Boolean(p.nodeId && p.parentId === page.nodeId && p.clickInParent),
              )
              .map((p) => ({
                nodeId: p.nodeId,
                title: p.title,
                clickInParent: p.clickInParent,
              }))}
            onSelect={selectFromMap}
          />
        )}
    </>
  );
}

function PageWait({ page, pending, phase, statusMsg }: Pick<Props, "page" | "pending" | "phase" | "statusMsg">) {
  return (
    <>
      {pending ? <EmptyPicture strokes={pending.strokes} />
        : phase === "generating" && <GeneratingBanner statusMsg={statusMsg} dim={page.nodeId !== null} />}
    </>
  );
}

function LocalizeFailed({ page, phase, localizeStatus, localizeCurrentNode, setLocalizeStatus }: Pick<Props, "page" | "phase" | "localizeStatus" | "localizeCurrentNode" | "setLocalizeStatus">) {
  return (
    <>
      {phase === "ready" &&
        localizeStatus?.status === "failed" &&
        localizeStatus.nodeId === page?.nodeId && (
          <div className="pointer-events-auto absolute bottom-3 end-3 z-10 flex items-center gap-3 rounded-full bg-amber-700/90 px-4 py-2 text-xs text-white shadow-lg">
            {/* end-3 (not left-3): the bottom-LEFT corner holds the 📌 Pin
                style button (z-10) which rendered on top and occluded this
                toast's text. Localize belongs on the right per TapHint's
                layout contract (Pin-style left / hint centered / localize
                right); z-10 keeps "Map it" tappable over the centered hint. */}
            <span>Couldn’t map this page — taps may miss.</span>
            <button
              type="button"
              onClick={() => void localizeCurrentNode()}
              className="rounded-full bg-white/20 px-2.5 py-1 font-medium hover:bg-white/30"
            >
              Map it
            </button>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setLocalizeStatus(null)}
              className="text-white/70 hover:text-white"
            >
              ✕
            </button>
          </div>
        )}
    </>
  );
}

function ClipWait({ phase, clipState }: Pick<Props, "phase" | "clipState">) {
  return (
    <>
      {phase !== "generating" &&
        clipState.status === "loading" &&
        !clipState.cachedUrl && (
          <div className="pointer-events-none absolute inset-0 flex items-end bg-black/20">
            <div className="m-4 flex items-center gap-3 rounded-full bg-black/80 px-4 py-2 text-sm text-white shadow-lg">
              <span className="inline-block h-3 w-3 animate-pulse rounded-full bg-white/90" />
              <span>
                Animating image… this can take 30-90s. The image stays
                visible until the clip is ready.
              </span>
            </div>
          </div>
        )}
    </>
  );
}

function EditOrHint({ page, phase, editMode, editInstruction, setEditInstruction, submitEdit, t, editFormStyle }: Pick<Props, "page" | "phase" | "editMode" | "editInstruction" | "setEditInstruction" | "submitEdit" | "t" | "editFormStyle">) {
  return (
    <>
      {editMode ? (
        <EditForm
          instruction={editInstruction}
          setInstruction={setEditInstruction}
          onSubmit={submitEdit}
          busy={phase === "generating"}
          placeholder={t.editPlaceholder}
          applyLabel={t.apply}
          style={editFormStyle}
        />
      ) : (
        // While a page is made, a tap does nothing, and the banner needs this room.
        phase !== "generating" && !page.lesson && <TapHint text={t.tapHint} />
      )}
    </>
  );
}

/** What lies over the lower part of the picture: branches, waiting, the edit box or the hint. */
export function FigureFooter(props: Props) {
  return (
    <>
      <Beacons {...props} />
      <PageWait {...props} />
      <LocalizeFailed {...props} />
      <ClipWait {...props} />
      <EditOrHint {...props} />
    </>
  );
}
