# Architecture

Map of how the openflipbook codebase fits together. Read this before
adding a new file. The repo is small but the play surface is dense, and
"where does this live" answers are rarely obvious from the file tree.

## Two apps, one repo

```
apps/web/             Next.js 15 app (landing, /play, /n/:id, /atlas, /status)
apps/modal-backend/   FastAPI on Modal — SSE generate, click VLM
packages/config/      Shared TS types (GenerateEvent, GenerateRequestBody, …)
infra/                Mongo doc-shape notes
docs/                 You are here
scripts/perfbudget/   Playwright-driven perf-budget harness (label-gated CI)
scripts/record-demo/  Playwright recorder for the README demo gif
```

Web talks to the backend exclusively via SSE / JSON over `/api/*` Next
routes that proxy to `MODAL_API_URL`. There is no direct browser →
backend link.

## The play surface

`/play` is the only page that's grown a real internal architecture.
Everything else is a thin Next.js page.

### Layer cake

```
apps/web/app/play/page.tsx       orchestrator: wires everything together
        ↑
  ┌─────┴─────┐
  hooks/      components/PlayPage/
  state +     pure visual building blocks
  effects     (no closure capture of orchestrator state)
  ↑
  lib/
  pure helpers (trace, image-click math, layout math, i18n)
```

**Rule of thumb when adding code to `/play`:**

| It is mostly | Put it in |
| --- | --- |
| Pure JSX with props in, no React state, no hooks | `components/PlayPage/` |
| State + effects (ref shape, localStorage, listener install) | `hooks/` |
| Pure function over inputs (math, parsing, formatters) | `lib/` |
| Wiring / orchestration of multiple hooks together | `app/play/page.tsx` |

### `apps/web/hooks/`

Each hook owns one bounded concern. Hooks must not import each other —
the orchestrator (`page.tsx`) is the only place that composes them.

- `usePersistedTier` — `useImageTier`, `useVideoTier`. localStorage round-trip + first-run guard. The pro-tier console warning lives here too because it's tier-specific.
- `usePersistedLocale` — `outputLocale` + reflects `<html lang>` and `dir=rtl`.
- `usePersistedTheme` — `theme` + reflects `<html data-theme>`. First-run guard skips the post-mount write so it doesn't clobber the pre-paint attribute set by `public/theme-init.js`.
- `useStyleAnchor` — load/save the session's pinned style by `sessionId`; `togglePin(page)` owns the `/api/resolve-click` round-trip.
- `useTraceEmitter` — `bindTrace(id, {announce})` dedupes the "I just minted a new trace id" trio: push to `setLastTrace` for the HUD, optionally emit `sse:status` request marker.
- `useImageMorph` — `morphFx` state + the `Image().decode()` pre-flip effect. Caller is responsible for setting morphFx when a click fires; the hook handles `wait → reveal`.
- `usePrefetchCache` — refs + `bucketKey` (3% grid → ~1100 cells/page) + `clearTimer` + `reset`. Owns the storage shape; the orchestrator still owns the precompute / hover-debounce effects (those need `page`, `phase`, `generate` from the orchestrator).
- `useKeyboardShortcuts` — global keydown listener with one bool `anyOverlayOpen` and a flat handler interface. Modifier rule (skip on Cmd/Ctrl/Alt) keeps DevTools/copy/paste reachable.
- `FirstRunCoach` visibility — orchestrator-gated in `page.tsx` (shown until the first tap-child; optional pre-gen hint when `NEXT_PUBLIC_ON_RAMP_COACH` is on).

### `apps/web/components/PlayPage/`

All pure-visual primitives for the play surface. Each takes plain
props, has no state of its own beyond UI-local refs (`Quickbar`'s focus
ref), and no closure over orchestrator data.

- `QueryToolbar` — the box for a question, the price, the upload, and the Settings button (locale, theme, image-tier, speed, World Mode). Before the first page it is a big sheet of paper. On a page that explains, the page's own tools also wait for Settings.
- `MorphImagePair` — the two `<img>` layers used during a scale-from-origin morph (outgoing prevImg + incoming nextImg).
- `StrokeOverlay` — dual-polyline (white halo + red) for the Shift-drag scribble. Returns null for <2 points.
- `HoverCrosshair` — custom red-on-white pointer marker over the image (replaces `cursor-none`).
- `ClickRipple` — animated focus ring at the last click coords during a generation.
- `BranchBeacons` — pill markers at click coords where a child page already exists.
- `GeneratingBanner` — bottom-of-canvas pill showing the current SSE stage.
- `EditForm` — the inline edit-mode form (instruction input + apply).
- `ImageFailedOverlay` — shown when `<img onError>` fires.
- `DragDropOverlay` — full-screen drop hint.
- `Quickbar` — `/`-keyboard quickbar (filters trail, Enter picks top match).
- `HelpOverlay` — `?` modal listing every shortcut.
- `ContextMenu` — right-click page menu (copy permalink / toggle beacons / prune branch).
- `FirstRunCoach` — bottom-of-page hint chip surfaced once per browser.

These parts make the screen of `page.tsx`. A few own a small state or a request that nobody else needs, for example `EditVerdicts` and `PageContextMenu`.

- `TopLinks` — the links of the page: my worlds, the studio, sketch, the notebook and the gallery.
- `PageNotices` — the messages above the page: saved worlds, uploads, errors, and pictures that were not added.
- `HistoryBar` — where the reader is, and the ways from here: the trail, back and forward, the map.
- `WorldTools`, `ClipTools` — the buttons below or on the picture.
- `FigureBadges`, `PictureLayers`, `EditVerdicts`, `PointerMarks`, `WorldLayers`, `FigureFooter` — the picture, from the corners to the lower edge.
- `PageContextMenu`, `PlaceChoice` — the right-click menu, and the question when one tap can mean two places.
- `SessionMaps`, `PermalinkRow`, `StartScreen` — the maps of the session, the address of the page, and what shows before the first page.

### `apps/web/lib/`

Pure helpers, easy to unit-test.

- `trace.ts` — `newTraceId`, the HUD pubsub (`emit` / `on`), `mark` / `measure`. **Single-source-of-truth for tracing**; do not reimplement.
- `image-click.ts` — `normalizeClickOnImage` (letterbox math), `summarizeStroke`, `annotateClickPoint` / `annotateStroke` (canvas re-encode + crosshair / polyline).
- `i18n.ts` — locale tables, `getStrings`, `isRTL`, `resolveOutputLocale`.
- `world-layout.ts` — branching-tile layout math for the world-map view.
- `db.ts` — Mongo client; only used in `/api/*` route handlers.
- `r2.ts` — S3 client for Cloudflare R2.
- `env.ts` — env-var validation.
- `examples.ts` — the finished pages of the start page and of the empty Play page. `/play?example=<id>` opens one as page 1 of a new book, without a model call (`app/play/_lib/start-question.ts`). The pictures are in `public/examples`.
- `lesson-words.ts` — which page a word opens (`wordPage`), and which word a tap in the drawing means (`wordAt`). `/api/nodes/<id>/spots` asks the backend once where the things of a page are and where their names go, and saves that with the page.
- `book-page.ts` — asks the backend about the stored picture of a page. Two addresses use it: `/api/nodes/<id>/spots` (where the names are) and `/api/nodes/<id>/loop` (the clip of a page that moves).
- `embed.ts` — the oEmbed URL grammar (`parseEmbedTarget`) + iframe snippet builder for the embeddable world viewer.
- `tour.ts` — turns a session's node graph into the tour camera script (DFS creation order; descend edges dive at `click_in_parent`).
- `fork.ts` — session deep-copy with node-id reminting; carries the loud COPIED/SKIPPED collection inventory.
- `view-verdict.ts` — render-receipt display copy (never raw-number scolding).

### `apps/web/app/play/page.tsx`

The orchestrator, about 1,600 lines. It holds the state that more than one hook or part needs, calls the hooks, and names the parts of the screen. Of the markup, only the frame of the picture and the Edit button are still here.

| Work | Home |
| --- | --- |
| Order a page and read the answer | `_hooks/usePlayGenerate.ts`, `_lib/generate-stream.ts` |
| Tap, stroke, hover | `_hooks/usePlayImageInteractions.ts` |
| Question box, upload, area edit | `_hooks/usePlayUploadsAndEdits.ts` |
| Around, outward, localize | `_hooks/usePlayWorldActions.ts` |
| Clips and arrivals | `_hooks/usePlayClipAndDescent.ts`, `_hooks/useMovingPages.ts` |
| Next pages that are written or painted early | `_hooks/usePlans.ts`, `_hooks/usePaintAhead.ts`, `_hooks/usePlayPrecompute.ts` |
| The trail (back, forward, jump), `?continue=`, the open or closed panels | `page.tsx` |

A page that explains has one writer and one painter. The writer (`_LESSON` in `providers/llm/planner.py`, `LLM_LESSON_MODEL`) answers with the title, the text, the labels and `scene`: a description of the picture, with what must be right in it. The painter (tier `lesson` in `providers/model_router.py`) works from this description and paints no words, no arrows and no frames. The next page gets the last picture as a reference, and the writer names the thing that both pages show (`same`) and the new view of it (`view`).

The app writes the names. After the painting is saved, the browser asks `/api/nodes/<id>/spots` once. A vision model finds each thing (`find_labels` in `providers/llm/click.py`), and `providers/label_places.py` puts the names on quiet places, so that no line crosses another one and no name covers a thing. The places are saved with the page. `PictureWords` draws them as type in Play, on the shared page and in the embed. In a small window it shows numbers, and the words below the picture have the same numbers.

Until 31 December 2026 the writer drew a plan with boxes, arrows and words, and the painter painted over it. In a blind test, two markers found remains of the plan on 7 and 9 of 9 pages. So the plan is gone. Pages from that time have their names in the paint. They have no `scene`, and the app leaves their pictures alone.

"Plan ahead" and "Paint ahead" are one hook, `_hooks/usePaintAhead.ts`. "Plan ahead" sends `plan_next` with the order of a page. As soon as this page is written, the backend writes the pages of its first words (`_write_ahead` in `providers/generate_modes/tap.py`) while the painter works. It sends each one as a `planned` event after `final`, so a page never waits for them. A page that came without plans, for example an old one, asks for them with `plan_words`. A tap sends the plan of its word back (`plan`), so only the painter works.

"Paint ahead" sends the same orders that a tap sends, saves their pages and adds them to the book. A tap during the painting joins the running order: the browser splits the answer (`ReadableStream.tee`), so nothing is ordered twice.

"Make it move" is one address and one component. `POST /api/nodes/<id>/loop` orders the clip once, stores it and writes its key into `lesson.loop`. A client cannot set this key. `GET` serves the clip, whole or in parts. `MovingPicture` puts it over the still picture in Play, on the shared page and in the embed. The still picture stays below it, so a tap works as before.

**What can move next:** the trail and `?continue=`. Both read and write `page`, `history` and `phase`, so they need a hook that owns these three. Do it with a green end-to-end run.

## Share surfaces (2026-08)

A world is reachable four ways beyond `/play`, all publish- or link-gated and
all zero-generate (pure hydration of persisted state):

- **`/n/[id]`** — the static share viewer. Carries the render receipt chip
  (`view_verdict`, persisted per node), fork lineage, and the tour / fork /
  continue buttons.
- **`/embed/[sessionId]`** — the read-only navigable viewer for iframes
  (publish-gated; `frame-ancestors *` on this path only). `/api/oembed` is the
  JSON provider; `public/embed.js` is the script wrapper for platforms without
  oEmbed (mounts `/n/` links via the `/embed/_from-node?node=…` sentinel).
- **`POST /api/sessions/[id]/fork`** — deep-copies the session (nodes with
  reminted ids, `world_state` with node-refs remapped in five places,
  `world_map` under the new `_id`); the safer sibling of `?continue=`, which
  grants write access to the original.
- **Tour mode** — `components/tour-player.tsx`, launched from `/n/` and the
  embed header; replays the world's own exploration as a camera script.

Proxy rule (live-caught via `/api/animate`): any web route that forwards an
image REFERENCE upstream must inline our own stored-image URLs first
(`lib/r2.inlineStoredImage`) — hydrated pages carry public URLs, and on the
docker stack those are localhost minio URLs external providers refuse.

## Backend (`apps/modal-backend/`)

```
generate.py        FastAPI app: /sse/generate, /resolve-click, /precompute-candidates,
                   /animate, /health. _event_stream is the orchestrator.
local_server.py    uvicorn driver for `pnpm backend` (no Modal needed).
obs.py             trace_var ContextVar, span() async timer, log() to stdout JSON,
                   sentry-sdk init (no-op without SENTRY_DSN), provider health probes.
providers/         Pluggable. Each module is a small interface with env-driven slugs:
  image.py         fal-ai image gen (tier-aware: nano-banana / nano-banana-pro / seedream)
  image_edit.py    fal-ai edit models
  llm.py           OpenRouter via openai SDK; cache-control, web-search routing
  video.py         fal-ai video (LTX / Wan / LTX-2 per tier)
```

`_event_stream` is the only thing in the backend with real internal
structure. It runs:

1. (tap mode only) `click_to_subject` VLM → resolve subject phrase
2. `plan_page` → page title + image-gen prompt + facts + citations
3. Image generation — with optional progressive draft (fast tier + main tier raced; first one through wins)
4. Final SSE event with the b64 data URL

Between each stage it polls `is_disconnected()` so a client
`AbortController.abort()` actually halts fal/openrouter spend. Errors
surface via `obs.record_error` which both logs and pages Sentry.

## Tracing & observability

Every browser → backend hop carries an `x-trace-id` header. The
backend's `obs.bind_trace` puts it on a `ContextVar` so async
`span()`s log it; the frontend's `lib/trace.ts` HUD pubsub fires events
that the `WaterfallHUD` and `DebugHud` components listen to.

Sentry is wired in both apps but **does nothing without a DSN** — the
SDKs check the env at init and bail. Setting `SENTRY_DSN` enables it
with PII scrubbing on by default.

## Tests

| Layer | Runner | Scope |
| --- | --- | --- |
| `apps/web` unit + component + lib | Vitest + happy-dom (`--no-isolate`) | `lib/*.test.ts`, `hooks/*.test.tsx`, `components/**/*.test.tsx`, `tests/**/*.test.ts` (~290+ files, coverage ratchet 87% lines / 85% functions / 88% branches) |
| `apps/web/scripts` gate & pilot guards | `node --import tsx --test` | `image-led-preview-gate.test.mjs`, `image-led-video-preview-gate.test.mjs`, `quality-pilot-*.test.mjs` |
| `apps/modal-backend` providers | pytest | `tests/test_*.py` (1,770+ unpaid tests, coverage ratchet 88%) |
| `apps/web` golden paths & selfhost | Playwright | `e2e/*.spec.ts` (mock matrix `spatial=0|1` + `scripts/selfhost/check.mjs`) |

Adding a new hook or component: write a test next to it in the same
folder (`Foo.tsx` ↔ `Foo.test.tsx`). The test setup file
(`tests/setup.ts`) installs an in-memory Storage shim — neither happy-dom
nor jsdom returns a real Storage in this stack.

The Playwright suite needs a running stack (`docker compose up -d`) +
real keys; it's gated behind the `e2e:run` PR label so it doesn't burn
fal/openrouter credits on every commit. Same gate exists for
`perfbudget` (label `perf:run`).

## CI

Five jobs in `.github/workflows/ci.yml`:

| Job | Trigger | Does |
| --- | --- | --- |
| `lint` | every push/PR | `pnpm lint` (max 20 warnings) |
| `typecheck` | every push/PR | `tsc --noEmit` across the workspace |
| `test-web` | every push/PR | Vitest |
| `build` | after lint + typecheck | `pnpm --filter @openflipbook/web build` |
| `python-check` | every push/PR | ruff + mypy + pytest |
| `e2e` | label `e2e:run` | docker compose + playwright |
| `perfbudget` | label `perf:run` | docker compose + scripts/perfbudget/run.ts |

Pre-commit (husky + lint-staged) runs ESLint --fix on staged TS/JS and
ruff check --fix on staged Python.

## When you add a new feature

1. Decide which layer it belongs in using the table above.
2. If it needs cross-hook state, add it to `page.tsx` for now and flag the eventual home in a comment — one of the deferred extractions (ImageCanvas, PlayContext) probably owns it long-term.
3. Write a unit test in the same folder if the layer permits (hooks/lib/tests). Skip the unit test for pure visual components if there's nothing branching to assert.
4. Run `pnpm lint && pnpm typecheck && pnpm test` locally.
5. If it touches the backend, also run `pytest` and `ruff check` from `apps/modal-backend/` against a local venv.

## Deferred work (read before starting)

These are intentionally not done — extracting them needs a green
Playwright run for visual / behavioural diff and they're tightly
coupled enough to pull in each other.

- **ImageCanvas** — one component for the `<figure>`. Its layers are parts already. The pointer handlers are in `usePlayImageInteractions`, so a `useAnnotationStroke` hook is what is left.
- **PlayContext** — one owner for `{page, phase, history, error}`, with `useReducer`. The parts then need fewer props.
- **SVG crosshair** — replace the `annotateClickPoint` canvas re-encode with an absolutely-positioned SVG overlay. Saves ~100-200ms/click but changes what the VLM sees, so needs a quality regression check.
- **Mobile gestures** — pinch to focus, two-finger tap = back. Ride along with ImageCanvas since gestures attach to the same surface.
