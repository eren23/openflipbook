"""EDIT mode SSE stream, extracted from generate._event_stream.

Mutates the supplied image per the user's instruction (either mask-scoped
inpaint or whole-image edit) and streams a single `final` frame.
"""

from __future__ import annotations

import time as _time
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import TYPE_CHECKING, Any

from _env import env_flag
from obs import log
from providers import image as image_provider
from providers import image_edit as image_edit_provider
from providers import llm, spend
from providers.generate_modes._events import EditVerdict, GenerateFinalEvent
from providers.generate_modes._frames import progress_frame

if TYPE_CHECKING:
    from generate import GenerateBody
    from providers.edit_loop import EditAttempt
    from providers.image import GeneratedImage


def _make_edit_verdict(loop_result: Any, attempts: list[EditAttempt]) -> EditVerdict:
    best = loop_result.best
    return {
        "alignment": best.alignment.score if best.alignment else None,
        "medium": best.medium.score if best.medium else None,
        "outside_change": best.outside_change,
        "attempts": len(attempts),
        "accepted": loop_result.accepted,
    }


def _final_edit_event(
    body: GenerateBody,
    image: Any,
    raw_instruction: str,
    final_prompt: str,
    *,
    billed_images: int = 1,
    image_op: str | None = None,
    verdict: EditVerdict | None = None,
) -> GenerateFinalEvent:
    frame: GenerateFinalEvent = {
        "type": "final",
        "image_data_url": image_provider.encode_data_url(image.jpeg_bytes, image.mime_type),
        "page_title": raw_instruction,
        "image_model": image.model,
        "prompt_author_model": llm._text_model(online=False),
        "session_id": body.session_id,
        "final_prompt": final_prompt,
        "session_spend_estimate": spend.record_generation(
            body.session_id, image.model, images=billed_images
        ),
    }
    if image_op is not None:
        frame["image_op"] = image_op
    if verdict is not None:
        frame["edit_verdict"] = verdict
    return frame


def _should_stream_attempt(att: EditAttempt, max_attempts: int) -> bool:
    return (
        not att.accepted
        and att.alignment is not None
        and att.index + 1 < max_attempts
    )


async def _stream_region_inpaint(
    body: GenerateBody,
    raw_instruction: str,
    style_lock: str | None,
    trace_id: str,
    *,
    _sse: Callable[..., bytes],
    _abort_if_disconnected: Callable[[str], Awaitable[None]],
) -> AsyncIterator[bytes]:
    from providers import edit_loop, judge
    from providers import inpaint as inpaint_provider
    from providers.render_loop import data_url_bytes

    described = await llm.polish_fill_description(
        instruction=raw_instruction,
        page_title=body.parent_title,
        style_anchor=style_lock,
    )
    yield _sse(
        {"type": "status", "stage": "generating_image", "page_title": raw_instruction},
        trace_id,
    )
    edit_mask = body.edit_mask or ""

    async def _render(suffix: str) -> GeneratedImage:
        instr = described if not suffix else f"{described}\n\n{suffix}"
        return await inpaint_provider.inpaint_image(
            image_data_url=body.image or "",
            mask_data_url=edit_mask,
            instruction=instr,
            model_override=body.image_model,
        )

    source_bytes = data_url_bytes(body.image)
    mask_bytes = data_url_bytes(edit_mask)
    if body.verify is False or source_bytes is None or mask_bytes is None:
        if body.verify is not False:
            log("warn", "edit.loop.unjudged", reason="source_or_mask_not_data_url")
        inp_result: Any = await _render("")
        yield _sse(
            _final_edit_event(body, inp_result, raw_instruction, described, image_op="inpaint"),
            trace_id,
        )
        return

    region_box = (
        (body.edit_region.x, body.edit_region.y, body.edit_region.w, body.edit_region.h)
        if body.edit_region
        else None
    )
    edit_cfg = edit_loop.edit_loop_config_from_env(body.max_attempts)
    attempts: list[EditAttempt] = []
    async for att in edit_loop.iter_edit_attempts(
        _render,
        source_bytes=source_bytes,
        mask_png=mask_bytes,
        region_box=region_box,
        judge_alignment=judge.score_prompt_alignment,
        judge_medium=judge.score_style_pair,
        instruction=described,
        config=edit_cfg,
        abort=_abort_if_disconnected,
        deadline_s=_time.monotonic() + 720.0,
    ):
        attempts.append(att)
        if _should_stream_attempt(att, edit_cfg.max_attempts):
            yield await progress_frame(_sse, att.image.jpeg_bytes, att.index, trace_id)
    loop_result = edit_loop.conclude_edit(attempts)
    verdict = _make_edit_verdict(loop_result, attempts)
    yield _sse(
        _final_edit_event(
            body,
            loop_result.image,
            raw_instruction,
            described,
            billed_images=len(attempts),
            image_op="inpaint",
            verdict=verdict,
        ),
        trace_id,
    )


async def _stream_judged_whole_edit(
    body: GenerateBody,
    raw_instruction: str,
    polished: str,
    style_ref: str | None,
    source_bytes: bytes,
    trace_id: str,
    *,
    _sse: Callable[..., bytes],
    _abort_if_disconnected: Callable[[str], Awaitable[None]],
) -> AsyncIterator[bytes]:
    from providers import edit_loop, judge

    async def _render(suffix: str) -> GeneratedImage:
        instr = polished if not suffix else f"{polished}\n\n{suffix}"
        return await image_edit_provider.edit_image(
            image_data_url=body.image or "",
            instruction=instr,
            tier=body.image_tier,
            model_override=body.image_model,
            style_ref_url=style_ref,
        )

    judge_cfg = edit_loop.edit_loop_config_from_env(body.max_attempts)
    attempts: list[EditAttempt] = []
    async for att in edit_loop.iter_edit_attempts(
        _render,
        source_bytes=source_bytes,
        mask_png=None,
        region_box=None,
        judge_alignment=judge.score_prompt_alignment,
        judge_medium=judge.score_style_pair,
        instruction=polished,
        config=judge_cfg,
        abort=_abort_if_disconnected,
    ):
        attempts.append(att)
        if _should_stream_attempt(att, judge_cfg.max_attempts):
            yield await progress_frame(_sse, att.image.jpeg_bytes, att.index, trace_id)
    loop_result = edit_loop.conclude_edit(attempts)
    yield _sse(
        _final_edit_event(
            body,
            loop_result.image,
            raw_instruction,
            polished,
            billed_images=len(attempts),
            verdict=_make_edit_verdict(loop_result, attempts),
        ),
        trace_id,
    )


async def stream_edit(
    body: GenerateBody,
    trace_id: str,
    *,
    _sse: Callable[..., bytes],
    _abort_if_disconnected: Callable[[str], Awaitable[None]],
    _condition_url_for_role: Callable[[GenerateBody, str], str | None],
) -> AsyncIterator[bytes]:
    if not body.image:
        yield _sse({"type": "error", "message": "edit mode requires an image"}, trace_id)
        return
    raw_instruction = (body.edit_instruction or body.query or "").strip()
    if not raw_instruction:
        yield _sse({"type": "error", "message": "edit mode requires an instruction"}, trace_id)
        return
    yield _sse({"type": "status", "stage": "planning"}, trace_id)
    style_lock = (body.session_style_anchor or "").strip() or None
    if env_flag("EDIT_REGION") and body.edit_mask:
        async for frame in _stream_region_inpaint(
            body,
            raw_instruction,
            style_lock,
            trace_id,
            _sse=_sse,
            _abort_if_disconnected=_abort_if_disconnected,
        ):
            yield frame
        return

    polished = await llm.polish_edit_instruction(
        instruction=raw_instruction,
        page_title=body.parent_title,
        style_anchor=style_lock,
    )
    yield _sse(
        {"type": "status", "stage": "generating_image", "page_title": raw_instruction},
        trace_id,
    )
    style_ref = _condition_url_for_role(body, "style")
    if env_flag("EDIT_JUDGE") and body.verify is not False:
        from providers.render_loop import data_url_bytes

        judge_source = data_url_bytes(body.image)
        if judge_source is not None:
            async for frame in _stream_judged_whole_edit(
                body,
                raw_instruction,
                polished,
                style_ref,
                judge_source,
                trace_id,
                _sse=_sse,
                _abort_if_disconnected=_abort_if_disconnected,
            ):
                yield frame
            return

    edit_result = await image_edit_provider.edit_image(
        image_data_url=body.image,
        instruction=polished,
        tier=body.image_tier,
        model_override=body.image_model,
        style_ref_url=style_ref,
    )
    yield _sse(_final_edit_event(body, edit_result, raw_instruction, polished), trace_id)
