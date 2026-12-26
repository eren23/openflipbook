"""Tests for structured per-feature / per-neighbor judging, pinned identity refs, and provenance."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from providers import judge, place_identity
from providers.generate_modes import tap
from providers.image import GeneratedImage
from providers.render_budget import RenderBudget
from providers.render_loop import Attempt


def test_extract_expected_features_and_neighbors():
    features = judge.extract_expected_features(
        "octagonal blue glass dome, floating cyan crystal ring, and three dark stone towers",
        ["stepped stone terraces", "floating cyan crystal ring"],
    )
    assert "octagonal blue glass dome" in features
    assert "floating cyan crystal ring" in features
    assert "three dark stone towers" in features
    assert len(features) <= 6

    neighbors = judge.extract_expected_neighbors(
        "north: Bell Tower; east: Harbor Gate\nwest: Spice Market"
    )
    assert neighbors == ["north: Bell Tower", "east: Harbor Gate", "west: Spice Market"]


@pytest.mark.asyncio
async def test_score_step_in_structured_caps_score_when_feature_or_neighbor_fails():
    raw_reply = json.dumps(
        {
            "score": 9.0,
            "rationale": "Looks lush and atmospheric",
            "features": [
                {"name": "blue glass dome", "status": "kept"},
                {"name": "floating crystal ring", "status": "missing"},
            ],
            "neighbors": [
                {"name": "north: Bell Tower", "status": "moved"},
            ],
        }
    )
    fake_res = judge.JudgeResult(score=9.0, rationale="Looks lush and atmospheric", raw=raw_reply)
    with patch.object(judge, "_ask_judge", AsyncMock(return_value=fake_res)):
        verdict = await judge.score_step_in_structured(
            b"ref",
            b"cand",
            expected_features=["blue glass dome", "floating crystal ring"],
            expected_neighbors=["north: Bell Tower"],
        )
    assert verdict.score <= 4.5
    assert "features failed: floating crystal ring" in verdict.rationale
    assert "neighbors failed: north: Bell Tower" in verdict.rationale
    assert len(verdict.feature_marks) == 2
    assert len(verdict.neighbor_marks) == 1


@pytest.mark.asyncio
async def test_score_step_in_structured_preserves_high_score_when_all_kept_or_occluded():
    raw_reply = json.dumps(
        {
            "score": 8.8,
            "rationale": "Same dome and courtyard from eye level",
            "features": [
                {"name": "blue glass dome", "status": "kept"},
                {"name": "rear garden", "status": "occluded"},
            ],
            "neighbors": [{"name": "east: Harbor Gate", "status": "correct"}],
        }
    )
    fake_res = judge.JudgeResult(score=8.8, rationale="Same dome and courtyard from eye level", raw=raw_reply)
    with patch.object(judge, "_ask_judge", AsyncMock(return_value=fake_res)):
        verdict = await judge.score_step_in_structured(
            b"ref",
            b"cand",
            expected_features=["blue glass dome", "rear garden"],
            expected_neighbors=["east: Harbor Gate"],
        )
    assert verdict.score == 8.8
    assert verdict.feature_marks[0]["status"] == "kept"
    assert verdict.neighbor_marks[0]["status"] == "correct"


def test_collect_sent_refs_and_rejected_attempts_and_verdict_marks():
    sent = tap._collect_sent_refs([
        ("region", "data:image/jpeg;base64,AAAA"), ("identity", "https://example.com/pin.png")
    ])
    assert len(sent) == 1
    assert sent[0]["role"] == "region"
    assert sent[0]["bytes"] == 3
    assert len(sent[0]["sha256"]) == 64

    att = Attempt(
        index=0,
        image=GeneratedImage(b"fake-bytes", "image/jpeg", "mock-model", "req-1"),
        instruction_suffix="",
        conformance=judge.JudgeResult(score=8.0, rationale="eye level ok", raw="{}"),
        same_place=judge.JudgeResult(
            score=4.5,
            rationale="dome changed",
            raw="{}",
            feature_marks=({"name": "blue dome", "status": "changed"},),
            neighbor_marks=({"name": "Bell Tower", "status": "correct"},),
        ),
        detail=None,
        medium=None,
        accepted=False,
        latency_s=1.2,
    )
    verdict = tap._verdict_from_attempt(att, 1, False)
    assert verdict is not None
    assert verdict["feature_marks"] == [{"name": "blue dome", "status": "changed"}]
    assert verdict["neighbor_marks"] == [{"name": "Bell Tower", "status": "correct"}]
    assert "dome changed" in verdict.get("rationale", "")

    rejected = tap._collect_rejected_attempts([att])
    assert len(rejected) == 1
    assert rejected[0]["attempt"] == 1
    assert rejected[0]["same_place"] == 4.5


def test_resolve_identity_ref_prefers_condition_then_world_context():
    hooks = SimpleNamespace(
        condition_url=lambda _b, role: "https://cdn.example/pinned.png" if role == "identity" else None,
        match_entity=lambda _ctx, _subj: {"reference_image_url": "https://cdn.example/ctx.png"},
    )
    ctx = SimpleNamespace(view_subject="Glasshouse", query="Glasshouse")
    body = SimpleNamespace(prefetched_subject="Glasshouse", world_context=[])
    assert tap._resolve_identity_ref(body, ctx, hooks) == "https://cdn.example/pinned.png"  # type: ignore[arg-type]

    hooks_ctx = SimpleNamespace(
        condition_url=lambda _b, _role: None,
        match_entity=lambda _ctx, _subj: {"reference_image_url": "https://cdn.example/ctx.png"},
    )
    assert tap._resolve_identity_ref(body, ctx, hooks_ctx) == "https://cdn.example/ctx.png"  # type: ignore[arg-type]


@pytest.mark.asyncio
async def test_place_identity_rejection_preserves_specific_reason_and_logs():
    async def _render(_suffix: str, _index: int) -> GeneratedImage:
        return GeneratedImage(b"img", "image/jpeg", "mock-model", "req-2")

    async def _abort(_stage: str) -> None:
        return None

    low_cam = judge.JudgeResult(score=3.0, rationale="camera is too high above roofs", raw="{}")
    good = judge.JudgeResult(score=9.5, rationale="looks fine", raw="{}")

    with (
        patch.object(judge, "score_style_pair", AsyncMock(return_value=good)),
        patch.object(judge, "score_view_conformance", AsyncMock(return_value=low_cam)),
        patch.object(judge, "score_entity_consistency", AsyncMock(return_value=good)),
        patch.object(judge, "score_feature_articulation", AsyncMock(return_value=good)),
        patch.object(place_identity.arrival, "check_exterior", AsyncMock(return_value={"status": "pass", "checks": {"near_target": "pass", "exterior": "pass", "single_target": "pass", "scene_not_map": "pass"}, "rationale": "ok"})),
    ):
        res = await place_identity.verify_and_render(
            _render,
            budget=RenderBudget("s1", 1, 9e9),
            reference=b"ref",
            label="Harbor Watch",
            visual="tall stone lighthouse",
            projection="eye_level",
            facts=[],
            abort=_abort,
            exterior=True,
        )
    assert res.verdict["accepted"] is False
    assert "camera is too high above roofs" in res.reason
    assert "camera is too high above roofs" in res.verdict.get("rationale", "")
    rej = res.rejection()
    assert "camera is too high above roofs" in rej["message"]
    assert rej["candidate_image_data_url"].startswith("data:image/jpeg;base64,")


@pytest.mark.parametrize("marks", [[], [{"name": "arch", "status": "kept"}] * 2,
                                   [{"name": "arch", "status": "unknown"}]])
def test_incomplete_checklist_cannot_pass(marks):
    reply = json.dumps({"score": 10, "features": marks, "neighbors": []})
    result = judge._apply_structured_marks(judge._parse_judgement(reply), ["arch"], [])
    assert result.score <= 4.5


def test_last_mark_after_500_characters_is_checked():
    features = ["tower" + "x" * 70 + str(i) for i in range(6)]
    marks = [{"name": name, "status": "kept"} for name in features]
    marks[-1]["status"] = "changed"
    raw = json.dumps({"score": 10, "features": marks, "neighbors": []})
    verdict = judge._apply_structured_marks(judge._parse_judgement(raw), features, [])
    assert verdict.feature_marks[-1]["status"] == "changed"
    assert verdict.score <= 4.5


@pytest.mark.parametrize("kind", ["map", "ground", "interior"])
@pytest.mark.parametrize("label", ["University gate", "Palace", "Civic terrace"])
def test_known_place_request_invariants(kind, label):
    from providers.prompt_library import instructions, policy

    view = policy.default_view(world_mode=True, render_mode="place_scene", subject=label)
    assert view and view["projection"] == "eye_level"
    text = instructions.build_enter_instruction(
        label, [], subject_context="three stepped arches", known_place=True,
        view=view, source_kind=kind, city_ref=kind == "ground",
    )
    if kind != "map":
        assert "overhead map" not in text.lower()
    assert "three stepped arches" in text
    assert "cut off" not in tap._sanitize_whole_entries("stone bridge; cut off", 15)
