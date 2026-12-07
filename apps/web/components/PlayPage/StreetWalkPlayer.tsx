"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  applyLoadedMetadataPosition,
  attachEndpointToSegment,
  canStartEndpointSave,
  deriveStreetWalkView,
  fetchStreetLibrary,
  findSavedChildSegment,
  findSavedParentSegment,
  formatError,
  formatStreetWalkStatus,
  hasTerminalMatch,
  isRecoverableSegment,
  isVideoAtEnd,
  matchesSegment,
  pendingKey,
  postStreetEndpointFrame,
  postStreetStep,
  readStoredPending,
  resolvePosterUrl,
  resolveWalkKeyAction,
  resolveWalkPermissions,
  upsertSegment,
  type EntryCrossing,
  type PendingStreetRequest,
  type StreetDirection,
  type StreetLibrary,
  type StreetSegment,
} from "./street-walk-helpers";

export type { StreetDirection, StreetSegment };

interface Props {
  nodeId: string;
  imageUrl: string;
  title: string;
  disabled?: boolean;
}

// Paid street steps (up to $0.40 each). Off until generated legs keep the
// architecture of their source image; set NEXT_PUBLIC_STREET_WALK=1 to show.
export const STREET_WALK_ENABLED = ["1", "true", "yes"].includes(
  (process.env.NEXT_PUBLIC_STREET_WALK ?? "").toLowerCase()
);

/** Read the completed clip's actual decoded end frame; never a still crop. */
export async function captureStreetEndpoint(video: HTMLVideoElement) {
  const duration = video.duration;
  if (
    !(duration > 0) ||
    !Number.isFinite(duration) ||
    !video.videoWidth ||
    !video.videoHeight
  ) {
    throw new Error("The saved video has not decoded yet.");
  }
  video.pause();
  const target = Math.max(0, duration - Math.min(1 / 30, duration / 2));
  if (Math.abs(video.currentTime - target) > 0.002) {
    await seekVideoToTarget(video, target);
  }
  if (video.readyState < 2) {
    throw new Error("The last video frame has not decoded yet.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("This browser cannot save the decoded video frame.");
  }
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return {
    image_data_url: canvas.toDataURL("image/png"),
    time_seconds: video.currentTime,
    duration_seconds: duration,
  };
}

function seekVideoToTarget(
  video: HTMLVideoElement,
  target: number
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      finish();
      reject(
        new Error(
          "The last video frame could not decode. Try saving the endpoint again."
        )
      );
    }, 10_000);
    const finish = () => {
      clearTimeout(timer);
      video.removeEventListener("seeked", done);
      video.removeEventListener("error", failed);
    };
    const done = () => {
      finish();
      resolve();
    };
    const failed = () => {
      finish();
      reject(new Error("The last video frame could not decode."));
    };
    video.addEventListener("seeked", done, { once: true });
    video.addEventListener("error", failed, { once: true });
    video.currentTime = target;
  });
}

function pickSegmentAfterRefresh(
  segments: StreetSegment[],
  current: string | null
): string | null {
  if (segments.some((segment) => segment.id === current)) return current;
  return segments.at(-1)?.id ?? null;
}

export default function StreetWalkPlayer({
  nodeId,
  imageUrl,
  title,
  disabled = false,
}: Props) {
  const base = `/api/nodes/${encodeURIComponent(nodeId)}/street-walk`;
  const [open, setOpen] = useState(false);
  const [library, setLibrary] = useState<StreetLibrary | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingStreetRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingFrame, setSavingFrame] = useState(false);
  const [receiptBlocked, setReceiptBlocked] = useState(false);
  const [writing, setWriting] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  const [moving, setMoving] = useState<"forward" | "back" | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const alive = useRef(true);
  const readToken = useRef(0);
  const regionRef = useRef<HTMLElement | null>(null);
  const activeWrite = useRef<string | null>(null);
  const pendingRef = useRef<PendingStreetRequest | null>(null);
  const selectedRef = useRef<string | null>(null);
  const frameToken = useRef(0);
  const readController = useRef<AbortController | null>(null);
  const writeController = useRef<AbortController | null>(null);
  const holds = useRef(new Map<string, "forward" | "back">());
  const reverseRaf = useRef(0);
  const frameBusy = useRef(false);
  const entry = useRef<EntryCrossing | null>(null);
  const selectionEpoch = useRef(0);
  const pendingSelectionEpoch = useRef<number | null>(null);

  selectedRef.current = selectedId;
  const { selected, hasUnresolved, ready, displayError, recoverDisabled } =
    deriveStreetWalkView({
      library,
      selectedId,
      error,
      disabled,
      writing,
      pending,
      receiptBlocked,
    });
  const controller = useRef({ library, selected, disabled });
  controller.current = { library, selected, disabled };
  const { mayStep, mayEnterSaved } = resolveWalkPermissions({
    disabled,
    receiptBlocked,
    writing,
    pending,
    hasUnresolved,
    savingFrame,
    library,
    selected,
    ready,
    atEnd,
    moving,
  });

  const stop = useCallback(() => {
    if (entry.current) entry.current.preserveHold = false;
    holds.current.clear();
    cancelAnimationFrame(reverseRaf.current);
    reverseRaf.current = 0;
    videoRef.current?.pause();
    setMoving(null);
  }, []);

  useEffect(() => {
    const lifetime = {
      alive,
      readToken,
      frameToken,
      holds,
      reverseRaf,
      videoRef,
      readController,
      writeController,
    };
    alive.current = true;
    return () => {
      lifetime.alive.current = false;
      ++lifetime.readToken.current;
      ++lifetime.frameToken.current;
      lifetime.holds.current.clear();
      cancelAnimationFrame(lifetime.reverseRaf.current);
      lifetime.videoRef.current?.pause();
      lifetime.readController.current?.abort();
      lifetime.writeController.current?.abort();
    };
  }, [nodeId]);

  useEffect(() => {
    if (disabled) stop();
  }, [disabled, stop]);

  useLayoutEffect(() => {
    if (entry.current?.id === selectedId) {
      cancelAnimationFrame(reverseRaf.current);
      reverseRaf.current = 0;
      videoRef.current?.pause();
      if (!entry.current.preserveHold) {
        holds.current.clear();
        setMoving(null);
      }
    } else {
      entry.current = null;
      stop();
    }
    setAtEnd(false);
    ++frameToken.current;
    setSavingFrame(false);
    frameBusy.current = false;
  }, [selectedId, stop]);

  useEffect(() => {
    if (!open) return;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    regionRef.current?.scrollIntoView?.({
      block: "start",
      behavior: reduced ? "auto" : "smooth",
    });
  }, [open]);

  const clearPending = useCallback(() => {
    pendingRef.current = null;
    setPending(null);
    try {
      window.sessionStorage.removeItem(pendingKey(nodeId));
    } catch {
      /* An acknowledged server receipt remains authoritative. */
    }
  }, [nodeId]);

  const reconcileLibrary = useCallback(
    (body: StreetLibrary) => {
      setLibrary(body);
      const held = pendingRef.current;
      const recovered = held
        ? body.segments.find((segment) => matchesSegment(segment, held.request_id))
        : null;
      if (!receiptBlocked && (!held || recovered)) setError(null);
      if (recovered) {
        const maySelect =
          pendingSelectionEpoch.current === null ||
          pendingSelectionEpoch.current === selectionEpoch.current;
        clearPending();
        pendingSelectionEpoch.current = null;
        if (maySelect) setSelectedId(recovered.id);
      } else {
        setSelectedId((current) =>
          pickSegmentAfterRefresh(body.segments, current)
        );
      }
      // An exact terminal GET receipt resolves an otherwise hanging POST,
      // including when a previous GET already acknowledged its pending row.
      // A late response must not unlock a newer operation's controls.
      if (hasTerminalMatch(body.segments, activeWrite.current)) {
        activeWrite.current = null;
        writeController.current?.abort();
        setWriting(false);
      }
    },
    [clearPending, receiptBlocked]
  );

  const refresh = useCallback(async () => {
    const token = ++readToken.current;
    readController.current?.abort();
    const abort = new AbortController();
    readController.current = abort;
    setLoading(true);
    try {
      const body = await fetchStreetLibrary(base, abort.signal);
      if (!alive.current || token !== readToken.current) return;
      reconcileLibrary(body);
    } catch (failure) {
      const stillActive =
        alive.current && token === readToken.current && !abort.signal.aborted;
      if (stillActive) {
        setError(formatError(failure, "Saved street steps could not load."));
      }
    } finally {
      if (alive.current && token === readToken.current) setLoading(false);
    }
  }, [base, reconcileLibrary]);

  useEffect(() => {
    if (!open) return;
    try {
      const stored = readStoredPending(nodeId);
      if (stored) {
        pendingRef.current = stored;
        setPending(stored);
      }
    } catch {
      setReceiptBlocked(true);
      setError(
        "The previous request receipt could not load. Check saved steps before generating."
      );
    }
    void refresh();
  }, [nodeId, open, refresh]);

  useEffect(() => {
    if (!open || (!pending && !hasUnresolved)) return;
    const timer = setInterval(() => {
      void refresh();
    }, 3000);
    return () => clearInterval(timer);
  }, [open, pending, hasUnresolved, refresh]);

  const applySubmittedSegment = (
    request: PendingStreetRequest,
    segment: StreetSegment
  ) => {
    if (!alive.current || pendingRef.current?.request_id !== request.request_id) {
      return;
    }
    const maySelect = pendingSelectionEpoch.current === selectionEpoch.current;
    clearPending();
    pendingSelectionEpoch.current = null;
    if (maySelect) setSelectedId(segment.id);
    setLibrary((previous) => upsertSegment(previous, segment));
  };

  const submit = async (request: PendingStreetRequest, path: string) => {
    try {
      window.sessionStorage.setItem(pendingKey(nodeId), JSON.stringify(request));
    } catch {
      setError(
        "The request receipt could not be retained. No step was submitted."
      );
      return;
    }
    pendingRef.current = request;
    activeWrite.current = request.request_id;
    pendingSelectionEpoch.current = selectionEpoch.current;
    setPending(request);
    setWriting(true);
    setError(null);
    stop();
    const abort = new AbortController();
    writeController.current = abort;
    try {
      const segment = await postStreetStep(path, request, abort.signal);
      applySubmittedSegment(request, segment);
    } catch (failure) {
      if (
        alive.current &&
        pendingRef.current?.request_id === request.request_id
      ) {
        setError(
          formatError(
            failure,
            "The step acknowledgement is unresolved. Check saved steps."
          )
        );
      }
    } finally {
      if (alive.current) {
        if (activeWrite.current === request.request_id) {
          activeWrite.current = null;
          setWriting(false);
        }
        void refresh();
      }
    }
  };

  const generate = async (direction: StreetDirection) => {
    if (!mayStep || pendingRef.current) return;
    await submit(
      {
        request_id: crypto.randomUUID(),
        direction,
        parent_id: selected?.id ?? null,
      },
      base
    );
  };

  const recover = async () => {
    if (
      disabled ||
      writing ||
      pendingRef.current ||
      !isRecoverableSegment(selected) ||
      !selected
    ) {
      return;
    }
    // These server branches only retrieve an acknowledged provider result or
    // copy the existing bytes. They never create a UUID or submit a model.
    await submit(
      {
        request_id: selected.request_id ?? selected.id,
        direction: selected.direction,
        parent_id: selected.parent_id,
      },
      base
    );
  };

  const isEndpointSaveCurrent = (token: number, segmentId: string) =>
    alive.current &&
    token === frameToken.current &&
    selectedRef.current === segmentId;

  const saveEndpoint = async (
    segment: StreetSegment,
    video: HTMLVideoElement
  ) => {
    stop();
    setAtEnd(true);
    if (!canStartEndpointSave(segment, frameBusy.current)) return;
    const token = ++frameToken.current;
    frameBusy.current = true;
    setSavingFrame(true);
    setError(null);
    try {
      const capture = await captureStreetEndpoint(video);
      if (!isEndpointSaveCurrent(token, segment.id)) return;
      const saved = await postStreetEndpointFrame(base, segment.id, {
        ...capture,
        video_sha256: segment.video_sha256!,
      });
      if (!isEndpointSaveCurrent(token, segment.id)) return;
      setLibrary((previous) =>
        attachEndpointToSegment(
          previous,
          segment.id,
          saved.end_frame_url,
          saved.sha256
        )
      );
    } catch (failure) {
      if (alive.current && token === frameToken.current) {
        setError(formatError(failure, "The endpoint was not saved."));
      }
    } finally {
      if (alive.current && token === frameToken.current) {
        frameBusy.current = false;
        setSavingFrame(false);
      }
    }
  };

  const savedChild = useCallback((direction: StreetDirection) => {
    const state = controller.current;
    return findSavedChildSegment(state.library, state.selected, direction);
  }, []);

  const enterSaved = useCallback(
    (
      target: StreetSegment,
      position: "start" | "end",
      preserveHold: boolean
    ) => {
      const state = controller.current;
      if (
        state.disabled ||
        target.status !== "ready" ||
        !target.video_url ||
        target.id === state.selected?.id
      ) {
        return false;
      }
      if (!preserveHold) {
        stop();
      } else {
        videoRef.current?.pause();
        cancelAnimationFrame(reverseRaf.current);
        reverseRaf.current = 0;
      }
      ++selectionEpoch.current;
      entry.current = { id: target.id, position, preserveHold };
      setSelectedId(target.id);
      return true;
    },
    [stop]
  );

  const startReversePlayback = useCallback(
    (video: HTMLVideoElement) => {
      video.pause();
      setMoving("back");
      let previous: number | null = null;
      const reverse = (now: number) => {
        if (
          !alive.current ||
          !holds.current.size ||
          ![...holds.current.values()].includes("back")
        ) {
          return;
        }
        const elapsed =
          previous === null
            ? 0
            : Math.min(0.05, Math.max(0, (now - previous) / 1000));
        previous = now;
        video.currentTime = Math.max(0, video.currentTime - elapsed);
        setAtEnd(false);
        if (video.currentTime > 0) {
          reverseRaf.current = requestAnimationFrame(reverse);
          return;
        }
        const state = controller.current;
        const parent = findSavedParentSegment(state.library, state.selected);
        if (!parent || !enterSaved(parent, "end", true)) stop();
      };
      reverseRaf.current = requestAnimationFrame(reverse);
    },
    [enterSaved, stop]
  );

  const startForwardPlayback = useCallback(
    (video: HTMLVideoElement) => {
      if (isVideoAtEnd(video)) {
        const child = savedChild("forward");
        if (!child || !enterSaved(child, "start", true)) stop();
        return;
      }
      setMoving("forward");
      void video.play().catch(() => {
        if (alive.current && videoRef.current === video) {
          holds.current.clear();
          setMoving(null);
          setError("Press Forward again to play the saved step.");
        }
      });
    },
    [enterSaved, savedChild, stop]
  );

  const updateMotion = useCallback(() => {
    const video = videoRef.current;
    cancelAnimationFrame(reverseRaf.current);
    reverseRaf.current = 0;
    if (!video || !holds.current.size || disabled) {
      video?.pause();
      setMoving(null);
      return;
    }
    if ([...holds.current.values()].includes("back")) {
      startReversePlayback(video);
    } else {
      startForwardPlayback(video);
    }
  }, [disabled, startForwardPlayback, startReversePlayback]);

  const hold = useCallback(
    (source: string, direction: "forward" | "back") => {
      if (!ready || savingFrame || disabled) return;
      holds.current.set(source, direction);
      updateMotion();
    },
    [ready, savingFrame, disabled, updateMotion]
  );

  const release = useCallback(
    (source: string) => {
      holds.current.delete(source);
      updateMotion();
    },
    [updateMotion]
  );

  const completed = (segment: StreetSegment, video: HTMLVideoElement) => {
    if (selectedRef.current !== segment.id) return;
    const child = savedChild("forward");
    const holdingForward =
      holds.current.size > 0 && ![...holds.current.values()].includes("back");
    if (holdingForward && child && enterSaved(child, "start", true)) return;
    void saveEndpoint(segment, video);
  };

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      const action = resolveWalkKeyAction(event);
      if (action.preventDefault) event.preventDefault();
      if (action.kind === "pause") stop();
      else if (action.kind === "release") release(`key:${action.key}`);
      else if (action.kind === "hold") {
        hold(`key:${action.key}`, action.direction);
      }
    };
    const hidden = () => {
      if (document.hidden) stop();
    };
    window.addEventListener("keydown", handleKey);
    window.addEventListener("keyup", handleKey);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("keyup", handleKey);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", hidden);
      stop();
    };
  }, [open, hold, release, stop]);

  const handleLoadedMetadata = (
    video: HTMLVideoElement,
    segment: StreetSegment
  ) => {
    const crossing =
      entry.current?.id === segment.id ? entry.current : null;
    entry.current = null;
    const result = applyLoadedMetadataPosition(video, segment, crossing);
    if (result.atEnd !== null) setAtEnd(result.atEnd);
    if (result.resumeMotion && holds.current.size) updateMotion();
  };

  const handleDirectionClick = (direction: StreetDirection) => {
    const child = savedChild(direction);
    if (child && mayEnterSaved) enterSaved(child, "start", false);
    else if (!child) void generate(direction);
  };

  if (!open) {
    return (
      <section
        ref={regionRef}
        aria-label="Street walking"
        className="rounded-xl border border-[var(--color-edge)] p-4"
      >
        <button
          type="button"
          disabled={disabled}
          className="rounded-lg bg-emerald-800 px-4 py-2 font-semibold text-white disabled:opacity-50"
          onClick={() => setOpen(true)}
        >
          Walk in this street
        </button>
        <p className="mt-2 text-sm opacity-70">
          Start inside {title}. Move through saved steps and choose where to go
          next.
        </p>
      </section>
    );
  }

  const posterUrl = resolvePosterUrl(library, selected, imageUrl);
  const statusText = formatStreetWalkStatus({
    pending,
    selected,
    savingFrame,
    moving,
    atEnd,
    ready,
  });

  return (
    <section
      ref={regionRef}
      aria-label="Street walking"
      className="rounded-xl border border-[var(--color-edge)] bg-[var(--color-canvas)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg">Walk in this street</h2>
        <button
          type="button"
          onClick={() => {
            stop();
            setOpen(false);
          }}
        >
          Close walking
        </button>
      </div>
      <p className="my-2 text-sm opacity-70">
        Hold W / ↑ or Forward to walk. Hold S / ↓ to move back through this
        step. Space pauses. New steps are generated from where the last one
        ended.
      </p>
      <StreetWalkViewport
        ready={ready}
        selected={selected}
        posterUrl={posterUrl}
        title={title}
        videoRef={videoRef}
        onLoadedMetadata={handleLoadedMetadata}
        onTimeUpdate={(video) => {
          if (video.currentTime < video.duration - 0.06) setAtEnd(false);
        }}
        onEnded={completed}
      />
      <div role="status" aria-live="polite" className="my-2 text-sm">
        {statusText}
      </div>
      {displayError && (
        <p role="alert" className="my-2 text-sm text-red-700">
          {displayError}
        </p>
      )}
      <StreetWalkPlaybackBar
        ready={ready}
        selected={selected}
        atEnd={atEnd}
        savingFrame={savingFrame}
        disabled={disabled}
        loading={loading}
        recoverDisabled={recoverDisabled}
        onHold={hold}
        onRelease={release}
        onPause={stop}
        onReplay={() => {
          stop();
          if (videoRef.current) videoRef.current.currentTime = 0;
          setAtEnd(false);
        }}
        onSaveEndpoint={() => {
          if (selected && videoRef.current) {
            void saveEndpoint(selected, videoRef.current);
          }
        }}
        onRefresh={() => void refresh()}
        onRecover={() => void recover()}
      />
      <StreetWalkDirectionBar
        selected={selected}
        mayStep={mayStep}
        mayEnterSaved={mayEnterSaved}
        savedChild={savedChild}
        onSelectDirection={handleDirectionClick}
      />
      <p className="mt-2 text-xs opacity-60">
        Each new direction makes a 5-second AI walking step. Playing, pausing
        and moving back use the saved video for free.
      </p>
      <SavedStreetStepsBar
        segments={library?.segments ?? []}
        selectedId={selectedId}
        onSelect={(segmentId) => {
          ++selectionEpoch.current;
          entry.current = null;
          stop();
          setSelectedId(segmentId);
        }}
      />
    </section>
  );
}

function StreetWalkViewport({
  ready,
  selected,
  posterUrl,
  title,
  videoRef,
  onLoadedMetadata,
  onTimeUpdate,
  onEnded,
}: {
  ready: boolean;
  selected: StreetSegment | null;
  posterUrl: string;
  title: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  onLoadedMetadata: (video: HTMLVideoElement, segment: StreetSegment) => void;
  onTimeUpdate: (video: HTMLVideoElement) => void;
  onEnded: (segment: StreetSegment, video: HTMLVideoElement) => void;
}) {
  return (
    <div className="overflow-hidden rounded-lg bg-black">
      {ready && selected ? (
        <video
          key={selected.id}
          ref={videoRef}
          data-testid="street-walk-video"
          data-segment-id={selected.id}
          src={selected.video_url!}
          poster={posterUrl}
          muted
          playsInline
          preload="auto"
          className="block max-h-[70dvh] w-full object-contain"
          onLoadedMetadata={(event) =>
            onLoadedMetadata(event.currentTarget, selected)
          }
          onTimeUpdate={(event) => onTimeUpdate(event.currentTarget)}
          onEnded={(event) => onEnded(selected, event.currentTarget)}
        />
      ) : (
        // These private source pixels must retain their exact dimensions and URL.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={posterUrl}
          alt={`Starting street view: ${title}`}
          className="block max-h-[70dvh] w-full object-contain"
        />
      )}
    </div>
  );
}

function HoldDirectionButtons({
  disabled,
  onHold,
  onRelease,
}: {
  disabled: boolean;
  onHold: (source: string, direction: "forward" | "back") => void;
  onRelease: (source: string) => void;
}) {
  return (
    <>
      {(["forward", "back"] as const).map((direction) => (
        <button
          key={direction}
          type="button"
          disabled={disabled}
          className="touch-none rounded-lg border border-[var(--color-edge)] px-4 py-2 disabled:opacity-50"
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture?.(event.pointerId);
            onHold(`pointer:${direction}:${event.pointerId}`, direction);
          }}
          onPointerUp={(event) =>
            onRelease(`pointer:${direction}:${event.pointerId}`)
          }
          onPointerCancel={(event) =>
            onRelease(`pointer:${direction}:${event.pointerId}`)
          }
          onLostPointerCapture={(event) =>
            onRelease(`pointer:${direction}:${event.pointerId}`)
          }
        >
          {direction === "forward" ? "Forward (hold)" : "Back (hold)"}
        </button>
      ))}
    </>
  );
}

function StreetWalkPlaybackBar({
  ready,
  selected,
  atEnd,
  savingFrame,
  disabled,
  loading,
  recoverDisabled,
  onHold,
  onRelease,
  onPause,
  onReplay,
  onSaveEndpoint,
  onRefresh,
  onRecover,
}: {
  ready: boolean;
  selected: StreetSegment | null;
  atEnd: boolean;
  savingFrame: boolean;
  disabled: boolean;
  loading: boolean;
  recoverDisabled: boolean;
  onHold: (source: string, direction: "forward" | "back") => void;
  onRelease: (source: string) => void;
  onPause: () => void;
  onReplay: () => void;
  onSaveEndpoint: () => void;
  onRefresh: () => void;
  onRecover: () => void;
}) {
  const showSaveEndpoint =
    ready && Boolean(selected) && atEnd && !selected?.end_frame_url;
  const actionDisabled = savingFrame || disabled;
  return (
    <div className="flex flex-wrap gap-2">
      <HoldDirectionButtons
        disabled={!ready || actionDisabled}
        onHold={onHold}
        onRelease={onRelease}
      />
      <button type="button" onClick={onPause}>
        Pause
      </button>
      {ready && (
        <button type="button" disabled={savingFrame} onClick={onReplay}>
          Replay this step
        </button>
      )}
      {showSaveEndpoint && (
        <button
          type="button"
          disabled={actionDisabled}
          onClick={onSaveEndpoint}
        >
          Save endpoint
        </button>
      )}
      <button type="button" disabled={loading} onClick={onRefresh}>
        Check saved steps
      </button>
      {isRecoverableSegment(selected) && (
        <button type="button" disabled={recoverDisabled} onClick={onRecover}>
          Recover saved step — $0
        </button>
      )}
    </div>
  );
}

function StreetWalkDirectionBar({
  selected,
  mayStep,
  mayEnterSaved,
  savedChild,
  onSelectDirection,
}: {
  selected: StreetSegment | null;
  mayStep: boolean;
  mayEnterSaved: boolean;
  savedChild: (direction: StreetDirection) => StreetSegment | null;
  onSelectDirection: (direction: StreetDirection) => void;
}) {
  const forwardChild = savedChild("forward");
  const forwardLabel = forwardChild
    ? "Walk saved forward step — free"
    : `${selected ? "Continue walking" : "Generate forward step"} — up to $0.40`;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <button
        type="button"
        disabled={forwardChild ? !mayEnterSaved : !mayStep}
        className="rounded-lg bg-emerald-800 px-4 py-2 font-semibold text-white disabled:opacity-50"
        onClick={() => onSelectDirection("forward")}
      >
        {forwardLabel}
      </button>
      {selected &&
        (["left", "right"] as const).map((direction) => {
          const child = savedChild(direction);
          return (
            <button
              key={direction}
              type="button"
              disabled={child ? !mayEnterSaved : !mayStep}
              className="rounded-lg border border-[var(--color-edge)] px-3 py-2 disabled:opacity-50"
              onClick={() => onSelectDirection(direction)}
            >
              {child
                ? `Take saved ${direction} turn — free`
                : `Turn ${direction} — up to $0.40`}
            </button>
          );
        })}
    </div>
  );
}

function SavedStreetStepsBar({
  segments,
  selectedId,
  onSelect,
}: {
  segments: StreetSegment[];
  selectedId: string | null;
  onSelect: (segmentId: string) => void;
}) {
  if (!segments.length) return null;
  return (
    <div
      role="group"
      aria-label="Saved street steps"
      className="mt-3 flex flex-wrap gap-2"
    >
      {segments.map((segment, index) => (
        <button
          key={segment.id}
          type="button"
          aria-pressed={segment.id === selectedId}
          className="rounded border border-[var(--color-edge)] px-2 py-1 text-sm"
          onClick={() => onSelect(segment.id)}
        >
          Step {index + 1} · {segment.direction}
        </button>
      ))}
    </div>
  );
}
