"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import type { ClipPlaybackState, MapCrop, ObserverPose, ViewLevel, WorldEntityGeo } from "@openflipbook/config";

import type { Phase } from "@/app/play/_lib/play-helpers";
import { BlankTapNudge } from "@/components/PlayPage/BlankTapNudge";
import ClickDetailPopover, { type ClickDetailResult } from "@/components/PlayPage/ClickDetailPopover";
import { ClickRipple } from "@/components/PlayPage/ClickRipple";
import { HintPrompt } from "@/components/PlayPage/HintPrompt";
import { HoverCrosshair } from "@/components/PlayPage/HoverCrosshair";
import { ImageFailedOverlay } from "@/components/PlayPage/ImageFailedOverlay";

export type HintRequest = {
  xPx: number;
  yPx: number;
  resolve: (text: string | null) => void;
  // World Mode semi-autonomy seeds this with the resolver's question(s).
  question?: string;
};

export type ClickDetailRequest = {
  xPx: number;
  yPx: number;
  entities: WorldEntityGeo[];
  crop: MapCrop;
  initial: {
    observer: ObserverPose;
    level: ViewLevel;
    focusLabel: string;
    canSubmap: boolean;
    mode: "scene" | "submap";
  };
  resolve: (r: ClickDetailResult | null) => void;
};

interface Props {
  imgFailed: boolean;
  hoverPos: { xPx: number; yPx: number; enterable?: boolean } | null;
  phase: Phase;
  editMode: boolean;
  clipStatus: ClipPlaybackState["status"];
  clickRipple: { xPx: number; yPx: number; key: number } | null;
  blankTap: { xPx: number; yPx: number; key: number } | null;
  hintPrompt: HintRequest | null;
  setHintPrompt: Dispatch<SetStateAction<HintRequest | null>>;
  clickDetail: ClickDetailRequest | null;
  setClickDetail: Dispatch<SetStateAction<ClickDetailRequest | null>>;
  imgRef: RefObject<HTMLImageElement | null>;
}

function FailedPicture({ imgFailed }: Pick<Props, "imgFailed">) {
  return (
    <>
      {imgFailed && <ImageFailedOverlay />}
    </>
  );
}

function Crosshair({ hoverPos, phase, editMode, clipStatus }: Pick<Props, "hoverPos" | "phase" | "editMode" | "clipStatus">) {
  return (
    <>
      {hoverPos &&
        phase !== "generating" &&
        !editMode &&
        clipStatus === "off" && (
          <HoverCrosshair
            xPx={hoverPos.xPx}
            yPx={hoverPos.yPx}
            enterable={hoverPos.enterable ?? false}
          />
        )}
    </>
  );
}

function Ripple({ phase, clickRipple }: Pick<Props, "phase" | "clickRipple">) {
  return (
    <>
      {clickRipple && phase === "generating" && (
        <ClickRipple
          rippleKey={clickRipple.key}
          xPx={clickRipple.xPx}
          yPx={clickRipple.yPx}
        />
      )}
    </>
  );
}

function Nudge({ blankTap }: Pick<Props, "blankTap">) {
  return (
    <>
      {blankTap && (
        <BlankTapNudge
          key={blankTap.key}
          nudgeKey={blankTap.key}
          xPx={blankTap.xPx}
          yPx={blankTap.yPx}
        />
      )}
    </>
  );
}

function Hint({ hintPrompt, setHintPrompt }: Pick<Props, "hintPrompt" | "setHintPrompt">) {
  return (
    <>
      {hintPrompt && (
        <HintPrompt
          xPx={hintPrompt.xPx}
          yPx={hintPrompt.yPx}
          placeholder={hintPrompt.question ?? ""}
          onSubmit={(text) => {
            hintPrompt.resolve(text);
            setHintPrompt(null);
          }}
          onCancel={() => {
            hintPrompt.resolve(null);
            setHintPrompt(null);
          }}
        />
      )}
    </>
  );
}

function ClickDetail({ clickDetail, setClickDetail, imgRef }: Pick<Props, "clickDetail" | "setClickDetail" | "imgRef">) {
  return (
    <>
      {clickDetail && (
        <ClickDetailPopover
          xPx={clickDetail.xPx + (imgRef.current?.getBoundingClientRect().left ?? 0)}
          yPx={clickDetail.yPx + (imgRef.current?.getBoundingClientRect().top ?? 0)}
          entities={clickDetail.entities}
          crop={clickDetail.crop}
          initial={clickDetail.initial}
          onConfirm={(r) => {
            clickDetail.resolve(r);
            setClickDetail(null);
          }}
          onCancel={() => {
            clickDetail.resolve(null);
            setClickDetail(null);
          }}
        />
      )}
    </>
  );
}

/** The marks and small forms that follow the pointer on the picture. */
export function PointerMarks(props: Props) {
  return (
    <>
      <FailedPicture {...props} />
      <Crosshair {...props} />
      <Ripple {...props} />
      <Nudge {...props} />
      <Hint {...props} />
      <ClickDetail {...props} />
    </>
  );
}
