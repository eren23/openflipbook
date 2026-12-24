"use client";

/* eslint-disable @next/next/no-img-element -- Exact owned source and review pixels must bypass image optimization. */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from "react";
import type {
  ImageLedPoint,
  ImageLedWalkCreate,
  ImageLedWalkQuote,
  ImageLedWalkWire,
} from "@/lib/image-led-walk";
import { createPortal } from "react-dom";
import SavedWalkPlayer from "@/components/sketch/saved-walk-player";
import styles from "./ImageLedWalk.module.css";
import CameraPlanInput, { cameraSetup, type CameraDraft } from "./CameraPlanInput";
import {
  areAllStillsReviewed,
  buildCreateWalkBody,
  buildReviewPayload,
  canApproveButton,
  canOfferCopyFirst,
  cropFromDraft,
  defaultLandmarkSelection,
  deriveWalkUiState,
  describeQuote,
  describeStillFrame,
  fetchWalkList,
  fetchWalkQuote,
  formatError,
  handleDialogKeyDown,
  hasActiveWalkWork,
  isApprovalReady,
  isCropLargeEnough,
  isForkDisabled,
  isFrameReviewed,
  isSelectionUnchanged,
  markerLabelX,
  matchPendingReceipt,
  pointFromPointerEvent,
  postImageLed,
  quoteGenerateLabel,
  readStoredPending,
  RejectedRequest,
  shouldShowForkAction,
  storageKey,
  wantedWalkId,
  type CropDraft,
  type LandmarkCrop,
  type Pending,
  type SourceContext,
  type WalkFrame,
  type WalkLeg,
} from "./image-led-walk-helpers";

interface Props {
  sessionId: string;
  nodeId: string;
  mapFrame: ImageLedWalkCreate["map_frame"];
  points: ImageLedPoint[];
  sourceImageUrl: string | null;
  open: boolean;
  onClose: () => void;
}

/** Copied views (depth warp of the approved previous view) also need IMAGE_LED_WALK_COPY_FIRST_ENABLED on the backend. */
const COPY_FIRST = process.env.NEXT_PUBLIC_IMAGE_LED_COPY_FIRST === "1";

/** Durable image-led work. No layout renderer, proxy camera or implicit provider submission. */
export function ImageLedWalk({
  sessionId,
  nodeId,
  mapFrame: _mapFrame,
  points: drawnPoints,
  sourceImageUrl,
  open,
  onClose,
}: Props) {
  const base = `/api/world/${encodeURIComponent(sessionId)}/image-led-walks`;
  const key = storageKey(sessionId, nodeId);
  const [source, setSource] = useState<SourceContext | null>(null);
  const [imported, setImported] = useState<CameraDraft | null>(null);
  const [walks, setWalks] = useState<ImageLedWalkWire[]>([]);
  const [walk, setWalk] = useState<ImageLedWalkWire | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [crops, setCrops] = useState<LandmarkCrop[]>([]);
  const [cropFor, setCropFor] = useState<string | null>(null);
  const [cropDraft, setCropDraft] = useState<CropDraft | null>(null);
  const [index, setIndex] = useState(0);
  const [kind, setKind] = useState<"still" | "video">("still");
  const [quote, setQuote] = useState<ImageLedWalkQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [identity, setIdentity] = useState(false);
  const [placement, setPlacement] = useState(false);
  const [temporal, setTemporal] = useState(false);
  const [inspected, setInspected] = useState<number[]>([]);
  const [photoLoaded, setPhotoLoaded] = useState(false);
  const [notes, setNotes] = useState("");
  const [prompt, setPrompt] = useState("");
  const { draft, points, instructions } = cameraSetup(source, imported, drawnPoints, prompt);
  const [seedId, setSeedId] = useState("");
  // A path that the person draws later replaces the imported plan.
  useEffect(() => setImported(null), [drawnPoints]);

  const pendingRef = useRef<Pending | null>(null);
  const alive = useRef(true);
  const writing = useRef(false);
  const walkRef = useRef<ImageLedWalkWire | null>(null);
  const initialized = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const seekSample = useRef<{ index: number; time: number; sha256: string } | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const selectionRef = useRef({ id: walk?.id, kind, index });
  selectionRef.current = { id: walk?.id, kind, index };

  const ui = deriveWalkUiState({
    walk,
    source,
    points,
    sourceImageUrl,
    kind,
    index,
    busy,
    pending,
    writing: writing.current,
  });

  const retain = (value: Pending | null) => {
    if (value) {
      try {
        localStorage.setItem(`${key}:pending`, JSON.stringify(value));
      } catch {
        throw new Error(
          "This browser cannot retain the request receipt. No step was submitted."
        );
      }
    } else {
      localStorage.removeItem(`${key}:pending`);
    }
    pendingRef.current = value;
    setPending(value);
  };

  const choose = useCallback(
    (value: ImageLedWalkWire) => {
      if (
        value.session_id !== sessionId ||
        value.source.node_id !== nodeId ||
        value.profile !== "image-led-v1"
      ) {
        throw new Error("Saved walk does not belong to this source map.");
      }
      walkRef.current = value;
      setWalk(value);
      setQuote(null);
      setWalks((saved) =>
        saved.some((item) => item.id === value.id)
          ? saved.map((item) => (item.id === value.id ? value : item))
          : [...saved, value]
      );
      try {
        localStorage.setItem(`${key}:selected`, value.id);
      } catch {
        setError(
          "The route is saved on the server. This browser could not remember the selection; reopen it from saved routes."
        );
      }
    },
    [key, nodeId, sessionId]
  );

  const recoverPending = useCallback(
    (saved: ImageLedWalkWire) => {
      const request = pendingRef.current;
      const result = matchPendingReceipt(request, saved);
      if (result === "ignore") return;
      if (result === "matched-fork" && request?.kind === "fork") {
        setKind("still");
        setIndex(request.body.index);
      }
      localStorage.removeItem(`${key}:pending`);
      pendingRef.current = null;
      setPending(null);
    },
    [key]
  );

  const refresh = useCallback(async () => {
    const data = await fetchWalkList(base, nodeId);
    if (!alive.current) return;
    setWalks(data.walks);
    setSource(data.source);
    if (!initialized.current) {
      initialized.current = true;
      setSelection(defaultLandmarkSelection(data.source));
    }
    const selectedId =
      walkRef.current?.id ?? localStorage.getItem(`${key}:selected`);
    const wanted = wantedWalkId(pendingRef.current, selectedId);
    const saved = data.walks.find((w) => w.id === wanted);
    if (saved) {
      recoverPending(saved);
      choose(saved);
    }
    // An absent create receipt remains unresolved. This GET never reruns a POST.
  }, [base, choose, key, nodeId, recoverPending]);

  useEffect(() => {
    alive.current = true;
    initialized.current = false;
    walkRef.current = null;
    setWalk(null);
    setSource(null);
    setWalks([]);
    setPending(null);
    pendingRef.current = null;
    try {
      const parsed = readStoredPending(key);
      if (parsed) {
        pendingRef.current = parsed;
        setPending(parsed);
      }
    } catch {
      setError(
        "The retained request could not be read. No generation will be submitted."
      );
      writing.current = true;
    }
    void refresh().catch((failure) => {
      if (alive.current) setError(formatError(failure));
    });
    return () => {
      alive.current = false;
    };
  }, [key, refresh]);

  useEffect(() => {
    if (!pending && !hasActiveWalkWork(walk)) return;
    const timer = setInterval(() => {
      void refresh().catch((failure) => {
        if (alive.current) setError(formatError(failure));
      });
    }, 2500);
    return () => clearInterval(timer);
  }, [pending, walk, refresh]);

  useEffect(() => {
    setIdentity(false);
    setPlacement(false);
    setTemporal(false);
    setInspected([]);
    setPhotoLoaded(false);
    setNotes("");
    seekSample.current = null;
    videoRef.current?.pause();
  }, [ui.shownHash, index, kind]);

  useEffect(() => {
    setQuote(null);
  }, [index, kind]);

  useEffect(() => {
    if (!open) videoRef.current?.pause();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);

  const releaseRejectedRoute = async (failure: unknown) => {
    const request = pendingRef.current;
    if (
      !(failure instanceof RejectedRequest) ||
      !request ||
      !["create", "fork"].includes(request.kind)
    ) {
      return;
    }
    // Only a proven rejection plus an owned GET proving no receipt lets the
    // user correct a draft. Network errors and paid requests stay retained.
    try {
      const response = await fetch(
        `${base}?source_node_id=${encodeURIComponent(nodeId)}`
      );
      const body = (await response.json()) as { walks?: ImageLedWalkWire[] };
      if (
        response.ok &&
        body.walks &&
        !body.walks.some((w) => w.id === request.body.id)
      ) {
        retain(null);
      }
    } catch {
      /* unresolved receipt stays retained */
    }
  };

  const runWrite = async (
    task: () => Promise<void>,
    options?: { releaseOnReject?: boolean }
  ) => {
    writing.current = true;
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (failure) {
      if (options?.releaseOnReject) await releaseRejectedRoute(failure);
      if (alive.current) setError(formatError(failure));
    } finally {
      writing.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const create = async () => {
    if (writing.current || pendingRef.current || !source) return;
    if (points.length < 2 || !selection.length) return;
    if (instructions.length > 1024)
      return setError("Shorten the description. The camera notes and the description share 1,024 characters.");
    const built = buildCreateWalkBody({
      nodeId,
      source,
      points,
      selection,
      seedId,
      prompt: instructions,
      crops,
    });
    if (built.error || !built.body) {
      setError(built.error ?? "Unable to create route.");
      return;
    }
    const body = built.body;
    await runWrite(
      async () => {
        retain({ kind: "create", body });
        const saved = await postImageLed(base, body);
        if (!alive.current) return;
        recoverPending(saved);
        choose(saved);
        setKind("still");
        setIndex(0);
      },
      { releaseOnReject: true }
    );
  };

  const requestQuote = async (mode?: "copy_first") => {
    if (!walk || writing.current || pendingRef.current) return;
    const requested = { id: walk.id, kind, index };
    setBusy(true);
    setError(null);
    setQuote(null);
    try {
      const body = await fetchWalkQuote({
        base,
        walkId: requested.id,
        kind: requested.kind,
        index: requested.index,
        mode,
      });
      const unchanged =
        alive.current && isSelectionUnchanged(selectionRef.current, requested);
      if (!unchanged) return;
      choose(body.walk);
      setQuote(body.quote);
      if (!body.quote) setError(body.reason);
    } catch (failure) {
      if (alive.current) setError(formatError(failure));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const fork = async () => {
    if (!walk || writing.current || pendingRef.current || kind !== "still") return;
    if (!walk.frames.slice(0, index).every(isFrameReviewed)) return;
    const body = {
      action: "fork" as const,
      id: crypto.randomUUID(),
      index,
      revision: walk.revision,
    };
    const request: Pending = {
      kind: "fork",
      walk_id: walk.id,
      source_sha256: walk.source.image.sha256,
      route_sha256: walk.route.sha256,
      prefix_sha256: walk.frames.slice(0, index).map((f) => f.image!.sha256),
      body,
    };
    setQuote(null);
    await runWrite(
      async () => {
        retain(request);
        const saved = await postImageLed(
          `${base}/${encodeURIComponent(walk.id)}`,
          body
        );
        if (!alive.current) return;
        recoverPending(saved);
        choose(saved);
        setKind("still");
        setIndex(body.index);
      },
      { releaseOnReject: true }
    );
  };

  const schedule = async () => {
    if (!walk || !quote || writing.current || pendingRef.current) return;
    if (quote.kind !== kind || quote.index !== index) return;
    const body = {
      action: "schedule" as const,
      id: crypto.randomUUID(),
      kind,
      index,
      quote,
      confirmed: true as const,
    };
    await runWrite(async () => {
      retain({ kind: "schedule", walk_id: walk.id, body });
      const saved = await postImageLed(
        `${base}/${encodeURIComponent(walk.id)}`,
        body
      );
      if (!alive.current) return;
      recoverPending(saved);
      choose(saved);
    });
  };

  const recover = async () => {
    const request = pendingRef.current;
    if (!request || writing.current) return;
    await runWrite(
      async () => {
        const path =
          request.kind === "create"
            ? base
            : `${base}/${encodeURIComponent(request.walk_id)}`;
        const saved = await postImageLed(path, request.body);
        if (!alive.current) return;
        recoverPending(saved);
        choose(saved);
      },
      { releaseOnReject: true }
    );
  };

  const review = async (approved: boolean) => {
    if (!walk || writing.current || pendingRef.current || !ui.shownHash) return;
    const readyToApprove = isApprovalReady({
      kind,
      identity,
      placement,
      photoLoaded,
      temporal,
      inspectedCount: inspected.length,
    });
    if (approved && !readyToApprove) return;
    const body = buildReviewPayload({
      kind,
      index,
      sha256: ui.shownHash,
      approved,
      notes,
    });
    await runWrite(async () => {
      const saved = await postImageLed(
        `${base}/${encodeURIComponent(walk.id)}`,
        body
      );
      if (alive.current) choose(saved);
    });
  };

  const handleSelectMarker = (markerIndex: number) => {
    if (kind === "video") {
      setIndex(Math.min(markerIndex, Math.max(0, (walk?.legs.length ?? 1) - 1)));
    } else {
      setIndex(markerIndex);
    }
  };

  const handleConfirmCrop = () => {
    if (!cropFor || !cropDraft) return;
    const crop = cropFromDraft(cropFor, cropDraft);
    setCrops((prev) => [...prev.filter((c) => c.id !== cropFor), crop]);
    setCropFor(null);
    setCropDraft(null);
  };

  const handleResetWalk = () => {
    walkRef.current = null;
    setWalk(null);
    setQuote(null);
    localStorage.removeItem(`${key}:selected`);
  };

  if (!open) return null;

  return createPortal(
    <section
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Image-led illustrated walk"
      className={`${styles.panel} fixed inset-3 z-50 overflow-auto rounded-xl border border-[var(--color-edge)] bg-[var(--color-canvas)] p-4 shadow-xl md:inset-8`}
      onKeyDown={(event) => handleDialogKeyDown(event, onClose)}
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl">Create an illustrated walk</h2>
        <button type="button" onClick={onClose}>
          Back to map
        </button>
      </header>
      <p className="my-2 text-sm">
        Keep the original buildings and painted detail. Route positions and
        facing directions are estimated on this image, not calibrated ground
        coordinates.
      </p>
      {error && (
        <p role="alert" className="my-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <PendingReceiptBanner
        pending={pending}
        busy={busy}
        onRecover={() => void recover()}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <SourceMapPanel
          mapUrl={ui.mapUrl}
          source={source}
          walk={walk}
          sourcePoints={ui.sourcePoints}
          index={index}
          cropFor={cropFor}
          cropDraft={cropDraft}
          onCropDraftChange={setCropDraft}
          onConfirmCrop={handleConfirmCrop}
          onCancelCrop={() => {
            setCropFor(null);
            setCropDraft(null);
          }}
          onSelectMarker={handleSelectMarker}
        />
        <div>
          {!walk ? (
            <>
              <CameraPlanInput
                source={source}
                disabled={ui.disabled}
                current={draft}
                select={(value) => {
                  setImported(value);
                  setSeedId("");
                  setIndex(0);
                  setError(null);
                }}
              />
              <RouteSetupPanel
                source={source}
                points={points}
                selection={selection}
                crops={crops}
                seedId={seedId}
                prompt={prompt}
                disabled={ui.disabled}
                onToggleLandmark={(id, checked) =>
                  setSelection((prev) =>
                    checked ? [...prev, id] : prev.filter((item) => item !== id)
                  )
                }
                onStartCrop={(id) => {
                  setCropFor(id);
                  setCropDraft(null);
                }}
                onSeedChange={setSeedId}
                onPromptChange={setPrompt}
                onCreate={() => void create()}
              />
            </>
          ) : (
            <WalkReviewPanel
              walk={walk}
              kind={kind}
              index={index}
              frame={ui.frame}
              leg={ui.leg}
              shownHash={ui.shownHash}
              quote={quote}
              disabled={ui.disabled}
              identity={identity}
              placement={placement}
              temporal={temporal}
              inspected={inspected}
              photoLoaded={photoLoaded}
              notes={notes}
              videoRef={videoRef}
              seekSample={seekSample}
              onSelectStage={(nextKind) => {
                setKind(nextKind);
                setIndex(0);
              }}
              onSelectIndex={setIndex}
              onPrepareAnother={handleResetWalk}
              onPhotoLoaded={() => setPhotoLoaded(true)}
              onPhotoError={() => {
                setPhotoLoaded(false);
                setError("Saved painting unavailable; review is disabled.");
              }}
              onIdentityChange={setIdentity}
              onPlacementChange={setPlacement}
              onTemporalChange={setTemporal}
              onInspectedAdd={(sampleIndex) =>
                setInspected((prev) =>
                  prev.includes(sampleIndex) ? prev : [...prev, sampleIndex]
                )
              }
              onNotesChange={setNotes}
              onReview={(approved) => void review(approved)}
              onFork={() => void fork()}
              onRequestQuote={(mode) => void requestQuote(mode)}
              onSchedule={() => void schedule()}
            />
          )}
          <button
            type="button"
            disabled={busy}
            className="mt-4 underline"
            onClick={() => {
              setError(null);
              void refresh().catch((failure) => setError(formatError(failure)));
            }}
          >
            Check saved progress — free
          </button>
          <SavedRoutesList
            walks={walks}
            activeWalkId={walk?.id}
            disabled={!!pending || busy}
            onSelect={(item) => {
              choose(item);
              setKind("still");
              setIndex(0);
            }}
          />
        </div>
      </div>
    </section>,
    document.body
  );
}

function PendingReceiptBanner({
  pending,
  busy,
  onRecover,
}: {
  pending: Pending | null;
  busy: boolean;
  onRecover: () => void;
}) {
  if (!pending) return null;
  return (
    <div>
      <p role="status">
        Request retained. Checking saved progress; no new generation request
        will be created.
      </p>
      <button type="button" disabled={busy} onClick={onRecover}>
        Recover this same request
      </button>
      <p className="text-xs">
        Reuses the exact saved request and ID. An existing provider job is never
        submitted again.
      </p>
    </div>
  );
}

function SavedRoutesList({
  walks,
  activeWalkId,
  disabled,
  onSelect,
}: {
  walks: ImageLedWalkWire[];
  activeWalkId: string | undefined;
  disabled: boolean;
  onSelect: (walk: ImageLedWalkWire) => void;
}) {
  if (!walks.length) return null;
  return (
    <div
      role="group"
      aria-label="Saved image-led routes"
      className="mt-3 flex flex-wrap gap-2"
    >
      {walks.map((item, i) => (
        <button
          key={item.id}
          type="button"
          disabled={disabled}
          aria-pressed={item.id === activeWalkId}
          onClick={() => onSelect(item)}
        >
          Saved route {i + 1} · {item.status.replaceAll("_", " ")}
        </button>
      ))}
    </div>
  );
}

function SourceMapPanel({
  mapUrl,
  source,
  walk,
  sourcePoints,
  index,
  cropFor,
  cropDraft,
  onCropDraftChange,
  onConfirmCrop,
  onCancelCrop,
  onSelectMarker,
}: {
  mapUrl: string | null;
  source: SourceContext | null;
  walk: ImageLedWalkWire | null;
  sourcePoints: ImageLedPoint[];
  index: number;
  cropFor: string | null;
  cropDraft: CropDraft | null;
  onCropDraftChange: (draft: CropDraft | null) => void;
  onConfirmCrop: () => void;
  onCancelCrop: () => void;
  onSelectMarker: (markerIndex: number) => void;
}) {
  const cropStart = useRef<ImageLedPoint | null>(null);
  const canConfirmCrop = isCropLargeEnough(cropDraft, source);
  return (
    <div>
      <h3>Original source map</h3>
      {mapUrl && (
        <div
          className="relative overflow-hidden"
          data-testid="image-led-source-map"
          style={{ touchAction: cropFor ? "none" : "auto" }}
          onPointerDown={(event) => {
            if (!cropFor) return;
            event.preventDefault();
            cropStart.current = pointFromPointerEvent(event);
            onCropDraftChange({
              start: cropStart.current,
              end: cropStart.current,
            });
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (cropFor && cropStart.current) {
              onCropDraftChange({
                start: cropStart.current,
                end: pointFromPointerEvent(event),
              });
            }
          }}
          onPointerUp={() => {
            cropStart.current = null;
          }}
          onPointerCancel={() => {
            cropStart.current = null;
            onCropDraftChange(null);
          }}
        >
          {/* Exact source URL is served by the owner route; no pixel rewriting. */}
          <img
            src={mapUrl}
            alt="Original illustrated source map"
            className="block h-auto w-full"
            draggable={false}
          />
          <RouteOverlaySvg points={sourcePoints} />
          {sourcePoints.map((p, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Source position ${i + 1}`}
              aria-pressed={i === index}
              disabled={!!cropFor}
              className={styles.sourceMarker}
              style={{
                left: `${markerLabelX(p.x, i) * 100}%`,
                top: `${p.y * 100}%`,
              }}
              onClick={() => onSelectMarker(i)}
            >
              {i + 1}
            </button>
          ))}
          {cropDraft && (
            <div
              className="pointer-events-none absolute border-2 border-green-500 bg-green-500/20"
              style={{
                left: `${Math.min(cropDraft.start.x, cropDraft.end.x) * 100}%`,
                top: `${Math.min(cropDraft.start.y, cropDraft.end.y) * 100}%`,
                width: `${Math.abs(cropDraft.end.x - cropDraft.start.x) * 100}%`,
                height: `${Math.abs(cropDraft.end.y - cropDraft.start.y) * 100}%`,
              }}
            />
          )}
        </div>
      )}
      {cropFor && (
        <div>
          <p>
            Drag around this place in the original image. Confirm its source
            pixels, not a footprint on the ground.
          </p>
          <button
            type="button"
            disabled={!canConfirmCrop}
            onClick={onConfirmCrop}
          >
            Confirm source reference
          </button>
          <button type="button" onClick={onCancelCrop}>
            Cancel crop
          </button>
        </div>
      )}
      <p className="mt-2 text-xs">
        Each marker shows the source-image position for that street painting.
      </p>
      {walk && (
        <div className="mt-3 flex flex-wrap gap-2">
          {walk.landmarks.map((l) => (
            <figure key={l.id} className="max-w-36">
              <img
                src={l.image_url}
                alt={`Original source reference: ${l.label}`}
                className="h-24 w-32 object-contain"
              />
              <figcaption className="text-xs">
                {l.label} · original pixels
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}

function RouteOverlaySvg({ points }: { points: ImageLedPoint[] }) {
  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden
    >
      <defs>
        <marker
          id="image-led-direction"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="3"
          markerHeight="3"
          orient="auto"
          markerUnits="userSpaceOnUse"
        >
          <path d="M0 0 L10 5 L0 10Z" fill="#f8d474" />
        </marker>
      </defs>
      <polyline
        points={points.map((p) => `${p.x * 100},${p.y * 100}`).join(" ")}
        fill="none"
        stroke="#f8d474"
        strokeWidth=".5"
        strokeDasharray="1 1"
      />
      {points.map((p, i) => {
        const next = points[Math.min(i + 1, points.length - 1)];
        const prev = points[Math.max(0, i - 1)];
        if (!next || !prev) return null;
        const len = Math.hypot(next.x - prev.x, next.y - prev.y) || 1;
        return (
          <line
            key={i}
            x1={p.x * 100}
            y1={p.y * 100}
            x2={p.x * 100 + ((next.x - prev.x) / len) * 3}
            y2={p.y * 100 + ((next.y - prev.y) / len) * 3}
            stroke="#f8d474"
            strokeWidth=".5"
            markerEnd="url(#image-led-direction)"
          />
        );
      })}
      {points.map((p, i) => {
        const labelX = markerLabelX(p.x, i);
        return (
          <g key={`origin-${i}`}>
            <line
              x1={p.x * 100}
              y1={p.y * 100}
              x2={labelX * 100}
              y2={p.y * 100}
              stroke="#f8d474"
              strokeWidth=".35"
            />
            <circle
              cx={p.x * 100}
              cy={p.y * 100}
              r=".65"
              fill="#f8d474"
              stroke="#29211a"
              strokeWidth=".2"
            />
          </g>
        );
      })}
    </svg>
  );
}

function LandmarkPicker({
  landmarks,
  selection,
  crops,
  onToggleLandmark,
  onStartCrop,
}: {
  landmarks: SourceContext["landmarks"];
  selection: string[];
  crops: LandmarkCrop[];
  onToggleLandmark: (id: string, checked: boolean) => void;
  onStartCrop: (id: string) => void;
}) {
  return (
    <div className="my-2 space-y-2">
      {landmarks.map((l) => {
        const checked = selection.includes(l.id);
        return (
          <div key={l.id}>
            <label>
              <input
                type="checkbox"
                checked={checked}
                disabled={!checked && selection.length >= 8}
                onChange={(event) =>
                  onToggleLandmark(l.id, event.target.checked)
                }
              />{" "}
              {l.label}
            </label>
            {checked && !l.crop_available && (
              <button
                type="button"
                className="ml-2 underline"
                onClick={() => onStartCrop(l.id)}
              >
                {crops.some((c) => c.id === l.id)
                  ? "Change confirmed source crop"
                  : "Mark source reference"}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function SeedPaintingPicker({
  seeds,
  seedId,
  onSeedChange,
}: {
  seeds: SourceContext["seeds"];
  seedId: string;
  onSeedChange: (value: string) => void;
}) {
  const chosenSeed = seeds?.find((s) => s.asset_id === seedId);
  return (
    <>
      <label className="block">
        Starting painting
        <select
          value={seedId}
          onChange={(event) => onSeedChange(event.target.value)}
          className="my-2 block w-full rounded border bg-[var(--color-canvas)] p-2"
        >
          <option value="">Start from the original map</option>
          {seeds?.map((seed) => (
            <option key={seed.asset_id} value={seed.asset_id}>
              {seed.label} · reviewed
            </option>
          ))}
        </select>
      </label>
      {chosenSeed && (
        <figure>
          <img
            src={chosenSeed.image_url}
            alt="Chosen reviewed starting painting"
            className="my-2 w-full"
          />
          <figcaption>
            This exact painting becomes the first checkpoint. Confirm its route
            position before generating the next view.
          </figcaption>
        </figure>
      )}
    </>
  );
}

function RouteSetupPanel({
  source,
  points,
  selection,
  crops,
  seedId,
  prompt,
  disabled,
  onToggleLandmark,
  onStartCrop,
  onSeedChange,
  onPromptChange,
  onCreate,
}: {
  source: SourceContext | null;
  points: ImageLedPoint[];
  selection: string[];
  crops: LandmarkCrop[];
  seedId: string;
  prompt: string;
  disabled: boolean;
  onToggleLandmark: (id: string, checked: boolean) => void;
  onStartCrop: (id: string) => void;
  onSeedChange: (value: string) => void;
  onPromptChange: (value: string) => void;
  onCreate: () => void;
}) {
  const saveDisabled =
    disabled || !source || points.length < 2 || !selection.length;
  return (
    <>
      <h3>Choose the original places to preserve</h3>
      <LandmarkPicker
        landmarks={source?.landmarks ?? []}
        selection={selection}
        crops={crops}
        onToggleLandmark={onToggleLandmark}
        onStartCrop={onStartCrop}
      />
      <SeedPaintingPicker
        seeds={source?.seeds}
        seedId={seedId}
        onSeedChange={onSeedChange}
      />
      <label className="block">
        What should this walk preserve?
        <textarea
          value={prompt}
          onChange={(event) => onPromptChange(event.target.value)}
          className="my-2 block w-full rounded border bg-transparent p-2"
          placeholder="Original bay windows, hanging signs, roof shapes and warm painted detail"
        />
      </label>
      <p>
        Save the route for free, then quote each image before generating. Images
        are reviewed before any clip.
      </p>
      <button type="button" disabled={saveDisabled} onClick={onCreate}>
        Save image-led route — free
      </button>
      {!points.length && (
        <p>Draw a route on the map first, or open a saved route below.</p>
      )}
    </>
  );
}

function ReviewStageHeader({
  walk,
  kind,
  index,
  slot,
  disabled,
  onSelectStage,
  onSelectIndex,
  onPrepareAnother,
}: {
  walk: ImageLedWalkWire;
  kind: "still" | "video";
  index: number;
  slot: WalkFrame | WalkLeg | undefined;
  disabled: boolean;
  onSelectStage: (nextKind: "still" | "video") => void;
  onSelectIndex: (nextIndex: number) => void;
  onPrepareAnother: () => void;
}) {
  const items = kind === "still" ? walk.frames : walk.legs;
  const statusLabel =
    walk.status === "archived"
      ? "Archived preview; generation disabled"
      : (slot?.status.replaceAll("_", " ") ?? "Choose a checkpoint");
  return (
    <>
      <div role="group" aria-label="Review stage" className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={kind === "still"}
          onClick={() => onSelectStage("still")}
        >
          Street paintings
        </button>
        <button
          type="button"
          aria-pressed={kind === "video"}
          onClick={() => onSelectStage("video")}
        >
          Walking clips
        </button>
        <button type="button" disabled={disabled} onClick={onPrepareAnother}>
          Prepare another route
        </button>
      </div>
      <div
        role="group"
        aria-label={kind === "still" ? "Saved checkpoints" : "Saved walking legs"}
        className="my-3 flex flex-wrap gap-2"
      >
        {items.map((item, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={i === index}
            onClick={() => onSelectIndex(i)}
          >
            {kind === "still" ? `View ${i + 1}` : `Leg ${i + 1}`} ·{" "}
            {item.status.replaceAll("_", " ")}
          </button>
        ))}
      </div>
      <p role="status">{statusLabel} · Camera match unmeasured</p>
      {slot?.error && <p role="alert">{slot.error}</p>}
    </>
  );
}

function WalkReviewPanel({
  walk,
  kind,
  index,
  frame,
  leg,
  shownHash,
  quote,
  disabled,
  identity,
  placement,
  temporal,
  inspected,
  photoLoaded,
  notes,
  videoRef,
  seekSample,
  onSelectStage,
  onSelectIndex,
  onPrepareAnother,
  onPhotoLoaded,
  onPhotoError,
  onIdentityChange,
  onPlacementChange,
  onTemporalChange,
  onInspectedAdd,
  onNotesChange,
  onReview,
  onFork,
  onRequestQuote,
  onSchedule,
}: {
  walk: ImageLedWalkWire;
  kind: "still" | "video";
  index: number;
  frame: WalkFrame | undefined;
  leg: WalkLeg | undefined;
  shownHash: string | undefined;
  quote: ImageLedWalkQuote | null;
  disabled: boolean;
  identity: boolean;
  placement: boolean;
  temporal: boolean;
  inspected: number[];
  photoLoaded: boolean;
  notes: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  seekSample: MutableRefObject<{
    index: number;
    time: number;
    sha256: string;
  } | null>;
  onSelectStage: (nextKind: "still" | "video") => void;
  onSelectIndex: (nextIndex: number) => void;
  onPrepareAnother: () => void;
  onPhotoLoaded: () => void;
  onPhotoError: () => void;
  onIdentityChange: (checked: boolean) => void;
  onPlacementChange: (checked: boolean) => void;
  onTemporalChange: (checked: boolean) => void;
  onInspectedAdd: (sampleIndex: number) => void;
  onNotesChange: (value: string) => void;
  onReview: (approved: boolean) => void;
  onFork: () => void;
  onRequestQuote: (mode?: "copy_first") => void;
  onSchedule: () => void;
}) {
  const slot = kind === "still" ? frame : leg;
  return (
    <>
      <ReviewStageHeader
        walk={walk}
        kind={kind}
        index={index}
        slot={slot}
        disabled={disabled}
        onSelectStage={onSelectStage}
        onSelectIndex={onSelectIndex}
        onPrepareAnother={onPrepareAnother}
      />
      {kind === "still" && frame?.image_url && (
        <StillReviewPanel
          walk={walk}
          frame={frame}
          index={index}
          identity={identity}
          placement={placement}
          onPhotoLoaded={onPhotoLoaded}
          onPhotoError={onPhotoError}
          onIdentityChange={onIdentityChange}
          onPlacementChange={onPlacementChange}
        />
      )}
      {kind === "video" && leg?.video_url && (
        <VideoReviewPanel
          leg={leg}
          index={index}
          temporal={temporal}
          inspected={inspected}
          videoRef={videoRef}
          seekSample={seekSample}
          onTemporalChange={onTemporalChange}
          onInspectedAdd={onInspectedAdd}
        />
      )}
      <ReviewDecisionControls
        walk={walk}
        kind={kind}
        slot={slot}
        leg={leg}
        shownHash={shownHash}
        disabled={disabled}
        identity={identity}
        placement={placement}
        temporal={temporal}
        inspectedCount={inspected.length}
        photoLoaded={photoLoaded}
        notes={notes}
        onNotesChange={onNotesChange}
        onReview={onReview}
      />
      <ForkAttemptPanel
        walk={walk}
        kind={kind}
        index={index}
        frame={frame}
        disabled={disabled}
        onFork={onFork}
      />
      <QuoteRequestControls
        walk={walk}
        kind={kind}
        index={index}
        slot={slot}
        disabled={disabled}
        onRequestQuote={onRequestQuote}
      />
      {quote && (
        <PendingQuoteConfirmation
          quote={quote}
          kind={kind}
          index={index}
          disabled={disabled}
          onSchedule={onSchedule}
        />
      )}
    </>
  );
}

function StillReviewPanel({
  walk,
  frame,
  index,
  identity,
  placement,
  onPhotoLoaded,
  onPhotoError,
  onIdentityChange,
  onPlacementChange,
}: {
  walk: ImageLedWalkWire;
  frame: WalkFrame;
  index: number;
  identity: boolean;
  placement: boolean;
  onPhotoLoaded: () => void;
  onPhotoError: () => void;
  onIdentityChange: (checked: boolean) => void;
  onPlacementChange: (checked: boolean) => void;
}) {
  const previousFrame = index > 0 ? walk.frames[index - 1] : undefined;
  const showPrevious =
    !!previousFrame &&
    isFrameReviewed(previousFrame) &&
    !!previousFrame.image_url;
  const altText =
    walk.seed && index === 0
      ? "Reviewed starting painting reused at checkpoint 1"
      : `Generated street painting at source checkpoint ${index + 1}`;
  return (
    <>
      <img
        key={frame.image?.sha256}
        src={frame.image_url}
        alt={altText}
        onLoad={onPhotoLoaded}
        onError={onPhotoError}
        className="my-3 block h-auto w-full"
      />
      <p className="text-sm">
        {describeStillFrame(walk, frame, index)} at position {index + 1}.
        Identity: {frame.review.identity}; route: {frame.review.route}.
      </p>
      {showPrevious && (
        <figure className="my-3">
          <img
            src={previousFrame.image_url}
            alt="Previous reviewed street painting"
            className="max-h-56 w-full object-contain"
          />
          <figcaption className="text-xs">
            Previous reviewed checkpoint · Compare door/window order, signs and
            roof shapes.
          </figcaption>
        </figure>
      )}
      <label className="my-2 block">
        <input
          type="checkbox"
          checked={identity}
          onChange={(event) => onIdentityChange(event.target.checked)}
        />{" "}
        These are the same buildings and façade details as the source.
      </label>
      <label className="my-2 block">
        <input
          type="checkbox"
          checked={placement}
          onChange={(event) => onPlacementChange(event.target.checked)}
        />{" "}
        Position, facing direction and neighbouring buildings fit this drawn
        route.
      </label>
    </>
  );
}

const INSPECTION_POINTS: readonly [number, string][] = [
  [0.15, "early"],
  [0.5, "middle"],
  [0.85, "late"],
];

function VideoReviewPanel({
  leg,
  index,
  temporal,
  inspected,
  videoRef,
  seekSample,
  onTemporalChange,
  onInspectedAdd,
}: {
  leg: WalkLeg;
  index: number;
  temporal: boolean;
  inspected: number[];
  videoRef: RefObject<HTMLVideoElement | null>;
  seekSample: MutableRefObject<{
    index: number;
    time: number;
    sha256: string;
  } | null>;
  onTemporalChange: (checked: boolean) => void;
  onInspectedAdd: (sampleIndex: number) => void;
}) {
  const inspectFrameAt = (ratio: number, sampleIndex: number) => {
    const video = videoRef.current;
    if (
      !video ||
      !leg.video ||
      !Number.isFinite(video.duration) ||
      video.duration <= 0
    ) {
      return;
    }
    video.pause();
    const targetTime = video.duration * ratio;
    seekSample.current = {
      index: sampleIndex,
      time: targetTime,
      sha256: leg.video.sha256,
    };
    video.currentTime = targetTime;
  };

  return (
    <>
      {leg.review.temporal === "approved" ? (
        <SavedWalkPlayer
          src={leg.video_url!}
          width={leg.media?.width ?? 16}
          height={leg.media?.height ?? 9}
        />
      ) : (
        <>
          <video
            ref={videoRef}
            controls
            playsInline
            muted
            preload="metadata"
            src={leg.video_url}
            className="my-3 w-full"
            onSeeked={(event) => {
              const sample = seekSample.current;
              if (
                sample &&
                sample.sha256 === leg.video?.sha256 &&
                event.currentTarget.readyState >= 2 &&
                Math.abs(event.currentTarget.currentTime - sample.time) < 0.04
              ) {
                onInspectedAdd(sample.index);
                seekSample.current = null;
              }
            }}
          />
          <div className="flex flex-wrap gap-2">
            {INSPECTION_POINTS.map(([ratio, label], i) => (
              <button
                key={ratio}
                type="button"
                aria-pressed={inspected.includes(i)}
                onClick={() => inspectFrameAt(ratio, i)}
              >
                Inspect {label} frame
              </button>
            ))}
          </div>
        </>
      )}
      <p>
        Leg {index + 1}: reviewed view {(leg.from ?? index) + 1} →{" "}
        {(leg.to ?? index + 1) + 1}. Generated motion must retain door/window
        order, signs and architecture throughout.
      </p>
      <label className="my-2 block">
        <input
          type="checkbox"
          checked={temporal}
          onChange={(event) => onTemporalChange(event.target.checked)}
        />{" "}
        I watched the motion and checked intermediate frames for changing
        architecture.
      </label>
    </>
  );
}

function ReviewDecisionControls({
  walk,
  kind,
  slot,
  leg,
  shownHash,
  disabled,
  identity,
  placement,
  temporal,
  inspectedCount,
  photoLoaded,
  notes,
  onNotesChange,
  onReview,
}: {
  walk: ImageLedWalkWire;
  kind: "still" | "video";
  slot: WalkFrame | WalkLeg | undefined;
  leg: WalkLeg | undefined;
  shownHash: string | undefined;
  disabled: boolean;
  identity: boolean;
  placement: boolean;
  temporal: boolean;
  inspectedCount: number;
  photoLoaded: boolean;
  notes: string;
  onNotesChange: (value: string) => void;
  onReview: (approved: boolean) => void;
}) {
  if (!shownHash || slot?.status !== "ready" || walk.status === "archived") {
    return null;
  }
  const canApprove = canApproveButton({
    disabled,
    kind,
    identity,
    placement,
    photoLoaded,
    temporal,
    inspectedCount,
    leg,
  });
  return (
    <>
      <label className="block">
        Review notes
        <textarea
          value={notes}
          onChange={(event) => onNotesChange(event.target.value)}
          className="my-2 block w-full rounded border bg-transparent p-2"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!canApprove}
          onClick={() => onReview(true)}
        >
          Approve{" "}
          {kind === "still" ? "identity and route" : "temporal continuity"}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onReview(false)}
        >
          Reject {kind === "still" ? "painting" : "motion"}
        </button>
      </div>
    </>
  );
}

function ForkAttemptPanel({
  walk,
  kind,
  index,
  frame,
  disabled,
  onFork,
}: {
  walk: ImageLedWalkWire;
  kind: "still" | "video";
  index: number;
  frame: WalkFrame | undefined;
  disabled: boolean;
  onFork: () => void;
}) {
  if (!shouldShowForkAction(kind, walk, frame)) return null;
  return (
    <div className="my-3 rounded border p-3">
      <p>
        Keep the reviewed earlier views and preserve this attempt. A new quote
        is required before generating.
      </p>
      <button
        type="button"
        disabled={isForkDisabled(walk, index, disabled)}
        onClick={onFork}
      >
        New attempt from this position — free
      </button>
    </div>
  );
}

function QuoteRequestControls({
  walk,
  kind,
  index,
  slot,
  disabled,
  onRequestQuote,
}: {
  walk: ImageLedWalkWire;
  kind: "still" | "video";
  index: number;
  slot: WalkFrame | WalkLeg | undefined;
  disabled: boolean;
  onRequestQuote: (mode?: "copy_first") => void;
}) {
  if (slot && slot.status !== "empty") return null;
  const quoteBlockedForVideo = kind === "video" && !areAllStillsReviewed(walk);
  const offerCopyFirst = canOfferCopyFirst(COPY_FIRST, kind, index, walk);
  const slotDisabled = disabled || !slot;
  return (
    <div className="my-3">
      {quoteBlockedForVideo && (
        <p>
          Review every street painting for source identity and route placement
          before generating a walking clip.
        </p>
      )}
      <button
        type="button"
        disabled={slotDisabled || quoteBlockedForVideo}
        onClick={() => onRequestQuote()}
      >
        Quote {kind === "still" ? "this painting" : "this walking clip"} — free
      </button>
      {offerCopyFirst && (
        <button
          type="button"
          disabled={slotDisabled}
          onClick={() => onRequestQuote("copy_first")}
        >
          Quote copied view (depth warp) — free
        </button>
      )}
    </div>
  );
}

function PendingQuoteConfirmation({
  quote,
  kind,
  index,
  disabled,
  onSchedule,
}: {
  quote: ImageLedWalkQuote;
  kind: "still" | "video";
  index: number;
  disabled: boolean;
  onSchedule: () => void;
}) {
  return (
    <div className="my-3 rounded border p-3">
      <p>
        {describeQuote(quote, kind, index)} · up to $
        {quote.reservation.toFixed(2)} · no automatic retries
      </p>
      <button type="button" disabled={disabled} onClick={onSchedule}>
        Generate {quoteGenerateLabel(quote, kind)} — up to $
        {quote.reservation.toFixed(2)}
      </button>
    </div>
  );
}
