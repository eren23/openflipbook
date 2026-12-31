"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import type { ClipPlaybackState } from "@openflipbook/config";
import { Film, RotateCcw } from "lucide-react";

import type { useMovingPages } from "@/app/play/_hooks/useMovingPages";
import type { usePlayClipAndDescent } from "@/app/play/_hooks/usePlayClipAndDescent";
import type { Phase } from "@/app/play/_lib/play-helpers";
import type { useVideoTier } from "@/hooks/usePersistedTier";
import type { useSpatialNavigation } from "@/hooks/useSpatialNavigation";
import { LOOP_PRICE } from "@/lib/cost-estimate";
import type { LocaleStrings } from "@/lib/i18n";
import type { Page } from "@/lib/session-pages";
import { spatialPage, SPATIAL_TRANSITIONS_ENABLED } from "@/lib/spatial-mode";

type Clip = ReturnType<typeof usePlayClipAndDescent>;

interface Props {
  quiet: boolean;
  clipStatus: ClipPlaybackState["status"];
  videoTier: ReturnType<typeof useVideoTier>[0];
  setVideoTier: ReturnType<typeof useVideoTier>[1];
  page: Page;
  t: LocaleStrings;
  clipPrompt: string;
  setClipPrompt: Dispatch<SetStateAction<string>>;
  setClipState: Dispatch<SetStateAction<ClipPlaybackState>>;
  clipState: ClipPlaybackState;
  moving: ReturnType<typeof useMovingPages>;
  replayVideo: Clip["replayVideo"];
  connectStream: Clip["connectStream"];
  disconnectStream: Clip["disconnectStream"];
  descentParentImage: Clip["descentParentImage"];
  descendClip: Clip["descendClip"];
  spatialPending: boolean;
  phase: Phase;
  history: { items: Page[] };
  spatialNavigate: ReturnType<typeof useSpatialNavigation>["navigate"];
  lifeMode: boolean;
  setLife: (on: boolean) => void;
  lifeModeRef: RefObject<boolean>;
}

function VideoTierPicker({ quiet, clipStatus, videoTier, setVideoTier }: Pick<Props, "quiet" | "clipStatus" | "videoTier" | "setVideoTier">) {
  return (
    <>
      {!quiet && clipStatus === "off" && (
        <div
          role="group"
          aria-label="Video quality tier"
          className="flex items-center overflow-hidden rounded-full border border-white/30 bg-black/60 text-[10px] text-white"
          title="Video quality tier — fast (H3 turbo), balanced (H3), pro (H3 1080p)"
        >
          <span className="px-2 py-1 opacity-70">video</span>
          {(["fast", "balanced", "pro"] as const).map((tier) => (
            <button
              key={tier}
              type="button"
              onClick={() => setVideoTier(tier)}
              aria-pressed={videoTier === tier}
              className={
                "px-2 py-1 transition-colors " +
                (videoTier === tier
                  ? "bg-white text-black"
                  : "hover:bg-white/15")
              }
            >
              {tier}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function ClipPromptInput({ quiet, clipStatus, page, t, clipPrompt, setClipPrompt, setClipState }: Pick<Props, "quiet" | "clipStatus" | "page" | "t" | "clipPrompt" | "setClipPrompt" | "setClipState">) {
  return (
    <>
      {!quiet && !page?.lesson && clipStatus === "off" && (
        <input
          type="text"
          value={clipPrompt}
          maxLength={400}
          aria-label={t.animatePrompt}
          placeholder={t.animatePrompt}
          // A new prompt means a new clip: drop the old one so the
          // button makes a clip instead of replaying the last.
          onChange={(e) => {
            setClipPrompt(e.target.value);
            setClipState({ status: "off", cachedUrl: null });
          }}
          className="w-44 rounded-full border border-white/30 bg-black/60 px-3 py-1 text-xs text-white placeholder:text-white/60"
        />
      )}
    </>
  );
}

function MoveButton({ page, t, moving }: Pick<Props, "page" | "t" | "moving">) {
  return (
    <>
      {page.nodeId && (
        <button
          type="button"
          disabled={moving.isMaking(page.nodeId)}
          onClick={() => page.nodeId && void moving.move(page.nodeId, !!page.lesson?.loop)}
          className="rounded-full bg-black/60 px-3 py-1 text-xs text-white disabled:opacity-60"
          title={page.lesson?.loop
            ? "Another clip for this page. You pay again, and it takes the place of this one."
            : "The drawing shows in 5 seconds what this page explains, again and again. You pay once: the clip stays with the page."}
        >
          {moving.isMaking(page.nodeId) ? t.generatingClip : `${page.lesson?.loop ? "↻ " : ""}${t.moveIt} · $${LOOP_PRICE.toFixed(2)}`}
        </button>
      )}
    </>
  );
}

function AnimateButton({ t, clipState, replayVideo, connectStream, disconnectStream }: Pick<Props, "t" | "clipState" | "replayVideo" | "connectStream" | "disconnectStream">) {
  return (
    <>
      <button
        type="button"
        onClick={
          clipState.status === "off"
            ? clipState.cachedUrl
              ? replayVideo
              : connectStream
            : disconnectStream
        }
        className="rounded-full bg-black/60 px-3 py-1 text-xs text-white"
        title={
          clipState.status === "off" && clipState.cachedUrl
            ? "Replay the clip you already generated for this page (no new fal call)"
            : "Generate a 5-second clip via fal MiniMax H3 (not streaming — full MP4)"
        }
      >
        {clipState.status === "off"
          ? clipState.cachedUrl
            ? "▶ Replay clip"
            : t.animateClip
          : clipState.status === "playing"
            ? t.animateStop
            : clipState.status === "loading"
              ? t.generatingClip
              : `… ${clipState.status}`}
      </button>
    </>
  );
}

function ReplayArrival({ clipStatus, page, descentParentImage, spatialPending, phase, history, spatialNavigate }: Pick<Props, "clipStatus" | "page" | "descentParentImage" | "spatialPending" | "phase" | "history" | "spatialNavigate">) {
  return (
    <>
      {SPATIAL_TRANSITIONS_ENABLED && clipStatus === "off" && descentParentImage && page?.imageDataUrl && (
        <button type="button" title="Replay arrival" aria-label="Replay arrival" disabled={spatialPending || phase === "generating"}
          className="flex h-9 w-9 items-center justify-center rounded bg-black/60 text-white disabled:opacity-50"
          onClick={() => {
            const parent = history.items.find(p => p.nodeId === page.parentId);
            if (parent) void spatialNavigate(spatialPage(parent), spatialPage(page), () => {});
          }}><RotateCcw size={16} /></button>
      )}
    </>
  );
}

function DescendClip({ clipStatus, page, t, descentParentImage, descendClip }: Pick<Props, "clipStatus" | "page" | "t" | "descentParentImage" | "descendClip">) {
  return (
    <>
      {clipStatus === "off" &&
        descentParentImage &&
        page?.imageDataUrl && (
          <button
            type="button"
            onClick={descendClip}
            className="rounded-full bg-black/60 px-3 py-1 text-xs text-white"
            title={SPATIAL_TRANSITIONS_ENABLED
              ? page.descentVideoUrl ? "Play saved generated clip" : "Generate an AI clip that travels from the parent page into this one (first→last-frame video, saved on this page)"
              : "Replay your arrival as a camera move: the parent map dives down into this page (first→last-frame clip via fal MiniMax H3)"}
          >
            {SPATIAL_TRANSITIONS_ENABLED
              ? <span className="flex items-center gap-1"><Film size={14} /> {page.descentVideoUrl ? "Generated clip" : "Make travel clip"}</span>
              : <>⤵ {t.descendClip}</>}
          </button>
        )}
    </>
  );
}

function LifeToggle({ quiet, clipStatus, page, lifeMode, setLife, lifeModeRef }: Pick<Props, "quiet" | "clipStatus" | "page" | "lifeMode" | "setLife" | "lifeModeRef">) {
  return (
    <>
      {!quiet && clipStatus === "off" && page?.imageDataUrl && (
        <button
          type="button"
          aria-pressed={lifeMode}
          onClick={() => setLife(!lifeModeRef.current)}
          className={`rounded-full px-3 py-1 text-xs text-white ${lifeMode ? "bg-amber-600" : "bg-black/60"}`}
          title="Tap an object on the image, say what it does, and get a short AI clip of it moving"
        >
          {lifeMode ? "Tap what should move…" : "✨ Bring to life"}
        </button>
      )}
    </>
  );
}

/** The video and movement controls of the image tools. */
export function ClipTools(props: Props) {
  return (
    <>
      <VideoTierPicker {...props} />
      <ClipPromptInput {...props} />
      {props.page?.lesson && props.clipStatus === "off" ? (
        <MoveButton {...props} />
      ) : (
        <AnimateButton {...props} />
      )}
      {!props.page?.lesson && <ReplayArrival {...props} />}
      {!props.page?.lesson && <DescendClip {...props} />}
      <LifeToggle {...props} />
    </>
  );
}
