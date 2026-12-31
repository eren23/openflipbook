"""The first picture: a typed place becomes the land itself, so that people can walk in it. Every other question stays an explainer page."""
from __future__ import annotations

import json
import sys
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

sys.modules.setdefault("modal", MagicMock())

import providers.image as image_mod  # noqa: E402
import providers.llm as llm_mod  # noqa: E402
from generate import GenerateBody, _event_stream  # noqa: E402
from providers import spend  # noqa: E402
from providers.image import GeneratedImage  # noqa: E402
from providers.llm import PagePlan  # noqa: E402

TOWN = PagePlan("Small Harbor", "A harbor town at a bay", ["Reed Bank: a green spit"], [], place=True)
BOILER = PagePlan("Boilers", "a cutaway", ["Drum"], [])


async def _page(
    monkeypatch: pytest.MonkeyPatch, plan: PagePlan, **more: Any
) -> tuple[str, str]:
    """Which plan was ordered, and the text for the painter."""
    spend.reset_for_tests()
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "false")
    planner = AsyncMock(return_value=plan)
    painter = AsyncMock(return_value=GeneratedImage(b"jpeg", "image/jpeg", "m", "r1"))
    monkeypatch.setattr(llm_mod, "plan_page", planner)
    monkeypatch.setattr(image_mod, "generate_image", painter)
    body = GenerateBody(
        **{"query": "a small harbor", "session_id": "s1", "web_search": False, "world_mode": True} | more
    )
    async for _ in _event_stream(body, "t1"):
        pass
    call = painter.await_args
    assert call is not None
    return planner.await_args.kwargs["render_mode"], str(call.kwargs.get("prompt") or call.args[0])


async def test_a_typed_place_is_painted_as_the_land_itself(monkeypatch: pytest.MonkeyPatch) -> None:
    mode, prompt = await _page(monkeypatch, TOWN)
    assert mode == "first_page"
    assert "from high above" in prompt and "No sky, no horizon" in prompt
    assert "A harbor town at a bay" in prompt and "Reed Bank" in prompt
    assert "Labels to include" not in prompt and "top-down" not in prompt


async def test_a_question_stays_an_explainer_page(monkeypatch: pytest.MonkeyPatch) -> None:
    """The app sends each typed text in world mode. A question gets exactly the page that it gets without this mode."""
    _, prompt = await _page(monkeypatch, BOILER, query="how do boilers work")
    assert "Labels to include:\n- Drum" in prompt and "No sky" not in prompt
    _, classic = await _page(monkeypatch, BOILER, query="how do boilers work", world_mode=False)
    assert prompt == classic


@pytest.mark.parametrize("more", [{"world_mode": False}, {"parent_title": "The Coast"}])
async def test_only_the_first_page_of_a_world_is_planned_so(
    monkeypatch: pytest.MonkeyPatch, more: dict[str, Any]
) -> None:
    mode, _ = await _page(monkeypatch, BOILER, **more)
    assert mode == "explainer"


async def test_the_planner_says_if_it_is_a_place(monkeypatch: pytest.MonkeyPatch) -> None:
    ask = AsyncMock(
        return_value=json.loads('{"place": true, "page_title": "Small Harbor", "prompt": "A bay", "facts": []}')
    )
    monkeypatch.setattr(llm_mod, "_complete_json", ask)
    plan = await llm_mod.plan_page("a small harbor", web_search=False, render_mode="first_page")
    assert plan.place is True and plan.lesson is None
    assert ask.await_args is not None
    system = str(ask.await_args.kwargs["messages"][0])
    assert "Add the key `place`" in system
    assert "book that explains things" in system and "from high above" in system
    # Deeper in a book nobody asks for it, and such an answer does not count.
    ask.return_value = {"place": True, "page_title": "Boilers", "prompt": "a cutaway", "facts": []}
    assert (await llm_mod.plan_page("boilers", web_search=False)).place is False
    assert "Add the key `place`" not in str(ask.await_args.kwargs["messages"][0])
