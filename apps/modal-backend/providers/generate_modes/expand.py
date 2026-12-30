"""Expand-mode SSE stream, extracted from generate._event_stream.

Bloom the world AROUND the focal subject by proposing neighbouring subjects
and generating their pages concurrently.
"""

from __future__ import annotations

import asyncio as _asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import TYPE_CHECKING

from obs import log, record_error
from providers import image as image_provider
from providers import llm, spend

if TYPE_CHECKING:
    from generate import GenerateBody
    from providers.image import GeneratedImage
    from providers.llm import Neighbor, PagePlan


def _conditioning_for_expand(body: GenerateBody) -> tuple[list[str] | None, str]:
    if not body.condition_image_urls:
        return None, ""
    preamble = image_provider.conditioning_preamble(body.condition_roles or [], "expand")
    return body.condition_image_urls, preamble


def _build_neighbor_prompt(
    plan: PagePlan,
    style_lock: str | None,
    cond_preamble: str,
    suppress_map_labels: bool,
) -> str:
    if plan.lesson:
        return cond_preamble + llm.lesson_picture(plan)
    prompt = plan.prompt
    if style_lock:
        prompt = f"Style: {style_lock}\n\n{prompt}"
    if plan.facts and not suppress_map_labels:
        prompt += "\n\nLabels to include:\n- " + "\n- ".join(plan.facts)
    if suppress_map_labels:
        from providers.prompt_library.style import NO_LETTERING

        prompt += f"\n\n{NO_LETTERING}"
    return cond_preamble + prompt if cond_preamble else prompt


async def _bloom_neighbor(
    idx: int,
    neighbor: Neighbor,
    body: GenerateBody,
    style_lock: str | None,
    world_context: list[dict],
    cond_refs: list[str] | None,
    cond_preamble: str,
) -> tuple[int, Neighbor, PagePlan, GeneratedImage]:
    plan = await llm.plan_page(
        query=neighbor.subject,
        web_search=False,
        style_anchor=style_lock,
        output_locale=body.output_locale,
        parent_title=body.parent_title,
        parent_query=body.parent_query,
        world_context=world_context,
        label_free=body.suppress_map_labels,
    )
    prompt = _build_neighbor_prompt(plan, style_lock, cond_preamble, body.suppress_map_labels)
    img = await image_provider.generate_image(
        prompt=prompt,
        aspect_ratio=body.aspect_ratio,
        tier=image_provider.painter_tier(body.image_tier, explains=plan.lesson is not None),
        model_override=body.image_model,
        reference_urls=cond_refs,
    )
    return idx, neighbor, plan, img


async def stream_expand(
    body: GenerateBody,
    trace_id: str,
    *,
    _sse: Callable[..., bytes],
    _abort_if_disconnected: Callable[[str], Awaitable[None]],
) -> AsyncIterator[bytes]:
    if not body.image:
        yield _sse({"type": "error", "message": "expand mode requires an image"}, trace_id)
        return

    style_lock = (body.session_style_anchor or "").strip() or None
    world_context = [e.model_dump() for e in body.world_context]
    yield _sse({"type": "status", "stage": "planning"}, trace_id)
    await _abort_if_disconnected("pre-expand-plan")
    neighbors = await llm.propose_neighbors(
        image_data_url=body.image,
        parent_title=body.parent_title or body.query,
        parent_query=body.parent_query or body.query,
        output_locale=body.output_locale,
        known_neighbors=body.known_neighbors,
        scale_tier=body.around_tier,
    )
    total = len(neighbors)
    if total == 0:
        yield _sse({"type": "expand_done", "count": 0, "failed": 0}, trace_id)
        return

    cond_refs, cond_preamble = _conditioning_for_expand(body)
    await _abort_if_disconnected("pre-bloom")
    tasks = [
        _asyncio.create_task(
            _bloom_neighbor(i, n, body, style_lock, world_context, cond_refs, cond_preamble)
        )
        for i, n in enumerate(neighbors)
    ]
    emitted = 0
    try:
        for bloom_fut in _asyncio.as_completed(tasks):
            try:
                idx, neighbor, plan, img = await bloom_fut
            except Exception as exc:
                log("warn", "expand.neighbor_failed", error=f"{type(exc).__name__}: {exc}")
                record_error("expand_neighbor", exc)
                continue
            data_url = await _asyncio.to_thread(
                image_provider.encode_data_url, img.jpeg_bytes, img.mime_type
            )
            spend.record_generation(body.session_id, img.model)
            emitted += 1
            yield _sse(
                {
                    "type": "neighbor",
                    "subject": neighbor.subject,
                    "scale": neighbor.scale,
                    "page_title": plan.page_title,
                    "image_data_url": data_url,
                    "image_model": img.model,
                    "prompt_author_model": llm._text_model(online=False),
                    "final_prompt": plan.prompt,
                    **llm.lesson_wire(plan),
                    "session_id": body.session_id,
                    "index": idx,
                    "total": total,
                },
                trace_id,
            )
    finally:
        for bloom_task in tasks:
            if not bloom_task.done():
                bloom_task.cancel()
    yield _sse({"type": "expand_done", "count": emitted, "failed": total - emitted}, trace_id)
