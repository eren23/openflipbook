"""A typed place: planned in meters, drawn, painted over the drawing. A small stand-in takes the part of the drawing program."""
from __future__ import annotations

import base64
import hashlib
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from openai import APITimeoutError, RateLimitError

sys.modules.setdefault("modal", MagicMock())

import generate  # noqa: E402
import providers.image as image_mod  # noqa: E402
import providers.image_edit as edit_mod  # noqa: E402
import providers.llm as llm_mod  # noqa: E402
from generate import GenerateBody, _event_stream  # noqa: E402
from providers import city_build, planned_place, spend  # noqa: E402
from providers.image import GeneratedImage  # noqa: E402
from providers.llm import PagePlan  # noqa: E402
from providers.llm import client as llm_client  # noqa: E402

STAND_IN = """
import json, pathlib, sys
at = pathlib.Path(sys.argv[1])
if not (at / "draft.json").exists():
    if json.loads((at / "layout.json").read_text()).get("title") == "No place": sys.exit(1)
    (at / "view.png").write_bytes(b"the drawing"); (at / "above.jpg").write_bytes(b"the map"); (at / "draft.json").write_text("{}")
    place = {"kind": "place", "name": "Old Mill", "appearance": "a mill", "bbox": {"x_pct": 0.4, "y_pct": 0.3, "w_pct": 0.1, "h_pct": 0.2}}
    (at / "page.json").write_text(json.dumps({"title": "Reed Bank", "text": "A town at a river", "facts": ["Old Mill: a mill"], "wish": "Paint it", "places": [place]}))
if (at / "painted").exists():
    paint = (at / "painted").read_bytes()
    (at / "city.jpg").write_bytes(b"jpeg of " + paint)
    if paint == b"moved": sys.exit(3)
"""
TOWN = PagePlan("Small Harbor", "A harbor town at a bay", ["Reed Bank: a green spit"], [], place=True)
Events = list[dict[str, Any]]


@pytest.fixture(autouse=True)
def stage(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """The models are stand-ins: `ask` plans, `edit` paints over the drawing, `fresh` paints without a plan."""
    spend.reset_for_tests()
    program = tmp_path / "stand_in.py"
    program.write_text(STAND_IN)
    monkeypatch.setattr(planned_place, "COMMAND", [sys.executable, str(program)])
    monkeypatch.setattr(city_build, "missing_packages", list)
    monkeypatch.setenv("CITY_BUILDS_DIR", str(tmp_path / "builds"))
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "false")
    for key in ("FAL_KEY", "OPENROUTER_API_KEY"):
        monkeypatch.setenv(key, "test")
    for key in ("CITY_BUILDER", "MOCK_PROVIDERS", "PLAN_PLACES_FIRST", "IMAGE_PROVIDER"):
        monkeypatch.delenv(key, raising=False)
    made = SimpleNamespace(
        ask=AsyncMock(return_value={"title": "Reed Bank"}),
        edit=AsyncMock(return_value=GeneratedImage(b"paint", "image/png", planned_place.PAINTER, "r2")),
        fresh=AsyncMock(return_value=GeneratedImage(b"old way", "image/jpeg", "m", "r1")),
        plans=tmp_path / "builds" / "plans",
    )
    monkeypatch.setattr(llm_mod, "plan_page", AsyncMock(return_value=TOWN))
    monkeypatch.setattr(llm_mod, "_complete_json", made.ask)
    monkeypatch.setattr(edit_mod, "edit_image", made.edit)
    monkeypatch.setattr(image_mod, "generate_image", made.fresh)
    return made


async def type_place(**more: Any) -> Events:
    body = GenerateBody(
        **{"query": "a small harbor", "session_id": "s1", "web_search": False, "world_mode": True} | more
    )
    raw = [frame async for frame in _event_stream(body, "t1")]
    return [json.loads(f.removeprefix(b"data: ")) for f in raw if f.startswith(b"data: ")]


def picture(events: Events) -> bytes:
    assert events[-1]["type"] == "final", events[-1]
    return base64.b64decode(events[-1]["image_data_url"].partition(",")[2])


def kept(stage: SimpleNamespace, data: bytes) -> bool:
    return (stage.plans / hashlib.sha256(data).hexdigest() / "draft.json").exists()


async def test_a_typed_place_is_planned_first_and_then_painted_over_its_drawing(stage: SimpleNamespace) -> None:
    events = await type_place()
    assert [e["stage"] for e in events if e["type"] == "status"][-2:] == ["planning_place", "painting_place"]
    [draft] = [e for e in events if e["type"] == "progress"]
    assert base64.b64decode(draft["jpeg_b64"]) == b"the map"
    asked = str(stage.ask.await_args.kwargs["messages"])
    assert "a small harbor" in asked and "meters" in asked
    order = stage.edit.await_args.kwargs
    assert base64.b64decode(order["image_data_url"].partition(",")[2]) == b"the drawing"
    assert order["instruction"] == "Paint it" and order["image_size"] == (1664, 928)
    final = events[-1]
    assert picture(events) == b"jpeg of paint" and kept(stage, b"jpeg of paint")
    assert (final["page_title"], final["final_prompt"]) == ("Reed Bank", "A town at a river")
    assert not stage.fresh.await_count
    assert final["session_spend_estimate"] == pytest.approx(0.12 + 0.08 + 0.02)


async def test_the_style_that_a_person_chose_reaches_the_planner(stage: SimpleNamespace) -> None:
    await type_place(session_style_anchor="woodcut in two colors")
    assert "woodcut in two colors" in str(stage.ask.await_args.kwargs["messages"])


async def test_a_painter_that_moves_things_paints_once_more(stage: SimpleNamespace) -> None:
    bad, good = (GeneratedImage(b, "image/png", planned_place.PAINTER, "r") for b in (b"moved", b"paint"))
    stage.edit.side_effect = [bad, good]
    events = await type_place()
    assert picture(events) == b"jpeg of paint" and kept(stage, b"jpeg of paint")
    assert events[-1]["session_spend_estimate"] == pytest.approx(0.12 + 2 * 0.08 + 0.02)


async def test_a_painting_that_does_not_fit_the_plan_is_shown_but_has_no_plan(stage: SimpleNamespace) -> None:
    stage.edit.return_value = GeneratedImage(b"moved", "image/png", planned_place.PAINTER, "r")
    events = await type_place()
    assert picture(events) == b"jpeg of moved" and stage.edit.await_count == 2
    assert not kept(stage, b"jpeg of moved")
    assert [p.name for p in stage.plans.iterdir()] == ["answers"] and not list((stage.plans / "answers").iterdir())


@pytest.mark.parametrize("fault", ["no answer", "no place"])
async def test_without_a_good_plan_the_picture_comes_the_usual_way(stage: SimpleNamespace, fault: str) -> None:
    if fault == "no answer":
        stage.ask.side_effect = RuntimeError("no answer")
    else:
        stage.ask.return_value = {"title": "No place"}
    events = await type_place()
    assert picture(events) == b"old way" and events[-1]["page_title"] == "Small Harbor"
    assert "from high above" in stage.fresh.await_args.kwargs["prompt"]
    assert not list(stage.plans.glob("answers/*"))  # a bad plan does not come back


async def test_a_paid_plan_is_not_paid_again_when_the_painter_fails(stage: SimpleNamespace) -> None:
    stage.edit.side_effect = RuntimeError("no money left")
    assert picture(await type_place()) == b"old way"
    stage.edit.side_effect = None
    assert picture(await type_place()) == b"jpeg of paint"
    assert stage.ask.await_count == 1
    await type_place()  # the same words again are a wish for another place
    assert stage.ask.await_count == 2


@pytest.mark.parametrize(
    "more, env",
    [
        ({"image_tier": "fast"}, {}),
        ({"image_model": "fal-ai/other"}, {}),
        ({"aspect_ratio": "9:16"}, {}),
        ({}, {"PLAN_PLACES_FIRST": "0"}),
        ({}, {"CITY_BUILDER": "0"}),
        ({}, {"IMAGE_PROVIDER": "openai"}),
    ],
)
async def test_who_wants_another_way_gets_it(
    stage: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, more: dict[str, Any], env: dict[str, str]
) -> None:
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    assert picture(await type_place(**more)) == b"old way"
    assert not stage.ask.await_count


async def test_a_server_without_the_builder_plans_nothing(
    stage: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(city_build, "missing_packages", lambda: ["shapely"])
    assert picture(await type_place()) == b"old way" and not stage.ask.await_count


async def test_the_app_learns_the_places_from_the_plan_and_pays_nobody(
    stage: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    final = (await type_place())[-1]
    before = spend.session_total("s1")
    look = AsyncMock(side_effect=AssertionError("nobody has to look at this picture"))
    monkeypatch.setattr(llm_mod, "extract_entities", look)
    monkeypatch.setattr("providers.view_estimator.estimate_view", look)
    body = generate.ExtractEntitiesBody(session_id="s1", node_id="n1", image_data_url=final["image_data_url"])
    got = json.loads((await generate.extract_entities_endpoint(SimpleNamespace(headers={}), body)).body)  # type: ignore[arg-type]
    [mill] = got["result"]["added"]
    assert mill["name"] == "Old Mill" and mill["bbox"]["x_pct"] == 0.4 and mill["confidence"] == 1
    assert (mill["aliases"], mill["facts"], mill["state"], got["result"]["updated"]) == ([], [], {}, [])
    assert got["view"]["level"] == "map" and got["view"]["projection"] == "oblique"
    assert got["view_spec"]["pitch_deg"] == -38 and spend.session_total("s1") == before


async def test_a_long_answer_is_waited_for_and_never_asked_twice(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(llm_client.asyncio, "sleep", AsyncMock())
    request = httpx.Request("POST", "https://example.com")
    create = AsyncMock(side_effect=APITimeoutError(request))
    talk = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
    with pytest.raises(APITimeoutError):
        await llm_client._create_with_retry(talk, model="m", timeout=240)
    assert create.await_count == 1  # the answer may be paid already
    create.side_effect = [RateLimitError("busy", response=httpx.Response(429, request=request), body=None), "answer"]
    assert await llm_client._create_with_retry(talk, model="m", timeout=240) == "answer"


async def test_the_free_test_stack_has_a_plan_too(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.undo()  # the real functions
    monkeypatch.setenv("MOCK_PROVIDERS", "1")
    page = await llm_mod.plan_page("a small harbor town", web_search=False, render_mode="first_page")
    assert page.place and not (await llm_mod.plan_page("how do boilers work", web_search=False)).place
    assert len((await planned_place._ask("a small harbor town"))["landmarks"]) == 5
