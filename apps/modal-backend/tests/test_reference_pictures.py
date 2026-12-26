"""The instruction must describe exactly the pictures that are sent, in order."""
from __future__ import annotations

import re
from typing import Any
from unittest.mock import AsyncMock

import pytest

from generate import GenerateBody, _event_stream
from providers import image_edit, judge
from providers.generate_modes import tap
from providers.judge import JudgeResult
from tests.test_generate_enter import _collect, _mock_plan, _tap_body
from tests.test_generate_place_identity import strict  # noqa: F401

_REGION, _CITY, _STYLE = "data:region", "data:city", "data:style"
_PIN, _LAYOUT = "data:identity", "data:layout"
_PUBLIC_PIN = "https://cdn.example.com/pin.png"
_EDIT_IMAGE = image_edit.edit_image

# Words in the "Image N is ..." sentence -> the picture that must be at N.
_CLAIMS = (
    ("from the city map", _CITY),
    ("style reference", _STYLE),
    ("pinned identity", _PIN),
)


def _wire(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Run the real edit_image and record the request that would go out."""
    sent: list[dict[str, Any]] = []

    async def _to_url(url: str) -> str:
        return url

    async def _subscribe(_model: str, args: dict[str, Any], **_kw: Any) -> dict[str, Any]:
        sent.append(args)
        return {}

    monkeypatch.setattr(image_edit, "edit_image", _EDIT_IMAGE)
    monkeypatch.setattr(image_edit, "_ensure_fal_key", lambda: None)
    monkeypatch.setattr(image_edit, "to_fal_url", _to_url)
    monkeypatch.setattr(image_edit, "_fal_subscribe", _subscribe)
    monkeypatch.setattr(image_edit, "_first_image", lambda _r: {})
    monkeypatch.setattr(image_edit, "_fetch_image_bytes", AsyncMock(return_value=(b"j", "image/jpeg")))
    ok = AsyncMock(return_value=JudgeResult(9.0, "ok", ""))
    for name in ("score_style_pair", "score_view_conformance", "score_feature_articulation",
                 "score_step_in", "score_step_in_structured"):
        monkeypatch.setattr(judge, name, ok)
    return sent


def _check(args: dict[str, Any], pin: str = _PIN) -> None:
    prompt, pictures = args["prompt"], args["image_urls"]
    claims = [(words, pin if picture == _PIN else picture) for words, picture in _CLAIMS]
    for number, sentence in re.findall(r"Image (\d)((?: is|:)[^.;]*)", prompt):
        assert int(number) <= len(pictures), f"Image {number} is not sent: {sentence}"
        for words, picture in claims:
            if words in sentence:
                assert pictures[int(number) - 1] == picture, sentence
    for words, picture in claims:
        if words in prompt:
            assert picture in pictures, f"text names a picture that is not sent: {words}"


def _body(refs: dict[str, str], **over: Any) -> GenerateBody:
    return _tap_body(
        condition_image_urls=list(refs.values()), condition_roles=list(refs), **over
    )


@pytest.mark.parametrize(
    "refs",
    [
        {"region": _REGION, "style": _STYLE},
        {"region": _REGION, "city_crop": _CITY},
        {"region": _REGION, "city_crop": _CITY, "style": _STYLE},
        {"region": _REGION, "identity": _PIN, "style": _STYLE},
        {"region": _REGION, "identity": _PIN, "city_crop": _CITY, "style": _STYLE},
    ],
)
@pytest.mark.parametrize("verify", [True, False])
@pytest.mark.parametrize("model", [None, "openai/gpt-image-2/edit"])
async def test_text_matches_pictures(
    monkeypatch: pytest.MonkeyPatch, refs: dict[str, str], verify: bool, model: str | None
) -> None:
    _mock_plan(monkeypatch)
    sent = _wire(monkeypatch)
    await _collect(_event_stream(_body(refs, verify=verify, image_model=model), "t"))
    assert sent
    _check(sent[0])
    assert sent[0]["image_urls"][0] == _REGION
    assert set(refs.values()) == set(sent[0]["image_urls"])


async def test_path_without_view_sends_no_city_crop(monkeypatch: pytest.MonkeyPatch) -> None:
    _mock_plan(monkeypatch)
    sent = _wire(monkeypatch)
    # An astronomical scale is a place enter without a deliberate camera.
    body = _body(
        {"region": _REGION, "city_crop": _CITY, "style": _STYLE},
        scene_view={"node_id": "n", "level": "map", "observer": None, "scale_tier": "galaxy"},
    )
    await _collect(_event_stream(body, "t"))
    _check(sent[0])
    assert _CITY not in sent[0]["image_urls"]


@pytest.mark.parametrize("policy", ["context_first", "target_first"])
async def test_strict_text_matches_pictures(
    monkeypatch: pytest.MonkeyPatch, strict: Any, policy: str  # noqa: F811
) -> None:
    body, _edit = strict
    monkeypatch.setenv("WORLD_ARRIVAL_REFERENCE_MODE", policy)
    sent = _wire(monkeypatch)
    body.scene_view.view.projection = "eye_level"
    body.condition_image_urls = [_REGION, _CITY, _STYLE]
    body.condition_roles = ["region", "city_crop", "style"]
    body.arrival_intent = "exterior"
    await _collect(_event_stream(body, "t"))
    assert sent
    _check(sent[0])
    assert not {_CITY, _STYLE} & set(sent[0]["image_urls"])
    assert "from the city map" not in sent[0]["prompt"]
    assert "style reference" not in sent[0]["prompt"]


async def test_never_more_than_four_pictures_and_style_drops_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    sent = _wire(monkeypatch)
    body = _body(
        {"region": _REGION, "city_crop": _CITY, "style": _STYLE, "layout": _LAYOUT},
        world_context=[{"id": "c", "kind": "place", "name": "The Stone Castle", "appearance": "x",
                        "reference_image_url": _PUBLIC_PIN}],
        verify=False,
    )
    await _collect(_event_stream(body, "t"))
    assert sent[0]["image_urls"] == [_REGION, _PUBLIC_PIN, _CITY, _LAYOUT]
    _check(sent[0], pin=_PUBLIC_PIN)


def test_request_with_too_many_pictures_is_trimmed_by_priority() -> None:
    body = _body(
        {"style": _STYLE, "region": _REGION, "identity": _PIN, "city_crop": _CITY, "layout": _LAYOUT}
    )
    assert body.condition_roles == ["region", "identity", "city_crop", "layout"]
    assert body.condition_image_urls == [_REGION, _PIN, _CITY, _LAYOUT]


@pytest.mark.parametrize(
    "url",
    ["/api/nodes/abc/image", "http://localhost:9000/b/pin.png", "https://localhost/pin.png",
     "https://127.0.0.1/pin.png", "https://minio:9000/b/pin.png", "http://cdn.example.com/pin.png",
     "https://10.0.0.5/pin.png"],
)
async def test_unreachable_identity_reference_is_left_out(
    monkeypatch: pytest.MonkeyPatch, url: str
) -> None:
    _mock_plan(monkeypatch)
    sent = _wire(monkeypatch)
    log = []
    monkeypatch.setattr(tap, "log", lambda level, event, **_kw: log.append((level, event)))
    body = _body(
        {"region": _REGION},
        world_context=[{"id": "c", "kind": "place", "name": "The Stone Castle", "appearance": "x",
                        "reference_image_url": url}],
        verify=False,
    )
    events = await _collect(_event_stream(body, "t"))
    assert any(e["type"] == "final" for e in events)
    assert sent[0]["image_urls"] == [_REGION]
    assert ("warn", "tap.identity_ref_unusable") in log
