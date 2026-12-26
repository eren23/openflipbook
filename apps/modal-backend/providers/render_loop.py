"""The render loop — a critic-guided retry for hard global render properties.

The "agent between two images": render an attempt, judge it against the
intended projection (and the source region for same-place identity), and on
rejection fold the judge's own rationale into the next attempt's instruction.
Prototype-proven on the steep view transforms (the one ~50% one-shot path):
attempt 1 = 3.0 conformance, feedback folded, attempt 2 = 10.0, accepted.

Design rules (the consensus shape):
  - GLOBAL failures (projection/identity) are REGENERATED — never patched.
    The local stage (entity placement) stays the existing bounded grounding
    repair, which runs downstream on the accepted image.
  - Keep-best: a retry can never make the result worse.
  - No critic, no loop: a judge failure degrades to single-attempt (today's
    behavior) instead of blind re-rolls.
  - Spend and wall-clock are capped (max attempts; no retry after a slow
    attempt — gpt edit attempts measured ~170s).

Dependency-injected (render + judges are callables) so the whole control flow
is free-unit-testable; an async GENERATOR so the SSE stream can emit each
rejected attempt as a progress frame between iterations.
"""
from __future__ import annotations

import asyncio
import base64
import os
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from typing import Protocol

from providers import decisions

# The one env-float parser lives with the decision registry, beside the
# numbers it reads; the edit loop imports it from here unchanged.
from providers.decisions.registry import env_float as _env_float
from providers.judge import JudgeResult
from providers.prompt_library.feedback import retry_feedback_clause


class Rendered(Protocol):
    jpeg_bytes: bytes


@dataclass(frozen=True)
class LoopConfig:
    max_attempts: int = 2
    accept_conformance: float = 7.0
    accept_same_place: float = 6.0
    # The richness floor (only when a detail judge is wired): a retry that
    # fixes the camera but seals the place's interior must not be accepted.
    accept_detail: float = 6.0
    # The medium floor (only when a medium judge is wired): the text medium
    # lock is advisory to loose-ref models (nano treats refs as inspiration —
    # the Ankh-Morpork demo drift), so the ART MEDIUM gets a runtime gate too.
    accept_medium: float = 6.0
    # The interior floor (only when an interior judge is wired —
    # INTERIOR_ENTERS): an interior enter that arrives OUTDOORS (facade,
    # street, aerial) must not be accepted. Overridden by INTERIOR_ACCEPT at
    # the tap call site.
    accept_interior: float = 6.0
    # No retry when the previous attempt took longer than this (<=0 disables).
    retry_budget_s: float = 240.0


# The per-request attempts ceiling: a client may ask for fewer attempts than
# the env default (the Fast preset's one-shot) or a couple more (Quality),
# never an unbounded spend.
MAX_ATTEMPTS_CAP = 4


def loop_config_from_env(max_attempts: int | None = None) -> LoopConfig:
    try:
        attempts = int(os.environ.get("VIEW_LOOP_MAX_ATTEMPTS", ""))
    except ValueError:
        attempts = 2
    if max_attempts is not None:
        attempts = min(MAX_ATTEMPTS_CAP, max_attempts)
    return LoopConfig(
        max_attempts=max(1, attempts),
        accept_conformance=_env_float("VIEW_LOOP_ACCEPT_CONFORMANCE", 7.0),
        accept_same_place=_env_float("VIEW_LOOP_ACCEPT_SAME_PLACE", 6.0),
        accept_detail=_env_float("VIEW_LOOP_ACCEPT_DETAIL", 6.0),
        accept_medium=_env_float("VIEW_LOOP_ACCEPT_MEDIUM", 6.0),
        retry_budget_s=_env_float("VIEW_LOOP_RETRY_BUDGET_S", 240.0),
    )


@dataclass(frozen=True)
class Attempt:
    index: int  # 0-based
    image: Rendered
    instruction_suffix: str  # "" on attempt 0; the folded feedback after
    conformance: JudgeResult | None  # None = judge unavailable (degraded)
    same_place: JudgeResult | None  # None = no region bytes, or degraded
    detail: JudgeResult | None  # None = no detail judge wired
    medium: JudgeResult | None  # None = no medium judge wired / no reference
    accepted: bool
    latency_s: float
    # None = no interior judge wired (every non-INTERIOR_ENTERS path). Last +
    # defaulted so existing positional constructions stay valid.
    interior: JudgeResult | None = None
    # A PRE-JUDGE preview (VIEW_LOOP_PREVIEW): the rendered bytes, yielded before
    # judging so the caller can paint attempt-0 immediately instead of holding it
    # behind the judge tail. All judge fields are None; not part of conclude().
    preview: bool = False
    # A judge failed and no other rejected the picture: no verdict, no re-roll.
    unjudged: bool = False


@dataclass(frozen=True)
class LoopResult:
    image: Rendered  # the best attempt's image (keep-best)
    best: Attempt  # ...and the attempt it came from (the verdict's numbers)
    attempts: list[Attempt]
    accepted: bool


def data_url_bytes(url: str | None) -> bytes | None:
    """Decode a data: URL to bytes; http(s)/garbage -> None (the judge needs
    raw bytes; remote refs aren't worth a fetch on the hot path)."""
    if not url or not url.startswith("data:") or "," not in url:
        return None
    try:
        return base64.b64decode(url.split(",", 1)[1])
    except Exception:
        from obs import log

        # A corrupt data: URL is a client bug, unlike the by-design None for
        # remote refs above — say so, or the judge axes disarm silently.
        log("warn", "view.loop.region_decode_failed")
        return None


def _score(j: JudgeResult | None) -> float:
    return j.score if j is not None else -1.0


async def _no_judge() -> None:
    """Placeholder for a judge axis that isn't applicable this attempt —
    keeps the gathered result shape positional."""


async def judge_concurrently(
    *coros: Awaitable[JudgeResult | None],
) -> tuple[list[JudgeResult | None], Exception | None]:
    """Run independent judge calls concurrently — each is a 2-5s VLM
    round-trip, and run back-to-back they dominated an attempt's wall-clock.
    Returns (results, first_failure) with failed slots as None; cancellation
    propagates exactly as it would from a bare await."""
    gathered = await asyncio.gather(*coros, return_exceptions=True)
    for r in gathered:
        if isinstance(r, BaseException) and not isinstance(r, Exception):
            raise r
    results = [None if isinstance(r, BaseException) else r for r in gathered]
    failure = next((r for r in gathered if isinstance(r, Exception)), None)
    return results, failure


def _is_accepted(
    conformance: JudgeResult | None,
    same_place: JudgeResult | None,
    detail: JudgeResult | None,
    medium: JudgeResult | None,
    interior: JudgeResult | None,
    config: LoopConfig,
) -> bool:
    checks = (
        (conformance, config.accept_conformance),
        (same_place, config.accept_same_place),
        (medium, config.accept_medium),
        (interior, config.accept_interior),
        (detail, config.accept_detail),
    )
    return all(result is None or result.score >= floor for result, floor in checks)


def _below_floor(result: JudgeResult | None, floor: float) -> str | None:
    return result.rationale if result is not None and result.score < floor else None


async def _render_view_attempt[ImageT: Rendered](
    render: Callable[[str], Awaitable[ImageT]],
    render_for_attempt: Callable[[str, int], Awaitable[ImageT]] | None,
    suffix: str,
    index: int,
) -> ImageT | None:
    from obs import log

    async def _invoke() -> ImageT:
        if render_for_attempt is not None:
            return await render_for_attempt(suffix, index)
        return await render(suffix)

    if index == 0:
        return await _invoke()
    try:
        return await _invoke()
    except Exception as exc:
        log(
            "warn",
            "view.loop.render_failed",
            attempt=index,
            error=f"{type(exc).__name__}: {exc}",
        )
        return None


async def _judge_view_attempt(
    jpeg_bytes: bytes,
    *,
    projection: str,
    region_bytes: bytes | None,
    judge_conformance: Callable[[bytes, str], Awaitable[JudgeResult]],
    judge_same_place: Callable[[bytes, bytes], Awaitable[JudgeResult]] | None,
    judge_detail: Callable[[bytes], Awaitable[JudgeResult]] | None,
    judge_medium: Callable[[bytes, bytes], Awaitable[JudgeResult]] | None,
    judge_interior: Callable[[bytes, bytes], Awaitable[JudgeResult]] | None,
) -> tuple[list[JudgeResult | None], Exception | None]:
    def _pair_or_skip(
        fn: Callable[[bytes, bytes], Awaitable[JudgeResult]] | None,
    ) -> Awaitable[JudgeResult | None]:
        if fn is not None and region_bytes is not None:
            return fn(region_bytes, jpeg_bytes)
        return _no_judge()

    # The five axes are independent verdicts on the same image — judged
    # concurrently (the Ankh-Morpork re-shoot: sequential judging alone
    # cost 10-20s per attempt).
    return await judge_concurrently(
        judge_conformance(jpeg_bytes, projection),
        _pair_or_skip(judge_same_place),
        judge_detail(jpeg_bytes) if judge_detail is not None else _no_judge(),
        _pair_or_skip(judge_medium),
        _pair_or_skip(judge_interior),
    )


async def _decide_view_acceptance(
    *,
    projection: str,
    index: int,
    latency: float,
    config: LoopConfig,
    accepted: bool,
    axes: tuple[tuple[str, JudgeResult | None], ...],
) -> bool:
    # The decision layer sees the scores and the sentences, never the
    # floors. Shadow returns at once; live may only lower `accepted`
    # (a re-roll), never raise it: a reject stays a reject.
    # `clock` is an injected seam -- do not call it here: the loop's own
    # calls are its budget, and an extra tick changes the deadline maths.
    would_retry = (
        not accepted
        and index + 1 < config.max_attempts
        and not (config.retry_budget_s > 0 and latency > config.retry_budget_s)
    )
    decided = await decisions.decide(
        "render.accept",
        state={
            "projection": projection,
            "attempt": index + 1,
            "max_attempts": config.max_attempts,
            "elapsed_s": round(latency, 1),
            "axes": {
                name: {"score": j.score, "rationale": (j.rationale or "")[:400]}
                for name, j in axes
                if j is not None
            },
        },
        incumbent={
            "accept": "yes" if accepted else "no",
            "retry_worth_it": "yes" if would_retry else "no",
        },
    )
    return accepted and decided.yes("accept", accepted)


def _should_stop_view_retry(
    *,
    index: int,
    accepted: bool,
    latency: float,
    started: float,
    config: LoopConfig,
    clock: Callable[[], float],
    deadline_s: float | None,
) -> bool:
    from obs import log

    if accepted:
        return True
    if config.retry_budget_s > 0 and latency > config.retry_budget_s:
        log("info", "view.loop.budget_stop", attempt=index, latency_s=round(latency, 1))
        return True
    if deadline_s is not None:
        # Cumulative wall-clock guard: this attempt's total (render+judges)
        # is the estimate for the next one — never start an attempt that
        # would blow past the container deadline; keep-best still applies.
        now = clock()
        if now + (now - started) > deadline_s:
            log("info", "view.loop.deadline_stop", attempt=index)
            return True
    return False


async def iter_attempts[ImageT: Rendered](
    render: Callable[[str], Awaitable[ImageT]],
    *,
    projection: str,
    region_bytes: bytes | None,
    judge_conformance: Callable[[bytes, str], Awaitable[JudgeResult]],
    judge_same_place: Callable[[bytes, bytes], Awaitable[JudgeResult]] | None,
    config: LoopConfig,
    judge_detail: Callable[[bytes], Awaitable[JudgeResult]] | None = None,
    judge_medium: Callable[[bytes, bytes], Awaitable[JudgeResult]] | None = None,
    judge_interior: Callable[[bytes, bytes], Awaitable[JudgeResult]] | None = None,
    family: str | None = None,
    render_for_attempt: Callable[[str, int], Awaitable[ImageT]] | None = None,
    feedback: Callable[..., str] = retry_feedback_clause,
    abort: Callable[[str], Awaitable[None]] | None = None,
    clock: Callable[[], float] = time.monotonic,
    deadline_s: float | None = None,
    emit_preview: bool = False,
) -> AsyncIterator[Attempt]:
    """Yield attempts until acceptance / budget / max attempts. The caller
    (the SSE generator) can emit a progress frame between yields. Attempt-0
    render exceptions PROPAGATE (the legacy error path); retry-render
    exceptions stop the loop quietly (keep best so far).

    judge_same_place=None disables the same-place axis (INTERIOR_ENTERS swaps
    it for judge_interior — an indoor arrival can't show the region's
    structures, so 'same place, closer' would reject every correct interior)."""
    from obs import log

    suffix = ""
    for index in range(config.max_attempts):
        if abort is not None:
            await abort("view-loop-render")
        started = clock()
        image = await _render_view_attempt(render, render_for_attempt, suffix, index)
        if image is None:
            return
        latency = clock() - started

        # Pre-judge preview (VIEW_LOOP_PREVIEW): the attempt-0 bytes exist now,
        # but judging is another ~2-5s (and a retry hides a whole second render).
        # Yield the render for the caller to paint immediately; the judged
        # verdict + any retry still follow and swap it. Attempt-0 only — later
        # attempts already stream via the caller's rejected-attempt frames.
        if emit_preview and index == 0:
            yield Attempt(
                index, image, suffix, None, None, None, None, False, latency, None,
                preview=True,
            )

        judged, failure = await _judge_view_attempt(
            image.jpeg_bytes,
            projection=projection,
            region_bytes=region_bytes,
            judge_conformance=judge_conformance,
            judge_same_place=judge_same_place,
            judge_detail=judge_detail,
            judge_medium=judge_medium,
            judge_interior=judge_interior,
        )
        conformance, same_place, detail, medium, interior = judged
        if failure is not None:
            log(
                "warn",
                "view.loop.judge_failed",
                attempt=index,
                error=f"{type(failure).__name__}: {failure}",
            )

        raw_accepted = _is_accepted(conformance, same_place, detail, medium, interior, config)
        if failure is not None and raw_accepted:
            # An outage never rejects a picture, and pays for no further attempt.
            yield Attempt(
                index, image, suffix, conformance, same_place, detail, medium,
                True, latency, interior, unjudged=True,
            )
            return
        accepted = await _decide_view_acceptance(
            projection=projection,
            index=index,
            latency=latency,
            config=config,
            accepted=raw_accepted,
            axes=(
                ("conformance", conformance),
                ("same_place", same_place),
                ("detail", detail),
                ("medium", medium),
                ("interior", interior),
            ),
        )
        log(
            "info",
            "view.loop",
            attempt=index,
            projection=projection,
            conformance=_score(conformance),
            same_place=_score(same_place),
            detail=_score(detail),
            medium=_score(medium),
            interior=_score(interior),
            accepted=accepted,
            latency_s=round(latency, 1),
        )
        yield Attempt(
            index, image, suffix, conformance, same_place, detail, medium,
            accepted, latency, interior,
        )
        if _should_stop_view_retry(
            index=index,
            accepted=accepted,
            latency=latency,
            started=started,
            config=config,
            clock=clock,
            deadline_s=deadline_s,
        ):
            return
        suffix = feedback(
            projection,
            conformance_rationale=_below_floor(conformance, config.accept_conformance),
            same_place_rationale=_below_floor(same_place, config.accept_same_place),
            detail_rationale=_below_floor(detail, config.accept_detail),
            medium_rationale=_below_floor(medium, config.accept_medium),
            interior_rationale=_below_floor(interior, config.accept_interior),
            family=family,
        )


def _attempt_rank(a: Attempt) -> tuple[float, float, float, float, float, float]:
    """Rank unaccepted attempts by their bottleneck across camera conformance
    and building identity so a wrong building at eye level cannot beat a
    faithful attempt."""
    conf = _score(a.conformance)
    same = _score(a.same_place)
    primary = min(conf, same) if a.same_place is not None else conf
    return (
        primary,
        same,
        conf,
        _score(a.medium),
        _score(a.detail),
        _score(a.interior),
    )


def conclude(attempts: list[Attempt]) -> LoopResult:
    """Keep-best: the first accepted attempt wins; otherwise the best-scoring
    one, with STRICT improvement required to displace an earlier attempt (a
    retry can never make the result worse)."""
    if not attempts:
        raise ValueError("conclude() needs at least one attempt")
    for a in attempts:
        if a.accepted:
            return LoopResult(image=a.image, best=a, attempts=attempts, accepted=True)
    best = attempts[0]
    for a in attempts[1:]:
        if _attempt_rank(a) > _attempt_rank(best):
            best = a
    return LoopResult(image=best.image, best=best, attempts=attempts, accepted=False)


async def run_view_loop[ImageT: Rendered](
    render: Callable[[str], Awaitable[ImageT]],
    *,
    projection: str,
    region_bytes: bytes | None,
    judge_conformance: Callable[[bytes, str], Awaitable[JudgeResult]],
    judge_same_place: Callable[[bytes, bytes], Awaitable[JudgeResult]] | None,
    config: LoopConfig | None = None,
    judge_detail: Callable[[bytes], Awaitable[JudgeResult]] | None = None,
    judge_medium: Callable[[bytes, bytes], Awaitable[JudgeResult]] | None = None,
    judge_interior: Callable[[bytes, bytes], Awaitable[JudgeResult]] | None = None,
    family: str | None = None,
    render_for_attempt: Callable[[str, int], Awaitable[ImageT]] | None = None,
) -> LoopResult:
    """Drain the loop for non-streaming callers (the bench)."""
    attempts: list[Attempt] = []
    async for attempt in iter_attempts(
        render,
        projection=projection,
        region_bytes=region_bytes,
        judge_conformance=judge_conformance,
        judge_same_place=judge_same_place,
        config=config or loop_config_from_env(),
        judge_detail=judge_detail,
        judge_medium=judge_medium,
        judge_interior=judge_interior,
        family=family,
        render_for_attempt=render_for_attempt,
    ):
        attempts.append(attempt)
    return conclude(attempts)
