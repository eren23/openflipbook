"""Private evidence must precede the terminal event and match the actual render inputs."""

from unittest.mock import AsyncMock

import pytest

from providers import judge
from providers.generate_modes import tap
from providers.image import GeneratedImage, encode_data_url
from providers.judge import JudgeResult
from tests.test_generate_enter import (
    _classic_body,
    _collect,
    _event_stream,
    _mock_continue,
    _mock_edit,
    _mock_plan,
    _mock_step_in,
    _tap_body,
)
from tests.test_generate_place_identity import strict as strict
from tests.test_generate_view import _mock_judges, _steep_body


def _two_renders(mock):
    # A real provider returns a new object for each render.
    mock.side_effect = [
        GeneratedImage(data, "image/jpeg", "fal-ai/nano-banana-pro/edit", None)
        for data in [b"first", b"second"]
    ]


def _evidence(events):
    return [e for e in events if e["type"] == "private_evidence"]


@pytest.mark.parametrize("enabled", [True, False])
async def test_private_enter_captures_only_inline_references(monkeypatch, enabled):
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    crop = encode_data_url(b"crop", "image/png")
    body = _tap_body(
        condition_image_urls=[crop, "https://example.test/old.jpg"],
        condition_roles=["region", "style"],
        verify=False,
    )
    assert body.capture_evidence is False
    body.capture_evidence = enabled
    events = await _collect(_event_stream(body, "enter"))
    assert events[-1]["type"] == "final"
    assert "data_url" not in events[-1]["sent_refs"][0]
    assert edit.await_args.args[0] == crop
    refs = [(e["role"], e["data_url"]) for e in _evidence(events)]
    assert refs == ([("region", crop)] if enabled else [])


async def test_enter_retry_keeps_only_the_failed_attempt(monkeypatch):
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    edit.side_effect = [
        GeneratedImage(data, "image/jpeg", "fal-ai/nano-banana-pro/edit", None)
        for data in [b"first", b"second"]
    ]
    _mock_judges(monkeypatch, [(3.0, "wrong angle"), (10.0, "clear")])
    events = await _collect(_event_stream(_steep_body(capture_evidence=True), "retry"))
    failed = [e for e in _evidence(events) if e["role"] == "rejected"]
    assert [(e["attempt"], e["data_url"]) for e in failed] == [(1, encode_data_url(b"first"))]
    assert events[-1]["type"] == "final"
    assert events[-1]["image_data_url"] == encode_data_url(b"second")


@pytest.mark.parametrize("accept_last", [False, True])
async def test_strict_attempts_are_private_even_without_a_final(strict, accept_last):
    body, edit = strict
    body.capture_evidence = True
    body.max_attempts = 2
    judge.score_step_in_structured.side_effect = [
        JudgeResult(3, "missing tower", ""),
        JudgeResult(9 if accept_last else 4, "second", ""),
    ]
    events = await _collect(_event_stream(body, "strict"))
    assert events[-1]["type"] == ("final" if accept_last else "error")
    evidence = _evidence(events)
    assert [(e["role"], e["data_url"]) for e in evidence[:2]] == [
        ("context", edit.await_args.args[0]),
        ("region", edit.await_args.kwargs["identity_ref_url"]),
    ]
    failed = [e for e in evidence if e["role"] == "rejected"]
    assert [e["attempt"] for e in failed] == ([1] if accept_last else [1, 2])
    assert all(e["data_url"] == body.image for e in failed)


async def test_zoom_keeps_crop_and_first_rejected_result(monkeypatch):
    monkeypatch.setenv("TAP_ZOOM_MAP_SAMPLES", "1")
    _mock_plan(monkeypatch)
    _two_renders(_mock_continue(monkeypatch))
    _mock_step_in(monkeypatch, [2.0, 9.0])
    crop = encode_data_url(b"region")
    body = _classic_body(
        capture_evidence=True, condition_image_urls=[crop], condition_roles=["region"]
    )
    events = await _collect(_event_stream(body, "zoom"))
    assert [(e["role"], e["data_url"]) for e in _evidence(events)] == [
        ("region", crop),
        ("rejected", encode_data_url(b"first")),
    ]
    assert events[-1]["type"] == "final"


async def test_zoom_retry_with_missing_verdict_is_unjudged(monkeypatch):
    monkeypatch.setenv("TAP_ZOOM_MAP_SAMPLES", "1")
    _mock_plan(monkeypatch)
    _mock_continue(monkeypatch)
    step = _mock_step_in(monkeypatch, [2.0, 9.0])
    step.side_effect = [JudgeResult(2.0, "missing window", ""), TimeoutError()]
    body = _classic_body(
        capture_evidence=True, condition_image_urls=[encode_data_url(b"crop")], condition_roles=["region"]
    )
    events = await _collect(_event_stream(body, "zoom"))
    # The first picture is delivered, so it is the page and not a refusal.
    assert [e["role"] for e in _evidence(events)] == ["region", "unjudged"]


def _rejected(events):
    return [e["attempt"] for e in _evidence(events) if e["role"] == "rejected"]


async def test_zoom_does_not_store_the_delivered_first_picture_as_rejected(monkeypatch):
    monkeypatch.setenv("TAP_ZOOM_MAP_SAMPLES", "1")
    _mock_plan(monkeypatch)
    _two_renders(_mock_continue(monkeypatch))
    _mock_step_in(monkeypatch, [4.0, 2.0])
    body = _classic_body(
        capture_evidence=True, condition_image_urls=[encode_data_url(b"crop")], condition_roles=["region"]
    )
    events = await _collect(_event_stream(body, "zoom"))
    assert events[-1]["type"] == "final"
    assert _rejected(events) == [2]


async def test_enter_does_not_store_the_delivered_picture_as_rejected(monkeypatch):
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    edit.side_effect = [
        GeneratedImage(data, "image/jpeg", "fal-ai/nano-banana-pro/edit", None)
        for data in [b"first", b"second"]
    ]
    _mock_judges(monkeypatch, [(3.0, "better"), (2.0, "worse")])
    events = await _collect(_event_stream(_steep_body(capture_evidence=True), "keep"))
    assert events[-1]["image_data_url"] == encode_data_url(b"first")
    assert _rejected(events) == [2]


async def test_evidence_is_sent_when_a_render_raises_after_a_candidate(monkeypatch):
    monkeypatch.setenv("TAP_ZOOM_MAP_SAMPLES", "1")
    _mock_plan(monkeypatch)
    _mock_continue(monkeypatch)
    _mock_step_in(monkeypatch, [2.0])
    monkeypatch.setattr(tap, "_decide_zoom", AsyncMock(side_effect=RuntimeError("late failure")))
    body = _classic_body(
        capture_evidence=True, condition_image_urls=[encode_data_url(b"crop")], condition_roles=["region"]
    )
    events = await _collect(_event_stream(body, "late"))
    assert events[-1]["type"] == "error"
    assert [e["role"] for e in _evidence(events)] == ["region", "rejected"]
