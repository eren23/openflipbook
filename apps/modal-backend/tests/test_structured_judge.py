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
                {"id": "F1", "status": "kept"},
                {"id": "F2", "status": "missing"},
            ],
            "neighbors": [
                {"id": "N1", "status": "moved"},
                {"id": "N2", "status": "missing"},
            ],
        }
    )
    fake_res = judge.JudgeResult(score=9.0, rationale="Looks lush and atmospheric", raw=raw_reply)
    with patch.object(judge, "_ask_judge", AsyncMock(return_value=fake_res)):
        verdict = await judge.score_step_in_structured(
            b"ref",
            b"cand",
            expected_features=["blue glass dome", "floating crystal ring"],
            expected_neighbors=["north: Bell Tower", "west: Spice Market"],
        )
    assert verdict.score <= 4.5
    assert "features failed: floating crystal ring" in verdict.rationale
    assert "neighbors failed: north: Bell Tower" in verdict.rationale
    assert len(verdict.feature_marks) == 2
    assert len(verdict.neighbor_marks) == 2


@pytest.mark.asyncio
async def test_score_step_in_structured_preserves_high_score_when_all_kept_or_occluded():
    raw_reply = json.dumps(
        {
            "score": 8.8,
            "rationale": "Same dome and courtyard from eye level",
            "features": [
                {"id": "F1", "status": "kept"},
                {"id": "F2", "status": "occluded"},
            ],
            "neighbors": [{"id": "N1", "status": "correct"}],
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


def test_last_mark_after_500_characters_is_checked():
    features = ["tower" + "x" * 70 + str(i) for i in range(6)]
    marks = [{"id": f"F{i}", "status": "kept", "note": "x" * 90} for i in range(1, 7)]
    marks[-1]["status"] = "changed"
    raw = json.dumps({"score": 10, "features": marks, "neighbors": []})
    verdict = judge._apply_structured_marks(judge._parse_judgement(raw), features, [])
    assert verdict.feature_marks[-1]["status"] == "changed"
    assert verdict.score <= 4.5


@pytest.mark.parametrize("kind", ["map", "ground", "interior"])
@pytest.mark.parametrize("label", ["University gate", "Palace", "Civic terrace"])
def test_known_place_request_invariants(kind, label):
    from providers.prompt_library import instructions, policy

    view = policy.default_view(world_mode=True, render_mode="place_scene")
    assert view and view["projection"] == "eye_level"
    text = instructions.build_enter_instruction(
        label, [], subject_context="three stepped arches", known_place=True,
        view=view, source_kind=kind, city_ref=kind == "ground",
    )
    if kind != "map":
        assert "overhead map" not in text.lower()
    assert "three stepped arches" in text
    assert "cut off" not in tap._sanitize_whole_entries("stone bridge; cut off", 15)


def _replies(monkeypatch: pytest.MonkeyPatch, *replies: dict) -> list[str]:
    """Stub the model call under _ask_judge; returns the prompts it saw."""
    from providers import llm

    prompts: list[str] = []
    queue = list(replies)

    async def _create(_client, **kwargs):
        prompts.append(kwargs["messages"][0]["content"] + kwargs["messages"][1]["content"][0]["text"])
        reply = queue.pop(0) if len(queue) > 1 else queue[0]
        message = SimpleNamespace(content=json.dumps(reply))
        return SimpleNamespace(choices=[SimpleNamespace(message=message)])

    monkeypatch.setattr(llm, "_client", lambda: None)
    monkeypatch.setattr(llm, "_create_with_retry", _create)
    return prompts


def _reply(features: str = "", neighbors: str = "") -> dict:
    """"kept changed -" marks F1 and F2 and leaves F3 out."""
    def _marks(prefix: str, statuses: str) -> list[dict[str, str]]:
        return [
            {"id": f"{prefix}{i}", "status": s}
            for i, s in enumerate(statuses.split(), 1) if s != "-"
        ]
    return {"score": 9.0, "rationale": "fine",
            "features": _marks("F", features), "neighbors": _marks("N", neighbors)}


async def _judge(features: list[str], neighbors: list[str]) -> judge.JudgeResult:
    return await judge.score_step_in_structured(
        b"a", b"b", expected_features=features, expected_neighbors=neighbors
    )


async def test_marks_match_by_id_not_by_name(monkeypatch: pytest.MonkeyPatch) -> None:
    prompts = _replies(monkeypatch, _reply("kept", "correct"))
    verdict = await _judge(["blue dome."], ["to the north, the tower."])
    assert verdict.score == 9.0
    assert verdict.feature_marks == ({"name": "blue dome", "status": "kept"},)
    assert verdict.neighbor_marks == ({"name": "to the north, the tower", "status": "correct"},)
    assert "F1: blue dome" in prompts[0] and "N1: to the north, the tower" in prompts[0]
    assert "behind the camera or too close" in prompts[0]


async def test_out_of_view_does_not_fail(monkeypatch: pytest.MonkeyPatch) -> None:
    _replies(monkeypatch, _reply("out_of_view", "out_of_view out_of_view"))
    verdict = await _judge(["dome"], ["tower", "gate"])
    assert verdict.score == 9.0
    assert verdict.neighbor_marks[0]["status"] == "occluded"


@pytest.mark.parametrize(
    ("neighbors", "score"),
    [
        ("moved correct correct", 9.0),  # one wrong neighbour is only named
        ("moved missing correct", 4.5),  # two, and most of those in view
        ("moved missing correct correct", 4.5),  # two, exactly half
        ("moved missing correct correct correct", 9.0),  # two, under half
        ("moved missing correct out_of_view out_of_view", 4.5),
    ],
)
async def test_neighbor_cap(
    monkeypatch: pytest.MonkeyPatch, neighbors: str, score: float
) -> None:
    _replies(monkeypatch, _reply("kept", neighbors))
    names = [f"house {c}" for c in "abcde"][: len(neighbors.split())]
    verdict = await _judge(["dome"], names)
    assert verdict.score == score
    assert "neighbors failed: house a" in verdict.rationale


async def test_few_unmarked_features_are_unchecked(monkeypatch: pytest.MonkeyPatch) -> None:
    prompts = _replies(monkeypatch, _reply("kept -"))
    verdict = await _judge(["dome", "gate"], ["tower"])
    assert verdict.score == 9.0 and len(prompts) == 1
    assert verdict.feature_marks == ({"name": "dome", "status": "kept"},)


async def test_mostly_unmarked_reply_is_asked_again(monkeypatch: pytest.MonkeyPatch) -> None:
    prompts = _replies(monkeypatch, _reply("kept - -"), _reply("kept kept kept"))
    verdict = await _judge(["dome", "gate", "wall"], [])
    assert verdict.score == 9.0 and len(prompts) == 2


async def test_still_incomplete_judge_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    prompts = _replies(monkeypatch, _reply("kept - -"))
    with pytest.raises(RuntimeError):
        await _judge(["dome", "gate", "wall"], [])
    assert len(prompts) == 3


def test_neighbors_behind_the_camera_are_not_judged() -> None:
    text = "to the north, the mill; to the south-east, the dock; to the west, the gate."
    assert judge.extract_expected_neighbors(text, facing_deg=0.0) == [
        "to the north, the mill", "to the west, the gate."
    ]
    assert len(judge.extract_expected_neighbors(text)) == 3


async def test_judge_is_called_once_when_it_raises_type_error() -> None:
    base = AsyncMock(side_effect=TypeError("real bug"))
    hooks = SimpleNamespace(same_place_judge=lambda _m: base)
    with pytest.raises(TypeError):
        await tap._same_place_judge_for(hooks, judge, "ground")(b"a", b"b")  # type: ignore[arg-type]
    base.assert_awaited_once()
