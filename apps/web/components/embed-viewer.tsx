"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, RotateCw } from "lucide-react";
import type { Lesson, LessonSpot } from "@openflipbook/config";

import TourButton from "@/components/tour-button";
import { objectContainRect } from "@/lib/image-click";
import type { SpatialFrame } from "@/lib/spatial-transition";
import { SPATIAL_TRANSITIONS_ENABLED } from "@/lib/spatial-mode";
import { useSpatialNavigation } from "@/hooks/useSpatialNavigation";
import { MovingPicture } from "./PlayPage/MovingPicture";
import { PictureWords, WordKey } from "./PlayPage/PictureWords";
import { SpatialTransitionLayer } from "./SpatialTransitionLayer";

// Read-only navigable world viewer for the /embed surface. Zero model calls:
// every navigation is a hop to an ALREADY-GENERATED node via the public
// children endpoint (the share-continue zero-generate hydration contract).
// Taps on unexplored ground get a hint instead of dead silence — the /n/
// permalink "dead taps" lesson, made an explicit UX contract at the frontier.

export interface EmbedNode {
  id: string;
  title: string;
  imageUrl: string;
  parentId?: string | null;
  imageKey?: string | undefined;
  view?: SpatialFrame["view"];
  context?: SpatialFrame["context"];
  click?: SpatialFrame["click"];
  relation?: SpatialFrame["relation"];
  /** The words of a page that explains. */
  text?: string | undefined;
  /** Its drawing moves. */
  moves?: boolean;
  /** The names on its picture. */
  spots?: LessonSpot[] | undefined;
}

interface ChildRow {
  id: string;
  page_title: string;
  image_url: string;
  click_in_parent: { x_pct: number; y_pct: number } | null;
  image_key?: string;
  scene_view?: SpatialFrame["view"];
  transition_context?: SpatialFrame["context"];
  relation?: SpatialFrame["relation"];
  lesson?: Lesson;
}

function frame(node: EmbedNode): SpatialFrame {
  return { ...node, parentId: node.parentId ?? null, image: node.imageUrl, book: !!node.text };
}

interface EmbedViewerProps {
  sessionId: string;
  initial: EmbedNode;
  continueUrl: string;
  // The start node's render receipt, preformatted server-side (the embed
  // fetches children through the slim public route, which carries none).
  initialReceipt?: string | null;
}

function formatEmbedStatus(status: "loading" | "ready" | "error", dotCount: number, pageCount: number | null): string {
  if (status === "loading") return "Loading places...";
  if (status === "error") return "Places unavailable";
  if (pageCount !== null) return pageCount === 0 ? "the last page" : `${pageCount} page${pageCount === 1 ? "" : "s"} to open`;
  if (dotCount === 0) return "world frontier";
  return `${dotCount} place${dotCount === 1 ? "" : "s"} to enter`;
}

function isNormalizedPct(v: number): boolean {
  return Number.isFinite(v) && v >= 0 && v <= 1;
}

function isChildPage(c: ChildRow): boolean {
  return typeof c?.id === "string" && typeof c.page_title === "string" && typeof c.image_url === "string";
}

function isValidChildDot(
  c: ChildRow,
): c is ChildRow & { click_in_parent: { x_pct: number; y_pct: number } } {
  if (!isChildPage(c) || !c.click_in_parent) return false;
  return isNormalizedPct(c.click_in_parent.x_pct) && isNormalizedPct(c.click_in_parent.y_pct);
}

function positionDots(
  rows: ChildRow[],
  content: ReturnType<typeof objectContainRect>,
): Array<ChildRow & { click_in_parent: { x_pct: number; y_pct: number }; x: number; y: number }> {
  const dots = rows.filter(isValidChildDot);
  if (!content) return [];
  return dots.map((c) => ({
    ...c,
    x: content.offsetX + c.click_in_parent.x_pct * content.width,
    y: content.offsetY + c.click_in_parent.y_pct * content.height,
  }));
}

function EmbedStageOverlays({
  spatialError,
  onSpatialRetry,
  imageFailed,
  onImageRetry,
  showDots,
  positioned,
  onLabelChange,
  onEnter,
  activeLabel,
  hint,
  continueUrl,
  overlayStyle,
}: {
  spatialError: string | null;
  onSpatialRetry: () => void;
  imageFailed: boolean;
  onImageRetry: () => void;
  showDots: boolean;
  positioned: Array<ChildRow & { x: number; y: number }>;
  onLabelChange: (id: string | null) => void;
  onEnter: (c: ChildRow) => void;
  activeLabel: (ChildRow & { x: number; y: number }) | undefined;
  hint: { x: number; y: number } | null;
  continueUrl: string;
  overlayStyle: (point: { x: number; y: number }) => React.CSSProperties;
}) {
  return (
    <>
      {spatialError && (
        <div role="alert" className="absolute inset-x-0 bottom-3 z-40 flex items-center justify-center gap-2 bg-white/90 p-2 text-sm">
          {spatialError}
          <button type="button" aria-label="Retry transition image" title="Retry image" className="p-2" onClick={(e) => { e.stopPropagation(); onSpatialRetry(); }}>
            <RotateCw size={16} />
          </button>
        </div>
      )}
      {imageFailed && (
        <div className="absolute inset-0 flex items-center justify-center gap-2" role="alert">
          Image unavailable
          <button type="button" aria-label="Retry image" title="Retry image"
            className="flex h-11 w-11 items-center justify-center rounded border border-black/25"
            onClick={(e) => { e.stopPropagation(); onImageRetry(); }}>
            <RotateCw size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {showDots && positioned.map((c) => (
        <button
          key={c.id}
          type="button"
          title={`Enter ${c.page_title}`}
          aria-label={`Enter ${c.page_title}`}
          onMouseEnter={() => onLabelChange(c.id)}
          onMouseLeave={() => onLabelChange(null)}
          onFocus={() => onLabelChange(c.id)}
          onBlur={() => onLabelChange(null)}
          onClick={(e) => { e.stopPropagation(); onEnter(c); }}
          className="group absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded focus-visible:outline-2"
          style={{ left: c.x, top: c.y }}
        >
          <span className="block h-3.5 w-3.5 rounded-full border-2 border-white bg-amber-500 shadow-md transition-transform group-hover:scale-125" />
        </button>
      ))}
      {activeLabel && !hint && (
        <span role="tooltip" className="pointer-events-none absolute z-10 break-words rounded bg-black/80 px-2 py-1 text-xs text-white [overflow-wrap:anywhere]"
          style={overlayStyle(activeLabel)}>{activeLabel.page_title}</span>
      )}
      {hint && (
        <a href={continueUrl} target="_blank" rel="noopener" onClick={(e) => e.stopPropagation()}
          className="absolute z-20 rounded bg-black/80 px-3 py-2 text-xs text-white shadow-lg [overflow-wrap:anywhere]"
          style={overlayStyle(hint)}>
          unexplored — continue this world on openflipbook →
        </a>
      )}
    </>
  );
}

/** A place shows only its picture. A page that explains is a sheet with its text, and with the pages
 *  that a word has opened: the picture has no point for them. */
function EmbedSheet({ text, spots, pages, busy, onEnter, children }: {
  text: string | undefined; spots: LessonSpot[] | undefined; pages: ChildRow[]; busy: boolean; onEnter: (c: ChildRow) => void; children: ReactNode;
}) {
  if (!text) return children;
  return (
    <div className="book-sheet mx-3 flex min-h-0 flex-1 flex-col p-3 sm:mx-6">
      {children}
      <div className="mx-auto max-w-3xl px-1 pt-3 text-center text-sm leading-relaxed sm:text-base">
        <p className="text-pretty">{text}</p>
        <WordKey spots={spots} />
        {pages.length > 0 && (
          <ul aria-label="Open one of these" className="flex flex-wrap justify-center gap-x-5">
            {pages.map((c) => (
              <li key={c.id}><button type="button" disabled={busy} onClick={() => onEnter(c)} className="book-word">{c.page_title}</button></li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function EmbedViewerHeader({
  title,
  canGoBack,
  onBack,
  status,
  dotCount,
  pageCount,
  onRetry,
  sessionId,
  continueUrl,
}: {
  title: string;
  canGoBack: boolean;
  onBack: () => void;
  status: "loading" | "ready" | "error";
  dotCount: number;
  /** All next pages of a page that explains. null: this is a place. */
  pageCount: number | null;
  onRetry: () => void;
  sessionId: string;
  continueUrl: string;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
      <div className="flex min-w-0 items-center gap-2">
        {canGoBack && (
          <button type="button" onClick={onBack} aria-label="Back" title="Back"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded border border-black/25 hover:bg-black/5">
            <ArrowLeft size={16} aria-hidden="true" />
          </button>
        )}
        <span className="truncate font-medium">{title}</span>
      </div>
      <span className="flex shrink-0 items-center gap-2">
        <span className="opacity-60" role="status">{formatEmbedStatus(status, dotCount, pageCount)}</span>
        {status === "error" && (
          <button type="button" aria-label="Retry places" title="Retry places"
            className="flex h-11 w-11 items-center justify-center rounded border border-black/25"
            onClick={onRetry}>
            <RotateCw size={16} aria-hidden="true" />
          </button>
        )}
        <TourButton
          sessionId={sessionId}
          continueUrl={continueUrl}
          className="min-h-11 rounded border border-black/25 px-2.5 py-0.5 hover:bg-black/5 disabled:opacity-50"
        />
      </span>
    </header>
  );
}

/** The clip of a page that moves, and the names of its things. They lie exactly on the picture, in a window of any shape. */
function EmbedLayers({ node, content }: { node: EmbedNode; content: ReturnType<typeof objectContainRect> }) {
  if (!content) return null;
  return (
    <div className="pointer-events-none absolute" style={{ left: content.offsetX, top: content.offsetY, width: content.width, height: content.height }}>
      {node.moves && <MovingPicture key={node.id} nodeId={node.id} inside />}
      <PictureWords spots={node.spots} />
    </div>
  );
}

export default function EmbedViewer({
  sessionId,
  initial,
  continueUrl,
  initialReceipt,
}: EmbedViewerProps) {
  const [current, setCurrent] = useState<EmbedNode>(initial);
  const spatial = useSpatialNavigation();
  const [stack, setStack] = useState<EmbedNode[]>([]);
  const [childState, setChildState] = useState<{
    nodeId: string;
    status: "ready" | "error";
    rows: ChildRow[];
  } | null>(null);
  const [retry, setRetry] = useState(0);
  const imageRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [loadedNode, setLoadedNode] = useState<string | null>(null);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const [imageRetry, setImageRetry] = useState(0);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [label, setLabel] = useState<string | null>(null);
  const [hint, setHint] = useState<{ x: number; y: number } | null>(null);
  const hintTimer = useRef<number | null>(null);

  const measure = useCallback(() => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (rect) setStage({ width: rect.width, height: rect.height });
  }, []);

  useEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    if (stageRef.current) observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, [measure]);

  useEffect(() => () => {
    if (hintTimer.current) window.clearTimeout(hintTimer.current);
  }, []);

  useEffect(() => {
    if (imageRef.current?.complete && imageRef.current.naturalWidth > 0) {
      setLoadedNode(current.id);
      measure();
    }
  }, [current.id, imageRetry, measure]);

  useEffect(() => {
    let cancelled = false;
    setChildState(null);
    (async () => {
      try {
        const res = await fetch(
          `/api/nodes/${encodeURIComponent(current.id)}/children`,
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error("Places unavailable");
        const json = (await res.json()) as { children: ChildRow[] };
        if (!Array.isArray(json.children)) throw new Error("Invalid places");
        if (!cancelled) setChildState({ nodeId: current.id, status: "ready", rows: json.children });
      } catch {
        if (!cancelled) setChildState({ nodeId: current.id, status: "error", rows: [] });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [current.id, retry]);

  const clearOverlays = () => {
    setLoadedNode(null);
    setFailedImage(null);
    setHint(null);
    setLabel(null);
    if (hintTimer.current) window.clearTimeout(hintTimer.current);
  };

  const enter = (c: ChildRow) => {
    const target: EmbedNode = { id: c.id, title: c.page_title, imageUrl: c.image_url, parentId: current.id, imageKey: c.image_key, view: c.scene_view, context: c.transition_context, click: c.click_in_parent, relation: c.relation, text: c.lesson?.text, moves: !!c.lesson?.loop, spots: c.lesson?.spots };
    const commit = () => {
      setStack((s) => [...s, current]);
      setCurrent(target);
      clearOverlays();
    };
    if (SPATIAL_TRANSITIONS_ENABLED) void spatial.navigate(frame(current), frame(target), commit);
    else commit();
  };

  const back = () => {
    const prev = stack[stack.length - 1];
    if (!prev) return;
    const commit = () => {
      setCurrent(prev);
      setStack((s) => s.slice(0, -1));
      clearOverlays();
    };
    if (SPATIAL_TRANSITIONS_ENABLED) void spatial.navigate(frame(current), frame(prev), commit);
    else commit();
  };

  const status = childState?.nodeId === current.id ? childState.status : "loading";
  const content = loadedNode === current.id && imageRef.current
    ? objectContainRect(stage.width, stage.height, imageRef.current.naturalWidth, imageRef.current.naturalHeight)
    : null;

  const onGroundClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!content || status !== "ready" || spatial.pending) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < content.offsetX || x > content.offsetX + content.width ||
        y < content.offsetY || y > content.offsetY + content.height) return;
    setHint({ x, y });
    if (hintTimer.current) window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), 2600);
  };

  const readyRows = status === "ready" ? childState!.rows : [];
  const dots = readyRows.filter(isValidChildDot);
  const wordPages = readyRows.filter((c) => isChildPage(c) && c.lesson && !isValidChildDot(c));
  const positioned = positionDots(readyRows, content);
  const activeLabel = positioned.find((c) => c.id === label);
  const footerReceipt = initialReceipt && current.id === initial.id ? initialReceipt : "an openflipbook world";
  const overlayStyle = (point: { x: number; y: number }) => ({
    width: Math.max(0, Math.min(280, stage.width - 16)),
    left: Math.max(8, Math.min(point.x - 140, stage.width - 288)),
    top: Math.max(8, Math.min(point.y + 24, stage.height - 88)),
    maxHeight: Math.max(0, stage.height - Math.max(8, Math.min(point.y + 24, stage.height - 88)) - 8),
    overflow: "hidden" as const,
  });

  return (
    <div className="flex h-dvh flex-col bg-[#faf7f1] text-[#1c1917]">
      <EmbedViewerHeader
        title={current.title}
        canGoBack={stack.length > 0}
        onBack={back}
        status={status}
        dotCount={dots.length}
        pageCount={current.text ? dots.length + wordPages.length : null}
        onRetry={() => { setChildState(null); setRetry((n) => n + 1); }}
        sessionId={sessionId}
        continueUrl={continueUrl}
      />

      <EmbedSheet text={current.text} spots={current.spots} pages={wordPages} busy={spatial.pending} onEnter={enter}>
        <div ref={stageRef} className="relative min-h-0 flex-1 cursor-pointer overflow-hidden" onClick={onGroundClick} data-testid="embed-stage">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={`${current.id}:${imageRetry}`}
            ref={imageRef}
            src={current.imageUrl}
            alt={current.title}
            className="h-full w-full object-contain"
            draggable={false}
            onLoad={(e) => {
              if (e.currentTarget !== imageRef.current) return;
              setLoadedNode(current.id);
              setFailedImage(null);
              measure();
            }}
            onError={(e) => {
              if (e.currentTarget !== imageRef.current) return;
              setLoadedNode(null);
              setFailedImage(current.id);
            }}
          />
          <EmbedLayers node={current} content={content} />
          <SpatialTransitionLayer motion={spatial.motion} background="#faf7f1" />
          <EmbedStageOverlays
            spatialError={spatial.error}
            onSpatialRetry={() => void spatial.retry()}
            imageFailed={failedImage === current.id}
            onImageRetry={() => { setFailedImage(null); setImageRetry((n) => n + 1); }}
            showDots={!spatial.pending}
            positioned={positioned}
            onLabelChange={setLabel}
            onEnter={enter}
            activeLabel={activeLabel}
            hint={content ? hint : null}
            continueUrl={continueUrl}
            overlayStyle={overlayStyle}
          />
        </div>
      </EmbedSheet>
      <footer className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]">
        <span className="truncate opacity-50">{footerReceipt}</span>
        <a href={continueUrl} target="_blank" rel="noopener"
          className="flex min-h-11 items-center rounded border border-black/25 px-3 py-1 font-medium hover:bg-black/5">
          Continue this world →
        </a>
      </footer>
    </div>
  );
}
