"use client";

import type { CSSProperties, RefObject, TransitionEvent } from "react";

import type { MorphFx } from "@/hooks/useImageMorph";
import { DIVE_END_SCALE, inkMorphStyle } from "@/lib/morph-style";

interface Props {
  imgRef: RefObject<HTMLImageElement | null>;
  imageDataUrl: string;
  alt: string;
  morphFx: MorphFx | null;
  onError: () => void;
  /** Fired by the new image's transition-end so the page can clear morphFx + emit `morph:end`. */
  onMorphTransitionEnd: (e: TransitionEvent<HTMLImageElement>) => void;
  /** Visual hints derived from the page state — kept as plain strings to
   *  avoid pulling tier/phase types into the component. */
  newImageClassName: string;
}

function outgoingWaitClass(morphFx: MorphFx): string {
  if (morphFx.phase !== "wait" || morphFx.reduceMotion) return "";
  // Dive only when the arrival is KNOWN to be a zoom-continuation of the
  // tapped region; otherwise use the gentle shimmer so the motion never
  // promises a zoom the fresh path won't keep.
  return morphFx.dive ? "ec-morph-old" : "ec-morph-shimmer";
}

function outgoingMorphStyle(morphFx: MorphFx): CSSProperties {
  const hasOrigin =
    typeof morphFx.ox === "number" && typeof morphFx.oy === "number";
  return {
    opacity: morphFx.phase === "reveal" ? 0 : 1,
    transition: "opacity 480ms cubic-bezier(0.22, 0.61, 0.36, 1)",
    // Push the wait-phase dive toward the region-crop centre (ox/oy px in
    // this layer's box). Falls back to centre if no origin.
    transformOrigin: hasOrigin ? `${morphFx.ox}px ${morphFx.oy}px` : "center",
    // Single TS source of truth for the dive's end scale — derived from the
    // region-crop fraction so the motion ends where the zoom-continued arrival begins.
    "--ec-dive-scale": String(DIVE_END_SCALE),
  } as CSSProperties;
}

function OutgoingMorphImage({
  morphFx,
  fallbackSrc,
}: {
  morphFx: MorphFx;
  fallbackSrc: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- data-URL/R2 frame; next/image adds a loader hop and cannot optimize data URIs
    <img
      src={morphFx.prevImg ?? fallbackSrc}
      alt=""
      aria-hidden
      className={
        "absolute inset-0 block h-full w-full object-contain select-none " +
        outgoingWaitClass(morphFx)
      }
      style={outgoingMorphStyle(morphFx)}
      draggable={false}
    />
  );
}

/**
 * Two-layer morph rendering for the page image. Outgoing layer shimmers /
 * fades while the incoming layer ink-blooms outward from the click origin
 * via an animated radial mask (see `lib/morph-style.ts`).
 */
export function MorphImagePair({
  imgRef,
  imageDataUrl,
  alt,
  morphFx,
  onError,
  onMorphTransitionEnd,
  newImageClassName,
}: Props) {
  const newImageStyle = inkMorphStyle(morphFx);
  return (
    <>
      {/* Outgoing image. While morphFx is in `wait` (decode pending) the old
          image shimmers/blurs slightly so it reads as "transition in
          progress" instead of "stuck". Once the new image takes over, this
          layer fades out. */}
      {morphFx ? (
        <OutgoingMorphImage morphFx={morphFx} fallbackSrc={imageDataUrl} />
      ) : null}
      {/* eslint-disable-next-line @next/next/no-img-element -- data-URL/R2 frame; next/image adds a loader hop and cannot optimize data URIs */}
      <img
        ref={imgRef}
        src={morphFx?.nextImg ?? imageDataUrl}
        alt={alt}
        onError={onError}
        className={newImageClassName}
        style={newImageStyle}
        onTransitionEnd={onMorphTransitionEnd}
        draggable={false}
      />
    </>
  );
}
