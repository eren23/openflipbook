"""Tap/query single-`final` SSE stream, extracted from generate._event_stream.

Pipeline:
1. Validate strict-world request (when armed) and resolve click subject.
2. Apply arrival intent (exterior physical-reference or interior form).
3. Plan page, compose prompt, and run moderation.
4. Build view/layout/zoom/enter render plan.
5. Dispatch to one of four render paths (strict / judged zoom / enter edit / fresh+draft).
6. Run optional VLM grounding and stream the final SSE payload.
"""

from __future__ import annotations

import asyncio as _asyncio
import contextlib
import dataclasses
import functools
import hashlib
import ipaddress
import os
import time as _time
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, cast
from urllib.parse import urlsplit

from _env import env_flag
from city import HIGH, LAND
from obs import log
from providers import decisions, llm, model_router, pencil, spend
from providers import image as image_provider
from providers import image_edit as image_edit_provider
from providers.decisions.sites import click_incumbent, click_state
from providers.generate_modes._events import (
    GenerateFinalEvent,
    RejectedAttemptRecord,
    SentRefRecord,
    ViewVerdict,
)
from providers.generate_modes._frames import progress_frame
from providers.prompt_library.place_text import place_only

if TYPE_CHECKING:
    from generate import GenerateBody, WorldContextEntity
    from providers.geometry import ProjectedEntity as ProjectedEntityDict
    from providers.image import GeneratedImage
    from providers.judge import JudgeResult
    from providers.prompt_library.types import ViewSpec as ViewSpecDict
    from providers.render_loop import Attempt, Rendered


_ENTER_AS_TO_RENDER: dict[str, str] = {
    "scene": "place_scene",
    "submap": "place_submap",
    "explainer": "explainer",
}

_CLASSIC_ENTER_AS_TO_RENDER: dict[str, str] = {
    "scene": "place_closeup",
    "submap": "place_submap",
}

_VALID_RENDER_MODES = frozenset({"place_scene", "place_submap", "place_closeup", "explainer"})
_VALID_PLACE_FORMS = frozenset({"interior", "complex", "landscape", "generic"})
# The source picture plus at most three references.
_MAX_REFERENCE_PICTURES = 4


def _sanitize_hint(raw: str | None, max_len: int) -> str:
    """Cap length and strip control chars from client-supplied prefetch hints."""
    if not raw:
        return ""
    cleaned = "".join(ch for ch in raw if ch == "\n" or ch == "\t" or ch >= " ").strip()
    return cleaned[:max_len]


def _sanitize_whole_entries(
    raw: str | None, max_len: int, *, max_entries: int = 6
) -> str:
    """Sanitize a semicolon-separated neighbour list without cutting mid-entry
    or mid-word. Keeps at most `max_entries` complete entries within `max_len`."""
    if not raw:
        return ""
    cleaned = "".join(ch for ch in raw if ch == "\n" or ch == "\t" or ch >= " ").strip()
    if not cleaned:
        return ""
    had_period = cleaned.endswith(".")
    body_text = cleaned[:-1].strip() if had_period else cleaned
    entries = [e.strip() for e in body_text.split(";") if e.strip()][:max_entries]
    kept: list[str] = []
    budget = max_len - (1 if had_period else 0)
    used = 0
    for entry in entries:
        sep = 2 if kept else 0
        if used + sep + len(entry) <= budget:
            kept.append(entry)
            used += sep + len(entry)
        elif not kept:
            # First entry alone exceeds budget: trim cleanly at a word boundary.
            cut = entry[: budget + 1]
            space = cut.rfind(" ")
            trimmed = (cut[:space] if space > 12 else entry[:budget]).rstrip(" ,;:-")
            if trimmed:
                kept.append(trimmed)
            break
        else:
            break
    if not kept:
        return ""
    out = "; ".join(kept)
    return out + "." if had_period else out


def _score_or_none(j: JudgeResult | None) -> float | None:
    return round(float(j.score), 1) if j is not None else None


def _attempt_rationale(a: Attempt) -> str:
    parts = [
        j.rationale.strip()
        for j in (a.conformance, a.same_place, a.medium, a.detail, a.interior)
        if j is not None and j.rationale.strip()
    ]
    return "; ".join(parts)[:280]


def _verdict_from_attempt(a: Attempt, attempts: int, accepted: bool) -> ViewVerdict | None:
    verdict: ViewVerdict = {
        "same_place": _score_or_none(a.same_place),
        "conformance": _score_or_none(a.conformance),
        "medium": _score_or_none(a.medium),
        "detail": _score_or_none(a.detail),
        "interior": _score_or_none(a.interior),
        "attempts": attempts,
        "accepted": accepted,
    }
    if a.same_place is not None and a.same_place.feature_marks:
        verdict["feature_marks"] = [
            {"name": m["name"], "status": m["status"]} for m in a.same_place.feature_marks
        ]
    if a.same_place is not None and a.same_place.neighbor_marks:
        verdict["neighbor_marks"] = [
            {"name": m["name"], "status": m["status"]} for m in a.same_place.neighbor_marks
        ]
    if not accepted:
        rationale = _attempt_rationale(a)
        if rationale:
            verdict["rationale"] = rationale
    axes = (a.same_place, a.conformance, a.medium, a.detail, a.interior)
    return verdict if any(x is not None for x in axes) else None


@dataclass
class _TapEvidence:
    enabled: bool
    refs: list[tuple[str, str]] = dataclasses.field(default_factory=list)
    rejected: list[tuple[int, Rendered, str]] = dataclasses.field(default_factory=list)

    def reference(self, role: str, url: str | None) -> None:
        if self.enabled and url and url.startswith("data:image/"):
            self.refs.append((role, url))

    def candidate(
        self, index: int, image: Rendered, accepted: bool = False, *, role: str = "rejected"
    ) -> None:
        if self.enabled and not accepted:
            self.rejected.append((index + 1, image, role))

    def delivered(self, image: object) -> None:
        # The picture that the user gets is the page, not a refusal.
        for i in range(len(self.rejected) - 1, -1, -1):
            if self.rejected[i][1] is image and self.rejected[i][2] == "rejected":
                del self.rejected[i]
                return

    def frames(self, sse: Callable[..., bytes], trace_id: str) -> Iterator[bytes]:
        for role, url in self.refs:
            yield sse({"type": "private_evidence", "role": role, "data_url": url}, trace_id)
        for attempt, image, role in self.rejected:
            yield sse({
                "type": "private_evidence",
                "role": role,
                "attempt": attempt,
                "data_url": image_provider.encode_data_url(image.jpeg_bytes, getattr(image, "mime_type", "image/jpeg")),
            }, trace_id)


def _collect_sent_refs(
    refs: list[tuple[str, str | None]], evidence: _TapEvidence | None = None,
) -> list[SentRefRecord]:
    from providers.render_loop import data_url_bytes

    records: list[SentRefRecord] = []
    for role, url in refs:
        raw = data_url_bytes(url)
        if raw:
            if evidence:
                evidence.reference(role, url)
            records.append({"role": role, "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw)})
    return records


def _collect_rejected_attempts(attempts: list[Attempt]) -> list[RejectedAttemptRecord]:
    rejected: list[RejectedAttemptRecord] = []
    for att in attempts:
        if att.accepted:
            continue
        raw_bytes = getattr(att.image, "jpeg_bytes", b"") or b""
        rejected.append(
            {
                "attempt": att.index + 1,
                "sha256": hashlib.sha256(raw_bytes).hexdigest(),
                "same_place": _score_or_none(att.same_place),
                "conformance": _score_or_none(att.conformance),
                "medium": _score_or_none(att.medium),
                "detail": _score_or_none(att.detail),
                "interior": _score_or_none(att.interior),
                "rationale": _attempt_rationale(att),
            }
        )
    return rejected[:6]


def _sendable_ref(url: str | None) -> str | None:
    """The provider fetches a URL itself: only inline data or public https."""
    url = (url or "").strip()
    if not url or url.startswith("data:"):
        return url or None
    parts = urlsplit(url)
    host = parts.hostname or ""
    try:
        public = ipaddress.ip_address(host).is_global
    except ValueError:
        public = "." in host and not host.endswith((".localhost", ".local", ".internal"))
    if parts.scheme == "https" and public:
        return url
    log("warn", "tap.identity_ref_unusable")
    return None


def _resolve_identity_ref(
    body: GenerateBody, ctx: _TapContext, hooks: _TapHooks
) -> str | None:
    pinned = _sendable_ref(hooks.condition_url(body, "identity"))
    if pinned:
        return pinned
    matched = hooks.match_entity(
        body.world_context or [], ctx.view_subject or body.prefetched_subject or ctx.query
    )
    ref = matched.get("reference_image_url") if matched else None
    return _sendable_ref(ref) if isinstance(ref, str) else None


def _zoom_receipt(v: JudgeResult | None, d: JudgeResult | None, attempts: int, ok: bool) -> ViewVerdict:
    return {
        "same_place": _score_or_none(v),
        "conformance": None,
        "medium": None,
        "detail": round(float(d.score), 1) if d is not None else None,
        "interior": None,
        "attempts": attempts,
        "accepted": ok,
    }


def _classic_zoom_mode(enter_as: str | None) -> str | None:
    return _CLASSIC_ENTER_AS_TO_RENDER.get((enter_as or "").strip().lower())


async def _race_preview[T](q: _asyncio.Queue[T], task: _asyncio.Future) -> T | None:
    """The next thing in the queue, or None when `task` is finished and the queue is empty."""
    get = _asyncio.ensure_future(q.get())
    done, _pending = await _asyncio.wait({get, task}, return_when=_asyncio.FIRST_COMPLETED)
    if get in done:
        return get.result()
    get.cancel()
    return None


@dataclass(frozen=True)
class _TapHooks:
    evidence: _TapEvidence
    started: float
    effective_web_search: bool
    ingress_timeout_s: float
    sse: Callable[..., bytes]
    abort: Callable[[str], Awaitable[None]]
    condition_url: Callable[[GenerateBody, str], str | None]
    world_mode_on: Callable[[bool], bool]
    match_entity: Callable[[list[WorldContextEntity], str | None], dict | None]
    view_spec_for: Callable[..., ViewSpecDict | None]
    layout_mismatch: Callable[[GenerateBody, ViewSpecDict | None], bool]
    layout_clause: Callable[..., str]
    camera_clause: Callable[[GenerateBody, ViewSpecDict | None], str]
    same_place_judge: Callable[[Any], Callable[[bytes, bytes], Awaitable[JudgeResult]]]
    vlm_grounding_on: Callable[[], bool]
    vlm_grounding_repair_on: Callable[[], bool]
    run_grounding: Callable[..., Awaitable[tuple[Any, dict[str, Any] | None]]]


@dataclass
class _TapContext:
    query: str
    style_anchor: str | None
    subject_context: str | None
    effective_world_mode: bool
    render_mode: str
    surroundings: str | None = None
    surroundings_pov: bool = False
    surroundings_behind: str | None = None
    place_form: str | None = None
    # The last page of a book, small: clean for the painter, and for the writer
    # with a red ring at the tapped spot when the tap was in the picture.
    last_page: str | None = None
    page_for_writer: str | None = None
    ring: bool = False
    last_drawing: str = ""  # the pencil plan of the last page
    view_subject: str | None = None
    click_status_event: dict[str, Any] | None = None
    arrival_intent: str | None = None
    canonical_bytes: bytes | None = None
    physical_receipt: dict[str, Any] | None = None


@dataclass(frozen=True)
class _RenderPlan:
    plan: llm.PagePlan
    composed_prompt: str
    detailed_map: bool
    region_ref: str | None
    enter_source: str | None
    image_op: str
    use_continuation: bool
    submap_redraw: bool
    use_enter_edit: bool
    view_spec: ViewSpecDict | None
    layout_suppressed: bool
    zoom_register: str
    zoom_instruction: str
    enter_view: ViewSpecDict | None
    enter_projection: str | None
    enter_model_slug: str | None
    enter_retry_model_slug: str | None
    enter_family: str
    interior_enter: bool
    enter_instruction: str
    enter_layout_ref: str | None
    stored_context: str | None = None
    enter_facts: tuple[str, ...] = ()
    enter_city_ref: str | None = None
    enter_identity_ref: str | None = None
    enter_style_ref: str | None = None


@dataclass
class _RenderOutcome:
    image: Any = None
    billed_images: int = 1
    render_unjudged: bool = False
    view_verdict: ViewVerdict | None = None
    rejected_attempts: list[RejectedAttemptRecord] | None = None
    refs: list[SentRefRecord] | None = None
    strict_grounding: dict[str, Any] | None = None
    strict_final_prompt: str | None = None
    error_event: dict[str, Any] | None = None
    plan: llm.PagePlan | None = None  # what the picture really shows, when it was planned in meters first
    unpainted: str = ""  # why the page is still its pencil drawing


def _validate_strict_tap(body: GenerateBody) -> tuple[bytes | None, dict[str, Any] | None]:
    if not body.strict_world:
        return None, None
    from providers.place_identity import reference_crop

    if not env_flag("WORLD_IDENTITY_STRICT") or not body.world_mode or body.mode != "tap":
        return None, {
            "type": "error",
            "message": "Strict world generation is not enabled for this request.",
        }
    if not body.place_reference or body.target_geo_id != body.place_reference.geo_id:
        return None, {"type": "error", "message": "A saved place reference is required."}
    crop = reference_crop(body.place_reference.image_data_url, body.place_reference.bbox)
    return crop, None


def _apply_classic_zoom_route(
    ctx: _TapContext, body: GenerateBody, enter_as: str | None, source: str
) -> None:
    if ctx.effective_world_mode or ctx.render_mode or not body.condition_image_urls:
        return
    mapped = _classic_zoom_mode(enter_as)
    if mapped:
        ctx.render_mode = mapped
        log("info", "tap.zoom_route", enter_as=enter_as, render_mode=mapped, source=source)


def _apply_prefetched_tap(ctx: _TapContext, body: GenerateBody, cleaned_subject: str) -> None:
    ctx.query = cleaned_subject
    ctx.style_anchor = _sanitize_hint(body.prefetched_style, 320) or None
    ctx.subject_context = _sanitize_hint(body.prefetched_subject_context, 400) or None
    ctx.surroundings = _sanitize_whole_entries(body.prefetched_surroundings, 640, max_entries=6) or None
    ctx.surroundings_pov = bool(body.surroundings_pov)
    ctx.surroundings_behind = _sanitize_whole_entries(body.surroundings_behind, 360, max_entries=6) or None
    prefetched_form = (body.prefetched_place_form or "").strip().lower()
    if prefetched_form in _VALID_PLACE_FORMS:
        ctx.place_form = prefetched_form
    _apply_classic_zoom_route(ctx, body, body.prefetched_enter_as, "prefetched")
    ctx.click_status_event = {
        "type": "status",
        "stage": "click_resolved",
        "subject": ctx.query,
    }


def _click_resolved_payload(resolution: Any) -> dict[str, Any]:
    return {
        "type": "status",
        "stage": "click_resolved",
        "subject": resolution.subject,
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
    }


async def _resolve_live_click(
    ctx: _TapContext, body: GenerateBody, cleaned_user_hint: str, hooks: _TapHooks
) -> None:
    assert body.click is not None and body.image is not None
    await hooks.abort("pre-click-resolve")
    resolution = await llm.click_to_subject(
        image_data_url=body.image,
        x_pct=body.click.x_pct,
        y_pct=body.click.y_pct,
        parent_title=body.parent_title or body.query,
        parent_query=body.parent_query or body.query,
        output_locale=body.output_locale,
        user_hint=cleaned_user_hint or None,
        prior_rejected_subject=body.prior_rejected_subject,
        world_mode=ctx.effective_world_mode,
        autonomy="auto",
    )
    await decisions.decide(
        "click.classify",
        state=click_state(
            resolution,
            body.parent_title or body.query,
            body.parent_query or body.query,
            cleaned_user_hint,
            ctx.effective_world_mode,
        ),
        incumbent=click_incumbent(resolution, "auto"),
        session_id=body.session_id,
    )
    if ctx.effective_world_mode and not ctx.render_mode:
        ctx.render_mode = _ENTER_AS_TO_RENDER.get(resolution.enter_as, "explainer")
    else:
        _apply_classic_zoom_route(ctx, body, resolution.enter_as, "resolved")
    if resolution.subject:
        ctx.query = resolution.subject
        ctx.click_status_event = _click_resolved_payload(resolution)
    ctx.style_anchor = resolution.style or ctx.style_anchor
    ctx.subject_context = resolution.subject_context or ctx.subject_context
    ctx.surroundings = resolution.surroundings or ctx.surroundings
    ctx.place_form = resolution.place_form or ctx.place_form


def _small_or_none(url: str | None) -> str | None:
    try:
        return image_provider.small_picture(url) if url else None
    except (OSError, ValueError) as exc:
        log("warn", "tap.last_page_unreadable", error=type(exc).__name__)
        return None


def _take_last_page(ctx: _TapContext, body: GenerateBody, hooks: _TapHooks) -> None:
    marked = _small_or_none(body.image) if body.click else None
    ctx.last_page = _small_or_none(hooks.condition_url(body, "page"))
    ctx.page_for_writer = marked or ctx.last_page
    ctx.ring = marked is not None
    ctx.last_drawing = body.trail[-1].drawing


async def _resolve_tapped_thing(
    ctx: _TapContext, body: GenerateBody, cleaned_user_hint: str, hooks: _TapHooks
) -> None:
    cleaned_subject = _sanitize_hint(body.prefetched_subject, 160)
    if cleaned_subject:
        _apply_prefetched_tap(ctx, body, cleaned_subject)
    elif ctx.ring:
        ctx.query = llm.IN_THE_RING  # the writer looks at the page itself
    else:
        await _resolve_live_click(ctx, body, cleaned_user_hint, hooks)


def _new_tap_context(
    body: GenerateBody,
    canonical_bytes: bytes | None,
    hooks: _TapHooks,
    style_anchor: str | None,
) -> _TapContext:
    raw_mode = "explainer" if body.trail else (body.render_mode or "").strip().lower()
    return _TapContext(
        query=body.query,
        style_anchor=style_anchor,
        subject_context=None,
        effective_world_mode=not body.trail and hooks.world_mode_on(body.world_mode),
        render_mode=raw_mode if raw_mode in _VALID_RENDER_MODES else "",
        canonical_bytes=canonical_bytes,
    )


def _has_tapped_thing(body: GenerateBody) -> bool:
    """A tapped word under the picture has no point in the picture."""
    return body.mode == "tap" and bool(
        _sanitize_hint(body.prefetched_subject, 160) or (body.click and body.image)
    )


async def _apply_tap(ctx: _TapContext, body: GenerateBody, hooks: _TapHooks) -> None:
    """Name the tapped thing, and enter it when it is a mapped place."""
    cleaned_user_hint = _sanitize_hint(body.click_hint, 240)
    await _resolve_tapped_thing(ctx, body, cleaned_user_hint, hooks)
    if ctx.effective_world_mode and ctx.render_mode in ("", "explainer"):
        label_hit = hooks.match_entity(body.world_context, ctx.query)
        if label_hit is not None:
            ctx.render_mode = "place_scene"
            log("info", "world.label_match", subject=ctx.query, entity=label_hit.get("name") or "")
    ctx.view_subject = ctx.query
    if cleaned_user_hint:
        ctx.query = f"{ctx.query} — {cleaned_user_hint}"


def _keep_places_only(ctx: _TapContext) -> None:
    ctx.subject_context = place_only(ctx.subject_context or "") or None
    ctx.surroundings = place_only(ctx.surroundings or "") or None
    ctx.surroundings_behind = place_only(ctx.surroundings_behind or "") or None


async def _resolve_tap_context(
    body: GenerateBody, canonical_bytes: bytes | None, hooks: _TapHooks
) -> _TapContext:
    session_lock = (body.session_style_anchor or "").strip() or None
    ctx = _new_tap_context(body, canonical_bytes, hooks, session_lock)
    if body.trail:
        await _asyncio.to_thread(_take_last_page, ctx, body, hooks)
    if _has_tapped_thing(body):
        await _apply_tap(ctx, body, hooks)
    # Again: the click resolver can write its own style over the session lock.
    if session_lock:
        ctx.style_anchor = session_lock
    if ctx.render_mode == "place_scene":
        _keep_places_only(ctx)
    ctx.arrival_intent = (
        body.arrival_intent if body.strict_world and ctx.render_mode == "place_scene" else None
    )
    return ctx


async def _apply_arrival_intent(
    ctx: _TapContext, body: GenerateBody, hooks: _TapHooks
) -> tuple[bool, dict[str, Any] | None]:
    """Apply exterior/interior arrival intent. Returns (needs_planning_status, error_event)."""
    if ctx.arrival_intent == "interior":
        ctx.place_form = "interior"
        return False, None
    if ctx.arrival_intent != "exterior":
        return False, None

    from providers.arrival import EXTERIOR

    if env_flag("WORLD_ARRIVAL_PHYSICAL_REFERENCE"):
        from providers.arrival_reference import resolve_physical_reference

        await hooks.abort("pre-reference")
        try:
            ref = body.place_reference
            if ref is None:
                raise ValueError("An exterior arrival needs a place reference")
            physical = await _asyncio.wait_for(
                resolve_physical_reference(
                    ref.image_data_url,
                    ref.bbox,
                    ref.label,
                    ref.visual,
                    curated=(ref.provenance or {}).get("kind") == "curated",
                ),
                timeout=60,
            )
            ctx.physical_receipt = physical.receipt
            ctx.canonical_bytes = physical.crop
        except Exception:
            ctx.canonical_bytes = None
            ctx.physical_receipt = {
                "status": "unknown",
                "rationale": "Reference inspection unavailable.",
            }
        log("info", "arrival.physical_reference", target_geo_id=body.target_geo_id, **ctx.physical_receipt)
        await hooks.abort("post-reference")
        if ctx.canonical_bytes is None:
            return True, {
                "type": "error",
                "message": "The full selected structure could not be verified in the reference. Your world is unchanged.",
                "reference_verdict": ctx.physical_receipt,
            }
    ctx.place_form = "generic"
    ctx.subject_context = f"{ctx.subject_context or ''}\n{EXTERIOR}"
    ctx.query = f"{ctx.query}\n{EXTERIOR}"
    return env_flag("WORLD_ARRIVAL_PHYSICAL_REFERENCE"), None


def _first_page(body: GenerateBody, ctx: _TapContext) -> bool:
    """A typed text in world mode. It comes from no other page."""
    before = (ctx.render_mode, ctx.subject_context, body.parent_title, body.parent_query)
    return ctx.effective_world_mode and not any(before) and not body.condition_image_urls


def _land_prompt(plan: llm.PagePlan) -> str:
    """The land itself, in the form that people can walk in later (city/)."""
    style = "the art medium that is named above, with clear edges and natural colors"
    marks = "\n- ".join(plan.facts)
    return (
        f"One real landscape as one picture, {HIGH}\n\n{plan.prompt}\n\n"
        f"Landmarks:\n- {marks}\n\n{LAND.format(style=style)}"
    )


def _own_order(body: GenerateBody, plan: llm.PagePlan) -> str | None:
    """The words for the painter of a place or of a page that explains. None for the other pages."""
    if plan.place:
        return _land_prompt(plan)
    if plan.lesson:
        return llm.lesson_picture(plan)
    if body.trail:
        raise RuntimeError("the next page of the book got no words")  # so nobody pays for its picture
    return None


async def _plan_and_compose(
    body: GenerateBody,
    ctx: _TapContext,
    hooks: _TapHooks,
    on_words: Callable[[llm.PagePlan], None],
) -> tuple[llm.PagePlan, str, bool]:
    world_context_payload = [e.model_dump() for e in body.world_context]
    if world_context_payload:
        log(
            "info",
            "plan.world_context",
            entities=len(world_context_payload),
            first_name=world_context_payload[0].get("name"),
        )
    # "No words in the picture" is meant for maps. A page that explains needs them.
    wordless = body.suppress_map_labels and ctx.render_mode not in ("", "explainer")
    detailed_map = (
        env_flag("DETAILED_MAP", "false")
        and ctx.render_mode == "place_submap"
        and not body.condition_image_urls
        and body.mode != "edit"
    )
    plan: llm.PagePlan | None = None
    if detailed_map:
        map_spec = await llm.expand_map_spec(
            ctx.query,
            style_anchor=ctx.style_anchor,
            output_locale=body.output_locale,
            label_free=body.suppress_map_labels,
        )
        if map_spec is not None:
            plan = llm.PagePlan(map_spec.page_title, map_spec.spec, [], [])
        detailed_map = plan is not None
    if plan is None:
        plan = await llm.plan_page(
            query=ctx.query,
            web_search=hooks.effective_web_search,
            style_anchor=ctx.style_anchor,
            output_locale=body.output_locale,
            parent_title=body.parent_title,
            parent_query=body.parent_query,
            subject_context=ctx.subject_context,
            world_context=world_context_payload,
            render_mode="first_page" if _first_page(body, ctx) else ctx.render_mode or "explainer",
            surroundings=ctx.surroundings,
            label_free=wordless,
            trail=[page.model_dump() for page in body.trail],
            on_words=on_words,
            # A tapped word needs no look at the last page when its pencil plan is known.
            last_page=ctx.page_for_writer if ctx.ring or not ctx.last_drawing else None,
            ring=ctx.ring,
            draws=env_flag("BOOK_PENCIL_PLAN", "true")
            and body.aspect_ratio == "16:9"
            and image_provider.paints_over(body.image_tier, body.image_model),
            last_drawing=ctx.last_drawing,
        )
    own = _own_order(body, plan)
    if own is not None:
        return plan, own, False
    composed = plan.prompt
    if ctx.style_anchor:
        composed = f"Style: {ctx.style_anchor}\n\n{composed}"
    if plan.facts and ctx.render_mode != "place_scene" and not wordless:
        composed += "\n\nLabels to include:\n- " + "\n- ".join(plan.facts)
    if wordless and ctx.render_mode != "place_scene":
        from providers.prompt_library.style import NO_LETTERING

        composed += f"\n\n{NO_LETTERING}"
    return plan, composed, detailed_map


async def _written_already(
    body: GenerateBody, _ctx: _TapContext, _hooks: _TapHooks, on_words: Callable[[llm.PagePlan], None]
) -> tuple[llm.PagePlan, str, bool]:
    """The plan was written while the reader read the page before. Its words and its drawing show at once."""
    assert body.plan is not None
    plan = llm.plan_from(body.plan.model_dump())
    assert plan.lesson is not None
    on_words(dataclasses.replace(plan, lesson=dataclasses.replace(plan.lesson, drawing="")))
    on_words(plan)
    return plan, llm.lesson_picture(plan), False


async def _write_ahead(body: GenerateBody, word: str, hooks: _TapHooks) -> dict[str, Any]:
    """The page behind this word, before somebody taps it."""
    one = body.model_copy(update={"prefetched_subject": word})
    ctx = await _resolve_tap_context(one, None, hooks)
    plan, _, _ = await _plan_and_compose(one, ctx, hooks, lambda _part: None)
    spend.record(body.session_id, spend.PLAN_AHEAD)
    return {"type": "planned", "word": word, "plan": llm.plan_wire(plan)}


def _words_cost(body: GenerateBody, plan: llm.PagePlan) -> float:
    if plan.lesson is None:
        return spend.VLM_STACK_FLAT
    if body.plan:
        return 0.0  # `_write_ahead` counted them
    return spend.PLAN_AHEAD + (spend.FIRST_PLAN if plan.author and plan.author == llm._first_plan_model() else 0.0)


def _next_pages(body: GenerateBody, plan: llm.PagePlan) -> GenerateBody | None:
    """The order for the pages behind the first words of this page, the same that the browser sends for a
    saved page. None: nobody asked, or the next writer needs the picture, because the page has no pencil plan."""
    lesson = plan.lesson
    if not body.plan_next or not lesson or not pencil.drawn(lesson.drawing):
        return None
    read = [page.model_dump() | {"drawing": ""} for page in body.trail]
    page = {"title": plan.page_title, "text": lesson.text, "labels": lesson.labels, "drawing": lesson.drawing}
    kept = {"query", "session_id", "aspect_ratio", "web_search", "image_tier", "image_model", "output_locale"}
    return type(body).model_validate(body.model_dump(include=kept) | {
        "mode": "tap",
        "render_mode": "explainer",
        "world_mode": False,
        "parent_title": plan.page_title,
        "parent_query": body.query,
        "session_style_anchor": body.session_style_anchor or lesson.style,
        "trail": [*read, page],
        "plan_words": lesson.labels[: body.plan_next],
    })


async def _stream_plan(
    body: GenerateBody,
    ctx: _TapContext,
    trace_id: str,
    hooks: _TapHooks,
    out: list[tuple[llm.PagePlan, str, bool]],
) -> AsyncIterator[bytes]:
    """The plan of the page. The words of a page that explains go out before it is complete,
    and then each line of its pencil plan, so the reader sees the drawing grow."""
    yield hooks.sse({"type": "status", "stage": "planning"}, trace_id)
    parts: _asyncio.Queue[llm.PagePlan] = _asyncio.Queue()
    writes = _written_already if body.plan else _plan_and_compose
    task = _asyncio.create_task(writes(body, ctx, hooks, parts.put_nowait))
    shown: int | None = None
    try:
        while (part := await _race_preview(parts, task)) is not None:
            strokes = pencil.wire(pencil.read(part.lesson.drawing if part.lesson else ""))
            if shown is None:
                words = {"type": "status", "stage": "planning", "page_title": part.page_title, **llm.lesson_wire(part)}
                yield hooks.sse(words, trace_id)
            elif len(strokes) > shown:
                yield hooks.sse({"type": "status", "stage": "drawing", "strokes": strokes[shown:]}, trace_id)
            shown = len(strokes)
        out.append(await task)
    finally:
        task.cancel()


def _without_place(body: GenerateBody, ctx: _TapContext, plan: llm.PagePlan) -> GenerateBody:
    """A drawing that explains has no camera, no map and no picture that it continues.
    It needs no quick draft: the reader has the words."""
    if not plan.lesson:
        return body
    ctx.render_mode = "explainer"
    gone = ("image", "scene_view", "condition_image_urls", "condition_roles")
    return body.model_copy(update=dict.fromkeys(gone) | {"expected_layout": [], "skip_draft": True})


def _pick_region_ref(body: GenerateBody, canonical_bytes: bytes | None) -> str | None:
    if canonical_bytes is not None:
        return image_provider.encode_data_url(canonical_bytes, "image/png")
    if not body.condition_image_urls:
        return None
    roles = body.condition_roles or []
    for url, role in zip(body.condition_image_urls, roles, strict=False):
        if role == "region":
            return url
    return body.condition_image_urls[0] if not roles else None


def _resolve_enter_city_ref(
    body: GenerateBody,
    use_enter_edit: bool,
    interior_enter: bool,
    model_slugs: tuple[str | None, str | None],
    hooks: _TapHooks,
) -> str | None:
    ref = hooks.condition_url(body, "city_crop") if use_enter_edit else None
    if not ref or interior_enter:
        return None
    supported = all(
        image_edit_provider.supports_identity_reference(m) for m in model_slugs if m
    )
    return ref if supported else None


def _resolve_enter_layout_ref(
    body: GenerateBody,
    use_enter_edit: bool,
    enter_view: ViewSpecDict | None,
    interior_enter: bool,
    model_slugs: tuple[str | None, str | None],
    hooks: _TapHooks,
) -> str | None:
    ref = hooks.condition_url(body, "layout") if use_enter_edit else None
    if not ref:
        return None
    eye_or_unset = enter_view is None or enter_view.get("projection") == "eye_level"
    supported = all(
        image_edit_provider.supports_identity_reference(m) for m in model_slugs if m
    )
    return ref if eye_or_unset and not interior_enter and supported else None


def _resolve_view_spec(
    body: GenerateBody,
    ctx: _TapContext,
    has_region: bool,
    image_op: str,
    hooks: _TapHooks,
) -> ViewSpecDict | None:
    from providers.prompt_library import camera as camera_lib

    if _first_page(body, ctx):
        return None  # a typed place has its own view (_land_prompt), and an explainer page has none
    view_spec = hooks.view_spec_for(
        body,
        ctx.render_mode,
        world_mode=ctx.effective_world_mode,
        has_region=has_region,
    )
    if ctx.arrival_intent == "exterior" and view_spec is not None:
        view_spec = {**view_spec, "projection": "eye_level", "source": "policy"}
    observer = body.scene_view.observer if body.scene_view else None
    if (
        ctx.render_mode == "place_scene"
        and observer is not None
        and view_spec is not None
        and view_spec.get("azimuth_deg") is None
        and view_spec.get("projection") != "top_down"
    ):
        view_spec = {**view_spec, "azimuth_deg": camera_lib.gaze_bearing(observer.gaze)}
    if view_spec is not None:
        log(
            "info",
            "view.applied",
            projection=view_spec.get("projection"),
            source=view_spec.get("source"),
            op=image_op,
        )
    return view_spec


def _match_stored_entity(
    body: GenerateBody, ctx: _TapContext, hooks: _TapHooks
) -> dict[str, Any] | None:
    geo_id = body.target_geo_id or (body.scene_view.focus_id if body.scene_view else None)
    if geo_id:
        raw_id = geo_id[4:] if geo_id.startswith("geo_") else geo_id
        for ent in body.world_context:
            if ent.id in (geo_id, raw_id):
                return ent.model_dump()
    return hooks.match_entity(body.world_context, ctx.view_subject or ctx.query)


def _known_place_context(
    body: GenerateBody,
    ctx: _TapContext,
    interior_enter: bool,
    hooks: _TapHooks,
) -> tuple[bool, str | None]:
    """Use the stored description for a known exterior place and withhold
    planner-invented facts so they cannot override the city picture."""
    if interior_enter or ctx.render_mode != "place_scene":
        return False, ctx.subject_context
    matched = _match_stored_entity(body, ctx, hooks)
    if matched:
        stored = place_only(str(matched.get("appearance") or ""))
        return True, stored or ctx.subject_context
    has_geo_target = bool(
        body.target_geo_id or (body.scene_view and body.scene_view.focus_id)
    )
    if has_geo_target and ctx.subject_context and ctx.subject_context.strip():
        return True, ctx.subject_context
    return False, ctx.subject_context


def _source_kind_for(body: GenerateBody) -> str:
    kind = (body.source_kind or "map").strip().lower()
    return kind if kind in ("map", "ground", "interior") else "map"


def _same_place_judge_for(
    hooks: _TapHooks, judge_mod: Any, source_kind: str
) -> Callable[[bytes, bytes], Awaitable[JudgeResult]]:
    base = hooks.same_place_judge(judge_mod)
    if source_kind == "map":
        return base

    async def _wrapped(region_bytes: bytes, candidate_bytes: bytes) -> JudgeResult:
        return await base(region_bytes, candidate_bytes, source_kind=source_kind)  # type: ignore[call-arg]

    return _wrapped


def _stored_interior_looks(
    body: GenerateBody, ctx: _TapContext, interior_enter: bool, hooks: _TapHooks
) -> tuple[str | None, str | None]:
    """The saved (outside, inside) look of the place an interior enter goes into."""
    if not interior_enter:
        return None, None
    matched = hooks.match_entity(body.world_context, ctx.view_subject or ctx.query) or {}
    outside = place_only(str(matched.get("appearance") or "")) or None
    inside = str(matched.get("interior_appearance") or "").strip().rstrip(".") or None
    log(
        "info",
        "tap.interior_enter",
        subject=ctx.view_subject or ctx.query,
        has_appearance=outside is not None,
        has_interior=inside is not None,
    )
    return outside, inside


def _takes_references(model_slugs: tuple[str | None, str | None]) -> bool:
    return all(image_edit_provider.supports_identity_reference(m) for m in model_slugs if m)


def _fit_pictures(*by_priority: str | None) -> list[str | None]:
    """Keep the most important references; the source picture takes one place."""
    room = _MAX_REFERENCE_PICTURES - 1
    kept: list[str | None] = []
    for url in by_priority:
        kept.append(url if url and room > 0 else None)
        room -= bool(kept[-1])
    return kept


def _enter_pictures(
    body: GenerateBody,
    ctx: _TapContext,
    hooks: _TapHooks,
    *,
    use_enter_edit: bool,
    interior: bool,
    view: ViewSpecDict | None,
    family: str,
    models: tuple[str | None, str | None],
) -> list[str | None]:
    """The identity, city, layout and style pictures that go with an enter.
    The instruction is built from this same list."""
    layout = _resolve_enter_layout_ref(body, use_enter_edit, view, interior, models, hooks)
    identity = city = style = None
    # Strict mode sends its own reference set (arrival.reference_inputs).
    extras = use_enter_edit and not body.strict_world
    if extras and not interior and _takes_references(models):
        identity = _resolve_identity_ref(body, ctx, hooks)
    # The instruction without a view never names the city crop.
    if extras and view is not None:
        city = _resolve_enter_city_ref(body, use_enter_edit, interior, models, hooks)
    if extras and family != "kontext":
        style = hooks.condition_url(body, "style")
    return _fit_pictures(identity, city, layout, style)


def _finish_enter_instruction(
    text: str,
    body: GenerateBody,
    *,
    inside_look: str | None,
    layout_ref: str | None,
    identity_ref: str | None,
) -> str:
    if inside_look:
        text += f"\n\nThis room has been seen before. Keep this established look: {inside_look}."
    if layout_ref:
        text += "\n\n" + image_edit_provider.layout_reference_sentence(
            [(item.color, item.label) for item in body.layout_legend]
        )
    if identity_ref:
        # The pinned reference is sent second, so later pictures move up by one.
        text = (
            text.replace("Image 3", "Image 4").replace("Image 2", "Image 3")
            + " Image 2 is the pinned identity reference. Keep its distinctive features."
        )
    return text


def _steer_prompt(
    body: GenerateBody,
    ctx: _TapContext,
    composed_prompt: str,
    view_spec: ViewSpecDict | None,
    hooks: _TapHooks,
) -> tuple[str, str, bool]:
    """Add the layout and camera text to the prompt.
    Returns (prompt, layout_clause, layout_suppressed)."""
    layout_suppressed = hooks.layout_mismatch(body, view_spec)
    if layout_suppressed:
        log("warn", "view.layout_register_mismatch", projection=view_spec.get("projection") if view_spec else None)
    layout_clause = "" if layout_suppressed else hooks.layout_clause(body, view_grammar=view_spec is not None)
    if layout_clause:
        composed_prompt += "\n\n" + layout_clause
        log("info", "geo.layout_steered", entities=len(body.expected_layout))
    camera_text = "" if ctx.render_mode == "place_scene" else hooks.camera_clause(body, view_spec)
    if camera_text:
        composed_prompt += "\n\n" + camera_text
    return composed_prompt, layout_clause, layout_suppressed


def _zoom_instruction(
    body: GenerateBody,
    ctx: _TapContext,
    plan: llm.PagePlan,
    layout_clause: str,
    view: ViewSpecDict | None,
    *,
    register: str,
    redraw: bool,
) -> str:
    from providers.prompt_library import camera as camera_lib

    return image_edit_provider.build_zoom_instruction(
        plan.page_title,
        plan.facts,
        layout_clause,
        style_anchor=ctx.style_anchor,
        view=view,
        family=camera_lib.model_family(body.image_model or model_router.resolve_model("zoom_continue")),
        label_free=body.suppress_map_labels,
        register=register,
        faithful=bool(body.scene_view and body.scene_view.closeup),
        redraw=redraw,
    )


def _enter_models(
    body: GenerateBody, enter_view: ViewSpecDict | None, projection: str | None
) -> tuple[str | None, str | None, str]:
    """The model of the first enter attempt, the model of the retry, and the
    family of the first. A model that the request names wins for both."""
    from providers.prompt_library import camera as camera_lib

    slug = body.image_model or model_router.select_enter_model(projection)
    retry_slug = slug if body.image_model else model_router.select_enter_retry_model(slug)
    family = camera_lib.model_family(slug)
    if enter_view is not None and family == "kontext":
        log("warn", "view.kontext_enter_fallback", model=slug)
    return slug, retry_slug, family


def _prepare_render_plan(
    body: GenerateBody,
    ctx: _TapContext,
    plan: llm.PagePlan,
    composed_prompt: str,
    detailed_map: bool,
    hooks: _TapHooks,
) -> _RenderPlan:
    region_ref = _pick_region_ref(body, ctx.canonical_bytes)
    image_op = model_router.select_operation(ctx.render_mode, region_ref is not None)
    use_continuation = image_op == "zoom_continue"
    submap_redraw = use_continuation and ctx.render_mode == "place_submap"
    view_spec = _resolve_view_spec(body, ctx, region_ref is not None, image_op, hooks)

    composed_prompt, layout_clause, layout_suppressed = _steer_prompt(
        body, ctx, composed_prompt, view_spec, hooks
    )

    enter_source = region_ref or body.image
    use_enter_edit = image_op == "enter_scene" and enter_source is not None
    zoom_register = "view" if ctx.render_mode == "place_closeup" else "map"
    zoom_instruction = _zoom_instruction(
        body,
        ctx,
        plan,
        layout_clause,
        view_spec if use_continuation else None,
        register=zoom_register,
        redraw=submap_redraw,
    )
    enter_view = view_spec if image_op == "enter_scene" else None
    enter_projection = str(enter_view.get("projection")) if enter_view else None
    enter_model_slug, enter_retry_slug, enter_family = _enter_models(
        body, enter_view, enter_projection
    )
    interior_enter = ctx.place_form == "interior" and ctx.render_mode == "place_scene"
    known_place, effective_subject_context = _known_place_context(
        body, ctx, interior_enter, hooks
    )
    outside_look, inside_look = _stored_interior_looks(body, ctx, interior_enter, hooks)
    # Planner guesses must not override a place or a room that is already saved.
    enter_facts = [] if known_place or inside_look else plan.facts
    identity_ref, city_ref, layout_ref, style_ref = _enter_pictures(
        body, ctx, hooks,
        use_enter_edit=use_enter_edit,
        interior=interior_enter,
        view=enter_view,
        family=enter_family,
        models=(enter_model_slug, enter_retry_slug),
    )
    enter_instruction = image_edit_provider.build_enter_instruction(
        plan.page_title,
        enter_facts,
        style_anchor=ctx.style_anchor,
        subject_context=effective_subject_context,
        surroundings=ctx.surroundings,
        layout_clause=layout_clause,
        view=enter_view,
        family=enter_family,
        style_ref=bool(style_ref),
        surroundings_pov=ctx.surroundings_pov,
        surroundings_behind=ctx.surroundings_behind,
        interior=interior_enter,
        exterior_appearance=outside_look,
        known_place=known_place,
        source_kind=_source_kind_for(body),
        city_ref=bool(city_ref),
    )
    enter_instruction = _finish_enter_instruction(
        enter_instruction, body,
        inside_look=inside_look, layout_ref=layout_ref, identity_ref=identity_ref,
    )
    if use_enter_edit:
        log("info", "tap.layout_control", attached=layout_ref is not None, legend=len(body.layout_legend))
    return _RenderPlan(
        plan=plan,
        composed_prompt=composed_prompt,
        detailed_map=detailed_map,
        region_ref=region_ref,
        enter_source=enter_source,
        image_op=image_op,
        use_continuation=use_continuation,
        submap_redraw=submap_redraw,
        use_enter_edit=use_enter_edit,
        view_spec=view_spec,
        layout_suppressed=layout_suppressed,
        zoom_register=zoom_register,
        zoom_instruction=zoom_instruction,
        enter_view=enter_view,
        enter_projection=enter_projection,
        enter_model_slug=enter_model_slug,
        enter_retry_model_slug=enter_retry_slug,
        enter_family=enter_family,
        interior_enter=interior_enter,
        enter_instruction=enter_instruction,
        enter_layout_ref=layout_ref,
        stored_context=effective_subject_context,
        enter_facts=tuple(enter_facts),
        enter_city_ref=city_ref,
        enter_identity_ref=identity_ref,
        enter_style_ref=style_ref,
    )


def _can_verify(body: GenerateBody, ctx: _TapContext, rp: _RenderPlan) -> bool:
    """A strict image can be judged only when it has a camera, a saved place
    reference and an edit source."""
    return bool(
        (rp.use_continuation or rp.use_enter_edit)
        and ctx.canonical_bytes is not None
        and rp.region_ref is not None
        and body.image
        and body.place_reference
        and not rp.layout_suppressed
        and rp.view_spec is not None
    )


def _strict_model(body: GenerateBody, rp: _RenderPlan) -> str | None:
    """The model of the strict render. None when it cannot take a place reference."""
    model = (
        (body.image_model or model_router.resolve_model("submap_redraw"))
        if rp.use_continuation
        else rp.enter_model_slug
    )
    if not model or not image_edit_provider.supports_identity_reference(model):
        return None
    return model


def _strict_extras(
    context_url: str | None, rp: _RenderPlan, model: str, aspect_ratio: str
) -> dict[str, Any]:
    """The arguments of the strict edit that not every render has."""
    extra: dict[str, Any] = {}
    if context_url:
        extra["context_ref_url"] = context_url
    if not rp.use_continuation:
        extra |= image_edit_provider.page_shape(model, aspect_ratio)
    return extra


def _log_arrival_references(body: GenerateBody, ctx: _TapContext, policy: str) -> None:
    assert body.place_reference is not None and ctx.canonical_bytes is not None
    log(
        "info",
        "arrival.references",
        target_geo_id=body.target_geo_id,
        policy=policy,
        reference_sha256=hashlib.sha256(ctx.canonical_bytes).hexdigest(),
        provenance=body.place_reference.provenance,
        bbox=(
            ctx.physical_receipt.get("effective_bbox")
            if ctx.physical_receipt
            else body.place_reference.bbox.model_dump()
        ),
        original_bbox=body.place_reference.bbox.model_dump(),
        physical_reference=ctx.physical_receipt,
    )


async def _run_strict_tap(
    body: GenerateBody, ctx: _TapContext, rp: _RenderPlan, hooks: _TapHooks
) -> _RenderOutcome:
    from providers.arrival import reference_inputs
    from providers.place_identity import verify_and_render
    from providers.render_budget import RenderBudget

    if not _can_verify(body, ctx, rp):
        return _RenderOutcome(
            error_event={"type": "error", "message": "This view cannot be verified. Your world is unchanged."}
        )
    model = _strict_model(body, rp)
    if model is None:
        return _RenderOutcome(
            error_event={"type": "error", "message": "The selected model cannot honor a place reference."}
        )
    assert body.place_reference is not None and ctx.canonical_bytes is not None
    assert rp.region_ref is not None and body.image is not None and rp.view_spec is not None
    budget = RenderBudget(
        body.session_id,
        min(2, body.max_attempts or 2),
        _time.monotonic() + max(0, hooks.ingress_timeout_s - 120 - (_time.perf_counter() - hooks.started)),
    )
    refs = reference_inputs(
        body.image,
        rp.region_ref,
        rp.zoom_instruction if rp.use_continuation else rp.enter_instruction,
        body.place_reference.label,
        body.place_reference.visual,
        exterior=ctx.arrival_intent == "exterior",
    )
    _log_arrival_references(body, ctx, refs.policy)
    strict_prompt = refs.instruction

    async def _render(suffix: str, index: int) -> GeneratedImage:
        nonlocal strict_prompt
        strict_prompt = refs.instruction + "\n" + suffix
        rendered = await image_edit_provider.edit_image(
            refs.source,
            strict_prompt,
            model_override=model,
            identity_ref_url=refs.identity,
            budget=budget,
            layout_ref_url=rp.enter_layout_ref,
            **_strict_extras(refs.context, rp, model, body.aspect_ratio),
        )
        log(
            "info",
            "arrival.candidate",
            target_geo_id=body.target_geo_id,
            attempt=index + 1,
            policy=refs.policy,
            output_sha256=hashlib.sha256(rendered.jpeg_bytes).hexdigest(),
            model=rendered.model,
            provider_request_id=rendered.provider_request_id,
        )
        hooks.evidence.candidate(index, rendered)
        return rendered

    async def _strict_ground(img: GeneratedImage) -> dict[str, Any] | None:
        _, report = await hooks.run_grounding(
            img, [e.model_dump() for e in body.expected_layout], repair_on=False, abort=hooks.abort
        )
        return report

    sent_refs = _collect_sent_refs([
        ("region" if refs.context else "context", refs.source),
        ("region", refs.identity), ("context", refs.context), ("layout", rp.enter_layout_ref),
    ], hooks.evidence)
    verified = await verify_and_render(
        _render,
        budget=budget,
        reference=ctx.canonical_bytes,
        label=body.place_reference.label,
        visual=body.place_reference.visual,
        projection=str(rp.view_spec["projection"]),
        facts=list(rp.enter_facts),
        surroundings=ctx.surroundings if rp.use_enter_edit else None,
        source_kind=_source_kind_for(body) if rp.use_enter_edit else None,
        abort=hooks.abort,
        interior=rp.interior_enter,
        exterior=ctx.arrival_intent == "exterior",
        zoom=rp.use_continuation,
        map_zoom=rp.use_continuation and rp.zoom_register == "map",
        grounding=_strict_ground if body.expected_layout else None,
    )
    if not verified.verdict["accepted"]:
        return _RenderOutcome(
            error_event={
                **verified.rejection(),
                "session_spend_estimate": spend.session_total(body.session_id),
            }
        )
    return _RenderOutcome(
        image=verified.image,
        view_verdict=verified.verdict,
        strict_grounding=verified.grounding,
        strict_final_prompt=strict_prompt,
        refs=sent_refs,
    )


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, str(default)))
    except ValueError:
        return default


def _zoom_retry_instruction(
    base: str, verdict: JudgeResult, detail: JudgeResult | None, accept: float, detail_accept: float
) -> str:
    reasons: list[str] = []
    if verdict.score < accept:
        reasons.append((verdict.rationale or "not recognisably the same region, closer")[:200])
    if detail is not None and detail.score < detail_accept:
        reasons.append((detail.rationale or "blurry upscale mush, no fine detail")[:200])
    return (
        base
        + ' A previous attempt was rejected by a reviewer: "'
        + "; ".join(reasons)
        + '". Render the SAME tapped region again — identical structures,'
        " palette and line work — just seen closer."
    )


async def _score_zoom_pair(
    img_bytes: bytes,
    region_bytes: bytes,
    step_in: Callable[[bytes, bytes], Awaitable[JudgeResult]],
    *,
    samples: int,
    detail_on: bool,
    judge_mod: Any,
) -> tuple[list[JudgeResult | None], Exception | None]:
    from providers.render_loop import judge_concurrently

    async def _median_step() -> JudgeResult:
        runs = await _asyncio.gather(*(step_in(region_bytes, img_bytes) for _ in range(samples)))
        return sorted(runs, key=lambda r: r.score)[len(runs) // 2]

    calls: list[Awaitable[JudgeResult | None]] = [_median_step()]
    if detail_on:
        calls.append(judge_mod.score_map_legibility(img_bytes))
    results, failure = await judge_concurrently(*calls)
    return [*results, None][:2], failure


async def _decide_zoom(
    session_id: str,
    zoom_register: str,
    attempt: int,
    v: JudgeResult,
    d: JudgeResult | None,
    accepted: bool,
    retryable: bool,
) -> None:
    axes: dict[str, Any] = {
        "step_in": {"score": v.score, "rationale": (v.rationale or "")[:400]},
    }
    if d is not None:
        axes["legibility"] = {"score": d.score, "rationale": (d.rationale or "")[:400]}
    await decisions.decide(
        "zoom.accept",
        state={"attempt": attempt, "max_attempts": 2, "register": zoom_register, "axes": axes},
        incumbent={"accept": "yes" if accepted else "no", "retry_worth_it": "yes" if retryable else "no"},
        session_id=session_id,
    )


def _zoom_judge_outage(
    image: Any,
    v: JudgeResult | None,
    d: JudgeResult | None,
    failure: Exception | None,
    accept: float,
    detail_accept: float,
) -> _RenderOutcome:
    """Unjudged, unless the judge that did answer rejects the picture."""
    log("warn", "tap.zoom_judge_failed", attempt=1, error=f"{type(failure).__name__}: {failure}")
    rejected = (v is not None and v.score < accept) or (d is not None and d.score < detail_accept)
    return _RenderOutcome(image=image, view_verdict=_zoom_receipt(v, d, 1, False) if rejected else None)


def _zoom_limits(register: str) -> tuple[bool, float, float, int]:
    is_map = register == "map"
    accept = _env_float("TAP_ZOOM_MAP_ACCEPT", 5.0) if is_map else _env_float("TAP_ZOOM_ACCEPT", 6.0)
    detail_accept = _env_float("TAP_ZOOM_DETAIL_ACCEPT", 6.0)
    try:
        samples = max(1, int(os.environ.get("TAP_ZOOM_MAP_SAMPLES", "3"))) if is_map else 1
    except ValueError:
        samples = 3 if is_map else 1
    return is_map, accept, detail_accept, samples


def _zoom_rank(v: JudgeResult, d: JudgeResult | None) -> float:
    return v.score if d is None else min(v.score, d.score)


async def _judged_zoom_task(
    body: GenerateBody,
    rp: _RenderPlan,
    preview_q: _asyncio.Queue[bytes],
    hooks: _TapHooks,
) -> _RenderOutcome:
    assert rp.region_ref is not None
    redraw_model = model_router.resolve_model("submap_redraw")
    region_ref = rp.region_ref

    async def _render_zoom(instr: str) -> GeneratedImage:
        return await image_edit_provider.continue_image(
            region_ref, instr, model_override=redraw_model if rp.submap_redraw else body.image_model
        )

    first = await _render_zoom(rp.zoom_instruction)
    preview_q.put_nowait(first.jpeg_bytes)
    from providers import judge, render_loop

    region_bytes = render_loop.data_url_bytes(region_ref)
    hooks.evidence.reference("region", region_ref if region_bytes else None)
    if body.verify is False or region_bytes is None:
        return _RenderOutcome(image=first)

    is_map, accept, detail_accept, samples = _zoom_limits(rp.zoom_register)
    step_in = _same_place_judge_for(hooks, judge, _source_kind_for(body))

    def _ok(v: JudgeResult, d: JudgeResult | None) -> bool:
        return v.score >= accept and (d is None or d.score >= detail_accept)

    (v1, d1), failure = await _score_zoom_pair(
        first.jpeg_bytes, region_bytes, step_in, samples=samples, detail_on=is_map, judge_mod=judge
    )
    if failure is not None or v1 is None:
        hooks.evidence.candidate(0, first, role="unjudged")
        return _zoom_judge_outage(first, v1, d1, failure, accept, detail_accept)

    ok1 = _ok(v1, d1)
    hooks.evidence.candidate(0, first, ok1)
    log("info", "tap.zoom_judge", attempt=1, score=v1.score, legibility=d1.score if d1 else None, accepted=ok1)
    remaining = hooks.ingress_timeout_s - 120.0 - (_time.perf_counter() - hooks.started)
    await _decide_zoom(body.session_id, rp.zoom_register, 1, v1, d1, ok1, not ok1 and remaining >= 45.0)
    if ok1 or remaining < 45.0:
        return _RenderOutcome(image=first, view_verdict=_zoom_receipt(v1, d1, 1, ok1))

    retry_instr = _zoom_retry_instruction(rp.zoom_instruction, v1, d1, accept, detail_accept)
    second = None
    try:
        second = await _render_zoom(retry_instr)
        (v2, d2), failure = await _score_zoom_pair(
            second.jpeg_bytes, region_bytes, step_in, samples=samples, detail_on=is_map, judge_mod=judge
        )
        if failure is not None or v2 is None:
            raise failure or RuntimeError("zoom judge returned nothing")
    except Exception as exc:
        if second is not None:
            hooks.evidence.candidate(1, second, role="unjudged")
        log("warn", "tap.zoom_retry_failed", attempt=2, error=f"{type(exc).__name__}: {exc}")
        return _RenderOutcome(image=first, view_verdict=_zoom_receipt(v1, d1, 2, False))

    ok2 = _ok(v2, d2)
    hooks.evidence.candidate(1, second, ok2)
    log("info", "tap.zoom_judge", attempt=2, score=v2.score, legibility=d2.score if d2 else None, accepted=ok2)
    await _decide_zoom(body.session_id, rp.zoom_register, 2, v2, d2, ok2, False)
    keep_second = _zoom_rank(v2, d2) >= _zoom_rank(v1, d1)
    chosen_img = second if keep_second else first
    chosen_verdict = _zoom_receipt(v2, d2, 2, ok2) if keep_second else _zoom_receipt(v1, d1, 2, False)
    return _RenderOutcome(image=chosen_img, view_verdict=chosen_verdict)


def _enter_edit_kwargs(model: str | None, rp: _RenderPlan, aspect_ratio: str) -> dict[str, Any]:
    identity_ref, city = rp.enter_identity_ref, rp.enter_city_ref
    kwargs: dict[str, Any] = {
        "model_override": model,
        "style_ref_url": rp.enter_style_ref,
        "layout_ref_url": rp.enter_layout_ref,
        **(image_edit_provider.page_shape(model, aspect_ratio)),
    }
    if (identity_ref or city) and model and image_edit_provider.supports_identity_reference(model):
        kwargs["identity_ref_url"] = identity_ref or city
        if identity_ref and city:
            kwargs["context_ref_url"] = city
    return kwargs


def _make_same_place_judge(
    judge_mod: Any,
    body: GenerateBody,
    ctx: _TapContext,
    rp: _RenderPlan,
    hooks: _TapHooks,
) -> Callable[[bytes, bytes], Awaitable[JudgeResult]] | None:
    if rp.interior_enter:
        return None
    source = _source_kind_for(body)
    base_judge = _same_place_judge_for(hooks, judge_mod, source)
    if hooks.same_place_judge(judge_mod) is not judge_mod.score_step_in:
        return base_judge
    features = judge_mod.extract_expected_features(rp.stored_context, list(rp.enter_facts))
    # Map bearings (not view-relative text) can name places behind the camera.
    view: ViewSpecDict = rp.enter_view or {"projection": "top_down"}
    mapped = not ctx.surroundings_pov and view.get("projection") != "top_down"
    neighbors = judge_mod.extract_expected_neighbors(
        ctx.surroundings, facing_deg=view.get("azimuth_deg") if mapped else None
    )
    if not features and not neighbors:
        return base_judge

    async def _structured(region: bytes, candidate: bytes) -> JudgeResult:
        res: JudgeResult = await judge_mod.score_step_in_structured(
            region,
            candidate,
            source_kind=source,
            expected_features=features,
            expected_neighbors=neighbors,
        )
        return res

    return _structured


async def _stream_enter_edit(
    body: GenerateBody,
    ctx: _TapContext,
    rp: _RenderPlan,
    trace_id: str,
    hooks: _TapHooks,
    out: list[_RenderOutcome],
) -> AsyncIterator[bytes]:
    assert rp.enter_source is not None
    enter_source = rp.enter_source
    enter_style_ref, enter_identity_ref = rp.enter_style_ref, rp.enter_identity_ref
    sent_refs = _collect_sent_refs([
        ("region", enter_source), ("identity", enter_identity_ref), ("city_crop", rp.enter_city_ref),
        ("style", enter_style_ref), ("layout", rp.enter_layout_ref),
    ], hooks.evidence)
    view_loop = rp.enter_view is not None and body.verify is not False
    log(
        "info",
        "tap.enter_edit",
        model=rp.enter_model_slug,
        retry_model=rp.enter_retry_model_slug if rp.enter_retry_model_slug != rp.enter_model_slug else None,
        source="region" if rp.region_ref else "parent_image",
        style_ref=bool(enter_style_ref),
        identity_ref=bool(enter_identity_ref),
        projection=rp.enter_projection,
        loop=view_loop,
    )
    if not view_loop:
        img = await image_edit_provider.edit_image(
            enter_source,
            rp.enter_instruction,
            **_enter_edit_kwargs(rp.enter_model_slug, rp, body.aspect_ratio),
        )
        out.append(_RenderOutcome(image=img, refs=sent_refs, strict_final_prompt=rp.enter_instruction))
        return

    from providers import judge, render_loop

    async def _render_attempt(suffix: str, attempt_index: int) -> GeneratedImage:
        instr = rp.enter_instruction if not suffix else f"{rp.enter_instruction}\n\n{suffix}"
        model = rp.enter_model_slug if attempt_index == 0 else rp.enter_retry_model_slug
        return await image_edit_provider.edit_image(
            enter_source,
            instr,
            **_enter_edit_kwargs(model, rp, body.aspect_ratio),
        )

    async def _render_first(suffix: str) -> GeneratedImage:
        return await _render_attempt(suffix, 0)

    detail_features = [f for f in rp.enter_facts if f and f.strip()]
    detail_title = rp.plan.page_title or ctx.query

    async def _judge_detail(img_bytes: bytes) -> JudgeResult:
        return await judge.score_feature_articulation(img_bytes, detail_title, detail_features)

    loop_cfg = render_loop.loop_config_from_env(body.max_attempts)
    if rp.interior_enter:
        loop_cfg = dataclasses.replace(loop_cfg, accept_interior=_env_float("INTERIOR_ACCEPT", 6.0))
    deadline = _time.monotonic() + max(
        60.0, hooks.ingress_timeout_s - 180.0 - (_time.perf_counter() - hooks.started)
    )
    attempts: list[Attempt] = []
    async for att in render_loop.iter_attempts(
        _render_first,
        projection=rp.enter_projection or "",
        region_bytes=render_loop.data_url_bytes(enter_source),
        judge_conformance=judge.score_view_conformance,
        judge_same_place=_make_same_place_judge(judge, body, ctx, rp, hooks),
        config=loop_cfg,
        judge_detail=_judge_detail,
        judge_medium=judge.score_style_pair,
        judge_interior=judge.score_interior if rp.interior_enter else None,
        family=rp.enter_family,
        render_for_attempt=_render_attempt,
        abort=hooks.abort,
        deadline_s=deadline,
        emit_preview=True,
    ):
        if att.preview:
            yield await progress_frame(hooks.sse, att.image.jpeg_bytes, att.index, trace_id)
            continue
        attempts.append(att)
        hooks.evidence.candidate(att.index, att.image, att.accepted)
        if (
            not att.accepted
            and att.index + 1 < loop_cfg.max_attempts
            and att.index != 0
        ):
            yield await progress_frame(hooks.sse, att.image.jpeg_bytes, att.index, trace_id)
    loop_res = render_loop.conclude(attempts)
    unjudged = loop_res.best.unjudged
    verdict = None if unjudged else _verdict_from_attempt(loop_res.best, len(attempts), loop_res.accepted)
    rejected = _collect_rejected_attempts(attempts)
    out.append(
        _RenderOutcome(
            image=loop_res.image,
            billed_images=max(1, len(attempts)),
            render_unjudged=unjudged,
            view_verdict=verdict,
            rejected_attempts=rejected or None,
            refs=sent_refs,
            strict_final_prompt=rp.enter_instruction,
        )
    )


def _drawing(plan: llm.PagePlan) -> str:
    """The pencil plan of a page. Empty when there is too little on it: then the painter works from the words."""
    return plan.lesson.drawing if plan.lesson and pencil.drawn(plan.lesson.drawing) else ""


def _painter_order(body: GenerateBody, ctx: _TapContext, rp: _RenderPlan) -> dict[str, Any]:
    """The words and the pictures for the painter of a new picture."""
    if rp.plan.lesson:
        drawing = _drawing(rp.plan)
        sheet = image_provider.encode_data_url(pencil.picture(pencil.read(drawing)), "image/png") if drawing else None
        return {
            "prompt": rp.composed_prompt,
            "reference_urls": [picture for picture in (sheet, ctx.last_page) if picture] or None,
            "reference_note": llm.lesson_reference(rp.plan, drawn=bool(drawing), seen=ctx.last_page is not None),
        }
    refs = body.condition_image_urls or None
    preamble = ""
    if refs:
        cond_mode = "place_scene" if ctx.render_mode == "place_scene" else body.mode
        preamble = image_provider.conditioning_preamble(body.condition_roles or [], cond_mode)
    return {"prompt": preamble + rp.composed_prompt, "reference_urls": refs}


async def _paint_fresh(body: GenerateBody, ctx: _TapContext, rp: _RenderPlan, model: str | None) -> _RenderOutcome:
    """The painting of a new page. With a pencil plan a page cannot fail: a painter that refuses
    gets one more order, without a word about the subject, and at the end the plan is the picture."""
    paint = functools.partial(
        image_provider.generate_image,
        aspect_ratio=body.aspect_ratio,
        tier=image_provider.painter_tier(body.image_tier, explains=rp.plan.lesson is not None),
        model_override=model,
    )
    order = _painter_order(body, ctx, rp)
    if not (drawing := _drawing(rp.plan)):
        return _RenderOutcome(image=await paint(**order))
    from generate import _friendly_error

    quiet = {
        "prompt": llm.quiet_order(rp.plan),
        "reference_urls": order["reference_urls"][:1],
        "reference_note": pencil.PAINT_OVER,
    }
    why = ""
    for words in (order, quiet):
        try:
            return _RenderOutcome(image=await paint(**words))
        except Exception as exc:
            why, detail = _friendly_error(exc)
            log("warn", "tap.painter_failed", error=detail)
            if not image_provider.refused(exc):
                break
    page = pencil.picture(pencil.read(drawing), (1536, 864))
    return _RenderOutcome(image=image_provider.GeneratedImage(page, "image/png", "pencil", None), unpainted=why)


async def _stream_fresh_with_draft(
    body: GenerateBody,
    ctx: _TapContext,
    rp: _RenderPlan,
    trace_id: str,
    hooks: _TapHooks,
    out: list[_RenderOutcome],
) -> AsyncIterator[bytes]:
    target_tier = (body.image_tier or "balanced").lower()
    wants_draft = (
        env_flag("PROGRESSIVE_DRAFT", "true")
        and not body.skip_draft
        and not _drawing(rp.plan)  # the reader sees the plan itself
        and target_tier != "fast"
        and not body.image_model
        and image_provider.active_provider() == "fal"
    )
    draft_task = (
        _asyncio.create_task(
            image_provider.generate_image(
                prompt=rp.composed_prompt, aspect_ratio=body.aspect_ratio, tier="fast"
            )
        )
        if wants_draft
        else None
    )
    detailed_model = (
        os.environ.get("DETAILED_MAP_MODEL") or "fal-ai/nano-banana-pro" if rp.detailed_map else None
    )
    main_task = _asyncio.create_task(_paint_fresh(body, ctx, rp, body.image_model or detailed_model))
    if draft_task is None:
        out.append(await main_task)
        return
    done, _ = await _asyncio.wait({draft_task, main_task}, return_when=_asyncio.FIRST_COMPLETED)
    if main_task in done:
        draft_task.cancel()
        with contextlib.suppress(Exception, _asyncio.CancelledError):
            await draft_task
        out.append(main_task.result())
        return
    try:
        draft_res = draft_task.result()
    except Exception as exc:
        log("warn", "tap.draft_failed", error=f"{type(exc).__name__}: {exc}")
        draft_res = None
    if draft_res is not None:
        spend.record(body.session_id, spend.estimate_image(draft_res.model))
        yield hooks.sse({"type": "status", "stage": "draft", "image_model": draft_res.model}, trace_id)
        yield await progress_frame(hooks.sse, draft_res.jpeg_bytes, 0, trace_id)
    out.append(await main_task)


async def _stream_planned_place(
    body: GenerateBody,
    ctx: _TapContext,
    rp: _RenderPlan,
    trace_id: str,
    hooks: _TapHooks,
    out: list[_RenderOutcome],
) -> AsyncIterator[bytes]:
    """A typed place: plan, map from above, painting. If it does not work, `out` stays empty and the usual way goes on."""
    from providers import planned_place

    if not rp.plan.place or not planned_place.ready(body.image_tier, body.image_model, body.aspect_ratio):
        return
    try:
        yield hooks.sse({"type": "status", "stage": "planning_place", "page_title": rp.plan.page_title}, trace_id)
        sketch = await planned_place.plan(ctx.query, ctx.style_anchor, body.session_id)
        yield hooks.sse({"type": "status", "stage": "painting_place", "page_title": sketch.page.page_title}, trace_id)
        yield await progress_frame(hooks.sse, sketch.above, 0, trace_id)
        image, orders = await planned_place.paint(sketch)
    except Exception as exc:
        log("warn", "tap.planned_place_failed", error=f"{type(exc).__name__}: {exc}")
        return
    out.append(_RenderOutcome(image=image, billed_images=orders, plan=sketch.page))


def _executed_op(rp: _RenderPlan) -> str:
    if rp.use_continuation:
        return "map_redraw" if rp.submap_redraw else "zoom_continue"
    return "enter_scene" if rp.use_enter_edit else "fresh"


def _final_prompt_for(rp: _RenderPlan, outcome: _RenderOutcome) -> str:
    if outcome.strict_final_prompt is not None:
        return outcome.strict_final_prompt
    if rp.use_continuation:
        return rp.zoom_instruction
    return rp.enter_instruction if rp.use_enter_edit else rp.composed_prompt


def _stamp_scene_view(
    body: GenerateBody, ctx: _TapContext, rp: _RenderPlan
) -> dict[str, Any] | None:
    if body.strict_world and body.scene_view:
        sv = body.scene_view.model_dump()
        if ctx.arrival_intent == "exterior":
            sv["place_form"] = "generic"
            sv["level"] = "eye"
            sv["view"] = {"projection": "eye_level", "source": "policy"}
        return sv
    if rp.interior_enter and rp.use_enter_edit:
        sv_stamp: dict[str, Any] = body.scene_view.model_dump(exclude_none=True) if body.scene_view else {}
        sv_stamp["scale_tier"] = "room"
        sv_stamp["place_form"] = "interior"
        return sv_stamp
    return None


async def _build_final_payload(
    body: GenerateBody,
    ctx: _TapContext,
    rp: _RenderPlan,
    outcome: _RenderOutcome,
    grounding_summary: dict[str, Any] | None,
    hooks: _TapHooks,
) -> GenerateFinalEvent:
    result = outcome.image
    data_url = await _asyncio.to_thread(
        image_provider.encode_data_url, result.jpeg_bytes, result.mime_type
    )
    payload: GenerateFinalEvent = {
        "type": "final",
        "image_data_url": data_url,
        "page_title": rp.plan.page_title,
        "image_model": result.model,
        "prompt_author_model": rp.plan.author or llm._text_model(online=hooks.effective_web_search),
        "session_id": body.session_id,
        "final_prompt": _final_prompt_for(rp, outcome),
        "sources": [{"url": c.url, "title": c.title} for c in (rp.plan.sources or [])],
        "session_spend_estimate": (
            spend.session_total(body.session_id)
            if body.strict_world
            else spend.record_generation(
                body.session_id, result.model, images=outcome.billed_images, words=_words_cost(body, rp.plan)
            )
        ),
    }
    payload.update(cast("GenerateFinalEvent", llm.lesson_wire(rp.plan)))
    op = _executed_op(rp)
    if op != "fresh":
        payload["image_op"] = op
    stamped_sv = _stamp_scene_view(body, ctx, rp)
    if stamped_sv is not None:
        payload["scene_view"] = stamped_sv
    if grounding_summary is not None:
        payload["grounding"] = grounding_summary
    if outcome.view_verdict is not None:
        payload["view_verdict"] = outcome.view_verdict
    said = {
        "sent_refs": outcome.refs,
        "rejected_attempts": outcome.rejected_attempts,
        "render_unjudged": outcome.render_unjudged,
        "unpainted": outcome.unpainted,
        "layout_suppressed": rp.layout_suppressed,
    }
    payload.update(cast("GenerateFinalEvent", {key: value for key, value in said.items() if value}))
    receipts = await decisions.drain()
    if receipts:
        payload["decisions"] = receipts
    return payload


async def _execute_render(
    body: GenerateBody,
    ctx: _TapContext,
    rp: _RenderPlan,
    trace_id: str,
    hooks: _TapHooks,
    out: list[_RenderOutcome],
) -> AsyncIterator[bytes]:
    if body.strict_world:
        out.append(await _run_strict_tap(body, ctx, rp, hooks))
        return
    if rp.use_continuation and rp.region_ref is not None:
        preview_q: _asyncio.Queue[bytes] = _asyncio.Queue()
        task = _asyncio.create_task(_judged_zoom_task(body, rp, preview_q, hooks))
        preview_bytes = await _race_preview(preview_q, task)
        if preview_bytes is not None:
            yield await progress_frame(hooks.sse, preview_bytes, 0, trace_id)
        out.append(await task)
        return
    if rp.use_enter_edit and rp.enter_source is not None:
        async for frame in _stream_enter_edit(body, ctx, rp, trace_id, hooks, out):
            yield frame
        return
    for way in (_stream_planned_place, _stream_fresh_with_draft):
        if not out:
            async for frame in way(body, ctx, rp, trace_id, hooks, out):
                yield frame


async def _render_with_evidence(
    body: GenerateBody,
    ctx: _TapContext,
    rp: _RenderPlan,
    trace_id: str,
    hooks: _TapHooks,
    out: list[_RenderOutcome],
) -> AsyncIterator[bytes]:
    """Render, then send the private evidence, also when the render raises."""
    try:
        async for frame in _execute_render(body, ctx, rp, trace_id, hooks, out):
            yield frame
    except Exception:
        for private_frame in hooks.evidence.frames(hooks.sse, trace_id):
            yield private_frame
        raise
    hooks.evidence.delivered(out[0].image)
    for private_frame in hooks.evidence.frames(hooks.sse, trace_id):
        yield private_frame


def _planned_again(rp: _RenderPlan, outcome: _RenderOutcome) -> _RenderPlan:
    """A strict render can write its plan a second time."""
    if outcome.plan is None:
        return rp
    return dataclasses.replace(rp, plan=outcome.plan, composed_prompt=outcome.plan.prompt)


async def stream_tap(
    body: GenerateBody,
    trace_id: str,
    *,
    started: float,
    effective_web_search: bool,
    ingress_timeout_s: float,
    _sse: Callable[..., bytes],
    _abort_if_disconnected: Callable[[str], Awaitable[None]],
    _condition_url_for_role: Callable[[GenerateBody, str], str | None],
    _world_mode_on: Callable[[bool], bool],
    _match_world_entity: Callable[[list[WorldContextEntity], str | None], dict | None],
    _view_spec_for: Callable[..., ViewSpecDict | None],
    _layout_register_mismatch: Callable[[GenerateBody, ViewSpecDict | None], bool],
    _layout_clause_for: Callable[..., str],
    _camera_clause_for: Callable[[GenerateBody, ViewSpecDict | None], str],
    _same_place_judge: Callable[[Any], Callable[[bytes, bytes], Awaitable[JudgeResult]]],
    _vlm_grounding_on: Callable[[], bool],
    _vlm_grounding_repair_on: Callable[[], bool],
    _run_grounding: Callable[..., Awaitable[tuple[Any, dict[str, Any] | None]]],
) -> AsyncIterator[bytes]:
    hooks = _TapHooks(
        evidence=_TapEvidence(body.capture_evidence),
        started=started,
        effective_web_search=effective_web_search,
        ingress_timeout_s=ingress_timeout_s,
        sse=_sse,
        abort=_abort_if_disconnected,
        condition_url=_condition_url_for_role,
        world_mode_on=_world_mode_on,
        match_entity=_match_world_entity,
        view_spec_for=_view_spec_for,
        layout_mismatch=_layout_register_mismatch,
        layout_clause=_layout_clause_for,
        camera_clause=_camera_clause_for,
        same_place_judge=_same_place_judge,
        vlm_grounding_on=_vlm_grounding_on,
        vlm_grounding_repair_on=_vlm_grounding_repair_on,
        run_grounding=_run_grounding,
    )
    async for frame in _stream_pages(body, trace_id, hooks):
        yield frame


async def _stream_pages(body: GenerateBody, trace_id: str, hooks: _TapHooks) -> AsyncIterator[bytes]:
    """One page, and then the pages behind its words. The next pages are written while the painter
    works, so they are there when the reader looks up. Each one goes out when it is ready. One that
    fails costs the reader nothing: the tap writes it. An order with `plan_words` has only next pages."""
    ahead: list[_asyncio.Task[dict[str, Any]]] = []

    def write(order: GenerateBody | None) -> None:
        for word in order.plan_words if order else []:
            ahead.append(_asyncio.create_task(_write_ahead(cast("GenerateBody", order), word, hooks)))

    try:
        if body.plan_words:
            write(body)
        else:
            async for frame in _stream_page(body, trace_id, hooks, lambda plan: write(_next_pages(body, plan))):
                yield frame
        for ready in _asyncio.as_completed(ahead):
            try:
                written = await ready
                # The sum of now: this plan can be older than the page that went out before it.
                written["session_spend_estimate"] = spend.session_total(body.session_id)
                yield hooks.sse(written, trace_id)
            except Exception as exc:
                log("warn", "tap.plan_ahead_failed", error=f"{type(exc).__name__}: {exc}"[:300])
    finally:
        for task in ahead:
            task.cancel()


async def _stream_page(
    body: GenerateBody, trace_id: str, hooks: _TapHooks, on_plan: Callable[[llm.PagePlan], None]
) -> AsyncIterator[bytes]:
    """One page, from the tap to its picture. `on_plan` gets its plan when the painter starts."""
    canonical_bytes, strict_err = _validate_strict_tap(body)
    if strict_err is not None:
        yield hooks.sse(strict_err, trace_id)
        return
    ctx = await _resolve_tap_context(body, canonical_bytes, hooks)
    if ctx.click_status_event is not None:
        yield hooks.sse(ctx.click_status_event, trace_id)
    if ctx.arrival_intent == "exterior" and env_flag("WORLD_ARRIVAL_PHYSICAL_REFERENCE"):
        yield hooks.sse({"type": "status", "stage": "planning"}, trace_id)
    _, arrival_err = await _apply_arrival_intent(ctx, body, hooks)
    if arrival_err is not None:
        yield hooks.sse(arrival_err, trace_id)
        return

    await hooks.abort("pre-plan")
    plans: list[tuple[llm.PagePlan, str, bool]] = []
    async for frame in _stream_plan(body, ctx, trace_id, hooks, plans):
        yield frame
    plan, composed_prompt, detailed_map = plans[0]

    from providers import moderation

    blocked, block_reason = await moderation.flagged(composed_prompt)
    if blocked:
        yield hooks.sse({"type": "error", "message": f"Blocked by moderation: {block_reason}"}, trace_id)
        return

    on_plan(plan)
    body = _without_place(body, ctx, plan)
    rp = _prepare_render_plan(body, ctx, plan, composed_prompt, detailed_map, hooks)
    await hooks.abort("pre-image-gen")
    yield hooks.sse(
        {"type": "status", "stage": "generating_image", "page_title": plan.page_title, **llm.lesson_wire(plan)},
        trace_id,
    )

    outcomes: list[_RenderOutcome] = []
    async for frame in _render_with_evidence(body, ctx, rp, trace_id, hooks, outcomes):
        yield frame
    outcome = outcomes[0]
    if outcome.error_event is not None:
        yield hooks.sse(outcome.error_event, trace_id)
        return
    rp = _planned_again(rp, outcome)

    grounding_summary: dict[str, Any] | None = outcome.strict_grounding
    if not body.strict_world and hooks.vlm_grounding_on() and body.expected_layout and not rp.layout_suppressed:
        await hooks.abort("pre-grounding")
        yield hooks.sse({"type": "status", "stage": "verifying", "page_title": plan.page_title}, trace_id)
        outcome.image, grounding_summary = await hooks.run_grounding(
            outcome.image,
            cast("list[ProjectedEntityDict]", [e.model_dump() for e in body.expected_layout]),
            repair_on=hooks.vlm_grounding_repair_on(),
            abort=hooks.abort,
        )

    final_payload = await _build_final_payload(body, ctx, rp, outcome, grounding_summary, hooks)
    yield hooks.sse(final_payload, trace_id)
    log("info", "sse.generate.end", duration_ms=round((_time.perf_counter() - hooks.started) * 1000, 2))
