# openflipbook

> **Ask anything, tap any part, go deeper. Or type a place and walk in it.** openflipbook is an illustrated book that grows while you tap. It runs on your own computer, with your own keys. Every page and place is saved. Open source, inspired by [flipbook.page](https://flipbook.page).

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/eren23/openflipbook?style=social)](https://github.com/eren23/openflipbook/stargazers)
[![Node](https://img.shields.io/badge/node-%3E%3D20-green.svg)](package.json)
[![Next.js](https://img.shields.io/badge/Next.js-15-black.svg)](https://nextjs.org)
[![FastAPI](https://img.shields.io/badge/FastAPI-Modal-009688.svg)](https://modal.com)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

## Demo

**Ask something, tap what you see, go deeper.** The words come first, then the painting, then the names of the parts.

![A typed question about headphones becomes an illustrated page. A tap on the microphone opens the next page, which goes inside the microphone.](docs/images/demo-pages.webp)

**Type a place and walk in it.** The app plans the place in meters, paints it and builds it in 3D. Fly down from the painting, go into houses and meet people who have names. [How that works](docs/WALKABLE_PLACES.md).

![The camera flies from the painting of a desert city, and then of an ice palace, down into the 3D place. After that, people talk on a square.](docs/images/demo-towns.webp)

**Draw a line, and the walk becomes a film.** The app walks along your line with a calm camera, and a video model makes a film of this walk for $1.60 to $2.00.

![A red line grows on a painted city. The 3D walk along this line follows, then a press on the button "Make it a film", then the same walk as an AI film. A slider compares both.](docs/images/demo-film.webp)

The pictures come from the app and its models. For these clips I cut the waits and added the captions, the large button, the comparison and the dive from page to page. In the app, the page turns.

| | Real time | Price, with your own keys |
|---|---|---|
| A page | about 25 seconds | about $0.10 |
| A place | about 6 minutes | about $0.50 |
| A film | 7 to 9 minutes | $1.60 to $2.00 |

The last step of this AI film still ran by hand. The button does that step by itself now. What you make is saved and opens again as it was. A new picture of the same place can still differ from the old one.

More: [World walkthrough](docs/WORLD_WALKTHROUGH.md) | [Place identity and its limits](docs/PLACE_IDENTITY.md) | [Exterior arrivals](docs/EXTERIOR_ARRIVALS.md) | [H3 Max vs LTX transition pilot](docs/research/12-transition-video-pilot.md)

## Why this exists

[flipbook.page](https://flipbook.page) is fun but closed. I wanted the same loop — one image per page, tap to explore — on a stack I actually own: my keys, my storage, my backend. This is that, MIT-licensed, with every piece swappable behind small provider interfaces in `apps/modal-backend/providers/`.

## TL;DR

- **One image per page**, rendered by swappable image providers. Balanced fresh maps currently use Seedream; entered scenes have their own edit-model route. See [image tiers](apps/modal-backend/providers/image.py) and [model routing](apps/modal-backend/providers/model_router.py).
- **Ask a question, read a page.** A question gets a real book page: a title, a drawing with a few labels, and two or three sentences under it. The words are there after about 5 seconds, and the painting about 25 seconds after your question. The model that writes the words also tells the painter exactly what to show. The painter writes no letters: the app puts the names on the picture itself, with a thin line to each thing, so they are always spelled right. Tap a word, a label or any spot in the drawing and the next page goes one level deeper. It knows what you already read, so it does not tell you twice. The page turns like paper, a swipe turns it back, and a shared link reads the same way. The painter gets the picture that you tapped, so the next page shows the same thing.
- **Plan ahead.** On at the start. While the painter still works on your page, the next pages of the first two words are already being written, for about 4 cents in total. Tap one of them and its text is there at once. The painting still needs about 20 seconds, and until then you come closer to the thing that you tapped.
- **Paint ahead.** A switch in Settings, off at the start. While you read, the app paints the pages of the first two words. Tap one of these words, or its thing in the drawing, and the next page is there at once. A page costs $0.11 to $0.16 then, and not $0.09. No page is painted twice, and your spending limits also count here.
- **Make it move.** One button turns the drawing of a page into a 5-second loop of what its text explains: the fire burns, the piston pushes, the wheel turns. The words stay where they are, and a tap still opens the next page. The loop has sound, off at the start. You pay once (about $0.20). Then it stays with the page, also for everybody who gets your link. Not happy with it? The same button makes another one.
- **Start with one box.** The start page asks what you want to know. Six finished pages wait below the box. They open at once, cost nothing, and you can go deeper from there. All switches and extra tools wait behind one Settings button, so you see the book first.
- **Click → next page.** A vision model resolves the clicked region; a planner turns it into the next image request. Current defaults live in the [LLM provider](apps/modal-backend/providers/llm/client.py).
- **Seed from your own image.** Upload / drag-and-drop works as a starting point.
- **Optional animation.** Ambient animation is a one-shot MP4; no GPU required on your side. Arrival transitions use a separate first-and-last-frame model slot. Both cost money when generated, but saved arrival clips replay without another model call.
- **Permalinks.** `/n/:id` hydrates from Mongo + R2 without regenerating.
- **Embeddable worlds.** Publish a world (right-click → Publish) and it becomes frameable: `/embed/:sessionId` is a read-only interactive viewer — tap the dots to walk the already-generated pages, zero model calls, works in any iframe. Platforms that speak oEmbed unfurl `/n/` links into it automatically; everyone else gets the one-line `<script src=".../embed.js">` + `<div data-openflipbook="...">` wrapper. Deployer recipes (Discourse, the oEmbed registry, Iframely/Notion) live in [docs/EMBEDDING.md](docs/EMBEDDING.md).
- **Pin a style.** Carry a saved style reference into subsequent generation requests. The pin persists across reload; the model can still fail to match it.
- **Place Inspector.** Rename mapped places, preserve old names as aliases, lock identity metadata, choose a canonical image crop, and revisit saved views. See [the identity contract](docs/PLACE_IDENTITY.md).
- **Citations.** When the planner runs with `:online`, the source URLs ride through to a tiny `📎` chip in the corner of the page — one click, you can see what it actually read.
- **Shift-drag to circle a region.** Freehand stroke on the image, release, and the next page focuses on what you scribbled. Same VLM as the click path, just more pointed.
- **Time-scrubber (`T`).** Linear film-strip of every page in your trail; drag the scrubber to time-travel through your own exploration.
- **Faster clicks.** As soon as a page renders, the VLM precomputes the 3–4 most clickable regions in the background, so most taps skip the resolve round-trip.
- **Progressive render.** On the balanced/pro tiers the cheap fast model paints a draft in parallel, so you get something on screen seconds before the final lands. Toggle off with `PROGRESSIVE_DRAFT=false` if you'd rather save the extra fal call.
- **Edit a page in place.** Describe a change and the page revises itself instead of spawning a child. With `EDIT_REGION` on you drag the exact region, the mask rides the edit, and a judge scores the result — verdict chip + one-click revert included.
- **World Mode (on by default).** Pages are places: tap a glowing region to *enter* it as a scene, go deeper, ascend back out, or pan to a logical neighbour — all rungs on one metric scale ladder. Every page gets its entities and camera extracted into a live geo overlay and a persistent world map, so revisiting a place brings back *that* place. `WORLD_MODE=false` restores the classic explainer flow, and each session has its own toggle.
- **Critic loop.** Critics score place, camera, and style and can request another attempt. Ordinary loops may keep a below-threshold best attempt. Experimental strict mode instead rejects failed outputs without changing the world, but its judges still have false positives; strict mode remains off by default.
- **BYO keys.** No hosted backend. Clone it, run it, pay your own bills.

```
   ┌────────────────────────┐                  ┌─────────────────────────┐
   │  type query / drop img │                  │  illustrated page       │
   └─────────┬──────────────┘                  └─────────┬───────────────┘
             │                                           │ tap on a region
             ▼                                           ▼
    ┌───────────────────┐   plan page    ┌──────────────────────────┐
    │ OpenRouter planner│ ─────────────▶ │ image provider / router  │
    │ + optional search │                │ renders labelled image  │
    └───────────────────┘                └──────────────┬───────────┘
             ▲                                          │
             │  subject phrase                          │
             │                                          ▼
    ┌────────┴──────────┐    click +    ┌──────────────────────────┐
    │ click vision model│ ◀── image ── │ next page conditioning    │
    │ + world context   │               └──────────────────────────┘
                                                       │
                                                       ▼
                               ┌────────────────────────────────────┐
                               │  optional: Animate toggle          │
                               │  one short clip (fal MiniMax H3)   │
                               └────────────────────────────────────┘

                            persistence: Cloudflare R2 + MongoDB
```

**Read the backstory:** [`docs/STORY.md`](docs/STORY.md) — what we hoped Flipbook would be, what it actually is, and how the internals look once you crack the bundle open.

## Quickstart

To test navigation without API keys or model charges, run `make demo-mock` with Docker. Its placeholder images test the plumbing, not visual quality.

The fastest path — Docker, local Mongo + blob storage, cloud AI (two keys):

```bash
git clone https://github.com/eren23/openflipbook
cd openflipbook

cp .env.example .env          # fill FAL_KEY + OPENROUTER_API_KEY
make demo                     # → http://localhost:3000/play
```

That's it. Mongo, a local S3 store (RustFS), backend, and web all come up wired together. Open [`/status`](http://localhost:3000/status) for a live env check. Full compose reference: [`docs/DOCKER.md`](docs/DOCKER.md).

**The world stuff is the default now** — `make demo` boots with World Mode + scale-ladder navigation on: taps *enter* places, you can go deeper, ascend back out, and pan to neighbours. `WORLD_MODE=false make demo` brings back the classic explainer stack, and `make demo-world` still works (it additionally pins the planner to Gemini).

**Images-only cloud:** `make demo-local` runs the planner + click VLM on local Ollama — only `FAL_KEY` needed (first run pulls multi-GB models; CPU-slow).

**Without Docker:** see [`docs/LOCAL_DEV.md`](docs/LOCAL_DEV.md).

### Hosted setup (Modal + R2)

If you want to deploy the backend to Modal and store blobs on Cloudflare R2 instead of the local stack, you'll also need Mongo/R2 credentials and a Modal token. Walkthrough: [`docs/BYO-KEYS.md`](docs/BYO-KEYS.md).

## What you need (local demo)

| Service | Used for | Variable |
|---|---|---|
| [fal](https://fal.ai/dashboard/keys) | image gen + optional animate | `FAL_KEY` |
| [OpenRouter](https://openrouter.ai/keys) | planning + click VLM + web search | `OPENROUTER_API_KEY` |

Mongo + blob storage run locally in Docker — no cloud accounts required for `make demo`.

## What you need (hosted)

| Service | Used for | Variable |
|---|---|---|
| [fal](https://fal.ai/dashboard/keys) | image gen (nano-banana) + optional animate fallback | `FAL_KEY` |
| [OpenRouter](https://openrouter.ai/keys) | planning + click VLM + web search | `OPENROUTER_API_KEY` |
| [Cloudflare R2](https://dash.cloudflare.com/?to=/:account/r2) | generated-image storage | `R2_*` + `R2_PUBLIC_BASE_URL` |
| MongoDB | node graph + session metadata | `MONGODB_URI`, `MONGODB_DB` |
| [Modal](https://modal.com) | Python backend host | `modal token new` |

Full setup walkthrough: [`docs/BYO-KEYS.md`](docs/BYO-KEYS.md).

## Repo layout

```
apps/
  web/                Next.js 15 app (My Worlds, /play, /n/:id, /status)
  modal-backend/      FastAPI — SSE page gen, click VLM
packages/
  config/             Shared TS types (GenerateEvent, GenerateRequestBody, …)
infra/
  MONGO.md            Document shape + hosting notes
docs/
  STORY.md            What we hoped Flipbook was, vs. what it is
  BYO-KEYS.md         Full credential walkthrough
  DOCKER.md           Compose stack docs
  LOCAL_DEV.md        Running without Docker
```

## Further reading

- **[Creator workspace](docs/CREATOR_WORKSPACE.md)**: saved-world library, reliable resume, private world/place notes, and browser-cookie access limits.
- **[Walk in a place](docs/WALKABLE_PLACES.md)**: type a place. The app plans it from above in meters, paints this plan and builds it in 3D. Walk in its streets, go into houses, fly back up to the picture. This also works with a picture of your own. While you walk, **Paint this view** paints the walls that you see, for about $0.08. The paint stays on the walls, and the painting becomes a new page in Play. The app refuses a painting that moved a wall. Or draw a line between two places and press **Make it a film**: a few minutes and about $1.75 later you have a real-looking film of that walk.
- **[City explorer](docs/CITY_EXPLORER.md)**: a map with landmarks to pan, zoom and search, and a starter city. Off by default.
- **[Create studio](docs/CREATE_STUDIO.md)**: start from an idea, a picture or a drawing. Add pages, camera moves and simple 3D. Off by default.
- **[Current roadmap](docs/ROADMAP.md)** and **[controllable-model report](docs/research/15-controllable-model-landscape.md)** — priorities, tested evidence, model options, and decision gates for arrivals and spatial movement.
- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — code layout, where things live, how the play surface is split into hooks vs components vs lib.
- **[docs/STORY.md](docs/STORY.md)** — the backstory + reverse-engineered LTXF protocol.
- **[docs/BYO-KEYS.md](docs/BYO-KEYS.md)** — credential + deploy walkthrough.
- **[docs/DOCKER.md](docs/DOCKER.md)** — compose stack reference.
- **[docs/LOCAL_DEV.md](docs/LOCAL_DEV.md)** — running without Docker.
- **[docs/TESTING.md](docs/TESTING.md)** — the free gates + the paid eval benches (scenario lab, layout/style A/Bs, reconstruction bench).
- **[infra/MONGO.md](infra/MONGO.md)** — document shape + index layout.

## Contributing

PRs welcome. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for ground rules (BYO-keys stays BYO-keys, one image per page, no vendored Flipbook source) and local setup. Security issues: [`SECURITY.md`](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Eren Akbulut.

## Credits

The original paradigm, `anchor_loop` trick, and LTX-2 streaming engine are the work of [Zain Shah](https://x.com/zan2434), [Eddie Jiao](https://x.com/eddiejiao_obj), and [Drew Carr](https://x.com/drewocarr) on Flipbook. This repo is an independent open-source re-implementation written from public bundle inspection — no Flipbook source code is used.
