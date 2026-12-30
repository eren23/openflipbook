"""A page that explains: its words are decided once by the planner, shown before the picture is painted, and known to the next page."""
from __future__ import annotations

import asyncio
import base64
import io
import json
import sys
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from PIL import Image

sys.modules.setdefault("modal", MagicMock())

import providers.image as image_mod  # noqa: E402
import providers.llm as llm_mod  # noqa: E402
import providers.llm.planner as planner_mod  # noqa: E402
from generate import GenerateBody, _event_stream  # noqa: E402
from providers import spend  # noqa: E402
from providers.image import GeneratedImage  # noqa: E402

ANSWER: dict[str, Any] = {
    "place": False,
    "page_title": "Inside a Steam Engine",
    "text": "Fire turns water into steam. The steam pushes a piston.",
    "labels": ["Boiler", "Piston", "Flywheel", "The very long brass steam pipe", "piston", "Valve", "Crank", "Chimney"],
    "style": "Ink and watercolor on cream paper",
    "prompt": "A cutaway: the boiler stands left, the piston in the middle.",
}
TAP = {"mode": "tap", "parent_title": "Steam Engines", "parent_query": "How does a steam engine work?"}
READ = [{"title": "Steam Engines", "text": "Fire turns water into steam.", "labels": ["Boiler", "Piston"]}]


async def _page(
    monkeypatch: pytest.MonkeyPatch, answer: dict[str, Any], **more: Any
) -> tuple[list[dict[str, Any]], str, AsyncMock]:
    """The events, the text for the painter, and the planner."""
    spend.reset_for_tests()
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "false")
    ask = AsyncMock(return_value=answer)
    painter = AsyncMock(return_value=GeneratedImage(b"jpeg", "image/jpeg", "m", "r1"))
    monkeypatch.setattr(llm_mod, "_complete_json", ask)
    monkeypatch.setattr(image_mod, "generate_image", painter)
    body = GenerateBody(
        **{
            "query": "How does a steam engine work?",
            "session_id": "s1",
            "web_search": False,
            # What Play sends for each typed text: the switch "no words in the picture" is meant for maps.
            "world_mode": True,
            "suppress_map_labels": True,
        }
        | more
    )
    events = [json.loads(c.decode()[6:]) async for c in _event_stream(body, "t1") if c.startswith(b"data: ")]
    assert painter.await_args is not None, events
    return events, str(painter.await_args.kwargs["prompt"]), ask


def _asked(ask: AsyncMock) -> str:
    assert ask.await_args is not None
    return json.dumps(ask.await_args.kwargs["messages"], ensure_ascii=False)


async def test_a_question_has_words_before_the_picture_and_in_it(monkeypatch: pytest.MonkeyPatch) -> None:
    events, prompt, _ = await _page(monkeypatch, ANSWER)
    stages = {e.get("stage", e["type"]): e for e in events}
    lesson = stages["generating_image"]["lesson"]
    assert lesson["text"] == ANSWER["text"]
    assert stages["final"]["lesson"] == lesson
    # At most six, at most three words each, and no word two times.
    assert lesson["labels"] == ["Boiler", "Piston", "Flywheel", "Valve", "Crank", "Chimney"]
    assert "- Boiler\n- Piston" in prompt and "very long" not in prompt
    assert "Do not write ANY names" not in prompt


async def test_the_whole_book_has_one_look(monkeypatch: pytest.MonkeyPatch) -> None:
    events, prompt, _ = await _page(monkeypatch, ANSWER)
    assert events[-1]["lesson"]["style"] == ANSWER["style"] and ANSWER["style"] in prompt
    events, prompt, _ = await _page(monkeypatch, ANSWER, session_style_anchor="Old copper engraving")
    assert events[-1]["lesson"]["style"] == "Old copper engraving"
    assert "Old copper engraving" in prompt and ANSWER["style"] not in prompt


async def test_a_place_has_no_lesson(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("providers.planned_place.ready", lambda *_: False)
    town = {"place": True, "page_title": "Small Harbor", "prompt": "A bay", "facts": ["Pier: long"], "text": "", "labels": []}
    events, _, _ = await _page(monkeypatch, town, query="a small harbor")
    assert all("lesson" not in e for e in events)


async def test_the_next_page_knows_what_was_read(monkeypatch: pytest.MonkeyPatch) -> None:
    more = TAP | {"world_mode": False, "prefetched_subject": "Piston", "trail": READ}
    events, _, ask = await _page(monkeypatch, ANSWER, **more)
    asked = _asked(ask)
    assert "Fire turns water into steam." in asked and "one level deeper" in asked
    assert "Query: Piston" in asked
    assert events[-1]["lesson"]["labels"][0] == "Boiler"


async def test_a_tapped_word_needs_no_picture_and_no_look_at_it(monkeypatch: pytest.MonkeyPatch) -> None:
    look = AsyncMock()
    monkeypatch.setattr(llm_mod, "click_to_subject", look)
    events, _, ask = await _page(monkeypatch, ANSWER, **TAP, world_mode=False, prefetched_subject="Piston")
    look.assert_not_awaited()
    assert "Query: Piston" in _asked(ask)
    assert events[-1]["type"] == "final"


def _picture(color: str, width: int = 1536, height: int = 864) -> str:
    out = io.BytesIO()
    Image.new("RGB", (width, height), color).save(out, "JPEG")
    return image_mod.encode_data_url(out.getvalue())


def _color_and_size(data_url: str) -> tuple[str, tuple[int, int]]:
    picture = Image.open(io.BytesIO(base64.b64decode(data_url.split(",")[1]))).convert("RGB")
    pixel = picture.getpixel((5, 5))
    assert isinstance(pixel, tuple)
    return "red" if pixel[0] > 200 else "blue", picture.size


SEEN = {"same": "An upright brass tank with blue water", "view": "Its lower corner, very close"}
BOOK = TAP | {
    "world_mode": False, "trail": READ, "condition_image_urls": [_picture("blue")], "condition_roles": ["page"],
}


async def test_the_next_page_shows_the_same_thing(monkeypatch: pytest.MonkeyPatch) -> None:
    """The writer looks at the last page and says how the thing is drawn there. The painter gets the page too."""
    events, prompt, ask = await _page(monkeypatch, ANSWER | SEEN, **BOOK, prefetched_subject="Boiler")
    words, picture = ask.await_args.kwargs["messages"][-1]["content"]
    assert 'the thing with the label "Boiler"' in words["text"] and "Query: Boiler" in words["text"]
    small = ("blue", (768, 432))  # a small picture is read faster and shows the same
    assert _color_and_size(picture["image_url"]["url"]) == small
    order = image_mod.generate_image.await_args.kwargs  # type: ignore[attr-defined]
    assert [_color_and_size(url) for url in order["reference_urls"]] == [small]
    assert SEEN["same"] in order["reference_note"] and SEEN["view"] in order["reference_note"]
    assert SEEN["same"] not in prompt  # a painter that takes no picture gets the order without the note
    assert SEEN["same"] not in json.dumps(events[-1]["lesson"])


async def test_a_tap_in_the_picture_is_read_by_the_writer(monkeypatch: pytest.MonkeyPatch) -> None:
    """The writer sees the marked page itself, so nobody has to look at the tap before."""
    look = AsyncMock()
    monkeypatch.setattr(llm_mod, "click_to_subject", look)
    tap = {"click": {"x_pct": 0.2, "y_pct": 0.4}, "image": _picture("red")}
    events, _, ask = await _page(monkeypatch, ANSWER | SEEN, **BOOK, **tap, click_hint="why is it blue?")
    look.assert_not_awaited()
    words, picture = ask.await_args.kwargs["messages"][-1]["content"]
    assert "the thing in the red ring — why is it blue?" in words["text"] and "tapped:" in words["text"]
    assert _color_and_size(picture["image_url"]["url"]) == ("red", (768, 432))
    order = image_mod.generate_image.await_args.kwargs  # type: ignore[attr-defined]
    assert [_color_and_size(url)[0] for url in order["reference_urls"]] == ["blue"]  # without the ring
    assert events[-1]["page_title"] == ANSWER["page_title"]


async def test_a_last_page_without_a_picture_changes_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    more = BOOK | {"condition_image_urls": None, "condition_roles": None}
    _, _, ask = await _page(monkeypatch, ANSWER, **more, prefetched_subject="Boiler")
    assert isinstance(ask.await_args.kwargs["messages"][-1]["content"], str)
    order = image_mod.generate_image.await_args.kwargs  # type: ignore[attr-defined]
    assert not order["reference_urls"] and not order["reference_note"]


async def test_a_page_of_a_book_without_words_is_not_painted(monkeypatch: pytest.MonkeyPatch) -> None:
    """The reader keeps the last page and pays for no picture of "the thing in the red ring"."""
    with pytest.raises(AssertionError, match="got no words"):
        await _page(monkeypatch, {}, **BOOK, prefetched_subject="Boiler")
    image_mod.generate_image.assert_not_awaited()  # type: ignore[attr-defined]


async def test_no_quick_draft_is_ordered_for_a_page_with_words(monkeypatch: pytest.MonkeyPatch) -> None:
    """The reader has the words while the picture is painted. A draft would cost as much as half a page."""
    _, prompt, _ = await _page(monkeypatch, ANSWER)
    monkeypatch.setattr(image_mod, "active_provider", lambda: "fal")
    body = {"query": "How does a steam engine work?", "session_id": "s1", "web_search": False, "world_mode": True}
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "true")
    painter = AsyncMock(return_value=GeneratedImage(b"jpeg", "image/jpeg", "m", "r1"))
    monkeypatch.setattr(image_mod, "generate_image", painter)
    assert [c async for c in _event_stream(GenerateBody(**body), "t1")]
    assert [c.kwargs["prompt"] for c in painter.await_args_list] == [prompt]


async def test_a_page_with_words_is_painted_by_the_painter_of_words(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("providers.planned_place.ready", lambda *_: False)

    async def tier(answer: dict[str, Any], **more: Any) -> tuple[Any, Any]:
        await _page(monkeypatch, answer, **more)
        painter: Any = image_mod.generate_image
        return painter.await_args.kwargs["tier"], painter.await_args.kwargs["model_override"]

    town = {"place": True, "page_title": "Small Harbor", "prompt": "A bay", "facts": ["Pier: long"], "text": "", "labels": []}
    assert await tier(ANSWER) == ("lesson", None)
    assert await tier(ANSWER, image_tier="pro") == ("pro", None)
    assert await tier(ANSWER, image_model="custom/slug") == ("lesson", "custom/slug")
    assert await tier(town, query="a small harbor", image_tier="balanced") == ("balanced", None)


async def test_the_web_is_asked_only_for_news(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OPENROUTER_ENABLE_WEB_SEARCH", "true")
    _, _, ask = await _page(monkeypatch, ANSWER, web_search=True)
    assert ["plugins" in c.kwargs["extra_body"] for c in ask.await_args_list] == [False]
    _, _, ask = await _page(monkeypatch, ANSWER | {"news": True}, web_search=True)
    assert ["plugins" in c.kwargs["extra_body"] for c in ask.await_args_list] == [False, True]


async def test_words_and_title_are_in_the_language_of_the_reader(monkeypatch: pytest.MonkeyPatch) -> None:
    _, _, ask = await _page(monkeypatch, ANSWER, output_locale="de")
    assert "`text`" in _asked(ask) and "'de'" in _asked(ask)


async def test_an_answer_without_words_is_a_page_as_before(monkeypatch: pytest.MonkeyPatch) -> None:
    old = {"page_title": "Boilers", "prompt": "a cutaway", "facts": ["Drum"]}
    events, prompt, _ = await _page(monkeypatch, old)
    assert "lesson" not in events[-1]
    assert "Labels to include:\n- Drum" in prompt


async def test_the_words_come_before_the_plan_is_ready(monkeypatch: pytest.MonkeyPatch) -> None:
    """The reader gets title, text and labels while the planner still writes the order for the painter."""
    raw = json.dumps({k: ANSWER[k] for k in ("place", "page_title", "text", "labels", "style", "prompt")})
    half = raw[: raw.index('"style"')]
    sent: list[str] = []

    async def write(**kw: Any) -> dict[str, Any]:
        for part in (raw[:60], half, raw):
            kw["on_text"](part)
        await asyncio.sleep(0.05)
        sent.append("plan ready")
        return ANSWER

    ask = AsyncMock(side_effect=write)
    monkeypatch.setattr(llm_mod, "_complete_json", ask)
    monkeypatch.setattr(image_mod, "generate_image", AsyncMock(return_value=GeneratedImage(b"jpeg", "image/jpeg", "m", "r1")))
    body = GenerateBody(query="How does a steam engine work?", session_id="s1", web_search=False, world_mode=True)
    async for chunk in _event_stream(body, "t1"):
        event = json.loads(chunk.decode()[6:])
        if event.get("lesson"):
            sent.append(event.get("stage") or event["type"])
            assert event["page_title"] == ANSWER["page_title"]
            assert event["lesson"]["labels"][0] == "Boiler"
    assert sent[0] == "planning" and sent.count("planning") == 1


def test_no_early_words_for_a_place_or_for_half_a_text() -> None:
    town = {"place": True} | {k: ANSWER[k] for k in ("page_title", "text", "labels", "style")}
    assert planner_mod.first_words(json.dumps(town)) is None
    assert planner_mod.first_words(json.dumps(ANSWER)[:40]) is None


async def test_the_early_words_of_news_are_those_from_the_web(monkeypatch: pytest.MonkeyPatch) -> None:
    async def write(**kw: Any) -> dict[str, Any]:
        text = "From the web." if "plugins" in kw["extra_body"] else "From memory."
        answer = {"news": True} | ANSWER | {"text": text}
        for _ in range(2):
            kw["on_text"](json.dumps(answer))
        return answer

    monkeypatch.setattr(llm_mod, "_complete_json", AsyncMock(side_effect=write))
    monkeypatch.setenv("OPENROUTER_ENABLE_WEB_SEARCH", "true")
    for web_search, texts in ((True, ["From the web."]), (False, ["From memory."])):
        told: list[str] = []
        await planner_mod.plan_page(
            "Who holds the record?", web_search, on_words=lambda plan, told=told: told.append(plan.lesson.text)  # type: ignore[misc]
        )
        assert told == texts


async def test_the_answer_is_read_while_it_is_written(monkeypatch: pytest.MonkeyPatch) -> None:
    """A client that can stream is asked to do so only when somebody listens."""
    done = MagicMock(choices=[MagicMock(finish_reason="stop", message=MagicMock(content='{"a": 1}'))], usage=None)

    class Stream:
        async def __aenter__(self) -> Stream:
            return self

        async def __aexit__(self, *_: Any) -> None:
            return None

        async def __aiter__(self) -> Any:
            for snapshot in ('{"a"', '{"a": 1}'):
                yield MagicMock(type="content.delta", snapshot=snapshot)

        async def get_final_completion(self) -> Any:
            return done

    completions = MagicMock(stream=MagicMock(return_value=Stream()), create=AsyncMock(return_value=done))
    monkeypatch.setattr(llm_mod, "_client", lambda: MagicMock(chat=MagicMock(completions=completions)))
    heard: list[str] = []
    order: dict[str, Any] = {"model": "google/gemini-3.7-flash", "messages": [], "max_tokens": 9, "temperature": 0}
    assert await llm_mod._complete_json(**order, on_text=heard.append) == {"a": 1}
    assert heard == ['{"a"', '{"a": 1}']
    completions.create.assert_not_awaited()
    assert await llm_mod._complete_json(**order) == {"a": 1}
    completions.create.assert_awaited_once()
