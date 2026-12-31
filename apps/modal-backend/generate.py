"""Endless Canvas — page generation service (FastAPI on Modal).

Exposes `POST /sse/generate` as an SSE stream. The Next.js web app proxies to
this endpoint. Flow:

1. If `mode == "tap"`, resolve click coords to a subject phrase via the VLM.
2. Plan the page (title, prompt, facts) via the text LLM with optional
   `:online` web search.
3. Call fal-ai nano-banana with the composed prompt.
4. Emit SSE events: `progress` (placeholder, for future progressive models)
   and `final` with the base64 JPEG and metadata.
"""

from __future__ import annotations

import asyncio as _asyncio
import base64
import contextlib
import hashlib
import json
import os
import threading as _threading
import time as _time_mod
from collections import OrderedDict
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import TYPE_CHECKING, Any, Literal, cast

import modal

if TYPE_CHECKING:
    # Type-only — the providers are imported lazily at the call sites (Modal cold
    # start cost), but mypy needs the shapes to check the geometry boundary and the
    # render/edit-loop accumulators. The geometry TypedDict is aliased to avoid
    # clashing with this module's Pydantic `ProjectedEntity` wire model (same shape;
    # model_dump() yields the TypedDict).
    from providers.detector import Detection
    from providers.geometry import ProjectedEntity as ProjectedEntityDict
    from providers.judge import JudgeResult
    from providers.prompt_library.types import ViewSpec as ViewSpecDict
    from providers.view_estimator import ViewEstimate
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from _env import env_flag
from providers.camera_motion import router as motion_router
from providers.city_build import router as city_router
from providers.illustration_generation import router as illustration_router
from providers.image_led_walk import router as image_led_walk_router
from providers.material_generation import router as material_router
from providers.mesh_generation import router as mesh_router
from providers.place_build import router as place_build_router
from providers.scene_edit import router as scene_edit_router

APP_NAME = "openflipbook-generate"

# Modal kills the container at this wall-clock limit — the render/edit loops
# derive their cumulative deadline from it so a long critic-retry enter always
# finishes with its best attempt instead of dying at the edge as a 502.
INGRESS_TIMEOUT_S = 900

image = (
    modal.Image.debian_slim(python_version="3.12")
    .pip_install_from_requirements("requirements.txt")
    .add_local_python_source("providers")
    .add_local_python_source("city")
    .add_local_python_source("obs")
    .add_local_python_source("_env")
)

secrets = [
    modal.Secret.from_name(
        "openflipbook-secrets",
        required_keys=["FAL_KEY", "OPENROUTER_API_KEY"],
    )
]

app = modal.App(APP_NAME, image=image)
fastapi_app = FastAPI(title="Endless Canvas — generate")
fastapi_app.include_router(city_router)
fastapi_app.include_router(mesh_router)
fastapi_app.include_router(material_router)
fastapi_app.include_router(illustration_router)
fastapi_app.include_router(image_led_walk_router)
fastapi_app.include_router(motion_router)
fastapi_app.include_router(place_build_router)
fastapi_app.include_router(scene_edit_router)

# ── Public-deploy safety (Wave 5; all default OFF) ───────────────────────────
SHARED_TOKEN_HEADER = "x-openflipbook-token"


@fastapi_app.middleware("http")
async def _shared_token_gate(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    """SHARED_TOKEN (env, unset = open): when set, every endpoint except
    /health requires the matching header. The web's server-side proxies
    inject it (lib/modal.modalAuthHeaders); browsers never hold the token."""
    token = os.environ.get("SHARED_TOKEN")
    if (
        token
        and request.url.path != "/health"
        and request.headers.get(SHARED_TOKEN_HEADER) != token
    ):
        return JSONResponse({"error": "unauthorized"}, status_code=401)
    return await call_next(request)


def _client_ip(req: Request) -> str:
    forwarded = req.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    # getattr: a malformed/mocked request may lack `.client` — never crash the
    # rate-limit pre-flight over a missing attribute (it just buckets as anon).
    client = getattr(req, "client", None)
    return client.host if client else "unknown"


def _rate_limited(req: Request) -> JSONResponse | None:
    """RATE_LIMIT_RPM (env, 0/unset = off): per-IP token bucket on the
    spendy endpoints. Returns the 429 to send, or None to proceed."""
    from providers import ratelimit

    if ratelimit.allow(_client_ip(req)):
        return None
    return JSONResponse(
        {"error": "rate limited — slow down (RATE_LIMIT_RPM)"}, status_code=429
    )


def _paid_guard(
    req: Request, trace_id: str, session_id: str | None = None
) -> JSONResponse | None:
    """Pre-flight for the NON-streaming paid endpoints (extract / edit / plan /
    precompute): per-IP rate limit + the daily/session spend cap. The streaming
    /sse/generate path has its own inline gate. Returns the response to send, or
    None to proceed. Both controls default off (env unset)."""
    limited = _rate_limited(req)
    if limited is not None:
        return limited
    from providers import spend

    reason = spend.over_cap(session_id)
    if reason is not None:
        return JSONResponse(
            {
                "error": f"spend cap reached — {reason}. "
                "Raise/unset MAX_DAILY_SPEND / MAX_SESSION_SPEND to continue.",
                "trace_id": trace_id,
            },
            status_code=429,
            headers={"X-Trace-Id": trace_id},
        )
    return None


class Click(BaseModel):
    x_pct: float = Field(ge=0.0, le=1.0)
    y_pct: float = Field(ge=0.0, le=1.0)


class EditRegion(BaseModel):
    """The drag-selected area of a mask-scoped edit (EDIT_REGION), normalized
    to natural-image space. Mirrors `edit_region` on the TS request body; the
    mask PNG is authoritative for the model, this box scopes the judge crop."""

    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)
    w: float = Field(gt=0.0, le=1.0)
    h: float = Field(gt=0.0, le=1.0)


class WorldContextEntity(BaseModel):
    id: str
    kind: str
    name: str
    aliases: list[str] = Field(default_factory=list)
    appearance: str
    # The saved look of the inside of a place, reused when it is entered again.
    interior_appearance: str | None = None
    reference_image_url: str | None = None
    # Mirrors EntityState in packages/config: a key/value bag whose values are
    # primitives only (door=open, lantern=lit, mira_present=true). The tightened
    # union (not dict[str, Any]) keeps the TS<->Py schema-parity check meaningful.
    state: dict[str, str | int | float | bool] = Field(default_factory=dict)
    # Optional geometric size carried from the entity's WorldEntityGeo so
    # the planner can keep recurring entities at a consistent relative scale.
    # Mirrors the TS `footprint?: {w,d}` / `height?` (schema-parity gated).
    footprint: dict[str, float] | None = None
    height: float | None = None
    # Compass phrase from the entity's top-level map geo ("the north-west of
    # the map") — the spatial half of continuity. Rendered as a fixed-position
    # instruction so landmarks stop relocating between pages (the palace-on-
    # the-riverbank drift). Omitted → appearance-only continuity, as today.
    location_hint: str | None = None


# Geometric world model — Pydantic mirrors of the packages/config TS shapes.
# Must stay in field-parity with index.ts; the schema-parity check guards drift.
class WorldVec2(BaseModel):
    x: float
    y: float


class ObserverPose(BaseModel):
    pos: WorldVec2
    eye_height: float
    gaze: float
    pitch: float = 0.0
    fov: float


class MapCrop(BaseModel):
    x: float
    y: float
    w: float
    h: float


class ViewSpec(BaseModel):
    """Render-intent camera spec (the view grammar), persisted on SceneView.

    Distinct from the view ESTIMATOR's read-out of a generated image
    (view_estimator.ViewEstimate); the estimator's "perspective" maps to
    "eye_level" here via prompt_library.policy. Absent on legacy nodes ⇒ the
    pre-grammar hardcoded behavior, byte-identical."""

    projection: str  # top_down | oblique | isometric | eye_level
    pitch_deg: float | None = None
    azimuth_deg: float | None = None
    # Qualitative register ("ground"/"eye"/"rooftop"/"aerial") or metric height.
    camera_height: str | float | None = None
    fov_deg: float | None = None
    source: str = "policy"  # policy | user | estimated


class SceneView(BaseModel):
    node_id: str
    level: str
    observer: ObserverPose | None = None
    map_crop: MapCrop | None = None
    # Closeup rung (tap descent ladder): this frame is a TIGHT zoom on
    # focus_id — the next tap on that entity transitions (enters) instead of
    # zooming again. Mirrors the optional TS field (schema-parity gated).
    closeup: bool | None = None
    # The entity you ENTERED to get here (the tapped place's geo id). geo-tap.ts
    # sets it and the extract route reads it to anchor the child frame; without
    # it the field was silently dropped on validation, breaking the round-trip.
    focus_id: str | None = None
    # Coarse SCALE_LADDER rung for this view (B2 scale navigation). Mirrors the
    # optional `scale_tier?` on the TS SceneView; a free str so the ladder lives
    # in one place (packages/config).
    scale_tier: str | None = None
    # The deliberate camera for this render (the view grammar). None ⇒ legacy.
    view: ViewSpec | None = None
    # How many times this place has already been entered (the client's revisit
    # count). >0 rotates the scene camera to another angle under
    # ENTER_AZIMUTH_ROTATE; None/0 is byte-identical. Mirrors the optional TS
    # `enter_index?` (schema-parity gated).
    enter_index: int | None = None
    # The entered place's FORM ("interior" on INTERIOR_ENTERS arrivals).
    # Mirrors the optional TS `place_form?` (schema-parity gated); without it
    # Pydantic silently dropped the field on validation — the focus_id class.
    place_form: str | None = None


class ProjectedEntity(BaseModel):
    id: str
    label: str
    x_pct: float
    y_pct: float
    w_pct: float
    h_pct: float
    depth: float
    h_pos: str
    v_pos: str
    size: str


class TrailPage(BaseModel):
    """A page that the reader has read on the way here: the saved words of a page that explains."""

    title: str
    text: str
    labels: list[str] = Field(default_factory=list)
    drawing: str = Field(default="", max_length=20000)  # its pencil plan, only of the last page


class PlannedPage(BaseModel):
    """A page that is written and not painted yet."""

    page_title: str = Field(max_length=300)
    text: str = Field(max_length=2000)
    labels: list[str] = Field(default_factory=list, max_length=12)
    style: str = Field(default="", max_length=1000)
    drawing: str = Field(default="", max_length=20000)
    prompt: str = Field(default="", max_length=8000)
    same: str = Field(default="", max_length=600)
    view: str = Field(default="", max_length=400)
    author: str = Field(default="", max_length=120)


class LayoutLegendItem(BaseModel):
    color: str = Field(max_length=20)
    label: str = Field(max_length=120)


class PlaceReferenceBox(BaseModel):
    x_pct: float = Field(ge=0, le=1, allow_inf_nan=False)
    y_pct: float = Field(ge=0, le=1, allow_inf_nan=False)
    w_pct: float = Field(gt=0, le=1, allow_inf_nan=False)
    h_pct: float = Field(gt=0, le=1, allow_inf_nan=False)


class PlaceRenderReference(BaseModel):
    geo_id: str
    label: str
    visual: str
    image_data_url: str
    bbox: PlaceReferenceBox
    provenance: dict[str, str] | None = None


# Most reference pictures one request may carry, and which are dropped last.
MAX_CONDITION_IMAGES = 4
_CONDITION_PRIORITY = ("region", "identity", "city_crop", "layout", "style")


class GenerateBody(BaseModel):
    target_geo_id: str | None = None
    place_reference: PlaceRenderReference | None = None
    strict_world: bool = False
    capture_evidence: bool = False
    arrival_intent: Literal["exterior", "interior"] | None = None
    query: str
    aspect_ratio: str = "16:9"
    web_search: bool = True
    session_id: str
    current_node_id: str = ""
    mode: str = "query"
    image: str | None = None
    parent_query: str | None = None
    parent_title: str | None = None
    click: Click | None = None
    click_hint: str | None = None
    image_tier: str | None = None
    image_model: str | None = None
    # Per-request loop control (the speed preset). Absent -> today's env
    # defaults, byte-identical. verify=False skips the judged loops for this
    # request (the proven one-shot paths, user-chosen); max_attempts clamps
    # to the loops' hard cap server-side.
    max_attempts: int | None = None
    verify: bool | None = None
    skip_draft: bool = False
    edit_instruction: str | None = None
    sketch_input: dict[str, Any] | None = None
    # Mask-scoped edit (EDIT_REGION, default off): an opaque PNG data URL at
    # the page's natural dims, WHITE = edit / black = keep, plus the selection
    # box that produced it. Absent -> the legacy whole-image edit path,
    # byte-identical to today.
    edit_mask: str | None = None
    edit_region: EditRegion | None = None
    output_locale: str | None = None
    prefetched_subject: str | None = None
    prefetched_style: str | None = None
    prefetched_subject_context: str | None = None
    # The prefetch's enter_as classification (scene|submap|explainer) — lets a
    # warm classic tap route to the faithful zoom (TAP_ZOOM_CONTINUE) without a
    # second resolve. Whitelist-mapped in tap.py; anything else is ignored.
    prefetched_enter_as: str | None = None
    # The prefetch's place_form (interior|complex|landscape|generic) — lets a
    # warm tap keep the cold tap's enter behavior (INTERIOR_ENTERS renders the
    # interior). Whitelist-validated in tap.py; anything else is ignored.
    prefetched_place_form: str | None = None
    # World Mode semi-autonomy already resolved the tap client-side; this carries
    # the resolver's spatial-anchor note back so the planner can keep the
    # entered place's neighbours where the parent map had them.
    prefetched_surroundings: str | None = None
    # Sightline-culled surroundings (client geometry: the observer pose's view
    # frustum decided what is in sight). When true, prefetched_surroundings is
    # VIEW-relative (frame positions, not map bearings) and surroundings_behind
    # lists the mapped landmarks that are NOT visible — banned from the
    # backdrop by name. Absent -> legacy map-bearing wording (parity).
    surroundings_pov: bool = False
    surroundings_behind: str | None = None
    # Multi-turn refer (SAMA / MM-Conv pattern): when the user rejects a
    # resolved subject and taps again nearby, the client forwards the
    # rejected phrase so the VLM picks something different.
    prior_rejected_subject: str | None = None
    session_style_anchor: str | None = None
    # World-memory continuity. Web proxy resolves a slim slice of the session's
    # registry before forwarding; planner injects each entity's `appearance`
    # into the image prompt so recurring characters / places stay visually
    # consistent across pages. Capped server-side.
    world_context: list[WorldContextEntity] = Field(
        default_factory=list, max_length=16
    )
    # Image conditioning — ordered reference data URLs (region crop → parent →
    # anchor) the generator blends so the page stays in the same world.
    # `condition_roles` labels each url in order. Built client-side. Capped.
    condition_image_urls: list[str] | None = Field(default=None, max_length=16)
    condition_roles: list[str] | None = None
    # World Mode (gated server-side by the WORLD_MODE env). When on, a tap
    # ENTERS the tapped place (scene / closer sub-map) instead of explaining a
    # topic. `render_mode` is an explicit framing override; otherwise the click
    # classifier's `enter_as` decides. `autonomy` is carried for symmetry.
    world_mode: bool = False
    # DOM-labels mode (NEXT_PUBLIC_DOM_LABELS): map/explainer renders carry
    # NO baked text — names ride a client overlay built from entity data.
    # Optional + default False: old clients omit it, prompts byte-identical.
    suppress_map_labels: bool = False
    # How many consecutive OUTWARD (ascend) hops the client has taken in this
    # chain (0 = first). Past SCALE_OUTWARD_MAX_HOPS the ascend re-anchors to
    # the ORIGINAL medium instead of conditioning on the drifting previous hop
    # (multi-hop drift, chain_runner.py: even the anchored path loses delicate
    # media by ~hop 2). Default 0 + flag off → byte-identical to old clients.
    outward_depth: int = 0
    # OUTWARD identity anchor for uploaded / generic roots. The web client builds
    # this from extracted Codex/geometric labels so an upload titled "Uploaded
    # image" still zooms out from the established map, not the placeholder.
    outward_context: str | None = None
    source_kind: Literal["map", "ground", "interior"] | None = None
    # A typed prompt on a later page: the web server reads this field, to keep
    # the page out of the frame of the page before. Declared here for the parity
    # test of the two request types.
    unframed: bool = False
    autonomy: str = "auto"
    render_mode: str | None = None
    # The pages that explain, from the first one to the parent of this page.
    # The web server fills it from the saved pages. With it, a tap opens the
    # next page of the book and never a place.
    trail: list[TrailPage] = Field(default_factory=list)
    # The next pages are written while the reader reads this one. An order with `plan_words`
    # goes to no painter: it gets one plan for each of these words. The tap on a word sends
    # its plan back as `plan`, so nobody writes it again.
    plan_words: list[str] = Field(default_factory=list, max_length=6)
    # So many next pages are written while this page is painted. Their plans follow its `final` event.
    plan_next: int = Field(default=0, ge=0, le=6)
    plan: PlannedPage | None = None
    # B2 logical AROUND (SCALE_AROUND_LOGICAL): the same-scale neighbours the client
    # already knows from geometry (to exclude) + the focus's rung, so the expand
    # bloom proposes NEW peers at that scale. Ignored unless the flag is on.
    known_neighbors: list[str] | None = None
    around_tier: str | None = None
    # Geometric world (GEOMETRIC_WORLD): the scene's observer pose/level + the
    # geometry engine's expected per-entity layout for this frame.
    scene_view: SceneView | None = None
    expected_layout: list[ProjectedEntity] = Field(default_factory=list)
    # Colour → place for the "layout" condition image (the client's camera-view
    # block render of the world map).
    layout_legend: list[LayoutLegendItem] = Field(default_factory=list, max_length=8)
    trace_id: str | None = None

    @model_validator(mode="after")
    def _trim_reference_pictures(self) -> GenerateBody:
        """Too many pictures lose the least important ones, not the request."""
        urls = self.condition_image_urls or []
        if len(urls) <= MAX_CONDITION_IMAGES:
            return self
        roles = self.condition_roles or []

        def _rank(index: int) -> int:
            role = roles[index] if index < len(roles) else ""
            known = role in _CONDITION_PRIORITY
            return _CONDITION_PRIORITY.index(role) if known else len(_CONDITION_PRIORITY)

        ranked = sorted(range(len(urls)), key=_rank)[:MAX_CONDITION_IMAGES]
        self.condition_image_urls = [urls[i] for i in ranked]
        if roles:
            self.condition_roles = [roles[i] for i in ranked if i < len(roles)]
        return self


# World Mode graduated to default ON (2026-08-21) — WORLD_MODE=0 is the
# deploy-level kill switch. The CLIENT half still decides per session
# (`requested` = the user's toggle), so classic sessions stay classic.
def _world_mode_on(requested: bool) -> bool:
    return bool(requested) and env_flag("WORLD_MODE", "true")


def _segment_borders_on() -> bool:
    """Fill per-node SAM3 border polygons during extraction (WORLD_SEGMENT_BORDERS).
    Pairs with SEGMENTER_PROVIDER=sam3_fal to get pixel-accurate outlines in the
    live overlay; off → only the detector box is known (current behaviour)."""
    return env_flag("WORLD_SEGMENT_BORDERS")


def _grounding_sam3_on() -> bool:
    """Tighten the grounding loop's detector boxes to SAM3 mask bboxes
    (GROUNDING_SAM3). Pairs with SEGMENTER_PROVIDER=sam3_fal; off → box-level
    grounding (current behaviour)."""
    return env_flag("GROUNDING_SAM3")


def _world_geometry_gen_on(world_mode: bool = False) -> bool:
    """Geometry steers generation (WORLD_GEOMETRY_GEN). Defaults ON under an
    active world mode — the layout clause is the only thing pinning the map's
    geography, and without it entered scenes relocate landmarks freely — and
    OFF otherwise (non-world prompts stay byte-identical). An explicit
    =false is a kill-switch everywhere."""
    return env_flag("WORLD_GEOMETRY_GEN", "true" if world_mode else "false")


def _condition_url_for_role(body: GenerateBody, role: str) -> str | None:
    """The first condition image URL tagged with `role` (e.g. "style"), or None.
    Lets the edit path pull the style exemplar the client already sends in the
    condition stack (condition_image_urls / condition_roles, same index)."""
    urls = body.condition_image_urls or []
    roles = body.condition_roles or []
    for u, r in zip(urls, roles, strict=False):
        if r == role and u:
            return u
    return None


def _layout_clause_for(body: GenerateBody, *, view_grammar: bool = False) -> str:
    """The geometry layout-constraint clause for this request, or "" when the
    geometry-gen flag is off or no expected layout was sent. Under the view
    grammar the research/09 extensions activate: depth layers (free — depths
    already ride expected_layout) + relative heights from world_context
    entries with REAL heights (the extraction seed constant 4.0 is excluded —
    the A1 audit's information-loss fix, V1 must-fix 9)."""
    if not _world_geometry_gen_on(_world_mode_on(body.world_mode)) or not body.expected_layout:
        return ""
    from providers import geometry_prompt

    expected = cast(
        "list[ProjectedEntityDict]", [e.model_dump() for e in body.expected_layout]
    )
    if not view_grammar:
        return geometry_prompt.layout_constraints(expected, register_pin=True)
    return geometry_prompt.layout_constraints(
        expected,
        depth_layers=True,
        heights=_heights_for_view(body),
        register_pin=True,
    )


def _heights_for_view(body: GenerateBody) -> list[tuple[str, float, str]] | None:
    """Relative-height pairs (label, ratio, anchor) from world_context entries
    with REAL heights. The extraction seed gives EVERY entity height=4 (A1
    audit), so 4.0 is treated as no-data; needs >=2 real values to compare.
    Anchor = the shortest real-height entity (one shared anchor, research/09)."""
    real: list[tuple[str, float]] = []
    for e in body.world_context:
        d = e.model_dump()
        h = d.get("height")
        name = str(d.get("name") or "").strip()
        if name and isinstance(h, (int, float)) and h > 0 and float(h) != 4.0:
            real.append((name, float(h)))
    if len(real) < 2:
        return None
    real.sort(key=lambda t: t[1])
    anchor_name, anchor_h = real[0]
    return [(n, h / anchor_h, anchor_name) for n, h in real[1:]]


def _same_place_judge(
    judge_mod: Any,
) -> Callable[[bytes, bytes], Awaitable[JudgeResult]]:
    """The render loop's zoom-aware same-place judge."""
    return judge_mod.score_step_in


# Words that carry no identity — dropped before token comparison so "the
# palace of the patrician" still meets "Patrician's Palace". Twin of the
# client's entity-label-match.ts STOP_WORDS.
_LABEL_STOP_WORDS = frozenset(
    {"the", "a", "an", "of", "and", "its", "their", "in", "on", "at"}
)


def _normalize_label(s: str) -> str:
    """lowercase → strip diacritics → strip punctuation → collapse spaces.
    Apostrophes are REMOVED (not space-split) so "Patrician's" folds to
    "patricians" rather than shedding a stray "s" token."""
    import unicodedata

    folded = unicodedata.normalize("NFKD", s.lower())
    # U+2019 = the curly apostrophe.
    folded = folded.replace("'", "").replace("\u2019", "")
    stripped = "".join(c for c in folded if not unicodedata.combining(c))
    alnum = "".join(c if c.isalnum() else " " for c in stripped)
    return " ".join(alnum.split())


def _label_tokens(s: str) -> list[str]:
    return [t for t in _normalize_label(s).split() if t not in _LABEL_STOP_WORDS]


def _name_score(subj_norm: str, subj_set: set[str], name: str) -> int:
    """2 for the same name, 1 when one name holds all words of the other, else 0."""
    name_norm = _normalize_label(name)
    name_set = set(_label_tokens(name))
    if not name_norm or not name_set:
        return 0
    if name_norm == subj_norm:
        return 2
    # Either direction: a subject "patrician's palace and its gardens" contains
    # the label; a clipped subject "the river" is contained by "The River Vell".
    return 1 if name_set <= subj_set or subj_set <= name_set else 0


def _place_score(subj_norm: str, subj_set: set[str], entity: dict) -> int:
    """The best score over the name and the aliases of a place. Others score 0."""
    if str(entity.get("kind") or "") != "place":
        return 0
    names = [str(entity.get("name") or "")] + [
        str(a) for a in (entity.get("aliases") or [])
    ]
    return max(_name_score(subj_norm, subj_set, name) for name in names)


def _match_world_entity(
    entities: list[WorldContextEntity], subject: str | None
) -> dict | None:
    """W2 label-click routing, server half (covers autonomy="auto", where the
    click resolve runs in-band). The resolved subject names a mapped PLACE —
    the tap landed on the map's baked-in lettering rather than the footprint.
    Exact or token-containment match over normalized name/aliases, places
    only; the semi-autonomy client does its own (fuzzier) match in
    entity-label-match.ts before the request."""
    subj_norm = _normalize_label(subject or "")
    subj_tokens = _label_tokens(subject or "")
    if not subj_norm or not subj_tokens:
        return None
    subj_set = set(subj_tokens)
    best: dict | None = None
    best_score = 0
    for e in entities:
        d = e.model_dump()
        score = _place_score(subj_norm, subj_set, d)
        if score > best_score:
            best_score = score
            best = d
        if best_score == 2:
            break
    return best


def _view_spec_for(
    body: GenerateBody,
    render_mode: str,
    *,
    world_mode: bool,
    has_region: bool,
) -> ViewSpecDict | None:
    """Resolve the deliberate camera: user/persisted pin > policy > None."""
    sv = body.scene_view
    if sv and sv.view is not None:
        return cast("ViewSpecDict", sv.view.model_dump(exclude_none=True))
    from providers.prompt_library import policy as view_policy

    enter_index = int(sv.enter_index) if sv and sv.enter_index and sv.enter_index > 0 else 0
    return view_policy.default_view(
        render_mode=render_mode or None,
        world_mode=world_mode,
        level=sv.level if sv else None,
        scale_tier=sv.scale_tier if sv else None,
        has_observer=bool(sv and sv.observer is not None),
        has_region=has_region,
        enter_index=enter_index,
    )


def _camera_clause_for(body: GenerateBody, view: ViewSpecDict | None) -> str:
    """The deliberate-camera clause for composed (fresh-path) prompts."""
    if view is None:
        return ""
    from providers import image as image_provider
    from providers.prompt_library import camera as camera_lib

    sv = body.scene_view
    obs = sv.observer.model_dump() if sv and sv.observer else None
    medium = (body.session_style_anchor or "").strip() or None
    family = camera_lib.model_family(
        image_provider._resolve_model(body.image_tier, body.image_model)
    )
    from providers.geometry import ObserverPose as ObserverPoseDict

    return camera_lib.camera_clause(
        view,
        cast("ObserverPoseDict | None", obs),
        medium=medium,
        family=family,
    )


def _layout_register_mismatch(body: GenerateBody, view: ViewSpecDict | None) -> bool:
    """expected_layout bins are projected for a SPECIFIC camera (observer
    present -> the synthesized eye-level perspective; absent -> top-down).
    When the deliberate view names a DIFFERENT register, the bins are
    wrong-camera noise — suppress the clause AND grounding rather than steer
    and repair against the wrong camera (V1 must-fix 5; the A2 probe showed
    bins swing wildly with pose)."""
    if view is None or not body.expected_layout:
        return False
    proj = str(view.get("projection") or "")
    sv = body.scene_view
    if sv is not None and sv.observer is not None:
        return proj != "eye_level"
    return proj != "top_down"


def _vlm_grounding_on() -> bool:
    """Verify the rendered frame against the expected layout (VLM_GROUNDING).
    Off → no detector call, `final` carries no grounding summary."""
    return env_flag("VLM_GROUNDING")


def _vlm_grounding_repair_on() -> bool:
    """Let the grounding loop attempt a corrective edit (VLM_GROUNDING_REPAIR).
    Off → verify-only: report the diff, never mutate the image."""
    return env_flag("VLM_GROUNDING_REPAIR")


def _grounding_summary(
    report: Any, *, repaired: bool, iterations: int
) -> dict[str, Any]:
    """The compact grounding payload attached to the `final` event. `repaired`
    means the returned image IS a kept corrective edit (not merely that one was
    attempted) — a discarded / no-improvement repair reports False."""
    return {
        "score": round(report.score, 3),
        "mean_iou": round(report.mean_iou, 3),
        "matched": [m.label for m in report.matched],
        "missing": list(report.missing),
        "extra": list(report.extra),
        "repaired": repaired,
        "iterations": iterations,
    }


async def _run_grounding(
    result: Any,
    expected: list[ProjectedEntityDict],
    *,
    repair_on: bool,
    abort: Callable[[str], Awaitable[None]],
    accept_threshold: float = 0.7,
) -> tuple[Any, dict[str, Any] | None]:
    """Verify the render against the expected layout (and optionally repair it),
    returning the best image + a summary. Fully best-effort: ANY failure (detector
    error/429, edit error) degrades to (original image, None) so grounding can
    never break generation. The bounded loop itself is unit-tested in
    test_repair_loop.py; this wires the live detector + edit into it."""
    from providers import detector, geometry_prompt, grounding
    from providers import image as image_provider
    from providers import image_edit as image_edit_provider

    labels = [
        lbl
        for lbl in dict.fromkeys(
            str(e.get("label") or e.get("id") or "") for e in expected
        )
        if lbl
    ]
    if not labels:
        return result, None

    async def _verify(img: Any) -> Any:
        observed = await detector.detect(img.jpeg_bytes, labels)
        if _grounding_sam3_on():
            try:
                from providers.segmenter import refine_detections_with_masks, segment

                segs = await segment(img.jpeg_bytes, labels, boxes=observed)
                observed = refine_detections_with_masks(observed, segs)
            except Exception as exc:  # best-effort: a SAM3 failure keeps the detector boxes
                from obs import log

                log("warn", "grounding.sam3_failed", error=f"{type(exc).__name__}: {exc}")
        return grounding.diff(expected, observed)

    async def _repair(img: Any, report: Any) -> Any | None:
        misplaced = [m.label for m in report.matched if not m.pos_ok]
        instruction = geometry_prompt.repair_instruction(
            expected, list(report.missing), misplaced
        )
        if not instruction:
            return None
        await abort("grounding-repair")
        data_url = image_provider.encode_data_url(img.jpeg_bytes, img.mime_type)
        return await image_edit_provider.edit_image(data_url, instruction)

    # Verify-only ⇒ inpaint_budget=0 so the loop never even calls the edit model
    # (no fal spend, iterations stays 0). Repair-on uses the default budget.
    budget = grounding.Budget() if repair_on else grounding.Budget(inpaint_budget=0)
    try:
        loop_res = await grounding.run_grounding_loop(
            result,
            verify=_verify,
            repair=_repair,
            accept_threshold=accept_threshold,
            budget=budget,
        )
    except Exception as exc:
        # Grounding is strictly best-effort — a detector 429 or edit failure must
        # never break generation, so any error degrades to (original, no summary).
        from obs import log

        log("warn", "grounding.failed", error=f"{type(exc).__name__}: {exc}")
        return result, None
    # `repaired` = the kept image differs from what we rendered (a corrective edit
    # actually survived), not merely that a repair was attempted.
    return loop_res.image, _grounding_summary(
        loop_res.report,
        repaired=loop_res.image is not result,
        iterations=loop_res.iterations,
    )


def _sse(data: dict, trace_id: str | None = None) -> bytes:
    """Encode an SSE event. Trace ID rides on every payload so the browser
    can stamp it on its perf-HUD timeline without needing a side channel."""
    if trace_id and "trace_id" not in data:
        data = {**data, "trace_id": trace_id}
    return f"data: {json.dumps(data, ensure_ascii=False)}\n\n".encode()


async def _with_heartbeat(
    stream: AsyncIterator[bytes], interval_s: float = 15.0
) -> AsyncIterator[bytes]:
    """Keep a long, SILENT SSE generation alive. While the underlying stream is
    mid-await — e.g. a 2-3 min riverflow image gen with no frames — emit an SSE
    keepalive comment every `interval_s` so an intermediary's idle/body timeout
    (the Next proxy's undici 300s UND_ERR_BODY_TIMEOUT, nginx, a load balancer)
    doesn't guillotine the connection. Comment lines (`:`) are ignored by SSE
    clients (the play page parser skips any chunk not starting with `data:`)."""
    pending = _asyncio.ensure_future(stream.__anext__())
    try:
        while True:
            done, _ = await _asyncio.wait({pending}, timeout=interval_s)
            if not done:
                yield b": keepalive\n\n"
                continue
            try:
                item = pending.result()
            except StopAsyncIteration:
                return
            yield item
            pending = _asyncio.ensure_future(stream.__anext__())
    finally:
        if not pending.done():
            pending.cancel()
        aclose = getattr(stream, "aclose", None)
        if aclose is not None:
            with contextlib.suppress(Exception):
                await aclose()


_FRAME_DIMS: dict[str, tuple[int, int]] = {
    "16:9": (1600, 900), "9:16": (900, 1600), "1:1": (1024, 1024),
    "4:3": (1280, 960), "3:4": (960, 1280),
}


def _frame_dims(aspect_ratio: str) -> tuple[int, int]:
    """Pixel (width, height) for an aspect-ratio slug; 16:9 default."""
    return _FRAME_DIMS.get(aspect_ratio, (1600, 900))


def _err_json(exc: Exception, trace_id: str, *, status: int = 502) -> JSONResponse:
    """The endpoint error envelope shared by every handler. The caller still
    record_error()s with its own label before returning this."""
    return JSONResponse(
        {"error": f"{type(exc).__name__}: {exc}", "trace_id": trace_id},
        status_code=status,
        headers={"X-Trace-Id": trace_id},
    )


def _gate_json(message: str, trace_id: str) -> JSONResponse:
    """403 envelope for a disabled feature-flag gate."""
    return JSONResponse(
        {"error": message, "trace_id": trace_id},
        status_code=403,
        headers={"X-Trace-Id": trace_id},
    )


_RECENT_GENERATE_TTL_S = 30.0
_RECENT_GENERATES: OrderedDict[str, float] = OrderedDict()
# Same posture as providers/spend.py: module state stays correct if anyone
# ever runs this app with threaded workers.
_RECENT_GENERATES_LOCK = _threading.Lock()


def _note_duplicate_generate(body: GenerateBody) -> bool:
    """True when an identical generate (same session/node/mode/query and
    click bucket) arrived within the TTL. The web's in-flight guard should
    make this impossible — so it's worth a loud log line when it isn't —
    but a deliberate user retry is legitimate, hence log-only, never a
    block."""
    click = body.click
    bucket = (
        f"{round(click.x_pct * 20)}:{round(click.y_pct * 20)}" if click else "-"
    )
    raw = "|".join(
        [
            body.session_id,
            body.current_node_id,
            body.mode,
            bucket,
            (body.query or "")[:200],
            (body.edit_instruction or "")[:200],
            # A re-run at a different tier/model is a deliberate choice, not
            # a stutter — keep it out of the duplicate bucket.
            body.image_tier or "",
            body.image_model or "",
        ]
    )
    key = hashlib.sha1(raw.encode()).hexdigest()
    now = _time_mod.monotonic()
    with _RECENT_GENERATES_LOCK:
        seen = _RECENT_GENERATES.get(key)
        _RECENT_GENERATES[key] = now
        _RECENT_GENERATES.move_to_end(key)
        while len(_RECENT_GENERATES) > 256:
            _RECENT_GENERATES.popitem(last=False)
    return seen is not None and (now - seen) < _RECENT_GENERATE_TTL_S


def _friendly_error(exc: BaseException) -> tuple[str, str]:
    """(short human message, detail ≤300 chars) for the SSE error frame."""
    from city.orders import site
    from providers.image import refused

    s = str(exc).lower()
    request = vars(exc).get("request")  # only an error of the writer has it
    writer = f" ({site(request)})" if request else ""
    name = type(exc).__name__
    detail = f"{name}: {exc}"[:300]
    rules: tuple[tuple[bool, str], ...] = (
        (
            getattr(exc, "error_type", None) == "no_media_generated"
            or "no_media_generated" in s
            or "returned no images" in s
            or name == "_EmptyImageResponse",
            "The image model declined this one — hit retry or tap somewhere else.",
        ),
        (
            "exhausted balance" in s or "top up your balance" in s,
            "The image service (fal.ai) is out of credit — top up its account, then retry.",
        ),
        (
            getattr(exc, "status_code", None) == 402 or "insufficient credits" in s,
            f"The service that writes the text{writer} is out of credit — top up its account, then retry.",
        ),
        (
            isinstance(exc, TimeoutError) or "timed out" in s or "timeout" in name.lower(),
            "That page took too long to draw — hit retry.",
        ),
        (
            getattr(exc, "status_code", None) == 429 or "rate limit" in s,
            "The image service is busy right now — retry in a moment.",
        ),
        (
            refused(exc),
            "Blocked by the image model's safety filter — try a different spot or wording.",
        ),
    )
    for matched, message in rules:
        if matched:
            return (message, detail)
    return ("Generation failed — hit retry.", detail)


def _make_disconnect_guard(
    is_disconnected: Callable[[], Awaitable[bool]] | None,
    *,
    started: float,
    trace_id: str,
    mode: str,
) -> Callable[[str], Awaitable[None]]:
    import time as _time

    from obs import log, record_abort

    async def _abort_if_disconnected(stage: str) -> None:
        if is_disconnected is None:
            return
        try:
            if await is_disconnected():
                elapsed_ms = (_time.perf_counter() - started) * 1000.0
                log(
                    "info",
                    "sse.generate.client_disconnect",
                    stage=stage,
                    elapsed_ms=round(elapsed_ms, 2),
                )
                record_abort(stage, elapsed_ms, trace_id=trace_id, extra={"mode": mode})
                raise _asyncio.CancelledError()
        except _asyncio.CancelledError:
            raise
        except Exception:
            pass

    return _abort_if_disconnected


async def _stream_sketch(body: GenerateBody, trace_id: str) -> AsyncIterator[bytes]:
    from providers.sketch import SketchInput, render_sketch

    if not env_flag("SKETCH_ENABLED"):
        yield _sse(
            {"type": "error", "message": "Sketch rendering is not enabled on the image backend"},
            trace_id,
        )
        return
    sketch = SketchInput.model_validate(body.sketch_input)
    yield _sse({"type": "status", "stage": "generating_image"}, trace_id)
    result, outside = await render_sketch(
        sketch,
        body.image,
        body.query,
        body.image_model or "openai/gpt-image-2.5/flare/edit",
        body.session_id,
    )
    yield _sse(
        {
            "type": "final",
            "image_data_url": "data:image/png;base64,"
            + base64.b64encode(result.jpeg_bytes).decode(),
            "page_title": body.query,
            "session_id": body.session_id,
            "image_model": result.model,
            "prompt_author_model": "sketch",
            "outside_changed": outside,
            "mock": result.provider_request_id == "mock-sketch",
        },
        trace_id,
    )


def _select_generate_stream(
    body: GenerateBody,
    trace_id: str,
    *,
    started: float,
    abort_if_disconnected: Callable[[str], Awaitable[None]],
) -> AsyncIterator[bytes]:
    if body.sketch_input is not None:
        return _stream_sketch(body, trace_id)
    if body.mode == "edit":
        from providers.generate_modes.edit import stream_edit

        return stream_edit(
            body,
            trace_id,
            _sse=_sse,
            _abort_if_disconnected=abort_if_disconnected,
            _condition_url_for_role=_condition_url_for_role,
        )
    if body.mode == "ascend":
        from providers.generate_modes.ascend import stream_ascend

        return stream_ascend(
            body, trace_id, _sse=_sse, _abort_if_disconnected=abort_if_disconnected
        )
    if body.mode == "expand":
        from providers.generate_modes.expand import stream_expand

        return stream_expand(
            body, trace_id, _sse=_sse, _abort_if_disconnected=abort_if_disconnected
        )
    from providers.generate_modes.tap import stream_tap

    effective_web_search = body.web_search and (
        body.mode != "tap" or env_flag("WEB_SEARCH_ON_TAP")
    )
    return stream_tap(
        body,
        trace_id,
        started=started,
        effective_web_search=effective_web_search,
        ingress_timeout_s=INGRESS_TIMEOUT_S,
        _sse=_sse,
        _abort_if_disconnected=abort_if_disconnected,
        _condition_url_for_role=_condition_url_for_role,
        _world_mode_on=_world_mode_on,
        _match_world_entity=_match_world_entity,
        _view_spec_for=_view_spec_for,
        _layout_register_mismatch=_layout_register_mismatch,
        _layout_clause_for=_layout_clause_for,
        _camera_clause_for=_camera_clause_for,
        _same_place_judge=_same_place_judge,
        _vlm_grounding_on=_vlm_grounding_on,
        _vlm_grounding_repair_on=_vlm_grounding_repair_on,
        _run_grounding=_run_grounding,
    )


async def _event_stream(
    body: GenerateBody,
    trace_id: str,
    is_disconnected: Callable[[], Awaitable[bool]] | None = None,
) -> AsyncIterator[bytes]:
    import time as _time

    from obs import bind_trace, log, record_error
    from providers import decisions, spend

    bind_trace(trace_id)
    decisions.begin()
    started = _time.perf_counter()
    log("info", "sse.generate.start", mode=body.mode, locale=body.output_locale)

    if _note_duplicate_generate(body):
        log("warn", "sse.generate.duplicate", mode=body.mode)

    if spend.cap_exceeded():
        log(
            "warn",
            "sse.generate.spend_capped",
            daily=round(spend.daily_total(), 2),
            cap=spend.daily_cap(),
        )
        yield _sse(
            {
                "type": "error",
                "message": (
                    "Daily spend cap reached (≈$"
                    f"{spend.daily_total():.2f} of MAX_DAILY_SPEND=$"
                    f"{spend.daily_cap():.2f}). Raise or unset MAX_DAILY_SPEND "
                    "to continue."
                ),
            },
            trace_id,
        )
        return

    abort_if_disconnected = _make_disconnect_guard(
        is_disconnected, started=started, trace_id=trace_id, mode=body.mode
    )
    try:
        async for frame in _select_generate_stream(
            body, trace_id, started=started, abort_if_disconnected=abort_if_disconnected
        ):
            yield frame
    except _asyncio.CancelledError:
        log(
            "info",
            "sse.generate.cancelled",
            duration_ms=round((_time.perf_counter() - started) * 1000, 2),
        )
    except Exception as exc:
        log(
            "error",
            "sse.generate.end",
            duration_ms=round((_time.perf_counter() - started) * 1000, 2),
            error=f"{type(exc).__name__}: {exc}",
        )
        record_error("sse_generate", exc)
        msg, detail = _friendly_error(exc)
        yield _sse({"type": "error", "message": msg, "detail": detail}, trace_id)


@fastapi_app.post("/sse/generate")
async def sse_generate(req: Request) -> Response:
    from obs import TRACE_HEADER, bind_trace

    limited = _rate_limited(req)
    if limited is not None:
        return limited
    raw = await req.json()
    try:
        body = GenerateBody.model_validate(raw)
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)

    trace_id = bind_trace(req.headers.get(TRACE_HEADER) or body.trace_id)

    return StreamingResponse(
        _with_heartbeat(
            _event_stream(body, trace_id, is_disconnected=req.is_disconnected)
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "X-Trace-Id": trace_id,
        },
    )


class WalkShotBody(BaseModel):
    index: int
    control_data_url: str
    # (label, share of frame) for the places this camera sees, biggest first.
    sees: list[tuple[str, float]] = []
    # The map around this camera. Its presence paints the shot through the
    # enter path, so the walk shows the town the map draws rather than a
    # competent generic street with the right geometry.
    surroundings_data_url: str | None = None
    # Where this camera stands and looks. The gaze words the clip's turn and
    # the walker's place on the map crop.
    observer: ObserverPose | None = None


class WalkBody(BaseModel):
    session_id: str
    shots: list[WalkShotBody]
    style_ref_url: str | None = None
    medium: str | None = None
    clip_seconds: int = 5
    trace_id: str | None = None
    # Ask what it would cost without painting anything.
    estimate_only: bool = False


@fastapi_app.post("/walk")
async def walk(req: Request, body: WalkBody) -> JSONResponse:
    """Paint a drawn route: a keyframe per shot, a clip between neighbours.

    The client owns the geometry -- it renders each camera's block control and
    says what that camera sees -- because the renderer is the web app's. This
    end spends: one edit call per shot, one video call per gap.
    """
    from obs import TRACE_HEADER, bind_trace, log, record_error
    from providers import walk as walk_provider

    limited = _rate_limited(req)
    if limited is not None:
        return limited

    trace_id = bind_trace(req.headers.get(TRACE_HEADER) or body.trace_id)
    indices = [s.index for s in body.shots]
    # Quote what paint() will paint: a shot no clip reaches is dropped there.
    kept = [body.shots[p] for p in walk_provider.painted(indices)]
    grounded = any(s.surroundings_data_url for s in kept)
    links = len(walk_provider.linked(indices))
    estimate = walk_provider.estimate_usd(len(kept), body.clip_seconds, grounded, links)
    if body.estimate_only:
        return JSONResponse(
            {"shots": len(kept), "estimate_usd": estimate, "grounded": grounded},
            headers={"X-Trace-Id": trace_id},
        )
    log("info", "walk.request", shots=len(body.shots), estimate_usd=estimate, grounded=grounded)
    try:
        result = await walk_provider.paint(
            session_id=body.session_id,
            shots=[
                walk_provider.WalkShot(
                    index=s.index,
                    control_data_url=s.control_data_url,
                    sees=[(label, share) for label, share in s.sees],
                    surroundings_data_url=s.surroundings_data_url,
                    gaze=s.observer.gaze if s.observer else None,
                )
                for s in body.shots
            ],
            style_ref_url=body.style_ref_url,
            medium=body.medium,
            clip_seconds=body.clip_seconds,
        )
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400, headers={"X-Trace-Id": trace_id})
    except Exception as exc:
        record_error("walk", exc, shots=len(body.shots))
        return JSONResponse(
            {"error": str(exc)}, status_code=502, headers={"X-Trace-Id": trace_id}
        )
    return JSONResponse(
        {
            "keyframes": result.keyframes,
            "clips": [
                {
                    "from_shot": c.from_shot,
                    "to_shot": c.to_shot,
                    "video_url": c.video_url,
                    "model": c.model,
                    "seconds": c.seconds,
                }
                for c in result.clips
            ],
            "spent_usd": result.spent_usd,
            "estimate_usd": estimate,
        },
        headers={"X-Trace-Id": trace_id},
    )


class AnimateFocus(BaseModel):
    x_pct: float = Field(ge=0.0, le=1.0)
    y_pct: float = Field(ge=0.0, le=1.0)
    subject: str = Field(default="", max_length=200)
    action: str = Field(default="", max_length=500)


class StreetWalkIntent(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    direction: Literal["forward", "left", "right"]


class AnimateBody(BaseModel):
    image_data_url: str
    prompt: str
    duration: int = 5
    video_tier: str | None = None
    trace_id: str | None = None
    # Whose spend caps the clip counts against. Older clients omit it.
    session_id: str | None = None
    # Descent transition: when set, image_data_url is the PARENT map (first
    # frame) and this is the entered page (last frame) — the clip is the
    # camera move between them, not an ambient animation.
    end_image_data_url: str | None = None
    # Object action clip: the tapped object (and the user's optional action)
    # is the subject of the motion. Ignored when end_image_data_url is set.
    focus: AnimateFocus | None = None
    # Image-led movement within the current street, never an aerial arrival.
    street_walk: StreetWalkIntent | None = None
    # A page of a book moves: a loop that starts and ends with the picture and
    # shows what `prompt`, the text of the page, explains.
    loop: bool = False

    @model_validator(mode="after")
    def validate_street_walk(self) -> AnimateBody:
        if self.street_walk is not None:
            if self.end_image_data_url is not None or self.focus is not None:
                raise ValueError("Street walking requires only the current street image")
            if self.duration != 5 or self.video_tier not in (None, "balanced"):
                raise ValueError("Street walking is fixed to five seconds at balanced 768P")
        return self


async def _motion_prompt(body: AnimateBody, focus: AnimateFocus | None) -> str:
    """What the clip model is told. Each kind of clip has its own brief."""
    from obs import log
    from providers import llm as llm_provider
    from providers import video as video_provider

    if body.street_walk is not None:
        # The current street image is the only visual source; neither the
        # ambient rewriter nor the overhead-to-street descent brief applies.
        return video_provider.street_walk_prompt(body.street_walk.direction)
    if body.loop:
        return video_provider.loop_prompt(body.prompt)
    if focus is not None:
        # The tapped object carries its own brief — the page-level rewriter
        # would pull attention back to the whole scene.
        return video_provider.object_action_prompt(
            focus.subject, focus.action, focus.x_pct, focus.y_pct
        )
    if body.end_image_data_url:
        # A descent clip carries a fixed camera brief — the ambient motion
        # rewriter would fight the first→last-frame move.
        return (
            "Smooth cinematic camera descent: the view dives from the "
            f"overhead map down into {body.prompt or 'the place below'}, "
            "ending exactly on the final frame. Keep the art style constant "
            "throughout; no new objects."
        )
    rewritten = await llm_provider.rewrite_motion_prompt(
        page_title=body.prompt or "",
        image_data_url=body.image_data_url,
        duration_seconds=body.duration,
    )
    if rewritten and rewritten != body.prompt:
        log(
            "info",
            "animate.prompt_rewritten",
            orig_len=len(body.prompt or ""),
            new_len=len(rewritten),
        )
    return rewritten


@fastapi_app.post("/animate")
async def animate(req: Request, body: AnimateBody) -> JSONResponse:
    """Animate one page with fal (MiniMax H3 by default, see providers/video.py).

    Wraps fal errors into a JSON 502 with the original exception message so
    the frontend can surface the real cause (rate limit, payload too large,
    invalid image format) instead of a generic 500.
    """
    from obs import TRACE_HEADER, bind_trace, log, record_error
    from providers import spend
    from providers import video as video_provider

    limited = _rate_limited(req)
    if limited is not None:
        return limited

    trace_id = bind_trace(req.headers.get(TRACE_HEADER) or body.trace_id)
    img_size_kb = len(body.image_data_url) // 1024
    # A descent request keeps its own brief even if a focus rides along.
    focus = None if body.end_image_data_url else body.focus
    estimate = video_provider.street_walk_estimate_usd() if body.street_walk else video_provider.estimate_usd(
        body.duration,
        body.video_tier,
        descent=bool(body.end_image_data_url),
        action=focus is not None,
        loop=body.loop,
    )
    log(
        "info",
        "animate.request",
        prompt_len=len(body.prompt or ""),
        image_kb=img_size_kb,
        duration=body.duration,
        descent=bool(body.end_image_data_url),
        focus=focus is not None,
        estimate_usd=estimate,
    )
    # Reserve BEFORE submitting, as /walk does: the caps apply, and a timeout
    # cannot prove that fal did not bill.
    try:
        session_total = spend.reserve(body.session_id or "_anon", estimate)
    except RuntimeError as exc:
        return JSONResponse(
            {"error": str(exc), "trace_id": trace_id},
            status_code=502,
            headers={"X-Trace-Id": trace_id},
        )
    motion_prompt = await _motion_prompt(body, focus)
    try:
        if body.street_walk is not None:
            clip = await video_provider.animate_street_walk(
                image_data_url=body.image_data_url,
                direction=body.street_walk.direction,
            )
        else:
            clip = await video_provider.animate_image(
                image_data_url=body.image_data_url,
                prompt=motion_prompt or body.prompt,
                duration=body.duration,
                tier=body.video_tier,
                end_image_data_url=body.end_image_data_url,
                object_action=focus is not None,
                loop=body.loop,
            )
    except Exception as exc:
        record_error("animate", exc, image_kb=img_size_kb)
        return JSONResponse(
            {
                "error": f"{type(exc).__name__}: {exc}",
                "stage": "fal_animate",
                "image_data_url_kb": img_size_kb,
                "trace_id": trace_id,
                **({"provider_request_id": exc.provider_request_id}
                   if isinstance(exc, video_provider.StreetWalkProviderError) else {}),
            },
            status_code=502,
            headers={"X-Trace-Id": trace_id},
        )
    return JSONResponse(
        {
            "video_url": clip.video_url,
            "content_type": clip.content_type,
            "model": clip.model,
            "duration_seconds": clip.duration_seconds,
            "session_spend_estimate": session_total,
            "trace_id": trace_id,
            **({"provider_request_id": clip.provider_request_id}
               if body.street_walk is not None and clip.provider_request_id else {}),
        },
        headers={"X-Trace-Id": trace_id},
    )


class StreetWalkRecoveryBody(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    provider_request_id: str = Field(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")


@fastapi_app.post("/street-walk/recover")
async def recover_street_walk(req: Request, body: StreetWalkRecoveryBody) -> JSONResponse:
    """Free read of an already-paid H3 street walk; never starts a new request."""
    from obs import TRACE_HEADER, bind_trace, record_error
    from providers import video as video_provider

    limited = _rate_limited(req)
    if limited is not None:
        return limited
    trace_id = bind_trace(req.headers.get(TRACE_HEADER))
    try:
        clip = await video_provider.recover_street_walk(provider_request_id=body.provider_request_id)
    except Exception as exc:
        record_error("street_walk_recovery", exc)
        return JSONResponse(
            {"error": f"{type(exc).__name__}: {exc}", "stage": "fal_street_walk_recovery",
             "provider_request_id": body.provider_request_id, "trace_id": trace_id},
            status_code=502, headers={"X-Trace-Id": trace_id},
        )
    return JSONResponse(
        {"video_url": clip.video_url, "content_type": clip.content_type, "model": clip.model,
         "duration_seconds": clip.duration_seconds, "provider_request_id": clip.provider_request_id,
         "trace_id": trace_id},
        headers={"X-Trace-Id": trace_id},
    )


class ResolveClickBody(BaseModel):
    image_data_url: str
    x_pct: float = Field(ge=0.0, le=1.0)
    y_pct: float = Field(ge=0.0, le=1.0)
    parent_title: str | None = None
    parent_query: str | None = None
    output_locale: str | None = None
    prior_rejected_subject: str | None = None
    # World Mode: ask the resolver to also classify what was tapped and (in
    # "semi") propose clarifying questions to surface before entering.
    world_mode: bool = False
    autonomy: str = "auto"
    trace_id: str | None = None


@fastapi_app.post("/resolve-click")
async def resolve_click(req: Request, body: ResolveClickBody) -> JSONResponse:
    """Hover-prefetch endpoint.

    Returns the click→subject+style mapping plus groundability + bounding
    box so the frontend can: (a) warm a tap before the user commits, (b)
    render the "we think you tapped this — yes / try again" overlay, and
    (c) suppress page generation when ``groundable`` is false.
    """
    from obs import TRACE_HEADER, bind_trace, record_error
    from providers import decisions
    from providers import llm as llm_provider
    from providers.decisions.sites import click_incumbent, click_state

    limited = _rate_limited(req)
    if limited is not None:
        return limited

    trace_id = bind_trace(req.headers.get(TRACE_HEADER) or body.trace_id)
    try:
        resolution = await llm_provider.click_to_subject(
            image_data_url=body.image_data_url,
            x_pct=body.x_pct,
            y_pct=body.y_pct,
            parent_title=body.parent_title or "",
            parent_query=body.parent_query or "",
            output_locale=body.output_locale,
            prior_rejected_subject=body.prior_rejected_subject,
            world_mode=_world_mode_on(body.world_mode),
            autonomy=(body.autonomy or "auto"),
        )
    except Exception as exc:
        record_error("resolve_click", exc)
        return JSONResponse(
            {"error": f"{type(exc).__name__}: {exc}", "trace_id": trace_id},
            status_code=502,
            headers={"X-Trace-Id": trace_id},
        )
    # The hover prefetch is where the classifier's reading is cheapest to
    # question: nothing has been rendered yet. Shadow only -- the answer is
    # logged beside the classifier's own, and changes nothing.
    await decisions.decide(
        "click.classify",
        state=click_state(resolution, body.parent_title or "", body.parent_query or "",
                          None, _world_mode_on(body.world_mode)),
        incumbent=click_incumbent(resolution, body.autonomy or "auto"),
    )
    return JSONResponse(
        {
            "subject": resolution.subject,
            "style": resolution.style,
            "subject_context": resolution.subject_context,
            "groundable": resolution.groundable,
            "confidence": resolution.confidence,
            "point": (
                {"x": resolution.point[0], "y": resolution.point[1]}
                if resolution.point is not None
                else None
            ),
            "bbox": (
                {
                    "x": resolution.bbox[0],
                    "y": resolution.bbox[1],
                    "w": resolution.bbox[2],
                    "h": resolution.bbox[3],
                }
                if resolution.bbox is not None
                else None
            ),
            "enter_as": resolution.enter_as,
            "place_form": resolution.place_form,
            "clarifiers": resolution.clarifiers,
            "surroundings": resolution.surroundings,
            "trace_id": trace_id,
        },
        headers={"X-Trace-Id": trace_id},
    )


class PrecomputeBody(BaseModel):
    image_data_url: str
    parent_title: str | None = None
    parent_query: str | None = None
    output_locale: str | None = None
    # Frontend now requests 8 by default (was 4) — pairs with the tighter 3%
    # bucket grid on the client to push tap-time cache hit-rate up. Server
    # still caps at 8 to bound VLM cost.
    max_candidates: int = 8
    trace_id: str | None = None


@fastapi_app.post("/precompute-candidates")
async def precompute_candidates(req: Request, body: PrecomputeBody) -> JSONResponse:
    """Pre-resolve the 3-4 most click-worthy regions on a fresh page.

    Frontend fires this once per page-render; results warm the same cache the
    hover-prefetch path uses, so the first click on a salient region skips
    the VLM round-trip entirely.
    """
    from obs import TRACE_HEADER, bind_trace, record_error
    from providers import llm as llm_provider
    from providers import spend

    trace_id = bind_trace(req.headers.get(TRACE_HEADER) or body.trace_id)
    guard = _paid_guard(req, trace_id)
    if guard is not None:
        return guard
    spend.record_vlm_call("_anon")
    try:
        cands = await llm_provider.precompute_click_candidates(
            image_data_url=body.image_data_url,
            parent_title=body.parent_title or "",
            parent_query=body.parent_query or "",
            output_locale=body.output_locale,
            max_candidates=max(1, min(8, body.max_candidates)),
        )
    except Exception as exc:
        record_error("precompute_candidates", exc)
        return JSONResponse(
            {"error": f"{type(exc).__name__}: {exc}", "trace_id": trace_id},
            status_code=502,
            headers={"X-Trace-Id": trace_id},
        )
    return JSONResponse(
        {
            "candidates": [
                {
                    "x_pct": c.x_pct,
                    "y_pct": c.y_pct,
                    "subject": c.subject,
                    "style": c.style,
                    "salience": c.salience,
                    "enter_as": c.enter_as,
                    "place_form": c.place_form,
                }
                for c in cands
            ],
            "trace_id": trace_id,
        },
        headers={"X-Trace-Id": trace_id},
    )


class FindLabelsBody(BaseModel):
    image_data_url: str
    labels: list[str] = Field(min_length=1, max_length=6)
    session_id: str
    trace_id: str | None = None


@fastapi_app.post("/find-labels")
async def find_labels(req: Request, body: FindLabelsBody) -> JSONResponse:
    """Where the words of a page are in its picture. The web server asks once and saves the answer."""
    from obs import TRACE_HEADER, bind_trace, record_error
    from providers import llm as llm_provider
    from providers import spend

    trace_id = bind_trace(req.headers.get(TRACE_HEADER) or body.trace_id)
    guard = _paid_guard(req, trace_id, body.session_id)
    if guard is not None:
        return guard
    spend.record_vlm_call(body.session_id)
    headers = {"X-Trace-Id": trace_id}
    try:
        spots = await llm_provider.find_labels(body.image_data_url, body.labels)
    except Exception as exc:
        record_error("find_labels", exc)
        return JSONResponse({"error": f"{type(exc).__name__}: {exc}", "trace_id": trace_id}, 502, headers)
    return JSONResponse({"spots": spots, "trace_id": trace_id}, headers=headers)


class PriorEntity(BaseModel):
    id: str | None = None
    kind: str
    name: str
    aliases: list[str] = Field(default_factory=list)
    appearance: str = ""


class ExtractEntitiesBody(BaseModel):
    session_id: str
    node_id: str
    image_data_url: str
    # `caption` is the short page title (<= 8 words). `scene_description`
    # is the planner's full image prompt — the rich paragraph the renderer
    # produced from. The extractor needs both; a title alone is too thin.
    caption: str = ""
    scene_description: str | None = None
    # Pre-filtered slice of the current world's entities so the VLM can
    # diff. Web layer selects the relevant ones; we don't want the full
    # registry on every call. Capped server-side regardless.
    prior_entities: list[PriorEntity] = Field(default_factory=list, max_length=40)
    trace_id: str | None = None


class GeoEntityRef(BaseModel):
    """The trimmed geo state the NL editor may target (mirrors the web's
    EditEntitiesRequestBody.entities slice)."""
    id: str
    entity_id: str | None = None
    label: str = ""
    pos: WorldVec2
    height: float = 0.0
    footprint: dict[str, float] = Field(default_factory=dict)
    visual: str = ""


class EditEntitiesBody(BaseModel):
    session_id: str
    instruction: str
    entities: list[GeoEntityRef] = Field(default_factory=list, max_length=120)
    # geo-id → node ids that show it; lets us compute the blast-radius here.
    references: dict[str, list[str]] = Field(default_factory=dict)
    scene_view: SceneView | None = None
    trace_id: str | None = None


def _decode_extract_image(image_data_url: str) -> bytes:
    from obs import log

    try:
        _, _, b64 = image_data_url.partition(",")
        return base64.b64decode(b64) if b64 else b""
    except Exception as exc:
        log(
            "warn",
            "extract_entities.image_decode_failed",
            error=f"{type(exc).__name__}: {exc}",
        )
        return b""


def _box_from_det(d: Detection) -> dict[str, float]:
    cx, cy = float(d["x_pct"]), float(d["y_pct"])
    bw, bh = float(d["w_pct"]), float(d["h_pct"])
    x1, y1 = max(0.0, cx - bw / 2.0), max(0.0, cy - bh / 2.0)
    x2, y2 = min(1.0, cx + bw / 2.0), min(1.0, cy + bh / 2.0)
    return {
        "x_pct": x1,
        "y_pct": y1,
        "w_pct": max(0.0, x2 - x1),
        "h_pct": max(0.0, y2 - y1),
    }


def _match_by_label(by_label: dict[str, Any], name: str) -> Any:
    key = name.lower().strip()
    return by_label.get(key) or next(
        (v for k, v in by_label.items() if k and (k in key or key in k)),
        None,
    )


async def _apply_segment_borders(
    geo_img_bytes: bytes,
    labels: list[str],
    dets: list[Detection],
    result: Any,
) -> None:
    from obs import log

    try:
        from providers.segmenter import segment as _segment

        segs = await _segment(geo_img_bytes, labels, boxes=dets)
        seg_by = {str(s.get("label", "")).lower().strip(): s for s in segs}
        for item, name in [
            *((e, e.name) for e in result.added),
            *((u, u.match_name) for u in result.updated),
        ]:
            seg = _match_by_label(seg_by, name)
            poly = seg.get("polygon") if seg else None
            if poly and len(poly) >= 3:
                item.border = poly
    except Exception as exc:
        log("info", "extract.segment_failed", error=f"{type(exc).__name__}: {exc}")


async def _localize_extracted_entities(geo_img_bytes: bytes, result: Any) -> None:
    from obs import log
    from providers import detector as _detector

    labels = [e.name for e in result.added] + [u.match_name for u in result.updated]
    if not labels:
        return
    try:
        dets = await _detector.detect(geo_img_bytes, labels)
        by_label = {str(d.get("label", "")).lower().strip(): d for d in dets}
        for item, name in [
            *((e, e.name) for e in result.added),
            *((u, u.match_name) for u in result.updated),
        ]:
            det = _match_by_label(by_label, name)
            item.bbox = _box_from_det(det) if det else None
        if _segment_borders_on():
            await _apply_segment_borders(geo_img_bytes, labels, dets, result)
        located = sum(1 for e in result.added if e.bbox) + sum(
            1 for u in result.updated if u.bbox
        )
        total = len(result.added) + len(result.updated)
        log(
            "warn" if total and not located else "info",
            "extract.localized",
            located=located,
            total=total,
        )
    except Exception as exc:
        log("warn", "extract.localize_failed", error=f"{type(exc).__name__}: {exc}")


async def _await_view_estimate(
    view_task: _asyncio.Task[ViewEstimate] | None,
) -> ViewEstimate | None:
    from obs import log

    if view_task is None:
        return None
    try:
        view = await view_task
        log(
            "info",
            "extract.view",
            view_level=view["level"],
            projection=view["projection"],
            pitch_deg=view["pitch_deg"],
        )
        return view
    except Exception as exc:
        log("warn", "extract.view_failed", error=f"{type(exc).__name__}: {exc}")
        return None


def _planned_places(picture: bytes) -> dict[str, Any] | None:
    """The answer for a picture that was painted after a plan. Nobody has to look at it: the plan knows each place."""
    from providers import planned_place

    places = planned_place.places(picture)
    if places is None:
        return None
    usual = {"aliases": [], "facts": [], "state": {}, "confidence": 1.0, "border": None}
    view: dict[str, object] = {"level": "map", "projection": "oblique", "pitch_deg": -planned_place.TILT, "scale_tier": "city", "confidence": 1.0}
    return {
        "result": {"added": [{**usual, **p} for p in places], "updated": []},
        "view": view,
        "view_spec": _estimate_view_spec(view),
    }


@fastapi_app.post("/extract-entities")
async def extract_entities_endpoint(
    req: Request, body: ExtractEntitiesBody
) -> JSONResponse:
    """Run the world-memory extractor on a freshly-rendered page."""
    from obs import TRACE_HEADER, bind_trace, log, record_error
    from providers import llm as llm_provider
    from providers import spend

    trace_id = bind_trace(req.headers.get(TRACE_HEADER) or body.trace_id)
    guard = _paid_guard(req, trace_id, body.session_id)
    if guard is not None:
        return guard
    geo_img_bytes = _decode_extract_image(body.image_data_url)
    if (planned := _planned_places(geo_img_bytes)) is not None:
        return JSONResponse({**planned, "trace_id": trace_id}, headers={"X-Trace-Id": trace_id})
    spend.record_vlm_call(body.session_id)
    log(
        "info",
        "extract_entities.request",
        node_id=body.node_id,
        session_id=body.session_id,
        prior_count=len(body.prior_entities),
        caption_len=len(body.caption or ""),
        scene_desc_len=len(body.scene_description or ""),
        image_kb=len(body.image_data_url) // 1024,
    )
    view_task: _asyncio.Task[ViewEstimate] | None = None
    if geo_img_bytes:
        from providers import view_estimator as _view

        view_task = _asyncio.create_task(_view.estimate_view(geo_img_bytes, body.caption))
    try:
        result = await llm_provider.extract_entities(
            image_data_url=body.image_data_url,
            caption=body.caption,
            scene_description=body.scene_description,
            prior_entities=[e.model_dump() for e in body.prior_entities],
        )
    except Exception as exc:
        record_error("extract_entities", exc, node_id=body.node_id)
        if view_task is not None:
            view_task.cancel()
        return _err_json(exc, trace_id)

    for entity in result.added:
        entity.bbox = None
    for update in result.updated:
        update.bbox = None
    if geo_img_bytes and (result.added or result.updated):
        await _localize_extracted_entities(geo_img_bytes, result)

    view = await _await_view_estimate(view_task)
    view_spec = (
        _estimate_view_spec(cast("dict[str, object]", view))
        if view is not None and float(view.get("confidence", 0.0)) >= 0.7
        else None
    )
    return JSONResponse(
        {
            "result": {
                "added": [
                    {
                        "kind": e.kind,
                        "name": e.name,
                        "appearance": e.appearance,
                        "aliases": e.aliases,
                        "facts": e.facts,
                        "state": e.state,
                        "confidence": e.confidence,
                        "bbox": e.bbox,
                        "border": e.border,
                    }
                    for e in result.added
                ],
                "updated": [
                    {
                        "match_name": u.match_name,
                        "changes": u.changes,
                        "confidence": u.confidence,
                        "bbox": u.bbox,
                        "border": u.border,
                    }
                    for u in result.updated
                ],
            },
            "view": view,
            "view_spec": view_spec,
            "trace_id": trace_id,
        },
        headers={"X-Trace-Id": trace_id},
    )


def _estimate_view_spec(view: dict[str, object]) -> ViewSpecDict:
    from providers.prompt_library import policy as view_policy

    return view_policy.estimate_to_view_spec(view)


@fastapi_app.post("/edit-entities")
async def edit_entities_endpoint(req: Request, body: EditEntitiesBody) -> JSONResponse:
    """Turn an NL instruction into structured geo edits + a blast-radius (P5).

    Gated by GEOMETRIC_WORLD (403 when off → behaves as if absent). The web
    layer applies the returned edits to the world_map and surfaces the
    blast-radius as a "restage N scenes?" confirm. One text-LLM call; no
    Mongo/R2 here — the edits are just structured JSON.
    """
    from obs import TRACE_HEADER, bind_trace, log, record_error
    from providers import llm as llm_provider
    from providers import spend

    trace_id = bind_trace(req.headers.get(TRACE_HEADER) or body.trace_id)
    guard = _paid_guard(req, trace_id, body.session_id)
    if guard is not None:
        return guard
    spend.record_vlm_call(body.session_id)
    log(
        "info",
        "edit_entities.request",
        session_id=body.session_id,
        instruction_len=len(body.instruction or ""),
        entity_count=len(body.entities),
    )
    try:
        plan = await llm_provider.edit_entities_nl(
            instruction=body.instruction,
            entities=[e.model_dump() for e in body.entities],
            references=body.references,
            scene_view=body.scene_view.model_dump() if body.scene_view else None,
        )
    except Exception as exc:
        record_error("edit_entities", exc, session_id=body.session_id)
        return _err_json(exc, trace_id)
    return JSONResponse(
        {
            "plan": {"edits": plan.edits, "blast_radius": plan.blast_radius},
            "trace_id": trace_id,
        },
        headers={"X-Trace-Id": trace_id},
    )


class PlanWorldBody(BaseModel):
    session_id: str
    description: str
    answers: list[str] = Field(default_factory=list, max_length=8)
    trace_id: str | None = None


@fastapi_app.post("/plan-world")
async def plan_world_endpoint(req: Request, body: PlanWorldBody) -> JSONResponse:
    """Describe a place -> a logical object world (B1, WORLD_FROM_DESCRIPTION).

    Parse the description into a SceneGraph (one text-LLM call), then run the pure
    deterministic solver server-side. Returns {graph, solved, trace_id}: `solved`
    is the WorldEntityGeo[] ready for upsertEntityGeos, or null when the graph is
    BLOCKED (hard contradiction / over-pack / empty-region collision) -> the
    client must ASK first. Gated by WORLD_FROM_DESCRIPTION (403 when off). One LLM
    call + pure CPU; no Mongo/R2 here.
    """
    import time
    from dataclasses import asdict

    from obs import TRACE_HEADER, bind_trace, log, record_error
    from providers import llm as llm_provider
    from providers import spend
    from providers.geometry_checks import check_geo_entities
    from providers.layout_solver import solve_layout

    trace_id = bind_trace(req.headers.get(TRACE_HEADER) or body.trace_id)
    if not env_flag("WORLD_FROM_DESCRIPTION"):
        return _gate_json("describe-a-place disabled (set WORLD_FROM_DESCRIPTION=1)", trace_id)
    guard = _paid_guard(req, trace_id, body.session_id)
    if guard is not None:
        return guard
    spend.record_vlm_call(body.session_id)
    log("info", "plan_world.request", session_id=body.session_id,
        description_len=len(body.description or ""), answers=len(body.answers))
    try:
        graph = await llm_provider.plan_world_from_description(body.description, body.answers or None)
        result = solve_layout(graph, nest_inside=True)
    except Exception as exc:
        record_error("plan_world", exc, session_id=body.session_id)
        return _err_json(exc, trace_id)
    # Union the solver's mechanical questions (Layer B, blocking-first) with the
    # planner's (Layer A), deduped + capped at 2.
    questions = list(dict.fromkeys([*result.clarifiers, *graph.clarifiers]))[:2]
    graph_dict = asdict(graph)
    graph_dict["clarifiers"] = questions
    solved = None
    if not result.blocked:
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        solved = [{**g, "updated_at": now} for g in result.geos]
        # Anchor: the solver is pure + golden-tested, but log any geometry
        # invariant break in its output so a regression surfaces in traces.
        geo_issues = check_geo_entities(solved)
        if geo_issues:
            log("warn", "plan_world.geo_issues", session_id=body.session_id,
                count=len(geo_issues), issues=[str(i) for i in geo_issues][:8])
    return JSONResponse(
        {"graph": graph_dict, "solved": solved, "trace_id": trace_id},
        headers={"X-Trace-Id": trace_id},
    )


@fastapi_app.get("/health")
async def health() -> dict:
    return {"ok": True, "service": APP_NAME}


@fastapi_app.get("/status")
async def status() -> dict:
    from obs import status_payload

    return await status_payload(APP_NAME)


@fastapi_app.get("/models")
async def models() -> dict:
    """The image-model registry (slug + capabilities) for pickers — the dev
    model dropdown reads this through the web's /api/models proxy."""
    from providers import model_router

    return {"models": model_router.registry()}


class ModerateTextBody(BaseModel):
    text: str


@fastapi_app.post("/moderate-text")
async def moderate_text(body: ModerateTextBody) -> dict:
    """Thin wrapper over providers/moderation.flagged for web-side flows
    (gallery publish). MODERATE_PROMPTS off -> instantly allowed; fail-open
    inside the module, same as the generate-path check."""
    from providers import moderation

    blocked, reason = await moderation.flagged(body.text)
    return {"allowed": not blocked, "reason": reason}


@fastapi_app.get("/trace/recent")
async def trace_recent(limit: int = 50) -> dict:
    """Return the in-memory ring buffer of recent completed traces.

    Powers the /admin/trace dashboard. Buffer is bounded (TRACE_BUFFER_MAX,
    default 200) and process-local, so this is for ops/dev visibility, not
    a long-term store.
    """
    from obs import recent_traces

    clamped = max(1, min(int(limit), 200))
    return {"ok": True, "service": APP_NAME, "traces": recent_traces(clamped)}


@fastapi_app.get("/trace/abort-stats")
async def trace_abort_stats(limit: int = 100) -> dict:
    """Return aggregated stale-click stats: counts + wasted ms + $ per stage.

    The bench/audit deliverable from the Bet E plan — confirms or refutes
    the $200-400/month stale-click waste estimate by tracking every
    client-disconnect during the SSE pipeline.
    """
    from obs import abort_stats

    clamped = max(0, min(int(limit), 500))
    return {"ok": True, "service": APP_NAME, **abort_stats(clamped)}


@app.function(secrets=secrets, min_containers=0, timeout=INGRESS_TIMEOUT_S)
@modal.asgi_app()
def fastapi_ingress() -> FastAPI:
    return fastapi_app
