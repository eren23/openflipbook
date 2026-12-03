"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { copyFirstDepth, copyFirstWarpSmooth } from "@/lib/image-led-copy-first";

export interface CachedDepthParallaxPreviewProps {
  /** Cached sRGB pixel bytes (length = width * height * 3) from an approved prior still. */
  imageRgb: Uint8Array;
  /** Cached single-channel depth bytes (length = width * height) from an already-stored depth map. */
  depthGray: Uint8Array;
  width: number;
  height: number;
  /** Maximum forward step previewed (clamped to <= 0.12 median-depth units). */
  maxTz?: number;
  /** Maximum horizontal look turn previewed (clamped to <= 3 degrees). */
  maxYawDegrees?: number;
  label?: string;
}

/**
 * Read-only browser parallax preview over an already-cached image and depth map.
 * Never submits provider calls, never fetches new depth, and never commits unquoted poses.
 */
export default function CachedDepthParallaxPreview({
  imageRgb,
  depthGray,
  width,
  height,
  maxTz = 0.10,
  maxYawDegrees = 3,
  label = "Cached-depth parallax preview",
}: CachedDepthParallaxPreviewProps) {
  const safeMaxTz = Math.max(0.01, Math.min(0.12, maxTz));
  const safeMaxYaw = Math.max(0, Math.min(3, maxYawDegrees));
  const [tz, setTz] = useState(0);
  const [yaw, setYaw] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const depthZ = useMemo(() => copyFirstDepth(depthGray, 0.4), [depthGray]);
  const warped = useMemo(() => {
    if (tz === 0 && yaw === 0) {
      return { rgb: imageRgb, holes: 0, bgFilled: 0 };
    }
    const out = copyFirstWarpSmooth(imageRgb, depthZ, width, height, {
      tz,
      yaw_degrees: yaw,
      pitch_degrees: 0,
      offset: 0.4,
      fov_degrees: 60,
    });
    return { rgb: out.rgb, holes: out.holes, bgFilled: out.bgFilled };
  }, [imageRgb, depthZ, width, height, tz, yaw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(width, height);
    for (let i = 0; i < width * height; i++) {
      img.data[i * 4] = warped.rgb[i * 3] ?? 0;
      img.data[i * 4 + 1] = warped.rgb[i * 3 + 1] ?? 0;
      img.data[i * 4 + 2] = warped.rgb[i * 3 + 2] ?? 0;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [warped, width, height]);

  return (
    <section aria-label={label} data-testid="cached-depth-parallax-preview" className="rounded border border-neutral-700 bg-neutral-950 p-3 text-xs text-neutral-200">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <strong className="font-medium">{label}</strong>
        <span className="rounded bg-neutral-800 px-2 py-0.5 text-[11px] text-neutral-300">
          Read-only cached depth · no model call · {warped.holes} uncovered px · {warped.bgFilled} bg-filled px
        </span>
      </div>
      <canvas
        ref={canvasRef}
        width={width}
        height={height}
        className="block w-full rounded bg-black"
        aria-label={`${label} canvas`}
      />
      <div className="mt-2 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2">
          <span>Step ({tz.toFixed(2)})</span>
          <input
            aria-label="Preview forward step"
            type="range"
            min={0}
            max={safeMaxTz}
            step={0.01}
            value={tz}
            onChange={(e) => setTz(Number(e.target.value))}
          />
        </label>
        <label className="flex items-center gap-2">
          <span>Turn ({yaw.toFixed(1)}°)</span>
          <input
            aria-label="Preview horizontal turn"
            type="range"
            min={-safeMaxYaw}
            max={safeMaxYaw}
            step={0.5}
            value={yaw}
            onChange={(e) => setYaw(Number(e.target.value))}
          />
        </label>
        <button
          type="button"
          className="rounded border border-neutral-600 px-2 py-0.5 hover:bg-neutral-800"
          onClick={() => { setTz(0); setYaw(0); }}
        >
          Reset
        </button>
      </div>
      {warped.holes > 0 && (
        <p role="status" className="mt-2 text-amber-300">
          This preview angle exposes {warped.holes} uncovered pixels outside the cached view; a pure copy-first step would refuse it.
        </p>
      )}
    </section>
  );
}
