"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type {
  ClipPlaybackState,
  Lesson,
  WorldEntityGeo,
} from "@openflipbook/config";
import {
  normalizeClickOnImage,
  objectContainRect,
  type NormalizedClick,
} from "@/lib/image-click";
import { entityAtPoint, type EntityHit } from "@/lib/entity-hit";
import { exploreUrl, playNodeUrl } from "@/lib/play-url";
import { createStudioEnabled } from "@/lib/create-studio-enabled";
import { cityExplorerEnabled } from "@/lib/starters";
import { coachPreDefault } from "@/lib/coach";
import WorldMap from "@/components/world-map";
import DebugHud from "@/components/debug-hud";
import SessionMinimap from "@/components/session-minimap";
import WaterfallHUD from "@/components/waterfall-hud";
import NeighbourTray from "@/components/PlayPage/NeighbourTray";
import TimeScrubber from "@/components/time-scrubber";
import { getStrings, resolveOutputLocale } from "@/lib/i18n";
import { useImageTier, useVideoTier } from "@/hooks/usePersistedTier";
import { useLoopKnobs, wireFields } from "@/hooks/useSpeedPreset";
import { useSharedSession } from "@/hooks/useSharedSession";
import { useExpandBloom } from "@/hooks/useExpandBloom";
import { usePersistedLocale } from "@/hooks/usePersistedLocale";
import { usePersistedState } from "@/hooks/usePersistedState";
import { usePersistedTheme } from "@/hooks/usePersistedTheme";
import { useStyleAnchor } from "@/hooks/useStyleAnchor";
import { useWorldMode } from "@/hooks/useWorldMode";
import { useStyleGalleryDismissed } from "@/hooks/useStyleGalleryDismissed";
import { useTraceEmitter } from "@/hooks/useTraceEmitter";
import { QueryToolbar } from "@/components/PlayPage/QueryToolbar";
import { ExamplePages } from "@/components/ExamplePages";
import { StyleGallery } from "@/components/PlayPage/StyleGallery";
import { FirstRunCoach } from "@/components/PlayPage/FirstRunCoach";
import { BookPage, EmptyPicture } from "@/components/PlayPage/BookPage";
import {
  useWander,
  WANDER_MAX_PAGES,
  type WanderStopReason,
} from "@/hooks/useWander";
import { WaitingTime } from "@/components/PlayPage/WaitingTime";
import { Quickbar } from "@/components/PlayPage/Quickbar";
import { HelpOverlay } from "@/components/PlayPage/HelpOverlay";
import { CodexPanel } from "@/components/PlayPage/CodexPanel";
import { type ClickDetailResult } from "@/components/PlayPage/ClickDetailPopover";
import Breadcrumb from "@/components/PlayPage/Breadcrumb";
import SpatialPath from "@/components/PlayPage/SpatialPath";
import { buildBreadcrumb } from "@/lib/breadcrumb";
import StreetWalkPlayer, { STREET_WALK_ENABLED } from "@/components/PlayPage/StreetWalkPlayer";
import { WalkablePlace, type BuiltPlace } from "@/components/PlayPage/WalkablePlace";
import { ContextMenu, type ContextMenuItem } from "@/components/PlayPage/ContextMenu";
import { rasterToPngBlob } from "@/lib/image-export";
import { regionToDisplayRect, type EditRegionBox } from "@/lib/edit-mask";
import { useContainRect } from "@/hooks/useContainRect";
import { DragDropOverlay } from "@/components/PlayPage/DragDropOverlay";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { useWorldState } from "@/hooks/useWorldState";
import { useWorldMap } from "@/hooks/useWorldMap";
import { type GeoTapOverride } from "@/lib/geo-tap";
// The in-session page graph node — lives in lib/session-pages.ts so the
// ?continue= hydration mapper (nodeToPage) is a testable pure function.
import { wordAt, wordPage } from "@/lib/lesson-words";
import { branchIds, isFailedCheckPage, withOutdated, withoutPages, type Page } from "@/lib/session-pages";
import { useImageMorph } from "@/hooks/useImageMorph";
import { Aperture, X, RotateCcw, BookOpen, Library, Upload, Pencil } from "lucide-react";
import { useSpatialNavigation, decodeSpatialImage } from "@/hooks/useSpatialNavigation";
import { turnPage } from "@/lib/turn-page";
import { spatialPage, SPATIAL_TRANSITIONS_ENABLED } from "@/lib/spatial-mode";
import PlaceInspector from "@/components/PlayPage/PlaceInspector";
import CreatorNotebook from "@/components/creator-notebook";
import { loadCreatorSession, loadOutdatedIds } from "@/lib/creator-resume";
import { usePrefetchCache } from "@/hooks/usePrefetchCache";
import { FigureBadges } from "@/components/PlayPage/FigureBadges";
import { PictureLayers } from "@/components/PlayPage/PictureLayers";
import { EditVerdicts } from "@/components/PlayPage/EditVerdicts";
import { WorldLayers } from "@/components/PlayPage/WorldLayers";
import { FigureFooter } from "@/components/PlayPage/FigureFooter";
import { PointerMarks, type ClickDetailRequest, type HintRequest } from "@/components/PlayPage/PointerMarks";
import { ClipTools } from "@/components/PlayPage/ClipTools";
import { WorldTools } from "@/components/PlayPage/WorldTools";

import {
  ENTER_COACH_ENABLED,
  initialSessionId,
  ON_RAMP_COACH_ENABLED,
  persistNeighbour,
  type ClientGenerateBody,
  type Phase,
} from "@/app/play/_lib/play-helpers";
import { buildPlayContextMenuItems } from "@/app/play/_lib/play-context-menu";
import { usePlayClipAndDescent } from "@/app/play/_hooks/usePlayClipAndDescent";
import { useMovingPages } from "@/app/play/_hooks/useMovingPages";
import { usePaintAhead } from "@/app/play/_hooks/usePaintAhead";
import { usePlans } from "@/app/play/_hooks/usePlans";
import { usePlayGenerate, withItem, type PendingSheet } from "@/app/play/_hooks/usePlayGenerate";
import { buildLessonTapBody } from "@/app/play/_lib/play-tap-body";
import { openExample, startQuestion } from "@/app/play/_lib/start-question";
import { usePlayImageInteractions } from "@/app/play/_hooks/usePlayImageInteractions";
import { usePlayPrecompute } from "@/app/play/_hooks/usePlayPrecompute";
import { typedQuery, usePlayUploadsAndEdits } from "@/app/play/_hooks/usePlayUploadsAndEdits";
import { usePlayWorldActions } from "@/app/play/_hooks/usePlayWorldActions";

const isSettings = (v: unknown): v is "open" | "closed" => v === "open" || v === "closed";
const isSwitch = (v: unknown): v is "on" | "off" => v === "on" || v === "off";

export default function PlayPage() {
  const [input, setInput] = useState(() => (typeof window === "undefined" ? "" : startQuestion(window.location.search).question));
  // Coach visibility (the on-ramp): a `?coach=0|1` URL param or the build flag
  // win when set; otherwise the PRE hint shows ONCE for a genuine first-timer
  // (no prior `lastSession`, not dismissed) and stays out of a returning user's
  // way — see lib/coach.coachPreDefault. Additive: existing overrides unchanged.
  const [coachEnabled] = useState(() => {
    if (typeof window === "undefined") return ON_RAMP_COACH_ENABLED;
    // `hadPriorUse` = actual prior navigation (a past session); `dismissed` =
    // an explicit × earlier. They're independent signals — a newcomer who
    // dismisses before ever generating sets coachSeen but no lastSession.
    let hadPriorUse = false;
    let dismissed = false;
    try {
      hadPriorUse = !!window.localStorage.getItem("openflipbook.lastSession");
      dismissed = window.localStorage.getItem("openflipbook.coachSeen") === "1";
    } catch {
      /* privacy mode — treat as a first-timer, the hint is harmless */
    }
    return coachPreDefault({
      urlParam: new URLSearchParams(window.location.search).get("coach"),
      envValue: process.env.NEXT_PUBLIC_ON_RAMP_COACH ?? null,
      hadPriorUse,
      dismissed,
    });
  });
  // The × on the coach retires it for good (persisted) and hides it now.
  const [coachDismissed, setCoachDismissed] = useState(false);
  const dismissCoach = useCallback(() => {
    setCoachDismissed(true);
    try {
      window.localStorage.setItem("openflipbook.coachSeen", "1");
    } catch {
      /* no-op */
    }
  }, []);
  // `coachEnabled` resolves to a CLIENT-only value (the first-timer heuristic
  // reads localStorage), so the coach must not render during SSR or it triggers
  // a hydration mismatch. Gate it on mount: server + first client render agree
  // (no coach), then the effect reveals it. It was never in the SSR HTML anyway.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [failedCandidate, setFailedCandidate] = useState<string | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [pending, setPending] = useState<PendingSheet | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page;
  const { motion: spatialMotion, pending: spatialPending, error: spatialError, navigate: spatialNavigate, cancel: spatialCancel, retry: spatialRetry } = useSpatialNavigation();
  const spatialPendingRef = useRef(false);
  spatialPendingRef.current = spatialPending;
  const currentNodeRef = useRef(page?.nodeId);
  useEffect(() => { currentNodeRef.current = page?.nodeId; }, [page?.nodeId]);
  const { morphFx, setMorphFx } = useImageMorph(page?.imageDataUrl);
  const [sessionId] = useState(initialSessionId);
  // Surface the live session id to the landing's "open last atlas" link.
  // Wrapped in a try because localStorage can throw under privacy modes.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem("openflipbook.lastSession", sessionId);
    } catch {
      /* no-op */
    }
  }, [sessionId]);
  // `items` is the append-only graph of all known pages this session.
  // `trail` is the visited-order stack for back/forward; `trailIdx` is the
  // current pointer. Clicking on any page creates a NEW child without
  // truncating sibling branches in `items` — only the trail's forward arm
  // gets dropped (browser-style redo behavior on the visited path only).
  const [history, setHistory] = useState<{
    items: Page[];
    trail: string[];
    trailIdx: number;
  }>({
    items: [],
    trail: [],
    trailIdx: -1,
  });
  const [viewMode, setViewMode] = useState<"page" | "map">("page");
  // Expand-outward bloom: the neighbours streaming into the tray (null = no
  // bloom). Independent of the main `phase` so the focal page stays put.
  // Expand-outward bloom (own SSE loop, abort-on-close) — see useExpandBloom.
  const {
    bloom,
    start: startBloom,
    close: closeBloom,
  } = useExpandBloom(persistNeighbour);
  // An empty bloom (VLM proposed nothing usable) shows its brief "no neighbours
  // found" message, then auto-dismisses — so the coach + Around return instead
  // of a dead tray lingering at the bottom.
  useEffect(() => {
    if (bloom?.done && bloom.items.length === 0) {
      const t = setTimeout(closeBloom, 2600);
      return () => clearTimeout(t);
    }
  }, [bloom?.done, bloom?.items.length, closeBloom]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [clickRipple, setClickRipple] = useState<{
    xPx: number;
    yPx: number;
    key: number;
  } | null>(null);
  // A confidently-empty tap (resolver groundable=false): show a "nothing here"
  // nudge at the point instead of burning a generation on a confabulated page.
  const [blankTap, setBlankTap] = useState<{
    xPx: number;
    yPx: number;
    key: number;
  } | null>(null);
  useEffect(() => {
    if (!blankTap) return;
    const t = setTimeout(() => setBlankTap(null), 1700); // just past the fade
    return () => clearTimeout(t);
  }, [blankTap]);
  // Wander (auto-explore): the world explores itself, hands-free. See useWander.
  const [wandering, setWandering] = useState(false);
  // Why the last wander run stopped — a small transient pill by the ▶ button,
  // so an auto-stop (page cap, failure, dead end) never reads as a silent bug.
  const [wanderNote, setWanderNote] = useState<string | null>(null);
  useEffect(() => {
    if (!wanderNote) return;
    const t = setTimeout(() => setWanderNote(null), 6000);
    return () => clearTimeout(t);
  }, [wanderNote]);
  // Share: copying a permalink used to be a silent right-click-menu action, so
  // sharing (each /n/ link is a whole explorable world) never happened. A
  // top-level Share button + this transient confirmation surface it. `copyPermalink`
  // is the one copy path (button + context-menu both call it) and only claims
  // success after the write resolves — an insecure context (no `navigator.clipboard`)
  // or a denied/rejected write shows the failure note instead of lying "copied".
  const [shareNote, setShareNote] = useState<string | null>(null);
  useEffect(() => {
    if (!shareNote) return;
    const t = setTimeout(() => setShareNote(null), 2500);
    return () => clearTimeout(t);
  }, [shareNote]);
  const SHARE_COPIED_NOTE = "Link copied — anyone can open it to explore this world";
  const SHARE_COPY_FAILED_NOTE = "Couldn't copy — long-press the link to copy it";
  const copyPermalink = async (nodeId: string) => {
    const link = `${window.location.origin}/n/${nodeId}`;
    try {
      if (!navigator.clipboard) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(link);
      setShareNote(SHARE_COPIED_NOTE);
    } catch {
      setShareNote(SHARE_COPY_FAILED_NOTE);
    }
  };
  // Copy the raw render to the clipboard. Same honest-note contract as
  // copyPermalink: only claims success after the write resolves. Fetches the
  // node's bytes same-origin (via /api/image) so the canvas→PNG re-encode the
  // Clipboard API needs isn't blocked by a tainted cross-origin canvas.
  const IMAGE_COPIED_NOTE = "Image copied to clipboard";
  const IMAGE_COPY_FAILED_NOTE = "Couldn't copy the image — use Download instead";
  const copyImage = async (nodeId: string) => {
    try {
      if (!navigator.clipboard || typeof ClipboardItem === "undefined")
        throw new Error("clipboard unavailable");
      const res = await fetch(`/api/image/${nodeId}`);
      if (!res.ok) throw new Error(`image fetch ${res.status}`);
      const png = await rasterToPngBlob(await res.blob());
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      setShareNote(IMAGE_COPIED_NOTE);
    } catch {
      setShareNote(IMAGE_COPY_FAILED_NOTE);
    }
  };
  // The click handler closes over state at dispatch time; Wander's synthetic
  // taps must read the LIVE value (withhold zoom routing mid-wander), so
  // mirror it into a ref.
  const wanderingRef = useRef(false);
  useEffect(() => {
    wanderingRef.current = wandering;
  }, [wandering]);
  // ⌘/Ctrl-click hint capture via an inline floating input anchored at the
  // click point. The promise resolves to the typed hint (or null on
  // cancel/Esc) so the click handler can stay a single async function.
  const [hintPrompt, setHintPrompt] = useState<HintRequest | null>(null);
  // "Bring to life": the next tap picks the object that moves in an H3 clip
  // instead of entering a place. A ref too, so the click listener reads it
  // without re-binding.
  const [lifeMode, setLifeMode] = useState(false);
  const lifeModeRef = useRef(false);
  const setLife = useCallback((on: boolean) => {
    lifeModeRef.current = on;
    setLifeMode(on);
  }, []);
  const startObjectClipRef = useRef<
    ((focus: { x_pct: number; y_pct: number; subject: string; action: string }, image: string, title: string) => void) | null
  >(null);
  const promptForHint = useCallback(
    (xPx: number, yPx: number, question?: string): Promise<string | null> => {
      return new Promise((resolve) => {
        setHintPrompt({ xPx, yPx, resolve, ...(question ? { question } : {}) });
      });
    },
    []
  );
  // ⌘/Ctrl-click on a geo-enterable place → the structured "set your view"
  // popover (mounts the observer/gaze editor). Mirrors promptForHint: the
  // promise resolves to the chosen view (or null on cancel) so the click
  // handler stays one async function.
  const [clickDetail, setClickDetail] = useState<ClickDetailRequest | null>(null);
  const promptForClickDetail = useCallback(
    (
      args: Omit<ClickDetailRequest, "resolve">,
    ): Promise<ClickDetailResult | null> =>
      new Promise((resolve) => setClickDetail({ ...args, resolve })),
    [],
  );
  // Morph state. The new page is rendered as a second <img> above the old
  // one, scaling from the click origin while the old layer fades. See
  // globals.css `.ec-morph-old`/`.ec-morph-new` for the animation surface.
  // `phase: "wait"` until the next image data URL is decoded; flips to
  // "reveal" when the decode-then-reveal effect resolves; cleanup on
  // transitionend → null. `reduceMotion` short-circuits to a flat opacity
  // crossfade.
  // `isFinal` separates the SSE `progress` event stream (partial JPEGs that
  // mutate page.imageDataUrl mid-generation) from the terminal `final` event.
  // Without this gate the decode-then-reveal effect would fire on the first
  // progress partial and the user would see the partial revealed full-size,
  // then a hard cut to the final image. The flag is flipped only in the SSE
  // `final` branch.
  const [quickbarOpen, setQuickbarOpen] = useState(false);
  const [quickbarQuery, setQuickbarQuery] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [codexOpen, setCodexOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [notebookOpen, setNotebookOpen] = useState(false);
  const [creatorOwned, setCreatorOwned] = useState(false);
  const [resumeAttempt, setResumeAttempt] = useState(0);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const [uploadRequested, setUploadRequested] = useState(false);
  const noteDirty = useRef(false);
  const setNoteDirty = useCallback((dirty: boolean) => { noteDirty.current = dirty; }, []);
  const [inspectMode, setInspectMode] = useState(false);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [placeChoice, setPlaceChoice] = useState<{ places: WorldEntityGeo[]; click: NormalizedClick } | null>(null);
  const closeInspector = useCallback(() => {
    if (noteDirty.current && !window.confirm("Discard unsaved note changes?")) return false;
    noteDirty.current = false; setInspectorOpen(false); setInspectMode(false); return true;
  }, []);
  const [geoOverlayOn, setGeoOverlayOn] = useState(false);
  const [routeDrawOn, setRouteDrawOn] = useState(false);
  // In-image entity chips are opt-in to keep the rendered illustration
  // visually quiet by default. Toggle alongside the codex pill (Alt-K
  // would conflict with keyboard tab-order; we expose a small toggle
  // inside the codex header instead). Persisted only in component state.
  const [entityChipsEnabled, setEntityChipsEnabled] = useState(false);
  const [scrubberOpen, setScrubberOpen] = useState(false);
  // True between an SSE `progress` (fast-tier draft) and the matching
  // `final` event. Used to overlay a subtle breathing blur so the user
  // reads the draft as in-progress, not done.
  const [progressiveDraft, setProgressiveDraft] = useState(false);
  const [beaconsHidden, setBeaconsHidden] = useState(false);
  // Right-click target resolution (E2): the menu is geo-aware — `hit` is the
  // codex entity under the cursor (per-node bbox containment), `clickPct` the
  // normalized image point (null when the click landed outside the content,
  // e.g. on the letterbox). Both null → just the page-level menu items.
  const [contextMenu, setContextMenu] = useState<{
    xPx: number;
    yPx: number;
    clickPct: NormalizedClick | null;
    hit: EntityHit | null;
  } | null>(null);
  // The 3D place that was built from the open picture.
  const [builtPlace, setBuiltPlace] = useState<BuiltPlace | null>(null);
  // Seeds the codex's geo editor ("move/resize this…" routes there).
  const [geoEditPrefill, setGeoEditPrefill] = useState<{
    text: string;
    nonce: number;
  } | null>(null);
  // Manual/auto re-extraction for a box-less page (the geo overlay's
  // "localize now"). Keyed to the node so stale status never leaks across
  // navigation; the ref caps the AUTO attempt at one per node per mount.
  const [localizeStatus, setLocalizeStatus] = useState<{
    nodeId: string;
    status: "running" | "failed";
  } | null>(null);
  const resumedNodes = useRef(new Set<string>());
  const { bindTrace } = useTraceEmitter();
  const { state: worldState, mutate: mutateWorldEntity, refresh: refreshWorldState } =
    useWorldState(sessionId);
  // Geometric world map (entity coordinates). Empty unless GEOMETRIC_WORLD seeded
  // it; drives the geometry overlay/minimap + the geometric tap (close the loop).
  const geoMap = useWorldMap(sessionId);
  // Extraction seeds the geo map AFTER the node loads, so reload it whenever the
  // codex grows (same trigger) — otherwise a tap right after a render routes
  // against a stale/empty world and the geometric path never fires.
  const geoRefetch = geoMap.refetch;
  // The server marks the saved pages that a change of the geometry made old.
  const refreshOutdated = useCallback(async () => {
    const ids = await loadOutdatedIds(sessionId).catch(() => null);
    if (!ids) return;
    setHistory((prev) => ({ ...prev, items: prev.items.map((item) => withOutdated(item, ids)) }));
    setPage((prev) => prev && withOutdated(prev, ids));
  }, [sessionId]);
  const mutateGeometry = useCallback<typeof mutateWorldEntity>(async (mutation) => {
    const result = await mutateWorldEntity(mutation);
    if (result.ok) {
      await geoRefetch();
      await refreshOutdated();
    }
    return result;
  }, [mutateWorldEntity, geoRefetch, refreshOutdated]);
  const codexCount = worldState.entities.length;
  useEffect(() => {
    void geoRefetch();
  }, [codexCount, geoRefetch]);
  // Guard against re-entry between the click handler's synchronous
  // setMorphFx() call and React's next render that propagates
  // phase==="generating" into the click effect closure. Without this, a
  // double-click can pass the `phase === "generating"` check twice and start
  // two overlapping generates.
  const clickInFlightRef = useRef(false);
  // One-shot render_mode pin from the context menu's "🔍 Zoom in here": set
  // just before its synthetic dispatchTapAt, consumed (and cleared) at the
  // top of the tap handler — so wander and normal taps can never inherit it,
  // even when the pinned tap aborts before reaching generate.
  const pinnedRenderModeRef = useRef<"place_submap" | "place_closeup" | null>(
    null
  );
  const placeIntentRef = useRef<{ id: string; newView: boolean; override?: GeoTapOverride; note?: string } | null>(null);
  const [hoverPos, setHoverPos] = useState<{
    xPx: number;
    yPx: number;
    enterable?: boolean;
  } | null>(
    null
  );
  // Annotate-and-regenerate: when the user holds Shift and drags on the
  // image, we capture a polyline stroke. Released stroke is rendered onto a
  // copy of the parent image so the VLM sees the user's circle/arrow as
  // part of the click intent. `points` are normalised 0..1 in image space;
  // `pxPoints` mirror them in pixel space for the live SVG overlay so we
  // don't have to re-resolve sizes every frame.
  const [strokeState, setStrokeState] = useState<{
    points: NormalizedClick[];
    pxPoints: { x: number; y: number }[];
  } | null>(null);
  const strokeActiveRef = useRef(false);
  const strokePointsRef = useRef<NormalizedClick[]>([]);
  const imgRef = useRef<HTMLImageElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  // The last generate body, any kind — powers the error banner's "Try again".
  const lastGenerateRef = useRef<ClientGenerateBody | null>(null);
  // True when the current error landed while the tab was HIDDEN — the
  // freeze-suspension class; the visibilitychange effect auto-retries once.
  const erroredWhileHiddenRef = useRef(false);
  const [clipState, setClipState] = useState<ClipPlaybackState>({
    status: "off",
    cachedUrl: null,
  });
  const clipStatus = clipState.status;
  // What the clip should show. Empty = the page title, as before.
  const [clipPrompt, setClipPrompt] = useState("");
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
    // Each page has its own clip — clear the previous page's cached fal URL
    // when the user navigates so "Replay clip" never resurfaces a stale clip.
    setClipState({ status: "off", cachedUrl: null });
    setClipPrompt("");
  }, [sessionId, page?.nodeId, page?.imageDataUrl]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Persisted-preference state: render with the SSR-safe default on first
  // paint, then hydrate from localStorage in an effect. Reading localStorage
  // inside the useState initializer causes React 19 to bail out of hydration
  // on this subtree when the stored value diverges from SSR — symptom is that
  // the first click on a tier/theme button "doesn't take" until a re-render
  // settles. theme-init.js paints the correct `data-theme` on <html> before
  // hydration; the per-effect firstRun guards keep these effects from
  // overwriting that initial paint with the default values on mount.
  const [imageTier, setImageTier] = useImageTier();
  const [loopKnobs, setLoopKnobs] = useLoopKnobs();
  // Running spend estimate for THIS session, read off final frames (the
  // backend meter, providers/spend.py). Null until the first final lands.
  const [sessionSpend, setSessionSpend] = useState<number | null>(null);
  // Dev-only explicit model override (NEXT_PUBLIC_DEV_PROVIDERS): rides the
  // wire's image_model on every generate body. null = the tier decides.
  const [devModel, setDevModel] = useState<string | null>(null);
  // Read-along shared sessions (Wave 8): live viewer count + a click-to-open
  // chip when a co-viewer adds a page this tab hasn't seen.
  const knownNodeIds = useMemo(
    () =>
      new Set(
        history.items
          .map((p) => p.nodeId)
          .filter((id): id is string => Boolean(id)),
      ),
    [history.items],
  );
  const shared = useSharedSession(sessionId, knownNodeIds);
  // The speed preset's wire half — spread into every generate() body next to
  // image_tier. Balanced knobs produce {} (byte-identity with today).
  const loopWire = useMemo(() => wireFields(loopKnobs), [loopKnobs]);
  const [videoTier, setVideoTier] = useVideoTier();
  const [outputLocale, setOutputLocale] = usePersistedLocale();
  const [theme, setTheme] = usePersistedTheme();
  const [settings, setSettings] = usePersistedState("openflipbook.settings", "closed", isSettings);
  const [aheadSwitch, setAheadSwitch] = usePersistedState("openflipbook.ahead", "off", isSwitch);
  const [planSwitch, setPlanSwitch] = usePersistedState("openflipbook.plan-ahead", "on", isSwitch);
  const t = getStrings(outputLocale);

  const [editMode, setEditMode] = useState(false);
  const [editInstruction, setEditInstruction] = useState("");
  // Select-area edit (EDIT_REGION): the committed selection (normalized,
  // natural-image space), the live drag rect (element px), and the verdict
  // toast the judged edit's final frame reports. All scoped to editMode.
  const [editRegion, setEditRegion] = useState<EditRegionBox | null>(null);
  const [editDragRect, setEditDragRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const editDragStartRef = useRef<{ x: number; y: number } | null>(null);
  // The verdict chip (E3): persists while the edited page is current —
  // cleared by a new generation, navigation, or its own dismiss/revert.
  const [editVerdictChip, setEditVerdictChip] = useState<{
    text: string;
    revertTo: string | null;
  } | null>(null);
  const containRect = useContainRect(imgRef);
  const editRegionDisplayRect = useMemo(
    () =>
      editRegion && containRect
        ? regionToDisplayRect(editRegion, containRect)
        : null,
    [editRegion, containRect]
  );
  // Anchor the edit box just under the selection (clamped into the figure);
  // no selection -> undefined -> the form keeps its bottom-bar position.
  const editFormStyle = useMemo<CSSProperties | undefined>(() => {
    if (!editRegionDisplayRect || !containRect) return undefined;
    const boxW = containRect.offsetX * 2 + containRect.width;
    const boxH = containRect.offsetY * 2 + containRect.height;
    const width = Math.min(320, Math.max(240, editRegionDisplayRect.width));
    return {
      left: Math.max(
        4,
        Math.min(editRegionDisplayRect.left, boxW - width - 4)
      ),
      right: "auto",
      bottom: "auto",
      top: Math.min(
        editRegionDisplayRect.top + editRegionDisplayRect.height + 8,
        boxH - 44
      ),
      width,
      borderRadius: 9999,
    };
  }, [editRegionDisplayRect, containRect]);
  useEffect(() => {
    if (!editRegion) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditRegion(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editRegion]);

  // Style DNA lock — when the user pins a page, every subsequent generate
  // gets `session_style_anchor` set to that page's VLM-described style.
  // Hook owns load/save (keyed by sessionId) and the toggle round-trip.
  const {
    anchor: styleAnchor,
    pending: styleAnchorPending,
    togglePin,
    setFromPreset,
  } = useStyleAnchor(sessionId);
  // World Mode (per-session, off by default): a tap ENTERS the tapped place
  // instead of explaining it, and entered places persist + reopen. `autonomy`
  // chooses auto (just go) vs semi (ask a quick question first).
  const {
    enabled: worldSwitch,
    autonomy: worldAutonomy,
    domLabels: worldDomLabels,
    setEnabled: setWorldEnabled,
    setAutonomy: setWorldAutonomy,
    setDomLabels: setWorldDomLabels,
  } = useWorldMode(sessionId);
  // A page that explains is a page of a book: it has no places that one can enter.
  const worldEnabled = worldSwitch && !page?.lesson;
  const [styleGalleryDismissed, dismissStyleGallery] =
    useStyleGalleryDismissed(sessionId);
  const togglePinStyle = useCallback(
    () =>
      togglePin({
        nodeId: page?.nodeId ?? null,
        imageDataUrl: page?.imageDataUrl ?? null,
        title: page?.title ?? "",
        query: page?.query ?? null,
      }),
    [page, togglePin],
  );

  // Hover-prefetch cache. Keyed by `${nodeId}:${xBucket}:${yBucket}` so two
  // hovers within a 5% grid cell reuse the same VLM round-trip.
  //
  // Bandwidth/cost discipline (each prefetch POSTs ~1-3MB image data + spends
  // OpenRouter VLM tokens):
  //   - serial: only one in-flight request at a time; new hover aborts prior
  //   - per-page cap: at most PREFETCH_PER_PAGE distinct buckets warmed
  //   - LRU eviction at PREFETCH_LRU_MAX so long sessions don't grow Map<>
  //   - debounce 450ms below filters out fast pointer sweeps
  const {
    cacheRef: prefetchCacheRef,
    inflightRef: prefetchInflightRef,
    timerRef: prefetchTimerRef,
    currentKeyRef: prefetchCurrentKeyRef,
    perPageCountRef: prefetchPerPageCountRef,
    candidateCountRef: prefetchCandidateCountRef,
    bucketKey,
  } = usePrefetchCache();

  const plans = usePlans(planSwitch === "on" && !wandering);
  const { generate, retryLast } = usePlayGenerate({
    abortRef,
    lastGenerateRef,
    erroredWhileHiddenRef,
    pageRef,
    plans,
    bindTrace,
    spatialNavigate,
    spatialCancel,
    setPhase,
    setError,
    setFailedCandidate,
    setEditVerdictChip,
    setStatusMsg,
    setProgressiveDraft,
    setSessionSpend,
    setPage,
    setHistory,
    setMorphFx,
    setLocalizeStatus,
    setPending,
  });
  const {
    onFileInputChange,
    onDragOver,
    onDragLeave,
    onDrop,
    submitQuery,
    planWorld,
    runEdit,
    submitEdit,
    geoApplyToImage,
  } = usePlayUploadsAndEdits({
    sessionId,
    input,
    phase,
    page,
    history,
    resuming,
    resumeError,
    imageTier,
    loopWire,
    devModel,
    outputLocale,
    styleAnchor,
    // A typed text starts something new: a place or a question.
    worldEnabled: worldSwitch,
    worldDomLabels,
    editInstruction,
    editRegion,
    geoBounds: geoMap.bounds,
    imgRef,
    abortRef,
    lastGenerateRef,
    bindTrace,
    spatialCancel,
    generate,
    geoRefetch,
    promptForHint,
    setPage,
    setHistory,
    setPhase,
    setError,
    setStatusMsg,
    setIsDraggingFile,
    setEditInstruction,
    setEditMode,
    setEditRegion,
    setCodexOpen,
  });

  // The context menu's "Enter {entity}": a synthetic click on the image at
  // the entity's bbox centre, so the EXISTING tap flow runs verbatim —
  // revisit check, world-mode routing, condition refs, morph — instead of a
  // drifting re-implementation.
  const dispatchTapAt = useCallback((xPct: number, yPct: number) => {
    const img = imgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    const content = objectContainRect(
      rect.width,
      rect.height,
      img.naturalWidth,
      img.naturalHeight
    );
    if (!content) return;
    img.dispatchEvent(
      new MouseEvent("click", {
        clientX: rect.left + content.offsetX + xPct * content.width,
        clientY: rect.top + content.offsetY + yPct * content.height,
        bubbles: true,
        cancelable: true,
      })
    );
  }, []);

  const {
    localizeCurrentNode,
    triggerExpand,
    enterInspectedPlace,
    ascendPending,
    ascendError,
    ascendCandidate,
    dismissAscend,
    canAscend,
    handleAscend,
  } = usePlayWorldActions({
    sessionId,
    page,
    phase,
    history,
    bloom,
    startBloom,
    imageTier,
    loopWire,
    devModel,
    outputLocale,
    styleAnchor,
    worldEnabled,
    worldDomLabels,
    geoOverlayOn,
    geoEntities: geoMap.entities,
    geoBounds: geoMap.bounds,
    geoRefetch,
    worldStateLoading: worldState.loading,
    worldStateUpdatedAt: worldState.updatedAt,
    worldEntities: worldState.entities,
    resumedNodesRef: resumedNodes,
    currentNodeRef,
    placeIntentRef,
    spatialCancel,
    closeInspector,
    promptForClickDetail,
    dispatchTapAt,
    setLocalizeStatus,
    setHistory,
    setPage,
    setPhase,
    setViewMode,
    setEditVerdictChip,
  });

  // Wander (auto-explore): reuse the ranked precompute candidates + the tap flow
  // to let the world explore itself, hands-free. Toggled by the ▶ button.
  const stopWander = useCallback((reason?: WanderStopReason) => {
    setWandering(false);
    setWanderNote(
      reason === "max-pages"
        ? `Wander: explored ${WANDER_MAX_PAGES} pages — ▶ to continue`
        : reason
          ? "Wander stopped: nothing tappable here"
          : null,
    );
  }, []);
  useWander({
    active: wandering,
    phase,
    nodeId: page?.nodeId ?? null,
    imageDataUrl: page?.imageDataUrl ?? null,
    title: page?.title ?? "",
    query: page?.query ?? "",
    outputLocale: resolveOutputLocale(outputLocale),
    dispatchTapAt,
    onExhausted: stopWander,
  });
  // A failed generation mid-wander used to stall the run silently (the tap
  // never advances the node, so the hook never re-arms). Stop loudly instead.
  useEffect(() => {
    if (wandering && phase === "error") {
      setWandering(false);
      setWanderNote("Wander stopped: generation failed");
    }
  }, [wandering, phase]);

  const contextExtraItems = useMemo<ContextMenuItem[]>(
    () =>
      buildPlayContextMenuItems({
        contextMenu,
        phase,
        page,
        hasGeoEntities: geoMap.entities.length > 0,
        built: builtPlace,
        overrideEnabled: worldState.overrideEnabled,
        pinnedRenderModeRef,
        close: () => setContextMenu(null),
        dispatchTapAt,
        runEdit,
        mutateWorldEntity: mutateGeometry,
        setGeoEditPrefill,
        setCodexOpen,
        setEditMode,
        setEditRegion,
        setEditInstruction,
      }),
    [
      contextMenu,
      phase,
      page,
      dispatchTapAt,
      runEdit,
      geoMap.entities.length,
      mutateGeometry,
      worldState.overrideEnabled,
      builtPlace,
    ],
  );

  // While the next page is made, the way back leads to the page that was tapped.
  const canGoBack = pending ? page !== null : history.trailIdx > 0;
  const canGoForward = history.trailIdx < history.trail.length - 1;
  // Where-am-I trail (root … current) — clicking an ancestor jumps straight
  // back to it (the leftmost crumb is the map you started from).
  const breadcrumb = useMemo(
    () => buildBreadcrumb(page?.nodeId ?? null, history.items),
    [page?.nodeId, history.items],
  );

  // Navigation is an event-side effect. Running this inside setHistory's
  // updater can update Next's Router while React is rendering PlayPage.
  const showHistoryPage = useCallback((target: Page, commitTrail: () => void) => {
    abortRef.current?.abort();
    setMorphFx(null);
    const commit = () => {
      setFailedCandidate(null);
      setPlaceChoice(null);
      setPage(target);
      setPhase("ready");
      setError(null);
      setStatusMsg(null);
      commitTrail();
      if (target.nodeId) {
        window.history.replaceState({}, "", playNodeUrl(target.sessionId ?? sessionId, target.nodeId));
      }
    };
    if (SPATIAL_TRANSITIONS_ENABLED) void spatialNavigate(spatialPage(pageRef.current), spatialPage(target), commit);
    else commit();
  }, [sessionId, setMorphFx, spatialNavigate]);

  const navigateToTrailIdx = useCallback((nextIdx: number) => {
    if (nextIdx === history.trailIdx) return;
    const id = history.trail[nextIdx];
    const target = history.items.find((p) => p.nodeId === id);
    if (!id || !target) return;
    showHistoryPage(target, () => setHistory((prev) => ({ ...prev, trailIdx: nextIdx })));
  }, [history, showHistoryPage]);

  const goBack = useCallback(() => {
    setEditVerdictChip(null);
    if (!canGoBack) return;
    if (!pending) { navigateToTrailIdx(history.trailIdx - 1); return; }
    void turnPage("back", () => {
      abortRef.current?.abort();
      setPhase("ready");
      setStatusMsg(null);
    });
  }, [canGoBack, pending, history.trailIdx, navigateToTrailIdx]);

  const goForward = useCallback(() => {
    setEditVerdictChip(null);
    if (history.trailIdx < history.trail.length - 1) {
      navigateToTrailIdx(history.trailIdx + 1);
    }
  }, [history.trailIdx, history.trail.length, navigateToTrailIdx]);

  const selectFromMap = useCallback((nodeId: string) => {
    setEditVerdictChip(null);
    const target = history.items.find((p) => p.nodeId === nodeId);
    if (!target) return;
    showHistoryPage(target, () => setHistory((prev) => {
      // Append to trail (truncating forward) so back/forward walks the
      // visited path even after a map jump.
      const trail = [
        ...prev.trail.slice(0, prev.trailIdx + 1),
        nodeId,
      ];
      return { ...prev, trail, trailIdx: trail.length - 1 };
    }));
    setViewMode("page");
  }, [history.items, showHistoryPage]);

  // Each word of a page of a book opens a page. One that is there opens at once.
  const orderWord = useCallback(
    (from: Page, word: string) => buildLessonTapBody({ page: from, word, imageTier, loopWire, devModel, outputLocale, styleAnchorStyle: styleAnchor?.style ?? null }),
    [imageTier, loopWire, devModel, outputLocale, styleAnchor],
  );
  const addToLesson = (nodeId: string, part: Partial<Lesson>) => {
    const add = (p: Page): Page => (p.nodeId === nodeId && p.lesson ? { ...p, lesson: { ...p.lesson, ...part } } : p);
    setPage((prev) => prev && add(prev));
    setHistory((prev) => ({ ...prev, items: prev.items.map(add) }));
  };
  const moving = useMovingPages({ onLoop: (nodeId, loop) => addToLesson(nodeId, { loop }), onError: setError });
  const ahead = usePaintAhead({
    on: aheadSwitch === "on" && !wandering,
    plans,
    page: phase === "ready" ? page : null,
    pages: history.items,
    order: orderWord,
    onPage: (made) => setHistory((prev) => ({ ...prev, items: withItem(prev.items, made) })),
    onSpend: setSessionSpend,
    onSpots: (nodeId, spots) => addToLesson(nodeId, { spots }),
    onLimit: (why) => {
      setAheadSwitch("off");
      setError(`Paint ahead is off now. ${why}`);
    },
  });
  const isReady = (word: string) => Boolean(wordPage(history.items, page?.nodeId ?? null, word));
  const openWord = (word: string) => {
    if (!page?.lesson) return;
    const there = wordPage(history.items, page.nodeId, word)?.nodeId;
    if (there) selectFromMap(there);
    else void generate({ ...orderWord(page, word), ...plans.of(page.nodeId, word) }, ahead.take(page.nodeId, word));
  };
  const openSpot = (at: NormalizedClick) => {
    const word = page?.lesson && wordAt(page.lesson, at, (w) => isReady(w) || ahead.isMade(page.nodeId, w));
    if (word) openWord(word);
    return Boolean(word);
  };

  useKeyboardShortcuts({
    onBack: goBack,
    onForward: goForward,
    onToggleMap: () => setViewMode((m) => (m === "map" ? "page" : "map")),
    onToggleScrubber: () => setScrubberOpen((s) => !s),
    onOpenQuickbar: () => setQuickbarOpen(true),
    onToggleHelp: () => setHelpOpen((h) => !h),
    onToggleCodex: () => setCodexOpen((c) => !c),
    onToggleGeoOverlay: () => setGeoOverlayOn((g) => !g),
    onExpandOutward: triggerExpand,
    onCloseOverlays: () => {
      if (!closeInspector()) return;
      setHelpOpen(false);
      setQuickbarOpen(false);
      setContextMenu(null);
      setCodexOpen(false);
      setPlaceChoice(null);
    },
    anyOverlayOpen:
      helpOpen || quickbarOpen || codexOpen || inspectorOpen || placeChoice !== null || contextMenu !== null,
  });

  // Hydrate the session graph from the server when landing with ?continue=.
  // Pages are sorted by created_at on the server (see listNodesBySession).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    setUploadRequested(params.get("upload") === "1");
    const cont = params.get("continue")?.trim();
    if (!cont) return;
    const ac = new AbortController();
    setResuming(true); setResumeError(null);
    void (async () => {
      try {
        const target = new URLSearchParams(window.location.search).get("node");
        const result = await loadCreatorSession(cont, target, ac.signal);
        await decodeSpatialImage(result.page.imageDataUrl!);
        if (ac.signal.aborted) return;
        resumedNodes.current = new Set(result.history.items.flatMap(p => p.nodeId ? [p.nodeId] : []));
        setHistory(result.history); setPage(result.page); setPhase("ready");
      } catch (e) { if (!ac.signal.aborted) setResumeError((e as Error).message); }
      finally { if (!ac.signal.aborted) setResuming(false); }
    })();
    return () => ac.abort();
  }, [resumeAttempt]);

  useEffect(() => {
    if (!page?.nodeId || !page.imageDataUrl || phase !== "ready") return;
    const ac = new AbortController();
    const endpoint = `/api/creator/worlds/${encodeURIComponent(sessionId)}`;
    void (async () => {
      try {
        const owner = await fetch(endpoint, { signal: ac.signal, cache: "no-store" });
        if (ac.signal.aborted) return;
        setCreatorOwned(owner.ok);
        if (!owner.ok) return;
        await decodeSpatialImage(page.imageDataUrl!);
        if (!ac.signal.aborted) await fetch(endpoint, { method: "PATCH", signal: ac.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ resume_node_id: page.nodeId }) });
      } catch { /* Workspace metadata never blocks the saved view. */ }
    })();
    return () => ac.abort();
  }, [sessionId, page?.nodeId, page?.imageDataUrl, phase]);

  // Release the click re-entry guard whenever generation settles into a
  // terminal state. `phase` is the canonical signal; abort/cancel paths
  // also land here via setPhase calls.
  useEffect(() => {
    if (phase !== "generating") {
      clickInFlightRef.current = false;
    }
  }, [phase]);

  usePlayPrecompute({
    phase,
    worldEnabled,
    page: page?.lesson ? null : page, // A page of a book has its own words.
    outputLocale,
    bucketKey,
    prefetchCacheRef,
    prefetchCandidateCountRef,
  });

  usePlayImageInteractions({
    imgRef,
    page,
    phase,
    sessionId,
    imageTier,
    loopWire,
    devModel,
    editMode,
    outputLocale,
    clipStatus,
    styleAnchor,
    worldEnabled,
    worldAutonomy,
    worldDomLabels,
    inspectMode,
    history,
    geoEntities: geoMap.entities,
    geoBounds: geoMap.bounds,
    worldEntities: worldState.entities,
    bucketKey,
    generate,
    selectFromMap,
    openSpot,
    setLife,
    promptForHint,
    promptForClickDetail,
    pinnedRenderModeRef,
    placeIntentRef,
    spatialPendingRef,
    clickInFlightRef,
    strokeActiveRef,
    strokePointsRef,
    lifeModeRef,
    noteDirtyRef: noteDirty,
    wanderingRef,
    startObjectClipRef,
    editDragStartRef,
    prefetchCacheRef,
    prefetchCurrentKeyRef,
    prefetchInflightRef,
    prefetchPerPageCountRef,
    prefetchTimerRef,
    setSelectedPlaceId,
    setInspectorOpen,
    setPlaceChoice,
    setClickRipple,
    setBlankTap,
    setMorphFx,
    setHoverPos,
    setEditDragRect,
    setEditRegion,
    setEditVerdictChip,
    setStrokeState,
  });

  // The start page sends a question (?q=) or a finished page (?example=). The saved choices of the
  // reader, such as the painter and the language, are there after the first render.
  const autoSubmittedRef = useRef(false);
  useEffect(() => {
    if (!mounted || autoSubmittedRef.current) return;
    const { question, example } = startQuestion(window.location.search);
    if (!question) return;
    autoSubmittedRef.current = true;
    void generate(
      typedQuery({ query: question, sessionId, page: null, imageTier, loopWire, devModel, outputLocale, styleAnchor, worldEnabled: worldSwitch, worldDomLabels }),
      example && { events: [openExample(example, sessionId)] },
    );
  }, [mounted, generate, sessionId, imageTier, loopWire, devModel, outputLocale, styleAnchor, worldSwitch, worldDomLabels]);

  const {
    descentParentImage,
    disconnectStream,
    replayVideo,
    descendClip,
    connectStream,
  } = usePlayClipAndDescent({
    sessionId,
    page,
    pageRef,
    historyItems: history.items,
    videoTier,
    clipPrompt,
    setClipState,
    setError,
    setEditVerdictChip,
    setPage,
    setHistory,
    startObjectClipRef,
  });

  // A page that explains is a sheet of paper. Its tools lie below the paper.
  const onSheet = Boolean(page?.lesson || pending);
  const beforeFirstPage = !page && !pending && phase !== "generating" && !resuming && !resumeError;
  // A reader sees the book and nothing else. All tools come with Settings.
  const quiet = settings === "closed" && (onSheet || beforeFirstPage);
  // On phones, wrapped controls must not cover the tappable map. With the World pill in the top-left
  // corner, stop short of it: full width, the first row ran under the pill and hid half its label
  // (1200px viewport, Wander over it by 40px).
  const imageTools = page?.imageDataUrl && (
    <div role="toolbar" aria-label="Image tools" className={onSheet
      ? "flex flex-wrap items-center justify-center gap-2"
      : `relative z-10 flex flex-wrap items-center gap-2 border-t border-[var(--color-edge)] bg-[var(--color-canvas)] p-3 sm:absolute sm:right-3 sm:top-3 ${worldEnabled ? "sm:max-w-[calc(100%-14rem)]" : "sm:max-w-[calc(100%-1.5rem)]"} sm:justify-end sm:border-0 sm:bg-transparent sm:p-0 sm:pointer-events-none [&>button]:pointer-events-auto [&>div]:pointer-events-auto`}>
      {!quiet && (
        <WorldTools
          wanderNote={wanderNote}
          setWanderNote={setWanderNote}
          wandering={wandering}
          setWandering={setWandering}
          page={page}
          triggerExpand={triggerExpand}
          phase={phase}
          bloom={bloom}
          worldEnabled={worldEnabled}
          routeDrawOn={routeDrawOn}
          setRouteDrawOn={setRouteDrawOn}
          geoOverlayOn={geoOverlayOn}
          setGeoOverlayOn={setGeoOverlayOn}
          codexOpen={codexOpen}
          setCodexOpen={setCodexOpen}
          worldState={worldState}
          inspectMode={inspectMode}
          inspectorOpen={inspectorOpen}
          closeInspector={closeInspector}
          setInspectMode={setInspectMode}
          setInspectorOpen={setInspectorOpen}
        />
      )}
      <button
        type="button"
        onClick={() => {
          setEditMode((v) => !v);
          setEditInstruction("");
          setEditRegion(null);
          setEditDragRect(null);
        }}
        disabled={phase === "generating"}
        aria-pressed={editMode}
        className={
          "rounded-full px-3 py-1 text-xs text-white disabled:opacity-50 " +
          (editMode ? "bg-amber-600" : "bg-black/60 hover:bg-black/75")
        }
        title="Edit this image with a text instruction"
      >
        {editMode ? t.cancelEdit : t.edit}
      </button>
      <ClipTools
        quiet={quiet}
        clipStatus={clipStatus}
        videoTier={videoTier}
        setVideoTier={setVideoTier}
        page={page}
        t={t}
        clipPrompt={clipPrompt}
        setClipPrompt={setClipPrompt}
        setClipState={setClipState}
        clipState={clipState}
        moving={moving}
        replayVideo={replayVideo}
        connectStream={connectStream}
        disconnectStream={disconnectStream}
        descentParentImage={descentParentImage}
        descendClip={descendClip}
        spatialPending={spatialPending}
        phase={phase}
        history={history}
        spatialNavigate={spatialNavigate}
        lifeMode={lifeMode}
        setLife={setLife}
        lifeModeRef={lifeModeRef}
      />
    </div>
  );

  return (
    <main
      className="relative mx-auto flex min-h-dvh max-w-5xl flex-col gap-4 px-4 py-6"
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <QueryToolbar
        t={t}
        input={input}
        onInputChange={setInput}
        onSubmit={e => { if (resuming || resumeError) { e.preventDefault(); return; } submitQuery(e); }}
        fileInputRef={fileInputRef}
        onFileInputChange={onFileInputChange}
        busy={phase === "generating" || resuming || !!resumeError}
        outputLocale={outputLocale}
        setOutputLocale={setOutputLocale}
        theme={theme}
        setTheme={setTheme}
        imageTier={imageTier}
        setImageTier={setImageTier}
        loopKnobs={loopKnobs}
        setLoopKnobs={setLoopKnobs}
        next={!page ? "query" : !page.lesson ? "tap" : aheadSwitch === "on" ? "ahead" : "page"}
        big={beforeFirstPage}
        settingsOpen={settings === "open"}
        setSettingsOpen={(open) => setSettings(open ? "open" : "closed")}
        planAhead={planSwitch === "on"}
        setPlanAhead={(on) => setPlanSwitch(on ? "on" : "off")}
        paintAhead={aheadSwitch === "on"}
        setPaintAhead={(on) => setAheadSwitch(on ? "on" : "off")}
        sessionSpend={sessionSpend}
        devModel={devModel}
        setDevModel={setDevModel}
        worldMode={worldSwitch}
        setWorldMode={setWorldEnabled}
        autonomy={worldAutonomy}
        setAutonomy={setWorldAutonomy}
        domLabels={worldDomLabels}
        setDomLabels={setWorldDomLabels}
      />

      <div className={`-mt-2 flex gap-2 overflow-x-auto sm:flex-wrap sm:justify-end [&>*]:shrink-0 ${beforeFirstPage ? "order-first" : ""}`}>
        <a href="/" className="mr-auto flex items-center gap-2 rounded border border-[var(--color-edge)] px-3 py-1 text-xs"><Library size={15} />My Worlds</a>
        {createStudioEnabled() && page?.nodeId && <a href={`/create?node=${encodeURIComponent(page.nodeId)}`} className="flex items-center gap-2 rounded border border-[var(--color-edge)] px-3 py-1 text-xs"><Aperture size={15} />Create &amp; film</a>}
        {(process.env.NEXT_PUBLIC_SKETCH_ENABLED === "1" || (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_SKETCH_ENABLED !== "0")) && <a href={page?.nodeId ? `/sketch?source=${encodeURIComponent(page.nodeId)}` : "/sketch"} className="flex items-center gap-2 rounded border border-[var(--color-edge)] px-3 py-1 text-xs"><Pencil size={15} />{page?.nodeId ? "Draw to Edit" : "Sketch"}</a>}
        {page?.sceneOutdated && <span className="text-xs text-amber-700">Saved illustration: world geometry has changed</span>}
        {creatorOwned && <button className="flex items-center gap-2 rounded border border-[var(--color-edge)] px-3 py-1 text-xs" onClick={() => { if (closeInspector()) setNotebookOpen(true); }}><BookOpen size={15} />Notebook</button>}
        {/* Always-on gallery entrance: the published-worlds feed at /gallery
            was only reachable AFTER you publish (window.open on success), so a
            first-time visitor could never discover other people's worlds — the
            reach loop (explore others → make your own → share) had no front
            door. Opens in a new tab so an in-progress session isn't lost. */}
        <a
          href="/gallery"
          target="_blank"
          rel="noopener noreferrer"
          title="Browse worlds other people have published"
          className="rounded-full border border-[var(--color-ink)]/25 bg-[var(--color-paper)]/70 px-3 py-1 text-xs font-medium text-[var(--color-ink)]/80 transition hover:bg-[var(--color-ink)]/10"
        >
          🖼️ Gallery
        </a>
        {worldEnabled && (
          <button
            type="button"
            onClick={() => void planWorld()}
            disabled={!input.trim() || phase === "generating"}
            title="Turn the text above into a logical object layout (asks if it's contradictory)"
            className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-40"
          >
            ✍ Describe a place
          </button>
        )}
      </div>

      {isDraggingFile && <DragDropOverlay />}
      {resuming && <p role="status" className="py-3 text-sm">Opening saved world...</p>}
      {resumeError && <div role="alert" className="flex items-center gap-3 py-3 text-sm text-red-700">{resumeError}<button className="rounded border px-3 py-2" onClick={() => setResumeAttempt(v => v + 1)}>Retry saved world</button></div>}
      {!page && uploadRequested && <div className="flex justify-center border-y border-[var(--color-edge)] py-8"><button disabled={resuming || !!resumeError} className="flex items-center gap-2 rounded border border-[var(--color-edge)] px-4 py-3" onClick={() => fileInputRef.current?.click()}><Upload size={18} />Choose map image</button></div>}
      {notebookOpen && <CreatorNotebook sessionId={sessionId} title={page?.title || "World notes"} onClose={() => setNotebookOpen(false)} />}

      {spatialError && <div role="alert" className="flex items-center gap-3 border-b border-red-400 py-2 text-sm">
        <span>{spatialError}</span>
        <button type="button" title="Retry image" aria-label="Retry transition image" className="p-2" onClick={() => void spatialRetry()}><RotateCcw size={18} /></button>
        <button type="button" title="Dismiss" aria-label="Dismiss transition error" className="p-2" onClick={spatialCancel}><X size={18} /></button>
      </div>}

      {(phase === "error" || error) && (
        <div role="alert" className="sticky top-2 z-50 flex items-center justify-between gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-sm text-red-900">
          <span className="min-w-0 break-words">
            {(error ?? "Generation failed.").slice(0, 220)}
          </span>
          {(phase === "error" || page?.unpainted) && lastGenerateRef.current && (
            <button
              type="button"
              onClick={retryLast}
              className="shrink-0 rounded-full border border-red-300 bg-white px-3 py-1 text-xs font-medium text-red-900 hover:bg-red-100"
            >
              ↻ Try again
            </button>
          )}
          <button aria-label="Dismiss generation error" title="Dismiss" onClick={() => { setFailedCandidate(null); setError(null); setPhase("ready"); }} className="shrink-0 p-2"><X size={18} /></button>
        </div>
      )}
      {failedCandidate && <section aria-label="Unpublished candidate" className="flex flex-wrap items-center gap-3 border-b border-[var(--color-edge)] py-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- rejected render, never installed on the canvas */}
        <img src={failedCandidate} alt="Unpublished candidate" className="h-24 w-40 rounded object-contain" />
        <span className="text-sm">Not added to your world</span>
      </section>}
      {ascendCandidate && <section aria-label="Unpublished wider view" className="flex flex-wrap items-center gap-3 border-b border-[var(--color-edge)] py-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- rejected candidate */}
        <img src={ascendCandidate} alt="Unpublished wider view" className="h-24 w-40 rounded object-contain" />
        <span className="min-w-0 flex-1 text-sm">{ascendError}</span>
        <button onClick={handleAscend} disabled={ascendPending} className="rounded border px-3 py-2 text-sm">Retry</button>
        <button aria-label="Dismiss wider view" title="Dismiss" onClick={dismissAscend} className="p-2"><X size={18} /></button>
      </section>}

      {page?.imageDataUrl && history.items.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <Breadcrumb crumbs={breadcrumb} onJump={selectFromMap} />
          {worldEnabled && (
            <SpatialPath crumbs={breadcrumb} onNavigate={selectFromMap} />
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs empty:hidden">
          {worldEnabled && (page?.parentId == null || ascendPending) && (
            <>
              <button
                type="button"
                onClick={handleAscend}
                disabled={!canAscend}
                className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5 disabled:opacity-40"
                title="Zoom out to the place that contains this one (OUTWARD)"
              >
                {ascendPending ? "⤡ zooming out…" : "⤡ zoom out / step back"}
              </button>
              {ascendError && (
                <span className="text-red-700/80" title={ascendError}>
                  couldn’t zoom out
                </span>
              )}
            </>
          )}
          {page.nodeId && !page.lesson && !isFailedCheckPage(page) && (!page.sceneView || page.sceneView.level === "map") && (
            <WalkablePlace key={page.nodeId} sessionId={page.sessionId ?? sessionId} nodeId={page.nodeId} onBuilt={setBuiltPlace} />
          )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs opacity-80">
          <div className="flex flex-wrap items-center gap-2 whitespace-nowrap">
            <button
              type="button"
              onClick={goBack}
              disabled={!canGoBack}
              className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5 disabled:opacity-30"
              title="Go back (←)"
            >
              ← back
            </button>
            <button
              type="button"
              onClick={goForward}
              disabled={!canGoForward}
              className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5 disabled:opacity-30"
              title="Go forward (→)"
            >
              forward →
            </button>
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === "map" ? "page" : "map"))}
              className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5"
              title="Toggle world map (M)"
            >
              {viewMode === "map" ? "📄 page" : "🗺 map"}
            </button>
            <a
              href={`/atlas/${encodeURIComponent(sessionId)}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5"
              title="Open this session's atlas in a new tab"
            >
              ↗ atlas
            </a>
            {cityExplorerEnabled() && creatorOwned && page?.nodeId && !page.lesson && (
              <a
                href={exploreUrl(sessionId, page.nodeId)}
                className="rounded-full border border-[var(--color-ink)]/40 px-3 py-1 hover:bg-[var(--color-ink)]/5"
                title="Open this world in the city explorer"
              >
                Explore
              </a>
            )}
          </div>
          <span className="whitespace-nowrap opacity-60">
            step {history.trailIdx + 1} of {history.trail.length}
            {history.items.length > history.trail.length
              ? ` · ${history.items.length} pages in all`
              : ""}
            {shared.viewers !== null && shared.viewers > 1 && (
              <span title="people viewing this session right now">
                {" "}
                · 👁 {shared.viewers}
              </span>
            )}
          </span>
          {shared.incoming && (
            <button
              type="button"
              onClick={() => {
                const id = shared.incoming?.id;
                shared.clearIncoming();
                if (id) selectFromMap(id);
              }}
              className="max-w-full truncate rounded-full border border-emerald-600/40 bg-emerald-50 px-3 py-1 text-xs text-emerald-900 hover:bg-emerald-100"
              title="A co-viewer added this page — click to open it"
            >
              ✦ new: {shared.incoming.title.slice(0, 32)} →
            </button>
          )}
          </div>
        </div>
      )}

      {page?.imageDataUrl && !quiet && <WaterfallHUD />}

      {page?.imageDataUrl && viewMode === "map" ? (
        <WorldMap
          pages={history.items
            .filter((p): p is Page & { nodeId: string } => Boolean(p.nodeId))
            .map((p) => ({
              nodeId: p.nodeId,
              parentId: p.parentId ?? null,
              imageDataUrl: p.imageDataUrl,
              title: p.title,
              ...(p.clickInParent ? { clickInParent: p.clickInParent } : {}),
              ...(p.relation ? { relation: p.relation } : {}),
            }))}
          activeNodeId={page?.nodeId ?? null}
          onSelect={selectFromMap}
          onClose={() => setViewMode("page")}
          sceneViews={Object.fromEntries(
            history.items
              .filter((p): p is Page & { nodeId: string } => Boolean(p.nodeId))
              .map((p) => [p.nodeId, p.sceneView ?? null]),
          )}
        />
      ) : page?.imageDataUrl ? (
        <>
        <BookPage
          title={pending ? pending.title : page.title}
          lesson={pending ? pending.lesson : page.lesson ?? null}
          empty={pending !== null}
          number={history.trailIdx + 1 + (page.nodeId ? 0 : 1) + (pending ? 1 : 0)}
          busy={phase === "generating"}
          hint={t.tapHint}
          isReady={(word) => !pending && isReady(word)}
          onWord={openWord}
          onBack={goBack}
          onForward={goForward}
        >
        <figure
          className={onSheet ? "relative" : "relative overflow-hidden rounded-2xl border border-[var(--color-ink)]/20 bg-white shadow-lg"}
          onContextMenu={(e) => {
            if (!page?.imageDataUrl) return;
            e.preventDefault();
            // ContextMenu renders inside a fixed-positioned overlay, so it
            // anchors to the viewport — pass clientX/Y directly. Resolve what
            // is under the cursor while we're here: the menu is geo-aware.
            const imgEl = imgRef.current;
            const clickPct = imgEl
              ? normalizeClickOnImage(e.nativeEvent, imgEl)
              : null;
            const hit = clickPct
              ? entityAtPoint(
                  worldState.entities,
                  page?.nodeId ?? null,
                  clickPct.x_pct,
                  clickPct.y_pct
                )
              : null;
            setContextMenu({ xPx: e.clientX, yPx: e.clientY, clickPct, hit });
          }}
        >
          <div className="relative aspect-[16/9] w-full">
          <FigureBadges
            page={page}
            togglePinStyle={togglePinStyle}
            styleAnchorPending={styleAnchorPending}
            styleAnchor={styleAnchor}
            worldEnabled={worldEnabled}
            setWorldEnabled={setWorldEnabled}
          />
            <div className="relative h-full w-full">
              <PictureLayers
                page={page}
                clipState={clipState}
                imgRef={imgRef}
                morphFx={morphFx}
                setImgFailed={setImgFailed}
                progressiveDraft={progressiveDraft}
                phase={phase}
                clipStatus={clipStatus}
                editMode={editMode}
                setMorphFx={setMorphFx}
                pending={pending}
                spatialMotion={spatialMotion}
                strokeState={strokeState}
                editDragRect={editDragRect}
                editRegionDisplayRect={editRegionDisplayRect}
                imageDataUrl={page.imageDataUrl}
              />
              <EditVerdicts
                editVerdictChip={editVerdictChip}
                setEditVerdictChip={setEditVerdictChip}
                selectFromMap={selectFromMap}
                page={page}
                setPage={setPage}
                setHistory={setHistory}
                setError={setError}
              />
              <PointerMarks
                imgFailed={imgFailed}
                hoverPos={hoverPos}
                phase={phase}
                editMode={editMode}
                clipStatus={clipStatus}
                clickRipple={clickRipple}
                blankTap={blankTap}
                hintPrompt={hintPrompt}
                setHintPrompt={setHintPrompt}
                clickDetail={clickDetail}
                setClickDetail={setClickDetail}
                imgRef={imgRef}
              />
              <WorldLayers
                page={page}
                phase={phase}
                clipStatus={clipStatus}
                worldEnabled={worldEnabled}
                worldState={worldState}
                geoMap={geoMap}
                imgRef={imgRef}
                entityChipsEnabled={entityChipsEnabled}
                setCodexOpen={setCodexOpen}
                routeDrawOn={routeDrawOn}
                setRouteDrawOn={setRouteDrawOn}
                sessionId={sessionId}
                worldDomLabels={worldDomLabels}
                geoOverlayOn={geoOverlayOn}
                localizeCurrentNode={localizeCurrentNode}
                localizeStatus={localizeStatus}
              />
            </div>

            <FigureFooter
              page={page}
              beaconsHidden={beaconsHidden}
              clipStatus={clipStatus}
              history={history}
              selectFromMap={selectFromMap}
              pending={pending}
              phase={phase}
              statusMsg={statusMsg}
              localizeStatus={localizeStatus}
              localizeCurrentNode={localizeCurrentNode}
              setLocalizeStatus={setLocalizeStatus}
              clipState={clipState}
              editMode={editMode}
              editInstruction={editInstruction}
              setEditInstruction={setEditInstruction}
              submitEdit={submitEdit}
              t={t}
              editFormStyle={editFormStyle}
            />
          </div>
          {!onSheet && imageTools}
        </figure>
        </BookPage>
        {onSheet && imageTools}
        </>
      ) : pending ? (
        <BookPage title={pending.title} lesson={pending.lesson} empty number={1} busy onWord={openWord}>
          <div className="relative aspect-[16/9]"><EmptyPicture strokes={pending.strokes} /></div>
        </BookPage>
      ) : resuming || resumeError ? null : phase !== "generating" &&
        history.items.length === 0 &&
        styleAnchor === null &&
        !styleGalleryDismissed ? (
        <StyleGallery
          onPick={(presetId) => {
            setFromPreset(presetId);
            dismissStyleGallery();
          }}
          onSkip={dismissStyleGallery}
        />
      ) : phase === "generating" ? (
        <div className="flex h-[60dvh] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--color-ink)]/30 text-center opacity-70">
          <p>{statusMsg ?? "Generating first page..."}</p>
          <WaitingTime />
        </div>
      ) : (
        <div className="py-6 text-center">
          <ExamplePages />
          <p className="mt-6 text-sm opacity-70">
            Or{" "}
            <button
              type="button"
              className="underline"
              onClick={() => fileInputRef.current?.click()}
            >
              upload an image
            </button>{" "}
            or drag one anywhere on this page.
          </p>
        </div>
      )}

      {STREET_WALK_ENABLED && page?.nodeId && page.imageDataUrl && page.sceneView?.level === "street" && (
        <StreetWalkPlayer key={page.nodeId} nodeId={page.nodeId} imageUrl={page.imageDataUrl} title={page.title} disabled={phase === "generating" || spatialPending || isFailedCheckPage(page)}/>
      )}

      {page?.nodeId && (
        <div className="flex flex-col items-center gap-1 text-xs">
          <div className="flex max-w-full flex-wrap items-center justify-center gap-2 opacity-60">
            <span className="min-w-0 break-all">
              Permalink: <code>/n/{page.nodeId}</code>
            </span>
            <button
              type="button"
              onClick={() => {
                if (page?.nodeId) void copyPermalink(page.nodeId);
              }}
              title="Copy a link anyone can open to explore this world"
              className="rounded-full border border-[var(--color-ink)]/30 px-2.5 py-0.5 font-medium opacity-100 transition hover:bg-[var(--color-ink)]/10"
            >
              🔗 Share
            </button>
          </div>
          {shareNote && (
            <span role="status" className="text-[var(--color-ink)]/80">
              {shareNote}
            </span>
          )}
        </div>
      )}

      {quickbarOpen && (
        <Quickbar
          query={quickbarQuery}
          setQuery={setQuickbarQuery}
          items={history.items}
          onPick={(id) => {
            setQuickbarOpen(false);
            setQuickbarQuery("");
            selectFromMap(id);
          }}
          onClose={() => {
            setQuickbarOpen(false);
            setQuickbarQuery("");
          }}
        />
      )}

      {helpOpen && <HelpOverlay onClose={() => setHelpOpen(false)} />}
      <CodexPanel
        open={codexOpen}
        onClose={() => setCodexOpen(false)}
        entities={worldState.entities}
        loading={worldState.loading}
        error={worldState.error}
        chipsEnabled={entityChipsEnabled}
        onToggleChips={() => setEntityChipsEnabled((v) => !v)}
        overrideEnabled={worldState.overrideEnabled}
        onMutate={mutateGeometry}
        onGeoChanged={refreshOutdated}
        geoEditSessionId={sessionId}
        geoEditPrefill={geoEditPrefill}
        onGeoApplyToImage={geoApplyToImage}
        onInspectPlace={entityId => {
          const place = geoMap.entities.find(e => e.kind === "place" && e.entity_id === entityId);
          if (!place) return;
          if (noteDirty.current && !window.confirm("Discard unsaved note changes?")) return;
          setSelectedPlaceId(place.id); setCodexOpen(false); setInspectorOpen(true);
        }}
      />

      {/* Hide the coach while the Around tray is open — both are pinned to
          bottom-centre, so they'd overlap; mid-bloom the hint is noise anyway.
          It returns when the tray is closed. */}
      {mounted &&
        !quiet &&
        !resuming &&
        !resumeError &&
        !helpOpen &&
        !bloom &&
        !coachDismissed &&
        ((coachEnabled &&
          history.items.length === 0 &&
          phase !== "generating") ||
          (phase === "ready" && history.items.length <= 1)) && (
          <FirstRunCoach
            onShowHelp={() => setHelpOpen(true)}
            worldHint={worldEnabled}
            enterHintActionable={ENTER_COACH_ENABLED}
            variant={
              coachEnabled && history.items.length === 0 ? "pre" : "post"
            }
            onDismiss={dismissCoach}
          />
        )}

      {scrubberOpen && page?.imageDataUrl && history.trail.length > 1 && (
        <TimeScrubber
          frames={history.trail
            .map((id) => history.items.find((p) => p.nodeId === id))
            .filter((p): p is Page => Boolean(p))
            .map((p) => ({
              nodeId: p.nodeId ?? "",
              imageDataUrl: p.imageDataUrl,
              title: p.title,
            }))}
          currentIdx={history.trailIdx}
          onJump={navigateToTrailIdx}
          onClose={() => setScrubberOpen(false)}
        />
      )}

      {bloom && (
        <NeighbourTray
          items={bloom.items}
          total={bloom.total}
          done={bloom.done}
          failed={bloom.failed}
          onPick={(item) => {
            if (item.nodeId) window.location.href = playNodeUrl(sessionId, item.nodeId);
          }}
          onClose={closeBloom}
        />
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.xPx}
          y={contextMenu.yPx}
          extraItems={contextExtraItems}
          beaconsHidden={beaconsHidden}
          canCopy={!!page?.nodeId}
          canPrune={
            !!page?.nodeId &&
            history.items.some((p) => p.nodeId === page?.nodeId)
          }
          canSavePostcard={!!page?.nodeId}
          onCopyPermalink={() => {
            if (page?.nodeId) void copyPermalink(page.nodeId);
            setContextMenu(null);
          }}
          onSavePostcard={() => {
            if (page?.nodeId) {
              window.open(`/api/postcard/${page.nodeId}?download=1`, "_blank");
            }
            setContextMenu(null);
          }}
          onDownloadImage={() => {
            if (page?.nodeId) {
              window.open(`/api/image/${page.nodeId}?download=1`, "_blank");
            }
            setContextMenu(null);
          }}
          onCopyImage={() => {
            if (page?.nodeId) void copyImage(page.nodeId);
            setContextMenu(null);
          }}
          onPrune={() => {
            setContextMenu(null);
            if (!page?.nodeId) return;
            const targetId = page.nodeId;
            const children = branchIds(history.items, targetId).size - 1;
            if (
              children > 0 &&
              !window.confirm(
                `Remove this branch and ${children} child page(s) from history? Persisted pages stay on disk.`
              )
            )
              return;
            setHistory((prev) => withoutPages(prev, branchIds(prev.items, targetId)));
          }}
          onToggleBeacons={() => {
            setBeaconsHidden((h) => !h);
            setContextMenu(null);
          }}
          onClose={() => setContextMenu(null)}
        />
      )}

      <DebugHud />
      {inspectorOpen && <PlaceInspector sessionId={sessionId} places={geoMap.entities.filter(e => e.kind === "place" && !(e.scene_id && e.parent_id))} pages={history.items} selectedId={selectedPlaceId} onSelect={setSelectedPlaceId} onClose={closeInspector} onOpen={id => { if (closeInspector()) selectFromMap(id); }} onEnter={(place, fresh) => { void enterInspectedPlace(place, fresh); }} onSaved={async () => { await geoRefetch(); await refreshWorldState(); await refreshOutdated(); }} busy={phase === "generating"} notesEnabled={creatorOwned} onNoteDirtyChange={setNoteDirty} />}
      {placeChoice && <div role="dialog" aria-label="Choose a place" className="fixed bottom-4 left-1/2 z-[65] w-[min(340px,92vw)] -translate-x-1/2 rounded-lg border border-[var(--color-edge)] bg-[var(--color-canvas)] p-3 shadow-xl">
        <h2 className="mb-2 text-sm font-medium">Choose a place</h2>
        {placeChoice.places.map(p => <button key={p.id} className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-emerald-600/15" onClick={() => { placeIntentRef.current = { id: p.id, newView: false }; const point = placeChoice.click; setPlaceChoice(null); dispatchTapAt(point.x_pct, point.y_pct); }}>{p.label}</button>)}
        <button className="mt-2 text-sm" onClick={() => setPlaceChoice(null)}>Cancel</button>
      </div>}

      {/* Both navigation overlays occupy the bottom edge; keep the active
          scrubber unobstructed, including its close button on narrow screens. */}
      {!quiet && viewMode !== "map" && !scrubberOpen && history.items.length >= 2 && (
        <SessionMinimap
          pages={history.items
            .filter((p): p is Page & { nodeId: string } => Boolean(p.nodeId))
            .map((p) => ({
              nodeId: p.nodeId,
              parentId: p.parentId ?? null,
              imageDataUrl: p.imageDataUrl,
              title: p.title,
              ...(p.clickInParent ? { clickInParent: p.clickInParent } : {}),
              ...(p.relation ? { relation: p.relation } : {}),
            }))}
          activeNodeId={page?.nodeId ?? null}
          onExpand={() => setViewMode("map")}
          onJump={selectFromMap}
        />
      )}
    </main>
  );
}
