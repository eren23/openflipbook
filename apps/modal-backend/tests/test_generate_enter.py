"""Integration tests for enter-via-edit: place_scene taps route through the
EDIT endpoint (where the region-crop ref actually bites) instead of the no-op
text-to-image ref path that reinvented every entered place (research/01).

ENTER_EDIT_REF is a default-ON kill-switch: off must be byte-identical to the
old fresh path. The conftest scrubs the flag so host config can't flip these.

generate.py imports `modal` at module level (deploy-only); stub it before import.
"""

from __future__ import annotations

import base64 as _b64
import json
import sys
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

sys.modules.setdefault("modal", MagicMock())

import providers.image as image_mod  # noqa: E402
import providers.image_edit as image_edit_mod  # noqa: E402
import providers.llm as llm_mod  # noqa: E402
from generate import GenerateBody, _event_stream  # noqa: E402
from providers import model_router  # noqa: E402
from providers.image import GeneratedImage  # noqa: E402
from providers.llm import PagePlan  # noqa: E402


@pytest.fixture(autouse=True)
def _one_step_in_sample(monkeypatch: pytest.MonkeyPatch) -> None:
    # Map zooms sample step-in 3 times in production; these tests script one
    # verdict per attempt. The sampling tests unset this.
    monkeypatch.setenv("TAP_ZOOM_MAP_SAMPLES", "1")


async def _collect(agen: Any) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    async for chunk in agen:
        text = chunk.decode() if isinstance(chunk, bytes) else chunk
        for block in text.strip().split("\n\n"):
            block = block.strip()
            if block.startswith("data:"):
                events.append(json.loads(block[len("data:") :].strip()))
    return events


def _tap_body(**over: Any) -> GenerateBody:
    """A world-mode tap entering a place, exactly as the geo-tap client sends
    it: explicit place_scene framing, prefetched hints, and the condition
    stack with the clean region crop first."""
    base: dict[str, Any] = {
        "query": "a walled harbor city",
        "session_id": "s1",
        "mode": "tap",
        "image": "data:image/jpeg;base64,annotated-parent",
        "click": {"x_pct": 0.6, "y_pct": 0.4},
        "web_search": False,
        "render_mode": "place_scene",
        "prefetched_subject": "The Stone Castle",
        "prefetched_subject_context": "a stone castle with concentric walls",
        "prefetched_surroundings": "to the north, the striped lighthouse.",
        "session_style_anchor": "hand-drawn engraving, sepia ink",
        "condition_image_urls": ["data:r", "data:p", "data:s"],
        "condition_roles": ["region", "parent", "style"],
    }
    base.update(over)
    return GenerateBody(**base)


def _mock_plan(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        llm_mod,
        "plan_page",
        AsyncMock(
            return_value=PagePlan(
                "The Stone Castle", "an interior scene", ["The Inner Bailey"], []
            )
        ),
    )


def _mock_edit(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    edit = AsyncMock(
        return_value=GeneratedImage(
            b"jpeg", "image/jpeg", "fal-ai/nano-banana-pro/edit", "r1"
        )
    )
    monkeypatch.setattr(image_edit_mod, "edit_image", edit)
    return edit


def _mock_fresh(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    gen = AsyncMock(
        return_value=GeneratedImage(b"jpeg", "image/jpeg", "fal-ai/nano-banana-pro", "r2")
    )
    monkeypatch.setattr(image_mod, "generate_image", gen)
    return gen


async def test_enter_routes_through_edit_with_region_source(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The default path: the CLEAN region crop is the edit source, the style
    # exemplar rides as the second ref, and the router's enter model is used.
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    gen = _mock_fresh(monkeypatch)

    events = await _collect(_event_stream(_tap_body(), "t1"))

    edit.assert_awaited_once()
    gen.assert_not_awaited()  # NOT the no-op text-to-image ref path (and no draft)
    assert edit.await_args.args[0] == "data:r"  # region crop, not the annotated parent
    instruction = edit.await_args.args[1]
    assert "The Stone Castle" in instruction
    assert "engraving" in instruction  # the medium lock reaches the edit text
    assert "lighthouse" in instruction  # neighbours stay where the map put them
    assert edit.await_args.kwargs["style_ref_url"] == "data:s"
    assert edit.await_args.kwargs["model_override"] == model_router.select_enter_model(
        "eye_level"
    )
    assert any(e["type"] == "final" for e in events)


async def test_enter_skips_progressive_draft(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A text-only nano draft can't preview a conditioned edit — it would be a
    # second unconditioned reinvention flashing before the faithful render.
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "true")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    gen = _mock_fresh(monkeypatch)

    await _collect(_event_stream(_tap_body(image_tier="balanced", verify=False), "t1"))

    edit.assert_awaited_once()
    gen.assert_not_awaited()  # the draft would have used generate_image


async def test_enter_without_source_falls_back_to_fresh(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # place_scene framing but nothing to condition on (no click image, no
    # condition stack) → the defensive fresh fallback, never a broken edit call.
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "false")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    gen = _mock_fresh(monkeypatch)

    body = _tap_body(
        mode="query",
        image=None,
        click=None,
        condition_image_urls=None,
        condition_roles=None,
        prefetched_subject=None,
    )
    await _collect(_event_stream(body, "t1"))

    edit.assert_not_awaited()
    gen.assert_awaited_once()


async def test_enter_final_event_shows_edit_route(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The final event must make the route machine-checkable: the edit model,
    # the enter instruction as final_prompt, and the additive image_op key.
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)

    events = await _collect(_event_stream(_tap_body(verify=False), "t1"))

    final = next(e for e in events if e["type"] == "final")
    assert final["image_model"] == "fal-ai/nano-banana-pro/edit"
    assert final["image_op"] == "enter_scene"
    assert "The Stone Castle" in final["final_prompt"]


async def test_enter_explicit_image_model_wins(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A per-request model override beats the router slot (mirrors continuation).
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)

    await _collect(
        _event_stream(_tap_body(image_model="fal-ai/flux-pro/kontext"), "t1")
    )

    assert edit.await_args.kwargs["model_override"] == "fal-ai/flux-pro/kontext"


async def test_submap_zoom_continue_unchanged(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Regression lock: the place_submap path still strict-zooms via Kontext.
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    cont = AsyncMock(
        return_value=GeneratedImage(b"jpeg", "image/jpeg", "fal-ai/flux-pro/kontext", "r3")
    )
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    gen = _mock_fresh(monkeypatch)

    await _collect(_event_stream(_tap_body(render_mode="place_submap"), "t1"))

    cont.assert_awaited_once()
    assert cont.await_args.args[0] == "data:r"
    edit.assert_not_awaited()
    gen.assert_not_awaited()


async def test_explainer_tap_unchanged(monkeypatch: pytest.MonkeyPatch) -> None:
    # Regression lock: a plain explainer tap (no render_mode) keeps today's
    # fresh, reference-stack generation.
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "false")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    gen = _mock_fresh(monkeypatch)

    await _collect(_event_stream(_tap_body(render_mode=None), "t1"))

    edit.assert_not_awaited()
    gen.assert_awaited_once()
    assert gen.await_args.kwargs["reference_urls"] == ["data:r", "data:p", "data:s"]


async def test_world_off_submap_request_still_zoom_continues(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The wideRegionCut contract: a classic (world OFF) tap that the client
    # routed as place_submap rides the same Kontext cut as a world-mode submap
    # tap — the river page is a faithful crop-zoom, not a re-imagined city.
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    cont = AsyncMock(
        return_value=GeneratedImage(b"jpeg", "image/jpeg", "fal-ai/flux-pro/kontext", "r3")
    )
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    gen = _mock_fresh(monkeypatch)

    await _collect(
        _event_stream(_tap_body(render_mode="place_submap", world_mode=False), "t1")
    )

    cont.assert_awaited_once()
    edit.assert_not_awaited()
    gen.assert_not_awaited()


def test_same_place_judge_uses_step_in() -> None:
    """The loop's same-place axis is zoom-aware: score_step_in."""
    import generate
    from providers import judge

    assert generate._same_place_judge(judge) is judge.score_step_in


# ---------- classic tap-zoom (TAP_ZOOM_CONTINUE, default ON) ------------------
#
# "Zooming in just creates a new image, similar but totally different": classic
# taps rode the FRESH text-to-image path, whose fal nano endpoints IGNORE the
# region ref the client sends. These pin the fix — a tap the classifier reads
# as a concrete place/thing (enter_as scene|submap) rides the same Kontext
# zoom_continue as a world submap tap, so the arrival IS the tapped region.


def _mock_continue(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    cont = AsyncMock(
        return_value=GeneratedImage(
            b"jpeg", "image/jpeg", "fal-ai/flux-pro/kontext", "r4"
        )
    )
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    return cont


def _classic_body(**over: Any) -> GenerateBody:
    """A classic (world OFF) warm tap: no render_mode from the client, the
    prefetch cache carried the classification."""
    defaults: dict[str, Any] = {
        "render_mode": None,
        "world_mode": False,
        "prefetched_enter_as": "submap",
    }
    defaults.update(over)
    return _tap_body(**defaults)


async def test_classic_tap_prefetched_enter_as_submap_zoom_continues(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    gen = _mock_fresh(monkeypatch)

    await _collect(_event_stream(_classic_body(), "t1"))

    cont.assert_awaited_once()
    assert cont.await_args.args[0] == "data:r"  # the region crop is the source
    edit.assert_not_awaited()
    gen.assert_not_awaited()


async def test_classic_tap_prefetched_enter_as_scene_zoom_continues(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # `scene` maps to place_closeup — the VIEW register ("from the SAME
    # viewpoint the reference shows"), not the cartographic map wording, so a
    # tapped castle in a watercolor scene doesn't get map instructions.
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    gen = _mock_fresh(monkeypatch)

    await _collect(_event_stream(_classic_body(prefetched_enter_as="scene"), "t1"))

    cont.assert_awaited_once()
    gen.assert_not_awaited()
    instruction = cont.await_args.args[1]
    assert "from the SAME viewpoint the reference shows" in instruction


async def test_classic_tap_prefetched_enter_as_explainer_stays_fresh(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Concepts / diagram parts keep the fresh labelled explainer — the
    # product's "tap = topical depth" survives where it's the point.
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "false")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    gen = _mock_fresh(monkeypatch)

    await _collect(
        _event_stream(_classic_body(prefetched_enter_as="explainer"), "t1")
    )

    gen.assert_awaited_once()
    cont.assert_not_awaited()
    edit.assert_not_awaited()


async def test_classic_cold_tap_classified_scene_zoom_continues(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # No prefetch — the in-band resolve classifies, and the classic router
    # maps it the same way.
    from providers.llm import ClickResolution

    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    gen = _mock_fresh(monkeypatch)
    monkeypatch.setattr(
        llm_mod,
        "click_to_subject",
        AsyncMock(
            return_value=ClickResolution(
                subject="The Skull Rock", style="watercolor", enter_as="scene"
            )
        ),
    )

    await _collect(
        _event_stream(
            _classic_body(prefetched_subject=None, prefetched_enter_as=None), "t1"
        )
    )

    cont.assert_awaited_once()
    gen.assert_not_awaited()


async def test_submap_without_region_role_does_not_zoom_the_whole_parent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Live 2026-09-23: the region crop failed (R2 sends no CORS header), so
    # the request carried roles ["parent", "style"]. The fallback took refs[0],
    # the WHOLE parent, as the region: the zoom re-drew the whole map and the
    # step-in judge rejected both paid attempts. With roles, no "region" role
    # means there is no region.
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "false")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    cont = AsyncMock(
        return_value=GeneratedImage(b"jpeg", "image/jpeg", "fal-ai/flux-pro/kontext", "r3")
    )
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    gen = _mock_fresh(monkeypatch)

    await _collect(_event_stream(_tap_body(
        render_mode="place_submap",
        condition_image_urls=["data:p", "data:s"],
        condition_roles=["parent", "style"],
    ), "t1"))

    cont.assert_not_awaited()
    edit.assert_not_awaited()
    gen.assert_awaited_once()


async def test_submap_legacy_refs_without_roles_still_zoom_the_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A client that sends no roles orders the region first: keep using it.
    _mock_plan(monkeypatch)
    cont = AsyncMock(
        return_value=GeneratedImage(b"jpeg", "image/jpeg", "fal-ai/flux-pro/kontext", "r3")
    )
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    _mock_fresh(monkeypatch)

    await _collect(_event_stream(_tap_body(
        render_mode="place_submap",
        condition_image_urls=["data:r", "data:p"],
        condition_roles=None,
    ), "t1"))

    cont.assert_awaited_once()
    assert cont.await_args.args[0] == "data:r"


async def test_classic_zoom_without_region_stays_fresh(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # No condition refs → nothing to zoom into; the router must not set a
    # zoom mode it can't honour (select_operation would fall back anyway,
    # but place_* would still flip the planner register).
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "false")
    _mock_plan(monkeypatch)
    cont = _mock_continue(monkeypatch)
    gen = _mock_fresh(monkeypatch)

    await _collect(
        _event_stream(
            _classic_body(condition_image_urls=None, condition_roles=None), "t1"
        )
    )

    gen.assert_awaited_once()
    cont.assert_not_awaited()


# ---------- the zoom judge (TAP_ZOOM_JUDGE, default ON) ----------------------
#
# Every zoom-continued tap is checked by the step-in judge (the arrival must
# be the SAME region, closer) with ONE keep-best retry. Judge failures and
# stub refs (undecodable data URLs) never block the tap.


def _region_data_url(payload: bytes = b"region-crop") -> str:
    return "data:image/jpeg;base64," + _b64.b64encode(payload).decode()


def _mock_step_in(monkeypatch: pytest.MonkeyPatch, scores: list[float]) -> AsyncMock:
    from providers import judge as judge_mod
    from providers.judge import JudgeResult

    step = AsyncMock(
        side_effect=[JudgeResult(s, f"verdict {s}", "raw") for s in scores]
    )
    monkeypatch.setattr(judge_mod, "score_step_in", step)
    # The legibility axis (TAP_ZOOM_DETAIL, default ON) rides alongside on
    # map-register zooms — pin it PASSING so these tests keep exercising the
    # step-in axis alone; the detail-gate tests below own the legibility axis.
    _mock_legibility(monkeypatch, [9.0] * max(2, len(scores)))
    return step


def _mock_legibility(
    monkeypatch: pytest.MonkeyPatch, scores: list[tuple[float, str] | float]
) -> AsyncMock:
    from providers import judge as judge_mod
    from providers.judge import JudgeResult

    results = [
        JudgeResult(s, "ok", "raw")
        if isinstance(s, (int, float))
        else JudgeResult(s[0], s[1], "raw")
        for s in scores
    ]
    leg = AsyncMock(side_effect=results)
    monkeypatch.setattr(judge_mod, "score_map_legibility", leg)
    return leg


async def test_zoom_judge_pass_is_single_attempt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)
    step = _mock_step_in(monkeypatch, [7.5])

    await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    cont.assert_awaited_once()
    step.assert_awaited_once()
    assert step.await_args.args[0] == b"region-crop"  # judged vs the REGION


async def test_map_zoom_at_the_same_framing_passes_first_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A map zoom's target is the tapped crop's own framing, which step-in
    # scores 5 ("the same place at the same framing"). At the shared 6.0
    # floor no map zoom passed, and every map tap rendered twice.
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [5.0, 5.0])

    await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    cont.assert_awaited_once()


async def test_map_zoom_takes_the_median_of_three_step_in_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A correct map zoom sits on the judge's 4/5 boundary. One low draw must
    # not fail it: 4, 5, 5 -> median 5 -> accepted on the first render.
    monkeypatch.delenv("TAP_ZOOM_MAP_SAMPLES")
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)
    step = _mock_step_in(monkeypatch, [4.0, 5.0, 5.0])

    events = await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    cont.assert_awaited_once()
    assert step.await_count == 3
    final = next(e for e in events if e["type"] == "final")
    assert final["view_verdict"]["same_place"] == 5.0


async def test_close_up_zoom_still_asks_step_in_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("TAP_ZOOM_MAP_SAMPLES")
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)
    step = _mock_step_in(monkeypatch, [9.0])

    await _collect(
        _event_stream(
            _classic_body(
                prefetched_enter_as="scene",  # -> place_closeup, the view register
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    step.assert_awaited_once()


async def test_view_zoom_at_the_same_framing_still_retries(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A close-up has to come closer: the same framing is not a close-up.
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [5.0, 5.0])

    await _collect(
        _event_stream(
            _classic_body(
                prefetched_enter_as="scene",  # -> place_closeup, the view register
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    assert cont.await_count == 2


async def test_zoom_judge_fail_retries_with_rationale_and_keeps_best(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    first = GeneratedImage(b"jpeg-first", "image/jpeg", "fal-ai/flux-pro/kontext", "r1")
    second = GeneratedImage(b"jpeg-second", "image/jpeg", "fal-ai/flux-pro/kontext", "r2")
    cont = AsyncMock(side_effect=[first, second])
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [4.0, 8.0])  # fail → retry wins

    events = await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    assert cont.await_count == 2
    retry_instruction = cont.await_args_list[1].args[1]
    assert "rejected by a reviewer" in retry_instruction
    assert "verdict 4.0" in retry_instruction  # the critic's rationale rides in
    final = next(e for e in events if e["type"] == "final")
    assert _b64.b64encode(b"jpeg-second").decode() in final["image_data_url"]


async def test_zoom_judge_keep_best_prefers_first_when_retry_worse(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    first = GeneratedImage(b"jpeg-first", "image/jpeg", "fal-ai/flux-pro/kontext", "r1")
    second = GeneratedImage(b"jpeg-second", "image/jpeg", "fal-ai/flux-pro/kontext", "r2")
    cont = AsyncMock(side_effect=[first, second])
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [4.0, 3.0])  # retry is WORSE → keep first

    events = await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    assert cont.await_count == 2
    final = next(e for e in events if e["type"] == "final")
    assert _b64.b64encode(b"jpeg-first").decode() in final["image_data_url"]


async def test_zoom_judge_verify_false_skips_judge(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)
    step = _mock_step_in(monkeypatch, [9.0])

    await _collect(
        _event_stream(
            _classic_body(
                verify=False,
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    cont.assert_awaited_once()
    step.assert_not_awaited()


async def test_zoom_judge_error_never_blocks_the_tap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from providers import judge as judge_mod

    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)
    monkeypatch.setattr(
        judge_mod, "score_step_in", AsyncMock(side_effect=RuntimeError("judge down"))
    )
    _mock_legibility(monkeypatch, [9.0, 9.0])  # only step_in is down

    events = await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    cont.assert_awaited_once()
    assert any(e["type"] == "final" for e in events)


# ---------- interior enters (INTERIOR_ENTERS, default ON) ---------------------
#
# A tap the classifier reads as place_form="interior" (a room OR a discrete
# roofed building) renders the INDOOR view: the enter instruction flips to the
# interior register, the loop's same-place judge is swapped for score_interior,
# and the final event stamps the arrival at the room rung. `false` is a strict
# kill-switch back to today's exterior enters.


def _interior_resolution(monkeypatch: pytest.MonkeyPatch, place_form: str) -> None:
    from providers.llm import ClickResolution

    monkeypatch.setattr(
        llm_mod,
        "click_to_subject",
        AsyncMock(
            return_value=ClickResolution(
                subject="The Tower of Art",
                style="hand-drawn engraving",
                enter_as="scene",
                place_form=place_form,
            )
        ),
    )


def _interior_body(**over: Any) -> GenerateBody:
    """A cold place_scene tap (no prefetch → the in-band resolve carries
    place_form) with a decodable region crop."""
    defaults: dict[str, Any] = {
        "prefetched_subject": None,
        "prefetched_subject_context": None,
        "prefetched_surroundings": None,
        "condition_image_urls": [_region_data_url(), "data:p", "data:s"],
        "condition_roles": ["region", "parent", "style"],
    }
    defaults.update(over)
    return _tap_body(**defaults)


def _spy_enter_instruction(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    captured: dict[str, Any] = {}
    real = image_edit_mod.build_enter_instruction

    def spy(*args: Any, **kwargs: Any) -> str:
        captured.update(kwargs)
        return real(*args, **kwargs)

    monkeypatch.setattr(image_edit_mod, "build_enter_instruction", spy)
    return captured


async def test_interior_place_form_flips_instruction_to_indoor(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Default (flag unset = ON): place_form interior + place_scene → the
    # builder is called with interior=True and the matched world entity's
    # appearance.
    monkeypatch.setenv("VIEW_LOOP", "false")  # routing only, no judges
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    _interior_resolution(monkeypatch, "interior")
    captured = _spy_enter_instruction(monkeypatch)

    await _collect(
        _event_stream(
            _interior_body(
                world_context=[
                    {
                        "id": "e1",
                        "kind": "place",
                        "name": "The Tower of Art",
                        "appearance": "black basalt, no windows",
                    }
                ]
            ),
            "t1",
        )
    )

    assert captured["interior"] is True
    assert captured["exterior_appearance"] == "black basalt, no windows"
    instruction = edit.await_args.args[1]
    assert "INDOOR" in instruction
    assert "NOT the building's exterior" in instruction
    assert "black basalt, no windows" in instruction


async def test_complex_place_form_keeps_exterior_enter(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("VIEW_LOOP", "false")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    _interior_resolution(monkeypatch, "complex")
    captured = _spy_enter_instruction(monkeypatch)

    events = await _collect(_event_stream(_interior_body(), "t1"))

    assert captured["interior"] is False
    assert "INDOOR" not in edit.await_args.args[1]
    final = next(e for e in events if e["type"] == "final")
    assert "scene_view" not in final


async def test_warm_prefetched_place_form_enters_interior(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The warm path: prefetched_subject short-circuits the VLM resolve, so
    # place_form must ride the body — or the SAME tap renders the interior
    # cold and the exterior warm (cache temperature flipping enter behavior).
    monkeypatch.setenv("VIEW_LOOP", "false")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    resolve = AsyncMock()
    monkeypatch.setattr(llm_mod, "click_to_subject", resolve)
    captured = _spy_enter_instruction(monkeypatch)

    await _collect(
        _event_stream(
            _interior_body(
                prefetched_subject="The Tower of Art",
                prefetched_place_form="interior",
            ),
            "t1",
        )
    )

    resolve.assert_not_awaited()  # still warm — no second VLM round-trip
    assert captured["interior"] is True
    assert "INDOOR" in edit.await_args.args[1]


async def test_warm_invalid_prefetched_place_form_is_ignored(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Outside the {interior, complex, landscape, generic} whitelist the hint
    # is silently dropped — "unknown" (exterior enter), never a guess.
    monkeypatch.setenv("VIEW_LOOP", "false")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    monkeypatch.setattr(llm_mod, "click_to_subject", AsyncMock())
    captured = _spy_enter_instruction(monkeypatch)

    await _collect(
        _event_stream(
            _interior_body(
                prefetched_subject="The Tower of Art",
                prefetched_place_form="mansion",
            ),
            "t1",
        )
    )

    assert captured["interior"] is False
    assert "INDOOR" not in edit.await_args.args[1]


def _mock_loop_judges(
    monkeypatch: pytest.MonkeyPatch, interior_scores: list[tuple[float, str]]
) -> tuple[AsyncMock, AsyncMock]:
    """Good scores on every axis except interior (per interior_scores).
    Returns (interior, step_in) mocks — step_in must stay un-awaited on
    interior enters (the swap)."""
    from providers import judge as judge_mod
    from providers.judge import JudgeResult

    ok = JudgeResult(score=9.0, rationale="", raw="")
    interior = AsyncMock(
        side_effect=[JudgeResult(s, r, "") for s, r in interior_scores]
    )
    step_in = AsyncMock(return_value=ok)
    monkeypatch.setattr(judge_mod, "score_view_conformance", AsyncMock(return_value=ok))
    monkeypatch.setattr(judge_mod, "score_feature_articulation", AsyncMock(return_value=ok))
    monkeypatch.setattr(judge_mod, "score_style_pair", AsyncMock(return_value=ok))
    monkeypatch.setattr(judge_mod, "score_interior", interior)
    monkeypatch.setattr(judge_mod, "score_step_in", step_in)
    monkeypatch.setattr(judge_mod, "score_continuation", step_in)
    return interior, step_in


async def test_interior_enter_swaps_judge_and_stamps_scene_view(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The view loop judges interior enters with score_interior INSTEAD of the
    # step-in judge, against the region crop; the final stamps the arrival.
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    _interior_resolution(monkeypatch, "interior")
    interior, step_in = _mock_loop_judges(monkeypatch, [(9.0, "clean interior")])

    events = await _collect(_event_stream(_interior_body(), "t1"))

    edit.assert_awaited_once()
    interior.assert_awaited_once()
    step_in.assert_not_awaited()
    assert interior.await_args.args[0] == b"region-crop"  # judged vs the crop
    final = next(e for e in events if e["type"] == "final")
    assert final["scene_view"]["scale_tier"] == "room"
    assert final["scene_view"]["place_form"] == "interior"


async def test_interior_judge_fail_retries_with_rationale(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # An exterior arrival fails the interior floor → one retry whose
    # instruction carries the judge's own diagnosis + the indoor directive.
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    _interior_resolution(monkeypatch, "interior")
    _, step_in = _mock_loop_judges(
        monkeypatch, [(2.0, "still shows the facade"), (9.0, "indoors now")]
    )

    events = await _collect(_event_stream(_interior_body(), "t1"))

    assert edit.await_count == 2
    retry_instruction = edit.await_args_list[1].args[1]
    assert "failed the interior check" in retry_instruction
    assert "still shows the facade" in retry_instruction
    step_in.assert_not_awaited()
    assert any(e["type"] == "final" for e in events)


async def test_interior_accept_env_floor_is_honored(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # INTERIOR_ACCEPT lowers the floor: a 5.0 interior passes at 4.0.
    monkeypatch.setenv("INTERIOR_ACCEPT", "4.0")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    _interior_resolution(monkeypatch, "interior")
    interior, _ = _mock_loop_judges(monkeypatch, [(5.0, "weak kinship but indoors")])

    await _collect(_event_stream(_interior_body(), "t1"))

    edit.assert_awaited_once()  # accepted on the first attempt — no retry
    interior.assert_awaited_once()


# ---------- real map zoom (SUBMAP_REDRAW, default ON) --------------------------
#
# Kontext is reference-frozen: a world-mode submap "zoom" crop-UPSCALED the
# region without re-synthesizing detail — dense city maps arrived as blurry
# illegible mush. Default ON, the zoom rides the pixel-honoring EDIT seam with
# a LOOSE-refs model (fal's fresh path DROPS reference images at dispatch, so
# a "fresh conditioned redraw" would be text-anchored only); `false` is a
# strict kill-switch back to the plain Kontext continue, and classic
# (non-world) submaps keep Kontext regardless.


def _world_submap_body(**over: Any) -> GenerateBody:
    defaults: dict[str, Any] = {
        "render_mode": "place_submap",
        "world_mode": True,
    }
    defaults.update(over)
    return _tap_body(**defaults)


async def test_world_submap_redraw_rides_edit_seam_with_loose_refs_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Default (flag unset = ON): the world submap zoom is a continue_image of
    # the region crop with the LOOSE-refs nano EDIT slug (NOT Kontext, NOT the
    # ref-dropping fresh path), carrying the redraw wording; the wire says
    # map_redraw.
    monkeypatch.setenv("WORLD_MODE", "true")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    gen = _mock_fresh(monkeypatch)

    events = await _collect(_event_stream(_world_submap_body(), "t1"))

    cont.assert_awaited_once()
    gen.assert_not_awaited()
    edit.assert_not_awaited()
    assert cont.await_args.args[0] == "data:r"  # the region crop is the source
    assert "EXACTLY the same framing" in cont.await_args.args[1]
    assert (
        cont.await_args.kwargs["model_override"] == "fal-ai/nano-banana-pro/edit"
    )
    final = next(e for e in events if e["type"] == "final")
    assert final["image_op"] == "map_redraw"


async def test_submap_redraw_model_env_override(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("WORLD_MODE", "true")
    monkeypatch.setenv("SUBMAP_REDRAW_MODEL", "fal-ai/nano-banana-2/edit")
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)

    await _collect(_event_stream(_world_submap_body(), "t1"))

    assert cont.await_args.kwargs["model_override"] == "fal-ai/nano-banana-2/edit"


async def test_classic_submap_redraws_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Classic (world env off) submap zooms mush exactly like world ones —
    # redraw arms in classic mode as well.
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    gen = _mock_fresh(monkeypatch)

    events = await _collect(_event_stream(_world_submap_body(), "t1"))

    cont.assert_awaited_once()
    gen.assert_not_awaited()
    assert (
        cont.await_args.kwargs["model_override"] == "fal-ai/nano-banana-pro/edit"
    )
    final = next(e for e in events if e["type"] == "final")
    assert final["image_op"] == "map_redraw"


async def test_redraw_prompt_carries_clauses_and_style(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The redraw instruction = closer-richer wording + medium/style lock +
    # lettering guard, and it is also the reported final_prompt.
    monkeypatch.setenv("WORLD_MODE", "true")
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)

    events = await _collect(_event_stream(_world_submap_body(), "t1"))

    prompt = cont.await_args.args[1]
    assert 'sharper, more detailed map of "The Stone Castle"' in prompt
    assert "EXACTLY the same framing" in prompt
    assert "The Inner Bailey" not in prompt  # facts pulled the render off the crop
    assert "hand-drawn engraving, sepia ink" in prompt  # the medium lock
    assert "garbled" in prompt  # the lettering guard
    final = next(e for e in events if e["type"] == "final")
    assert "EXACTLY the same framing" in final["final_prompt"]


# ---------- the zoom legibility gate (TAP_ZOOM_DETAIL, default ON) -------------
#
# score_step_in alone cannot catch upscale mush — a blurry magnification IS the
# same region seen closer. Map-register zooms (submap, either op) must ALSO
# pass score_map_legibility; a fail folds its rationale into the ONE existing
# keep-best retry. view-register zooms (place_closeup) are exempt.


async def test_zoom_detail_both_pass_accepts_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [8.0])
    leg = _mock_legibility(monkeypatch, [7.0])

    await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    cont.assert_awaited_once()
    leg.assert_awaited_once()
    assert leg.await_args.args[0] == b"jpeg"  # judged on the ARRIVAL bytes


async def test_zoom_detail_fail_retries_with_legibility_rationale(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Step-in passes, legibility fails → the retry fires carrying the
    # legibility rationale ONLY (the passing axis does not pollute it), and
    # keep-best prefers the crisper second attempt.
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    first = GeneratedImage(b"jpeg-first", "image/jpeg", "fal-ai/flux-pro/kontext", "r1")
    second = GeneratedImage(b"jpeg-second", "image/jpeg", "fal-ai/flux-pro/kontext", "r2")
    cont = AsyncMock(side_effect=[first, second])
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [9.0, 9.0])
    _mock_legibility(monkeypatch, [(2.0, "smeared upscale mush"), (8.0, "crisp")])

    events = await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    assert cont.await_count == 2
    retry_instruction = cont.await_args_list[1].args[1]
    assert "rejected by a reviewer" in retry_instruction
    assert "smeared upscale mush" in retry_instruction
    assert "verdict 9.0" not in retry_instruction  # the passing axis stays out
    final = next(e for e in events if e["type"] == "final")
    assert _b64.b64encode(b"jpeg-second").decode() in final["image_data_url"]


async def test_zoom_detail_both_axes_fail_folds_both_rationales(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    first = GeneratedImage(b"jpeg-first", "image/jpeg", "fal-ai/flux-pro/kontext", "r1")
    second = GeneratedImage(b"jpeg-second", "image/jpeg", "fal-ai/flux-pro/kontext", "r2")
    cont = AsyncMock(side_effect=[first, second])
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [4.0, 8.0])
    _mock_legibility(monkeypatch, [(2.0, "smeared mush"), (8.0, "crisp")])

    await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    retry_instruction = cont.await_args_list[1].args[1]
    assert "verdict 4.0" in retry_instruction  # step-in's rationale
    assert "smeared mush" in retry_instruction  # + legibility's


async def test_zoom_detail_keep_best_spans_both_axes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Retry passes neither; totals decide (first 9+2=11 vs second 8+1=9) →
    # keep the first attempt.
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    first = GeneratedImage(b"jpeg-first", "image/jpeg", "fal-ai/flux-pro/kontext", "r1")
    second = GeneratedImage(b"jpeg-second", "image/jpeg", "fal-ai/flux-pro/kontext", "r2")
    cont = AsyncMock(side_effect=[first, second])
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [9.0, 8.0])
    _mock_legibility(monkeypatch, [(2.0, "mush"), (1.0, "worse mush")])

    events = await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    assert cont.await_count == 2
    final = next(e for e in events if e["type"] == "final")
    assert _b64.b64encode(b"jpeg-first").decode() in final["image_data_url"]


async def test_zoom_detail_skips_view_register_closeups(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # place_closeup zooms ride the "view" register — no map-craft judging.
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [9.0])
    leg = _mock_legibility(monkeypatch, [9.0])

    await _collect(
        _event_stream(
            _classic_body(
                prefetched_enter_as="scene",  # → place_closeup
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    cont.assert_awaited_once()
    leg.assert_not_awaited()


async def test_zoom_detail_accept_env_floor_is_honored(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # TAP_ZOOM_DETAIL_ACCEPT lowers the floor: a 5.0 passes at 4.0.
    monkeypatch.setenv("TAP_ZOOM_DETAIL_ACCEPT", "4.0")
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [9.0])
    _mock_legibility(monkeypatch, [5.0])

    await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    cont.assert_awaited_once()  # accepted — no retry


async def test_zoom_detail_gates_the_redraw_op_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The legibility gate covers BOTH flavours: a mushy redraw retries on the
    # SAME loose-refs edit seam (never plain Kontext, never the ref-dropping
    # fresh path), rationale folded in.
    monkeypatch.setenv("WORLD_MODE", "true")
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    gen = _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [9.0, 9.0])
    _mock_legibility(monkeypatch, [(2.0, "smeared mush"), (8.0, "crisp")])

    events = await _collect(
        _event_stream(
            _world_submap_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    assert cont.await_count == 2
    gen.assert_not_awaited()
    retry_prompt = cont.await_args_list[1].args[1]
    assert "smeared mush" in retry_prompt
    assert "EXACTLY the same framing" in retry_prompt  # still the redraw instruction
    assert [c.kwargs["model_override"] for c in cont.await_args_list] == [
        "fal-ai/nano-banana-pro/edit",
        "fal-ai/nano-banana-pro/edit",
    ]
    final = next(e for e in events if e["type"] == "final")
    assert final["image_op"] == "map_redraw"


# ── The receipt (view_verdict): the critics' scores ride `final` ─────────────


async def test_zoom_receipt_rides_final_when_accepted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = AsyncMock(
        return_value=GeneratedImage(b"jpeg-zoom", "image/jpeg", "m", "r1")
    )
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [8.5])  # accepted first try; legibility pinned 9.0

    events = await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )
    final = next(e for e in events if e["type"] == "final")
    assert final["view_verdict"] == {
        "same_place": 8.5,
        "conformance": None,
        "medium": None,
        "detail": 9.0,
        "interior": None,
        "attempts": 1,
        "accepted": True,
    }


async def test_zoom_receipt_keep_best_reports_not_accepted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    first = GeneratedImage(b"jpeg-first", "image/jpeg", "m", "r1")
    second = GeneratedImage(b"jpeg-second", "image/jpeg", "m", "r2")
    monkeypatch.setattr(
        image_edit_mod, "continue_image", AsyncMock(side_effect=[first, second])
    )
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [4.0, 4.5])  # both below the map floor (5.0)

    events = await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )
    final = next(e for e in events if e["type"] == "final")
    v = final["view_verdict"]
    assert v["accepted"] is False and v["attempts"] == 2
    assert v["same_place"] == 4.5  # the kept (better) attempt's score


async def test_unjudged_enter_carries_no_receipt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Unjudged paths keep the wire byte-identical — no verdict key."""
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    events = await _collect(_event_stream(_tap_body(), "t1"))
    final = next(e for e in events if e["type"] == "final")
    assert "view_verdict" not in final


def test_verdict_from_attempt_all_axes_none_is_no_receipt() -> None:
    from providers.generate_modes.tap import _verdict_from_attempt
    from providers.image import GeneratedImage as _GI
    from providers.render_loop import Attempt

    degraded = Attempt(
        index=0, image=_GI(b"x", "image/jpeg", "m", "p"), instruction_suffix="",
        conformance=None, same_place=None, detail=None, medium=None,
        accepted=False, latency_s=0.1,
    )
    assert _verdict_from_attempt(degraded, 1, False) is None


def test_verdict_from_attempt_rounds_and_keeps_nulls() -> None:
    from providers.generate_modes.tap import _verdict_from_attempt
    from providers.image import GeneratedImage as _GI
    from providers.judge import JudgeResult
    from providers.render_loop import Attempt

    a = Attempt(
        index=1, image=_GI(b"x", "image/jpeg", "m", "p"), instruction_suffix="",
        conformance=JudgeResult(7.25, "ok", "raw"),
        same_place=JudgeResult(9.0, "same", "raw"),
        detail=None, medium=JudgeResult(6.0, "held", "raw"),
        accepted=True, latency_s=0.1,
    )
    assert _verdict_from_attempt(a, 2, True) == {
        "same_place": 9.0, "conformance": 7.2, "medium": 6.0,
        "detail": None, "interior": None, "attempts": 2, "accepted": True,
    }


async def test_zoom_receipt_deadline_bail_reports_single_judged_attempt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A failed first verdict with no ingress window left keeps the first
    render WITHOUT starting a retry — the receipt says so (1 attempt, not
    accepted) instead of pretending a second attempt ran."""
    import generate as generate_mod

    # 160s window - 120s tail margin ≈ 40s remaining < the 45s retry floor.
    monkeypatch.setattr(generate_mod, "INGRESS_TIMEOUT_S", 160)
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = AsyncMock(
        return_value=GeneratedImage(b"jpeg-only", "image/jpeg", "m", "r1")
    )
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [4.0])  # below the 6.0 floor

    events = await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )
    cont.assert_awaited_once()  # no retry inside a spent window
    final = next(e for e in events if e["type"] == "final")
    assert final["view_verdict"] == {
        "same_place": 4.0,
        "conformance": None,
        "medium": None,
        "detail": 9.0,  # the pinned-passing legibility axis
        "interior": None,
        "attempts": 1,
        "accepted": False,
    }


async def test_zoom_receipt_retry_crash_reports_first_attempt_scores(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The retry render blowing up keeps the judged first attempt — and the
    receipt carries ITS scores with attempts=2 (two renders were paid for)."""
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    first = GeneratedImage(b"jpeg-first", "image/jpeg", "m", "r1")
    cont = AsyncMock(side_effect=[first, RuntimeError("fal hiccup")])
    monkeypatch.setattr(image_edit_mod, "continue_image", cont)
    _mock_fresh(monkeypatch)
    _mock_step_in(monkeypatch, [4.0])

    events = await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )
    final = next(e for e in events if e["type"] == "final")
    assert _b64.b64encode(b"jpeg-first").decode() in final["image_data_url"]
    v = final["view_verdict"]
    assert v["attempts"] == 2 and v["accepted"] is False
    assert v["same_place"] == 4.0


def test_sanitize_hint_caps_and_strips_the_injection_surface() -> None:
    """The prefetch-hint boundary as a table: control chars die (except the
    newline/tab prompts legitimately carry), length caps hold post-strip,
    absent input degrades to the empty string that means 'resolve in-band'."""
    from providers.generate_modes.tap import _sanitize_hint

    assert _sanitize_hint(None, 10) == ""
    assert _sanitize_hint("", 10) == ""
    assert _sanitize_hint("  a castle  ", 100) == "a castle"
    # Control characters are stripped; \n and \t survive.
    assert _sanitize_hint("a\x00b\x1bc\rd", 100) == "abcd"
    assert _sanitize_hint("line one\nline two\ttabbed", 100) == (
        "line one\nline two\ttabbed"
    )
    # The cap bounds a token bomb AFTER stripping/trim.
    assert _sanitize_hint("x" * 5000, 160) == "x" * 160
    assert len(_sanitize_hint(" " * 50 + "y" * 500, 240)) == 240


def _eye_level_body(**over: Any) -> GenerateBody:
    """An eye-level house enter from an observer facing +x (gaze 0 = east),
    with the camera-view block layout in the condition stack."""
    base: dict[str, Any] = {
        "prefetched_subject": "The Weaver's House",
        "prefetched_subject_context": "a small timber house",
        "condition_image_urls": ["data:r", "data:p", "data:s", "data:l"],
        "condition_roles": ["region", "parent", "style", "layout"],
        "layout_legend": [{"color": "red", "label": "The Weaver's House"}],
        "scene_view": {
            "node_id": "root",
            "level": "map",
            "observer": {
                "pos": {"x": 50, "y": 30},
                "eye_height": 1.7,
                "gaze": 0.0,
                "fov": 60,
            },
        },
    }
    base.update(over)
    return _tap_body(**base)


async def test_enter_attaches_the_block_layout_with_its_legend(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Eye level + observer: the layout matches the camera, so it rides last
    # and the instruction faces the observer's gaze.
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    await _collect(_event_stream(_eye_level_body(), "t1"))
    assert edit.await_args.args[0] == "data:r"
    assert edit.await_args.kwargs["style_ref_url"] == "data:s"
    assert edit.await_args.kwargs["layout_ref_url"] == "data:l"
    instruction = edit.await_args.args[1]
    assert "LAST reference image is a flat-coloured block layout" in instruction
    assert "red = The Weaver's House" in instruction
    assert "facing east" in instruction


async def test_oblique_enter_drops_the_eye_level_layout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The castle enters as an oblique aerial; an eye-level block layout would
    # contradict the text, so it is not sent and not described.
    monkeypatch.setenv("VIEW_LOOP", "false")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    body = _tap_body(
        condition_image_urls=["data:r", "data:p", "data:s", "data:l"],
        condition_roles=["region", "parent", "style", "layout"],
        layout_legend=[{"color": "red", "label": "The Stone Castle"}],
        scene_view={
            "node_id": "n1",
            "level": "building",
            "observer": None,
            "map_crop": None,
            "view": {
                "projection": "oblique",
                "pitch_deg": -45.0,
                "camera_height": "aerial",
                "source": "user",
            },
        },
    )
    await _collect(_event_stream(body, "t1"))
    assert "oblique aerial" in edit.await_args.args[1]
    assert edit.await_args.kwargs["layout_ref_url"] is None
    assert "block layout" not in edit.await_args.args[1]


async def test_interior_enter_drops_the_layout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Indoors the street-level block layout shows nothing the camera sees.
    monkeypatch.setenv("VIEW_LOOP", "false")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    _interior_resolution(monkeypatch, "interior")
    body = _interior_body(
        condition_image_urls=[_region_data_url(), "data:p", "data:s", "data:l"],
        condition_roles=["region", "parent", "style", "layout"],
    )
    await _collect(_event_stream(body, "t1"))
    assert "INDOOR" in edit.await_args.args[1]
    assert edit.await_args.kwargs["layout_ref_url"] is None
    assert "block layout" not in edit.await_args.args[1]


async def test_re_enter_angle_beats_observer_gaze(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The second enter rotates to 90 (east); the observer faces south. The
    # re-enter's deliberate angle wins.
    monkeypatch.setenv("VIEW_LOOP", "false")
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    body = _eye_level_body()
    assert body.scene_view is not None and body.scene_view.observer is not None
    body.scene_view.observer.gaze = 1.5707963
    body.scene_view.enter_index = 1
    await _collect(_event_stream(body, "t1"))
    assert "facing east" in edit.await_args.args[1]
    assert "facing south" not in edit.await_args.args[1]


async def test_enter_without_layout_role_sends_no_layout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    await _collect(_event_stream(_tap_body(), "t1"))
    assert edit.await_args.kwargs["layout_ref_url"] is None
    assert "block layout" not in edit.await_args.args[1]


async def test_known_place_uses_stored_description_and_drops_invented_facts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A known world_context place must keep its stored appearance and must NOT
    # inject freshly invented planner facts under "exactly these landmarks".
    monkeypatch.setattr(
        llm_mod,
        "plan_page",
        AsyncMock(
            return_value=PagePlan(
                "The Glass Conservatory",
                "a scene",
                [
                    "Floating shards orbit the highest point of the glass ceiling",
                    "Twin side glass wings with gothic turrets",
                ],
                [],
            )
        ),
    )
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    body = _tap_body(
        prefetched_subject="The Glass Conservatory",
        prefetched_subject_context="generic click guess",
        world_context=[
            {
                "id": "e1",
                "kind": "place",
                "name": "The Glass Conservatory",
                "appearance": "A single ribbed glass dome ringed by floating blue crystals",
            }
        ],
    )
    await _collect(_event_stream(body, "t1"))
    instruction = edit.await_args.args[1]
    assert "A single ribbed glass dome ringed by floating blue crystals" in instruction
    assert "generic click guess" not in instruction
    assert "highest point of the glass ceiling" not in instruction
    assert "Twin side glass wings" not in instruction
    assert "Do not invent new wings, towers, roof forms" in instruction


async def test_painter_and_judge_get_the_place_without_the_drawing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Live 2026-12-26: a street view was asked to be "rendered in hand-inked
    # architectural plan view", and the judge marked the missing plan as a
    # changed feature.
    import providers.judge as judge_mod

    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    _mock_loop_judges(monkeypatch, [])
    same = AsyncMock(return_value=judge_mod.JudgeResult(score=9.0, rationale="", raw=""))
    monkeypatch.setattr(judge_mod, "score_step_in_structured", same)
    body = _tap_body(
        prefetched_subject="Great Keep",
        prefetched_surroundings="to the north, River Leven (A wide brown river on aged parchment)",
        condition_image_urls=[
            "data:image/jpeg;base64," + _b64.b64encode(b"crop").decode(), "data:p", "data:s",
        ],
        world_context=[
            {
                "id": "e1",
                "kind": "place",
                "name": "Great Keep",
                "appearance": "A square stone fortress with thick walls, rendered in hand-inked plan view.",
            }
        ],
    )
    await _collect(_event_stream(body, "t1"))
    instruction = edit.await_args.args[1]
    assert "A square stone fortress with thick walls" in instruction
    assert "A wide brown river" in instruction
    assert "plan view" not in instruction
    assert "aged parchment" not in instruction
    assert same.await_args.kwargs["expected_features"] == ["A square stone fortress", "thick walls"]


async def test_ground_source_kind_flows_to_enter_instruction_and_judge(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import providers.judge as judge_mod

    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    seen_prompts: list[str] = []

    async def _fake_ask(system: str, user_text: str, images: list[Any]) -> Any:
        seen_prompts.append(system + "\n" + user_text)
        return judge_mod.JudgeResult(score=9.0, rationale="ok", raw="")

    monkeypatch.setattr(judge_mod, "_ask_judge", _fake_ask)
    res = await judge_mod.score_step_in(b"a", b"b", source_kind="ground")
    assert res.score == 9.0
    assert "ground-level view" in seen_prompts[0]
    assert "top-down map" not in seen_prompts[0]

    body = _tap_body(source_kind="ground", verify=False)
    await _collect(_event_stream(body, "t1"))
    instruction = edit.await_args.args[1]
    assert "a ground-level view of" in instruction
    assert "overhead map" not in instruction


async def test_prefetched_surroundings_never_cuts_mid_word(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Regression: a 240-char slice previously cut neighbour entries mid-word.
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    long_list = "; ".join(
        [
            "at the far left of frame close by, Alchemists' Trade Row (timber buildings with terracotta roofs)",
            "ahead to the left in the middle distance, Obsidian Towers (three tall dark spires wrapped in glowing blue rings)",
            "straight ahead close by, Central Glass Dome (ribbed glass conservatory ringed by floating blue shards)",
            "ahead to the right in the middle distance, Winding Blue River (curved stone bridge over blue canal water)",
            "at the far right of frame far off, White Stone Wall (octagonal fortress rampart with square bastions)",
            "at the far right of frame far off, Riverside Market (colorful awnings along the sandy bank)",
            "at the far right of frame far off, Seventh Overflow Place (should be capped cleanly)",
        ]
    ) + "."
    body = _tap_body(
        prefetched_surroundings=long_list,
        surroundings_pov=True,
        verify=False,
    )
    await _collect(_event_stream(body, "t1"))
    instruction = edit.await_args.args[1]
    assert "Alchemists' Trade Row" in instruction
    assert "Obsidian Towers" in instruction
    assert "Central Glass Dome" in instruction
    assert "Seventh Overflow Place" not in instruction
    # Every included neighbour entry must end cleanly with a closing parenthesis.
    marker = "only mapped landmarks in sight are: "
    after = instruction.split(marker, 1)[1].split(". They stay", 1)[0]
    for entry in after.split("; "):
        assert entry.endswith(")"), f"truncated neighbour entry: {entry!r}"


async def test_enter_attaches_city_crop_ref_when_supported(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    body = _tap_body(
        condition_image_urls=["data:r", "data:city", "data:s"],
        condition_roles=["region", "city_crop", "style"],
        verify=False,
    )
    await _collect(_event_stream(body, "t1"))
    assert edit.await_args.kwargs["identity_ref_url"] == "data:city"
    assert edit.await_args.kwargs["style_ref_url"] == "data:s"
    assert "cropped from the city map" in edit.await_args.args[1]


async def test_enter_keeps_pinned_identity_city_and_style_in_order(monkeypatch):
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    body = _tap_body(
        condition_image_urls=["data:r", "data:city", "data:pin", "data:s"],
        condition_roles=["region", "city_crop", "identity", "style"],
        verify=False,
    )
    await _collect(_event_stream(body, "t1"))
    call = edit.await_args
    assert call.kwargs["identity_ref_url"] == "data:pin"
    assert call.kwargs["context_ref_url"] == "data:city"
    assert call.kwargs["style_ref_url"] == "data:s"
    assert "Image 2 is the pinned identity" in call.args[1]
    assert "Image 3 is the same place cropped" in call.args[1]


@pytest.mark.parametrize("model", [None, "fal-ai/flux-pro/kontext", "openai/gpt-image-2/edit"])
async def test_interior_reenter_reuses_the_saved_room_look(
    monkeypatch: pytest.MonkeyPatch, model: str | None
) -> None:
    _mock_plan(monkeypatch)
    edit = _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)
    _interior_resolution(monkeypatch, "interior")
    body = _interior_body(
        verify=False,
        image_model=model,
        world_context=[{
            "id": "c", "kind": "place", "name": "The Tower of Art",
            "appearance": "grey granite keep",
            "interior_appearance": "vaulted hall with a green tile stove.",
        }],
    )

    await _collect(_event_stream(body, "t1"))

    instruction = edit.await_args.args[1]
    assert "vaulted hall with a green tile stove" in instruction
    assert "The Inner Bailey" not in instruction  # planner guesses must not override it


async def test_zoom_judge_outage_does_not_hide_a_failed_floor(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from providers import judge as judge_mod

    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    cont = _mock_continue(monkeypatch)
    _mock_fresh(monkeypatch)
    monkeypatch.setattr(
        judge_mod, "score_step_in", AsyncMock(side_effect=RuntimeError("judge down"))
    )
    _mock_legibility(monkeypatch, [1.0])

    events = await _collect(
        _event_stream(
            _classic_body(
                condition_image_urls=[_region_data_url(), "data:p"],
                condition_roles=["region", "parent"],
            ),
            "t1",
        )
    )

    cont.assert_awaited_once()
    final = next(e for e in events if e["type"] == "final")
    assert final["view_verdict"]["accepted"] is False


async def test_world_tap_that_names_a_mapped_place_enters_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_plan(monkeypatch)
    _mock_edit(monkeypatch)
    _mock_fresh(monkeypatch)

    body = _tap_body(
        render_mode=None,
        world_mode=True,
        click_hint="the north gate",
        world_context=[{"id": "g1", "name": "The Stone Castle", "appearance": "concentric walls", "kind": "place"}],
        verify=False,
    )
    events = await _collect(_event_stream(body, "t1"))

    kwargs = llm_mod.plan_page.await_args.kwargs
    assert kwargs["render_mode"] == "place_scene"
    assert kwargs["query"] == "The Stone Castle — the north gate"
    assert kwargs["style_anchor"] == "hand-drawn engraving, sepia ink"
    assert any(e["type"] == "final" for e in events)
