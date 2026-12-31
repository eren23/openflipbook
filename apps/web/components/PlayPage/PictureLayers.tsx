"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import type { ClipPlaybackState } from "@openflipbook/config";

import type { PendingSheet } from "@/app/play/_hooks/usePlayGenerate";
import type { Phase } from "@/app/play/_lib/play-helpers";
import { AtWork } from "@/components/PlayPage/BookPage";
import { MorphImagePair } from "@/components/PlayPage/MorphImagePair";
import { MovingPicture } from "@/components/PlayPage/MovingPicture";
import { PictureWords } from "@/components/PlayPage/PictureWords";
import { RegionSelectOverlay } from "@/components/PlayPage/RegionSelectOverlay";
import { StrokeOverlay } from "@/components/PlayPage/StrokeOverlay";
import { SpatialTransitionLayer } from "@/components/SpatialTransitionLayer";
import type { MorphFx } from "@/hooks/useImageMorph";
import type { SpatialMotion } from "@/hooks/useSpatialNavigation";
import { altText } from "@/lib/lesson-words";
import type { Page } from "@/lib/session-pages";
import { emit as hudEmit, nowMs } from "@/lib/trace";

interface Props {
  page: Page;
  clipState: ClipPlaybackState;
  imgRef: RefObject<HTMLImageElement | null>;
  morphFx: MorphFx | null;
  setImgFailed: Dispatch<SetStateAction<boolean>>;
  progressiveDraft: boolean;
  phase: Phase;
  clipStatus: ClipPlaybackState["status"];
  editMode: boolean;
  setMorphFx: Dispatch<SetStateAction<MorphFx | null>>;
  pending: PendingSheet | null;
  spatialMotion: SpatialMotion | null;
  strokeState: { pxPoints: { x: number; y: number }[] } | null;
  editDragRect: { left: number; top: number; width: number; height: number } | null;
  editRegionDisplayRect: { left: number; top: number; width: number; height: number } | null;
  imageDataUrl: string;
  /** What the reader reads while the clip of this page is made. */
  making: string | null;
}

/** The film of a walk plays on its page, over its first picture. */
function Film({ page, clipStatus, editMode, pending }: Pick<Props, "page" | "clipStatus" | "editMode" | "pending">) {
  const rests = pending || editMode || clipStatus !== "off";
  return page.film && page.nodeId && !rests && <MovingPicture key={page.nodeId} nodeId={page.nodeId} inside />;
}

function Picture({ page, clipState, imgRef, morphFx, setImgFailed, progressiveDraft, phase, clipStatus, editMode, setMorphFx, pending, imageDataUrl }: Pick<Props, "page" | "clipState" | "imgRef" | "morphFx" | "setImgFailed" | "progressiveDraft" | "phase" | "clipStatus" | "editMode" | "setMorphFx" | "pending" | "imageDataUrl">) {
  return (
    <>
      {clipState.status === "playing" ? (
        <video
          src={clipState.url}
          className="block h-full w-full object-contain"
          autoPlay
          loop
          muted
          playsInline
          controls
        />
      ) : (
        <MorphImagePair
          imgRef={imgRef}
          imageDataUrl={imageDataUrl}
          alt={altText(page.query, page.lesson)}
          morphFx={morphFx}
          onError={() => setImgFailed(true)}
          newImageClassName={
            "absolute inset-0 block h-full w-full object-contain select-none " +
            (morphFx ? "ec-morph-new " : "") +
            (progressiveDraft && phase === "generating" ? "ec-draft " : "") +
            (clipStatus === "loading"
              ? "cursor-wait"
              : phase === "generating" || editMode
                ? "cursor-crosshair"
                : "cursor-none")
          }
          onMorphTransitionEnd={(e) => {
            // Ink-bloom transitions on `mask-size` / `-webkit-mask-size`;
            // the reduced-motion path falls back to opacity. Accept all
            // three so transition-end fires on every supported path.
            if (
              e.propertyName !== "mask-size" &&
              e.propertyName !== "-webkit-mask-size" &&
              e.propertyName !== "opacity"
            ) {
              return;
            }
            setMorphFx((prev) => {
              if (!prev || prev.phase !== "reveal") return prev;
              hudEmit("morph:end", {
                duration_ms: nowMs() - prev.startedAt,
                t: nowMs(),
              });
              return null;
            });
          }}
        />
      )}
      <Film page={page} clipStatus={clipStatus} editMode={editMode} pending={pending} />
    </>
  );
}

/** What lies on the picture of a page that explains: its clip, and above it the names of the things. */
function LessonPicture({ page }: Pick<Props, "page">) {
  return (
    <>
      {page.nodeId && page.lesson?.loop && <MovingPicture key={page.lesson.loop} nodeId={page.nodeId} />}
      <PictureWords spots={page.lesson?.spots} />
    </>
  );
}

function Transition({ spatialMotion }: Pick<Props, "spatialMotion">) {
  return (
    <>
      <SpatialTransitionLayer motion={spatialMotion} />
    </>
  );
}

function Stroke({ strokeState }: Pick<Props, "strokeState">) {
  return (
    <>
      {strokeState && <StrokeOverlay pxPoints={strokeState.pxPoints} />}
    </>
  );
}

function SelectedRegion({ editMode, editDragRect, editRegionDisplayRect }: Pick<Props, "editMode" | "editDragRect" | "editRegionDisplayRect">) {
  return (
    <>
      {editMode && (editDragRect ?? editRegionDisplayRect) && (
        <RegionSelectOverlay
          rect={(editDragRect ?? editRegionDisplayRect)!}
        />
      )}
    </>
  );
}

/** The picture itself, with what moves or is drawn on it. */
export function PictureLayers(props: Props) {
  return (
    <>
      <Picture {...props} />
      {!props.pending && !props.editMode && props.clipStatus === "off" && <LessonPicture page={props.page} />}
      {!props.pending && props.making && <AtWork>{props.making}</AtWork>}
      <Transition {...props} />
      <Stroke {...props} />
      <SelectedRegion {...props} />
    </>
  );
}
