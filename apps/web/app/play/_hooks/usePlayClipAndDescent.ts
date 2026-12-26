import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { ClipPlaybackState, VideoTier } from "@openflipbook/config";
import { useAnimationClip } from "@/hooks/useAnimationClip";
import { isDescentClipUrl, saveDescentClip, shouldAutoDescend } from "@/lib/descent-clip";
import { failedCheckChip, isFailedCheckPage, type Page } from "@/lib/session-pages";
import { SPATIAL_TRANSITIONS_ENABLED } from "@/lib/spatial-mode";

interface HistoryState {
  items: Page[];
  trail: string[];
  trailIdx: number;
}

interface ObjectClipFocus {
  x_pct: number;
  y_pct: number;
  subject: string;
  action: string;
}

export interface UsePlayClipAndDescentOptions {
  sessionId: string;
  page: Page | null;
  pageRef: MutableRefObject<Page | null>;
  historyItems: Page[];
  videoTier: VideoTier;
  clipPrompt: string;
  setClipState: Dispatch<SetStateAction<ClipPlaybackState>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setEditVerdictChip: Dispatch<SetStateAction<{ text: string; revertTo: string | null } | null>>;
  setPage: Dispatch<SetStateAction<Page | null>>;
  setHistory: Dispatch<SetStateAction<HistoryState>>;
  startObjectClipRef: MutableRefObject<
    ((focus: ObjectClipFocus, image: string, title: string) => void) | null
  >;
}

function cachedUrlOf(prev: ClipPlaybackState): string | null {
  return prev.status === "playing" ? prev.url : prev.cachedUrl;
}

function replaceMatchingClipUrl(
  prev: ClipPlaybackState,
  sourceUrl: string,
  kept: string,
): ClipPlaybackState {
  if (prev.status === "playing" && prev.url === sourceUrl) {
    return { status: "playing", url: kept };
  }
  if (prev.status !== "playing" && prev.cachedUrl === sourceUrl) {
    return { ...prev, cachedUrl: kept };
  }
  return prev;
}

function parentPageOf(page: Page | null, items: Page[]): Page | undefined {
  return page?.parentId ? items.find((p) => p.nodeId === page.parentId) : undefined;
}

export function usePlayClipAndDescent(opts: UsePlayClipAndDescentOptions) {
  const {
    sessionId,
    page,
    pageRef,
    historyItems,
    videoTier,
    clipPrompt,
    setClipState,
    setError,
    setEditVerdictChip,
    setPage,
    setHistory,
    startObjectClipRef,
  } = opts;

  const descentParent = parentPageOf(page, historyItems);
  // A picture that failed its check is not the source of a clip.
  const blockedChip = failedCheckChip(page) ?? failedCheckChip(descentParent);

  const { request: requestClip, cancel: cancelClip } = useAnimationClip(
    `${sessionId}:${page?.nodeId ?? ""}:${page?.imageDataUrl ?? ""}`,
    {
      onStart: () =>
        setClipState((prev) => ({ status: "loading", cachedUrl: cachedUrlOf(prev) })),
      onReady: (url) => setClipState({ status: "playing", url }),
      onError: (message) => {
        setClipState((prev) => ({ status: "error", cachedUrl: cachedUrlOf(prev), message }));
        setError(message);
      },
    },
  );

  const disconnectStream = useCallback(() => {
    cancelClip();
    setClipState((prev) => ({ status: "off", cachedUrl: cachedUrlOf(prev) }));
  }, [cancelClip, setClipState]);

  const replayVideo = useCallback(() => {
    setClipState((prev) =>
      prev.status !== "playing" && prev.cachedUrl
        ? { status: "playing", url: prev.cachedUrl }
        : prev,
    );
  }, [setClipState]);

  useEffect(() => {
    startObjectClipRef.current = (focus, image, title) => {
      const chip = failedCheckChip(page);
      if (chip) return setEditVerdictChip(chip);
      void requestClip({ image_data_url: image, prompt: title, video_tier: videoTier, focus });
    };
  }, [requestClip, videoTier, startObjectClipRef, page, setEditVerdictChip]);

  const descentParentImage = descentParent?.imageDataUrl ?? undefined;

  const persistDescentClip = useCallback(
    (nodeId: string, sourceUrl: string) => {
      void saveDescentClip(nodeId, sourceUrl, fetch, (kept) => {
        setPage((prev) =>
          prev?.nodeId === nodeId && prev.descentVideoUrl === sourceUrl
            ? { ...prev, descentVideoUrl: kept }
            : prev,
        );
        setHistory((prev) => ({
          ...prev,
          items: prev.items.map((p) =>
            p.nodeId === nodeId && p.descentVideoUrl === sourceUrl
              ? { ...p, descentVideoUrl: kept }
              : p,
          ),
        }));
        if (pageRef.current?.nodeId === nodeId) {
          setClipState((prev) => replaceMatchingClipUrl(prev, sourceUrl, kept));
        }
      });
    },
    [pageRef, setClipState, setHistory, setPage],
  );

  const rememberDescentClip = useCallback(
    (nodeId: string, url: string) => {
      setPage((prev) => (prev && prev.nodeId === nodeId ? { ...prev, descentVideoUrl: url } : prev));
      setHistory((prev) => ({
        ...prev,
        items: prev.items.map((p) => (p.nodeId === nodeId ? { ...p, descentVideoUrl: url } : p)),
      }));
      persistDescentClip(nodeId, url);
    },
    [persistDescentClip, setHistory, setPage],
  );

  const descendClip = useCallback(() => {
    if (page?.descentVideoUrl) {
      if (page.nodeId && isDescentClipUrl(page.descentVideoUrl)) {
        persistDescentClip(page.nodeId, page.descentVideoUrl);
      }
      setClipState({ status: "playing", url: page.descentVideoUrl });
      return;
    }
    if (!page?.imageDataUrl || !descentParentImage) return;
    if (blockedChip) return setEditVerdictChip(blockedChip);
    const forNode = page.nodeId;
    void requestClip({
      image_data_url: descentParentImage,
      end_image_data_url: page.imageDataUrl,
      prompt: page.title,
      video_tier: videoTier,
      session_id: sessionId,
    }).then((url) => {
      if (url && forNode) rememberDescentClip(forNode, url);
    });
  }, [
    page,
    descentParentImage,
    requestClip,
    videoTier,
    rememberDescentClip,
    persistDescentClip,
    sessionId,
    setClipState,
    blockedChip,
    setEditVerdictChip,
  ]);

  const descentAutoFiredRef = useRef<Set<string>>(new Set());
  const descentAutoEnabled =
    !SPATIAL_TRANSITIONS_ENABLED && process.env.NEXT_PUBLIC_DESCENT_AUTO === "1";

  useEffect(() => {
    const nodeId = page?.nodeId ?? null;
    if (
      !nodeId ||
      !page?.imageDataUrl ||
      !descentParentImage ||
      isFailedCheckPage(page) ||
      !shouldAutoDescend({
        enabled: descentAutoEnabled,
        nodeId,
        parentImage: descentParentImage,
        currentImage: page.imageDataUrl,
        storedUrl: page.descentVideoUrl,
        alreadyFired: descentAutoFiredRef.current.has(nodeId),
      })
    ) {
      return;
    }
    descentAutoFiredRef.current.add(nodeId);
    void fetch("/api/animate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image_data_url: descentParentImage,
        end_image_data_url: page.imageDataUrl,
        prompt: page.title,
        video_tier: videoTier,
        session_id: sessionId,
      }),
    })
      .then(async (res) => {
        const data = (await res.json()) as { video_url?: string };
        if (res.ok && data.video_url) rememberDescentClip(nodeId, data.video_url);
      })
      .catch(() => {});
  }, [descentAutoEnabled, page, descentParentImage, videoTier, rememberDescentClip, sessionId]);

  const connectStream = useCallback(async () => {
    if (!page?.imageDataUrl) return;
    const chip = failedCheckChip(page);
    if (chip) return setEditVerdictChip(chip);
    await requestClip({
      image_data_url: page.imageDataUrl,
      prompt: clipPrompt.trim() || page.title,
      video_tier: videoTier,
      session_id: sessionId,
    });
  }, [page, videoTier, requestClip, sessionId, clipPrompt, setEditVerdictChip]);

  return {
    descentParentImage,
    disconnectStream,
    replayVideo,
    descendClip,
    connectStream,
  };
}
