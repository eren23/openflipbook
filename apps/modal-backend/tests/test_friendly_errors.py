"""_friendly_error — the SSE error frame mapping (FRIENDLY_ERRORS, default ON).

The raw exception used to reach the browser verbatim; for fal failures that
includes the ENTIRE prompt echoed back in the validation body. These pin the
mapping AND the leakage regression: prompt text never rides `message`.
"""

from __future__ import annotations

import sys
from unittest.mock import MagicMock

import httpx
import openai
import pytest

sys.modules.setdefault("modal", MagicMock())

from generate import _friendly_error  # noqa: E402


class _FalLikeError(Exception):
    def __init__(self, message: str, error_type: str | None = None, status_code: int | None = None):
        super().__init__(message)
        if error_type is not None:
            self.error_type = error_type
        if status_code is not None:
            self.status_code = status_code


def test_no_media_by_error_type_attr() -> None:
    msg, detail = _friendly_error(_FalLikeError("boom", error_type="no_media_generated"))
    assert msg == "The image model declined this one — hit retry or tap somewhere else."
    assert "boom" in detail


def test_no_media_by_message_marker() -> None:
    msg, _ = _friendly_error(RuntimeError("[{'type': 'no_media_generated', ...}]"))
    assert "declined" in msg


def test_returned_no_images_marker() -> None:
    msg, _ = _friendly_error(RuntimeError("fal returned no images"))
    assert "declined" in msg


def test_timeout_class_and_wording() -> None:
    msg, _ = _friendly_error(TimeoutError("deadline"))
    assert "too long" in msg
    msg2, _ = _friendly_error(RuntimeError("request timed out after 300s"))
    assert "too long" in msg2


def test_rate_limit_by_status_and_wording() -> None:
    msg, _ = _friendly_error(_FalLikeError("slow down", status_code=429))
    assert "busy" in msg
    msg2, _ = _friendly_error(RuntimeError("openai rate limit exceeded"))
    assert "busy" in msg2


def test_an_empty_account_of_the_writer_says_so() -> None:
    # Live 2026-12-31: OpenRouter answered 402, and the page said "hit retry".
    said = "Error code: 402 - Insufficient credits. Add more using https://openrouter.ai/settings/credits"
    for error in (_FalLikeError(said, status_code=402), RuntimeError(said)):
        msg, detail = _friendly_error(error)
        assert "out of credit" in msg and "writes the text" in msg
        assert "402" in detail


@pytest.mark.parametrize(
    ("address", "name"),
    [
        ("https://openrouter.ai/api/v1", "openrouter.ai"),
        ("https://fal.run/openrouter/router/openai/v1", "fal.ai"),
    ],
)
def test_an_empty_account_names_its_service(address: str, name: str) -> None:
    # Two accounts pay for one page. One of them had money, and the message did not say which one was empty.
    request = httpx.Request("POST", address + "/chat/completions")
    error = openai.APIStatusError(
        "Error code: 402 - Insufficient credits", response=httpx.Response(402, request=request), body=None
    )
    msg, _ = _friendly_error(error)
    assert msg == f"The service that writes the text ({name}) is out of credit — top up its account, then retry."


def test_exhausted_balance_says_top_up_not_retry() -> None:
    # Live 2026-09-23: fal locked the account and the page said "hit retry",
    # which cannot work until someone tops the balance up.
    msg, _ = _friendly_error(_FalLikeError(
        "User is locked. Reason: Exhausted balance. Top up your balance at "
        "fal.ai/dashboard/billing.", status_code=403,
    ))
    assert "(fal.ai) is out of credit" in msg
    assert "retry" not in msg.split("—")[0]


def test_safety_block() -> None:
    msg, _ = _friendly_error(RuntimeError("rejected by content_policy check"))
    assert "safety filter" in msg


def test_default_is_generic_retry() -> None:
    msg, _ = _friendly_error(ValueError("weird internal thing"))
    assert msg == "Generation failed — hit retry."


def test_detail_is_capped_at_300() -> None:
    _, detail = _friendly_error(RuntimeError("x" * 2000))
    assert len(detail) <= 300


def test_prompt_never_leaks_into_message() -> None:
    # THE regression this exists for: fal echoes the whole prompt back in the
    # error body — none of it may reach the user-facing message.
    prompt = (
        "Style: early-20th-century lithograph plate, muted pastel ink, "
        "cross-hatching, aged paper. A sprawling aerial map of a medieval "
        "fantasy city nestled in a river bend with SECRET INTERNAL WORDING."
    )
    exc = _FalLikeError(
        f"[{{'loc': ['body'], 'msg': 'bad', 'type': 'no_media_generated', "
        f"'input': {{'prompt': \"{prompt}\"}}}}]"
    )
    msg, detail = _friendly_error(exc)
    assert "lithograph" not in msg
    assert "SECRET INTERNAL WORDING" not in msg
    assert msg == "The image model declined this one — hit retry or tap somewhere else."
    assert len(detail) <= 300  # even the diagnostic tail is capped


@pytest.mark.parametrize(
    "exc",
    [RuntimeError("anything"), _FalLikeError("boom", error_type="no_media_generated")],
)
def test_always_returns_two_strings(exc: BaseException) -> None:
    msg, detail = _friendly_error(exc)
    assert isinstance(msg, str) and msg
    assert isinstance(detail, str)
