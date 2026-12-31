"""In-process spend accounting — the bill, visible before it arrives.

Honest-coarse estimates mirroring docs/COSTS.md: the fal/OpenRouter image
call is ~99% of the dollars, so each generation records its image calls by
model slug plus one flat increment for the whole VLM stack (planner +
judges + extraction ≈ $0.02 on gemini-flash). Totals live in-process —
per-container, reset on restart — which is the right cheapness for a
self-hosted cap; the limitation is documented in docs/COSTS.md.

`MAX_DAILY_SPEND` (dollars, env) turns the daily total into a hard gate:
generate streams refuse with a clean error frame once today's estimate
crosses it. Absent/0 → no cap (today's behaviour).
"""
from __future__ import annotations

import os
import threading
import time
from collections import OrderedDict

# Slug-prefix → $ per image. Mirrors docs/COSTS.md "The models we call";
# longest prefix wins so "fal-ai/nano-banana-pro/edit" beats "fal-ai/nano-banana".
_IMAGE_PRICES: tuple[tuple[str, float], ...] = (
    ("fal-ai/nano-banana-pro", 0.15),
    # Billed by token: 43 real edits at 1K cost $0.050 to $0.089 (2026-12-26).
    ("google/nano-banana-3", 0.08),
    ("fal-ai/nano-banana-2", 0.08),
    ("fal-ai/nano-banana", 0.039),
    # seedream v5 lives under BOTH owner prefixes on fal (fal-ai/... is an alias).
    ("fal-ai/bytedance/seedream/v5/lite", 0.035),
    ("bytedance/seedream/v5/lite", 0.035),
    ("bytedance/seedream/v5/pro", 0.0675),
    ("fal-ai/flux-pro/v1/fill", 0.10),
    ("fal-ai/flux-pro/kontext", 0.04),
    ("fal-ai/bria", 0.04),
    ("openrouter:sourceful/riverflow", 0.24),
    ("openai/gpt-image", 0.17),
    # Billed by token, 1536 x 864, medium quality (2026-12-30).
    ("openai/gpt-image-2.6/flare", 0.03),
    ("openai/gpt-image-2.6/flare/edit", 0.04),  # with the pencil plan and the last page
    # The edit model a walk paints its keyframes with -- research 34's one
    # camera-holding pick. Unpriced it fell to the 0.15 default, which is more
    # than four times what fal bills and trips a session cap four times early.
    ("fal-ai/qwen-image-edit", 0.035),
    ("pencil", 0.0),  # our own drawing of a page that nobody painted
)
_DEFAULT_IMAGE_PRICE = 0.15  # unknown slug: assume the balanced default

# H3 bills per second, by resolution. fal's pricing API returns only the 480P
# rate ($0.025/s for h3-max), which under-reserved 768P and 1080P. These are
# the regular rates published on the model pages (read 2026-09-24). Launch
# rates are half of these until 2026-09-30, so a reservation is conservative
# until then and exact after. camera-controls publishes no price of its own:
# priced as h3-max. Longest prefix wins, so turbo is not priced as h3-max.
_H3_PER_SECOND: tuple[tuple[str, dict[str, float]], ...] = (
    ("minimax/h3-max-turbo", {"480P": 0.025, "768P": 0.04, "1080P": 0.08}),
    ("minimax/h3-max", {"480P": 0.05, "768P": 0.08, "1080P": 0.16}),
)

# Video: (slug prefix, dollars, per_second). Most slugs bill per CLIP. An
# unknown slug falls back to the image default, which is the conservative
# direction for a reservation.
_VIDEO_PRICES: tuple[tuple[str, float, bool], ...] = (
    ("fal-ai/ltx-2.3-quality", 0.12, False),
    ("fal-ai/ltx-2.3", 0.04, False),
    ("fal-ai/ltx-2", 0.06, False),
    ("fal-ai/ltx-video", 0.02, False),
    ("fal-ai/wan-i2v", 0.05, False),
)
PLAN_AHEAD = 0.0075  # the words and the pencil plan of one page
FIRST_PLAN = 0.02  # a better model draws the plan of a first page
VLM_STACK_FLAT = 0.02  # planner + judges + extraction, per generation

VLM_CALL_FLAT = 0.005  # one standalone VLM/text-LLM call (extract/edit/plan/precompute)

_MAX_SESSIONS = 512  # bounded LRU of per-session totals

_lock = threading.Lock()
_session_totals: OrderedDict[str, float] = OrderedDict()
_daily_total = 0.0
_daily_key = ""  # YYYY-MM-DD the daily total belongs to


def estimate_image(model: str | None) -> float:
    slug = (model or "").strip().lower()
    best: float | None = None
    best_len = -1
    for prefix, price in _IMAGE_PRICES:
        if slug.startswith(prefix) and len(prefix) > best_len:
            best, best_len = price, len(prefix)
    return best if best is not None else _DEFAULT_IMAGE_PRICE


def estimate_video(model: str | None, duration_s: float = 5, resolution: str = "768P") -> float:
    """What one clip from this model costs, longest matching prefix wins."""
    slug = (model or "").strip().lower()
    # A negative duration must not turn a reservation into a refund.
    seconds = max(0.0, duration_s)
    for prefix, rates in _H3_PER_SECOND:
        if slug.startswith(prefix):
            # An unknown resolution is priced at the dearest one.
            return rates.get(resolution.upper(), max(rates.values())) * seconds
    best: tuple[float, bool] | None = None
    best_len = -1
    for prefix, price, per_second in _VIDEO_PRICES:
        if slug.startswith(prefix) and len(prefix) > best_len:
            best, best_len = (price, per_second), len(prefix)
    if best is None:
        return _DEFAULT_IMAGE_PRICE
    price, per_second = best
    return price * seconds if per_second else price


def _today() -> str:
    return time.strftime("%Y-%m-%d", time.gmtime())


def record(session_id: str, amount: float) -> float:
    """Add `amount` to the session + daily totals; returns the session total."""
    global _daily_total, _daily_key
    if amount <= 0:
        amount = 0.0
    with _lock:
        day = _today()
        if day != _daily_key:
            _daily_key = day
            _daily_total = 0.0
        _daily_total += amount
        total = _session_totals.get(session_id, 0.0) + amount
        _session_totals[session_id] = total
        _session_totals.move_to_end(session_id)
        while len(_session_totals) > _MAX_SESSIONS:
            _session_totals.popitem(last=False)
        return total


def record_generation(
    session_id: str, model: str | None, images: int = 1, words: float = VLM_STACK_FLAT
) -> float:
    """One generation: `images` calls on `model`, and the calls that wrote its words."""
    return record(session_id, estimate_image(model) * max(1, images) + words)


def reserve(session_id: str, amount: float) -> float:
    """Atomic, conservative pre-submission accounting for strict renders."""
    global _daily_total, _daily_key
    with _lock:
        day = _today()
        if day != _daily_key:
            _daily_key, _daily_total = day, 0.0
        total = _session_totals.get(session_id, 0.0)
        if daily_cap() > 0 and _daily_total + amount > daily_cap():
            raise RuntimeError("Daily spend cap would be exceeded")
        if session_cap() > 0 and total + amount > session_cap():
            raise RuntimeError("Session spend cap would be exceeded")
        _daily_total += amount
        total += amount
        _session_totals[session_id] = total
        _session_totals.move_to_end(session_id)
        while len(_session_totals) > _MAX_SESSIONS:
            _session_totals.popitem(last=False)
        return total


def session_total(session_id: str) -> float:
    with _lock:
        return _session_totals.get(session_id, 0.0)


def daily_total() -> float:
    with _lock:
        return _daily_total if _daily_key == _today() else 0.0


def daily_cap() -> float:
    """The configured cap in dollars; 0 = uncapped."""
    try:
        return max(0.0, float(os.environ.get("MAX_DAILY_SPEND", "") or 0.0))
    except ValueError:
        return 0.0


def cap_exceeded() -> bool:
    cap = daily_cap()
    return cap > 0 and daily_total() >= cap


def session_cap() -> float:
    """Per-session cap in dollars (MAX_SESSION_SPEND); 0 = unlimited. Stops one
    runaway session/client burning the whole daily budget."""
    try:
        return max(0.0, float(os.environ.get("MAX_SESSION_SPEND", "") or 0.0))
    except ValueError:
        return 0.0


def session_cap_exceeded(session_id: str) -> bool:
    cap = session_cap()
    return cap > 0 and session_total(session_id) >= cap


def over_cap(session_id: str | None = None) -> str | None:
    """A human-readable reason if a hard cap is already crossed, else None — the
    single pre-flight gate shared by every paid endpoint. Daily-global first,
    then the optional per-session cap. Both default off (env unset) → None."""
    if cap_exceeded():
        return (
            f"daily spend cap reached (≈${daily_total():.2f} of "
            f"MAX_DAILY_SPEND=${daily_cap():.2f})"
        )
    if session_id and session_cap_exceeded(session_id):
        return (
            f"session spend cap reached (≈${session_total(session_id):.2f} of "
            f"MAX_SESSION_SPEND=${session_cap():.2f})"
        )
    return None


def record_vlm_call(session_id: str) -> float:
    """Meter ONE standalone VLM/text-LLM call made outside a generation (manual
    re-extract, NL geo edit, precompute, plan-world). The generation flat already
    covers the in-generation extraction; this only counts the extra out-of-band
    calls that were previously free and uncapped."""
    return record(session_id, VLM_CALL_FLAT)


def reset_for_tests() -> None:
    global _daily_total, _daily_key
    with _lock:
        _session_totals.clear()
        _daily_total = 0.0
        _daily_key = ""
