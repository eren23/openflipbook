"""OUTWARD / zoom-out (`ascend`) SSE stream, extracted from generate._event_stream.

Synthesizes the coarser container that holds the current root and streams it
back as `ascend_ready` so the web `/ascend` route can persist the reparent.
"""

from __future__ import annotations

import asyncio as _asyncio
import dataclasses
import math
import os
import time as _time
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, cast

from _env import env_flag
from obs import log, record_error
from providers import image as image_provider
from providers import image_edit as image_edit_provider
from providers import llm, model_router, spend
from providers.generate_modes._events import GenerateAscendReadyEvent

if TYPE_CHECKING:
    from generate import GenerateBody
    from providers.edit_loop import EditAttempt
    from providers.image import GeneratedImage
    from providers.prompt_library.types import ViewSpec as ViewSpecDict


_GENERIC_SOURCE_LABELS = {
    "",
    "uploaded image",
    "uploaded map",
    "image upload",
    "untitled image",
    "untitled map",
}


@dataclass(frozen=True)
class _AscendContext:
    from_tier: str
    to_tier: str
    same_plane: bool
    outward_refresh: bool
    style_lock: str | None
    world_context: list[dict[str, Any]]
    source_identity: str
    source_label: str
    outward_rider: str
    no_lettering: str


@dataclass(frozen=True)
class _AscendOutcome:
    image: GeneratedImage | None = None
    page_title: str = ""
    final_prompt: str = ""
    render_unjudged: bool = True
    render_rejected: bool = False
    billed_images: int = 1
    strict_verdict: Any = None
    error_payload: dict[str, Any] | None = None


async def _place_source(
    source_url: str | None, wide: bytes, composite: bool
) -> tuple[dict[str, float] | None, bytes | None]:
    """Locate the source map in the container and composite its real pixels back."""
    from providers.outward_frame import composite_source, locate_source
    from providers.render_loop import data_url_bytes

    try:
        source = data_url_bytes(source_url)
        if source is None and source_url and source_url.startswith(("http://", "https://")):
            source, _ = await image_provider._fetch_url_bytes(source_url)
        if source is None:
            return None, None
        rect = await _asyncio.to_thread(locate_source, source, wide)
        log("info", "ascend.source_located" if rect else "ascend.source_unlocated", **(rect or {}))
        if rect is None or not composite:
            return rect, None
        composed = await _asyncio.to_thread(composite_source, source, wide, rect)
        log("info", "ascend.source_composited" if composed else "ascend.source_not_composited")
        return rect, composed
    except Exception as exc:
        log("warn", "ascend.source_locate_failed", error=f"{type(exc).__name__}: {exc}")
        return None, None


def _clean_text(value: str | None, limit: int = 800) -> str:
    text = " ".join((value or "").split())
    if limit > 3 and len(text) > limit:
        return text[: limit - 3].rstrip() + "..."
    return text


def _is_generic_source_label(value: str | None) -> bool:
    return _clean_text(value).lower() in _GENERIC_SOURCE_LABELS


def _outward_world_context(body: GenerateBody) -> list[dict[str, Any]]:
    """Planner-ready source entities, capped before they hit prompt text."""
    out: list[dict[str, Any]] = []
    for entity in body.world_context[:8]:
        data = entity.model_dump(exclude_none=True)
        name = _clean_text(str(data.get("name", "")), 120)
        if not name or _is_generic_source_label(name):
            continue
        data["name"] = name
        out.append(data)
    return out


def _source_entity_names(world_context: list[dict[str, Any]]) -> list[str]:
    ordered = [
        *(e for e in world_context if _clean_text(str(e.get("kind", ""))).lower() == "place"),
        *(e for e in world_context if _clean_text(str(e.get("kind", ""))).lower() != "place"),
    ]
    names: list[str] = []
    seen: set[str] = set()
    for entry in ordered:
        name = _clean_text(str(entry.get("name", "")), 120)
        key = name.lower()
        if not name or _is_generic_source_label(name) or key in seen:
            continue
        seen.add(key)
        names.append(name)
        if len(names) >= 8:
            break
    return names


def _outward_source_label(
    body: GenerateBody, world_context: list[dict[str, Any]], source_identity: str
) -> str:
    label = _clean_text(body.query, 160)
    if label and not _is_generic_source_label(label):
        return label
    names = _source_entity_names(world_context)
    if names:
        return f"the established source map of {names[0]}"
    return "this established source map" if source_identity else "this place"


def _outward_identity_clause(
    body: GenerateBody, world_context: list[dict[str, Any]]
) -> str:
    parts: list[str] = []
    outward_context = _clean_text(body.outward_context, 1000)
    if outward_context:
        parts.append(outward_context)
    names = _source_entity_names(world_context)
    if names:
        summary = f"Known source entities: {', '.join(names)}."
        if summary.lower() not in outward_context.lower():
            parts.append(summary)
    if not parts:
        return ""
    parts.append(
        "The wider container MUST contain this exact source at its centre "
        "and must not rename it as a different world."
    )
    return " ".join(parts)


def _medium_accept_floor() -> float:
    try:
        floor = float(os.environ.get("SCALE_OUTWARD_ACCEPT_MEDIUM", 7.0))
    except (TypeError, ValueError):
        return 7.0
    return floor if math.isfinite(floor) and 0 <= floor <= 10 else 7.0


async def _judge_ascend(
    render: Callable[[str], Awaitable[GeneratedImage]],
    source_url: str,
    instruction: str,
    max_attempts: int | None,
    abort: Callable[[str], Awaitable[None]],
) -> tuple[GeneratedImage, bool, bool, int]:
    """Return the final image, unjudged/rejected flags, and billed attempts."""
    from providers import edit_loop, judge
    from providers.render_loop import data_url_bytes

    source_bytes = data_url_bytes(source_url)
    if source_bytes is None:
        return await render(""), True, False, 1
    cfg = dataclasses.replace(
        edit_loop.edit_loop_config_from_env(max_attempts),
        accept_medium=_medium_accept_floor(),
    )
    attempts: list[EditAttempt] = []
    async for attempt in edit_loop.iter_edit_attempts(
        render,
        source_bytes=source_bytes,
        mask_png=None,
        region_box=None,
        judge_alignment=judge.score_prompt_alignment,
        judge_medium=judge.score_style_pair,
        instruction=instruction,
        config=cfg,
        abort=abort,
        deadline_s=_time.monotonic() + 720.0,
    ):
        attempts.append(attempt)
    best = edit_loop.conclude_edit(attempts).best
    unjudged = best.alignment is None or best.medium is None
    bad_align = best.alignment is not None and (
        not math.isfinite(best.alignment.score)
        or not cfg.accept_alignment <= best.alignment.score <= 10
    )
    bad_medium = best.medium is not None and (
        not math.isfinite(best.medium.score)
        or not cfg.accept_medium <= best.medium.score <= 10
    )
    return cast("GeneratedImage", best.image), unjudged, bad_align or bad_medium, len(attempts)


def _validate_ascend_request(body: GenerateBody) -> tuple[str, str] | str:
    if body.strict_world and (not env_flag("WORLD_IDENTITY_STRICT") or not body.world_mode):
        return "Strict world generation is not enabled."
    if not body.image:
        return "ascend mode requires an image"
    from_tier = (body.scene_view.scale_tier if body.scene_view else None) or "city"
    to_tier = model_router.coarser_tier(from_tier)
    if to_tier is None:
        return f"no coarser rung above '{from_tier}'"
    return from_tier, to_tier


def _build_ascend_context(body: GenerateBody, from_tier: str, to_tier: str) -> _AscendContext:
    from providers.prompt_library import instructions as instructions_lib

    world_context = _outward_world_context(body)
    source_identity = _outward_identity_clause(body, world_context)
    max_hops = int(os.environ.get("SCALE_OUTWARD_MAX_HOPS", "0") or 0)
    src_view: ViewSpecDict | None = None
    if body.scene_view and body.scene_view.view:
        src_view = cast("ViewSpecDict", body.scene_view.view.model_dump(exclude_none=True))
    no_lettering = ""
    if body.suppress_map_labels:
        from providers.prompt_library.style import NO_LETTERING

        no_lettering = NO_LETTERING
    return _AscendContext(
        from_tier=from_tier,
        to_tier=to_tier,
        same_plane=model_router.select_outward_op(from_tier, to_tier) == "outpaint_zoomout",
        outward_refresh=max_hops > 0 and body.outward_depth >= max_hops,
        style_lock=(body.session_style_anchor or "").strip() or None,
        world_context=world_context,
        source_identity=source_identity,
        source_label=_outward_source_label(body, world_context, source_identity),
        outward_rider=instructions_lib.outward_clause(src_view),
        no_lettering=no_lettering,
    )


async def _run_strict_ascend(
    body: GenerateBody,
    ctx: _AscendContext,
    abort: Callable[[str], Awaitable[None]],
) -> _AscendOutcome:
    from providers.place_identity import verify_and_render
    from providers.render_budget import RenderBudget
    from providers.render_loop import data_url_bytes

    source_bytes = data_url_bytes(body.image)
    if source_bytes is None or not ctx.same_plane or not body.image:
        return _AscendOutcome(
            error_payload={
                "type": "error",
                "message": "This wider-view mode cannot be verified. Your world is unchanged.",
            }
        )
    budget = RenderBudget(body.session_id, min(2, body.max_attempts or 2), _time.monotonic() + 600)
    source_image = body.image
    final_prompt = (
        f"Pull the camera back to reveal the surrounding {ctx.to_tier.replace('_', ' ')} "
        "as ONE SINGLE continuous flat chart. Keep the EXACT source place smaller "
        "at the centre: the same structures, shape, lettering and relative positions. "
        "Continue roads, rivers and terrain into the margins in the source's exact "
        "palette and inked linework. No inset, frame, pasted sheet, desk, photograph "
        f"or invented replacement city. {ctx.style_lock or ''} {ctx.source_identity} "
        f"{ctx.outward_rider} {ctx.no_lettering}"
    )

    async def _render(suffix: str, _index: int) -> GeneratedImage:
        return await image_edit_provider.edit_image(
            source_image,
            final_prompt + "\n" + suffix,
            model_override=body.image_model,
            budget=budget,
        )

    verified = await verify_and_render(
        _render,
        budget=budget,
        reference=source_bytes,
        label=ctx.source_label,
        visual=ctx.source_identity,
        projection="top_down",
        facts=[],
        abort=abort,
        outward=True,
    )
    if not verified.verdict["accepted"]:
        return _AscendOutcome(
            error_payload={
                **verified.rejection(),
                "session_spend_estimate": spend.session_total(body.session_id),
            }
        )
    return _AscendOutcome(
        image=verified.image,
        page_title=f"The surrounding {ctx.to_tier.replace('_', ' ')}".title(),
        final_prompt=final_prompt,
        render_unjudged=False,
        strict_verdict=verified.verdict,
    )


def _ascend_edit_instruction(ctx: _AscendContext) -> str:
    medium = ctx.style_lock or "the same hand-drawn art style as the centre"
    parts = [
        "Zoom OUT / pull the camera back to reveal the surrounding "
        f"{ctx.to_tier.replace('_', ' ')} around this map, as ONE SINGLE "
        "continuous hand-inked cartographer's chart at one consistent "
        "scale on one sheet. The original walled place stays at the "
        "EXACT CENTRE — same shape and same labels — now drawn smaller "
        "and ringed by its surrounding lands. Keep the source's exact "
        f"style ({medium}): the same inked linework, lettering and "
        "palette. This is a FLAT top-down map only: do NOT draw a "
        "map-within-a-map or an inset, no desk or table, no hand, no "
        "photo border, NOT a photograph, no soft watercolor."
    ]
    if ctx.source_identity:
        parts.append("SOURCE IDENTITY LOCK: " + ctx.source_identity)
    if ctx.outward_rider:
        parts.append(ctx.outward_rider)
    if ctx.no_lettering:
        parts.append(ctx.no_lettering)
    return " ".join(parts)


async def _run_standard_ascend(
    body: GenerateBody,
    ctx: _AscendContext,
    abort: Callable[[str], Awaitable[None]],
) -> _AscendOutcome:
    from providers.prompt_library import camera as camera_lib
    from providers.prompt_library import policy as view_policy

    plan_query = f"the {ctx.to_tier.replace('_', ' ')} that contains {ctx.source_label}"
    if ctx.source_identity:
        plan_query += ". " + ctx.source_identity
    plan = await llm.plan_page(
        query=plan_query,
        web_search=False,
        style_anchor=ctx.style_lock,
        world_context=ctx.world_context or None,
        render_mode="scale_parent",
    )
    source_url = body.image or ""
    if not ctx.outward_refresh:
        ascend_instr = _ascend_edit_instruction(ctx)

        async def _render_ascend(suffix: str) -> GeneratedImage:
            instr = ascend_instr if not suffix else f"{ascend_instr}\n\n{suffix}"
            return await image_edit_provider.edit_image(source_url, instr)

        img, unjudged, rejected, billed = await _judge_ascend(
            _render_ascend, source_url, ascend_instr, body.max_attempts, abort
        )
    else:
        ascend_prompt = plan.prompt
        if ctx.source_identity:
            ascend_prompt += "\n\nSOURCE IDENTITY LOCK: " + ctx.source_identity
        if ctx.no_lettering:
            ascend_prompt += f"\n\n{ctx.no_lettering}"
        asc_view = view_policy.default_view(
            render_mode="scale_parent", world_mode=True, scale_tier=ctx.to_tier
        )
        cam = camera_lib.camera_clause(asc_view, medium=ctx.style_lock or None)
        if cam:
            ascend_prompt += "\n\n" + cam
        img = await image_provider.generate_image(
            ascend_prompt, body.aspect_ratio, reference_urls=[source_url]
        )
        unjudged, rejected, billed = True, False, 1

    page_title = plan.page_title
    if not page_title or len(page_title) > 90:
        page_title = f"The surrounding {ctx.to_tier.replace('_', ' ')}".title()
    return _AscendOutcome(
        image=img,
        page_title=page_title,
        final_prompt=plan.prompt,
        render_unjudged=unjudged,
        render_rejected=rejected,
        billed_images=billed,
    )


async def stream_ascend(
    body: GenerateBody,
    trace_id: str,
    *,
    _sse: Callable[..., bytes],
    _abort_if_disconnected: Callable[[str], Awaitable[None]],
) -> AsyncIterator[bytes]:
    validated = _validate_ascend_request(body)
    if isinstance(validated, str):
        yield _sse({"type": "error", "message": validated}, trace_id)
        return
    from_tier, to_tier = validated
    ctx = _build_ascend_context(body, from_tier, to_tier)
    yield _sse({"type": "status", "stage": "rendering"}, trace_id)
    await _abort_if_disconnected("pre-ascend")
    try:
        outcome = (
            await _run_strict_ascend(body, ctx, _abort_if_disconnected)
            if body.strict_world
            else await _run_standard_ascend(body, ctx, _abort_if_disconnected)
        )
    except Exception as exc:
        log("warn", "ascend.failed", error=f"{type(exc).__name__}: {exc}")
        record_error("ascend", exc)
        from generate import _friendly_error

        msg, detail = _friendly_error(exc)
        yield _sse({"type": "error", "message": msg, "detail": detail}, trace_id)
        return
    if outcome.error_payload is not None or outcome.image is None:
        yield _sse(outcome.error_payload or {"type": "error", "message": "ascend failed"}, trace_id)
        return
    img = outcome.image
    if not body.strict_world:
        spend.record_generation(body.session_id, img.model, images=outcome.billed_images)
    if outcome.render_rejected:
        yield _sse(
            {
                "type": "error",
                "message": "The wider view did not pass the quality checks. Your world is unchanged.",
            },
            trace_id,
        )
        return
    composite = ctx.same_plane and not body.strict_world
    source_rect, composed = await _place_source(body.image, img.jpeg_bytes, composite)
    if composed is not None:
        img = dataclasses.replace(img, jpeg_bytes=composed, mime_type="image/jpeg")
    data_url = await _asyncio.to_thread(
        image_provider.encode_data_url, img.jpeg_bytes, img.mime_type
    )
    payload: GenerateAscendReadyEvent = {
        "type": "ascend_ready",
        "page_title": outcome.page_title,
        "image_data_url": data_url,
        "image_model": img.model,
        "prompt_author_model": "",
        "final_prompt": outcome.final_prompt,
        "scale_tier": to_tier,
        "from_tier": from_tier,
        "session_id": body.session_id,
    }
    if source_rect is not None:
        payload["source_rect"] = source_rect
    if outcome.strict_verdict is not None:
        payload["view_verdict"] = outcome.strict_verdict
    if outcome.render_unjudged:
        payload["render_unjudged"] = True
    yield _sse(payload, trace_id)
