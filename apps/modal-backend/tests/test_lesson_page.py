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
from providers.llm.client import DEFAULT_FIRST_PLAN_MODEL  # noqa: E402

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


@pytest.fixture(autouse=True)
def _one_hand(monkeypatch: pytest.MonkeyPatch) -> None:
    """One model writes and draws, as for each page after the first one."""
    monkeypatch.setenv("LLM_FIRST_PLAN_MODEL", "none")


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
    # A client that cannot stream tells the whole answer at its end.
    heard.clear()
    del completions.stream
    assert await llm_mod._complete_json(**order, on_text=heard.append) == {"a": 1}
    assert heard == ['{"a": 1}']


# --- the pencil plan ---------------------------------------------------------------

PLAN = [
    "# a cutaway of the cylinder",
    "rect 100 300 600 300 #c9d2da",
    "rect 130 330 200 240 #f6e6b8",
    "rect 330 320 60 260 #b0b7c0",
    "circle 1150 450 200 #e8dcc8",
    "line 360 450 1000 330 w14",
    "arrow 160 450 300 450 #cc3300",
    "label 300 200 360 330 Piston",
    "label 1150 160 1150 260 Flywheel",
]
DRAWN = {key: value for key, value in ANSWER.items() if key != "prompt"} | {"labels": ["Piston", "Flywheel"], "drawing": PLAN}


def _order(painter: Any) -> dict[str, Any]:
    return dict(painter.await_args.kwargs)


async def test_the_painter_paints_over_the_plan_of_the_writer(monkeypatch: pytest.MonkeyPatch) -> None:
    events, prompt, ask = await _page(monkeypatch, DRAWN)
    order = _order(image_mod.generate_image)
    (sheet,) = order["reference_urls"]
    assert _color_and_size(sheet)[1] == (1024, 576)
    assert order["reference_note"].startswith("Image 1 is a plain pencil plan")
    assert "Image 2" not in order["reference_note"], "there is no page before this one"
    assert "- Piston\n- Flywheel" in prompt and ANSWER["style"] in prompt
    assert ANSWER["text"] not in prompt, "the plan says it, and more words can wake the safety filter"
    assert events[-1]["lesson"]["drawing"].splitlines() == PLAN
    assert "drawing: the pencil plan" in _asked(ask) and "prompt: <=130 words" not in _asked(ask)
    assert ask.await_args is not None and "3.8-flash" in ask.await_args.kwargs["model"]
    assert "3.8-flash" in events[-1]["prompt_author_model"]


async def test_the_switch_brings_the_order_in_words_back(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BOOK_PENCIL_PLAN", "false")
    _, prompt, ask = await _page(monkeypatch, ANSWER)
    assert ANSWER["prompt"] in prompt
    assert "prompt: <=130 words" in _asked(ask) and "drawing: the pencil plan" not in _asked(ask)


async def test_a_painter_without_eyes_gets_the_order_in_words(monkeypatch: pytest.MonkeyPatch) -> None:
    _, _, ask = await _page(monkeypatch, ANSWER, image_tier="fast")
    assert "drawing: the pencil plan" not in _asked(ask)


async def test_an_empty_plan_is_painted_from_the_words(monkeypatch: pytest.MonkeyPatch) -> None:
    _, prompt, _ = await _page(monkeypatch, DRAWN | {"drawing": ["circle 1 2 3"]})
    order = _order(image_mod.generate_image)
    assert order["reference_urls"] is None and order["reference_note"] == ""
    assert ANSWER["text"] in prompt


async def test_the_next_page_is_drawn_from_the_plan_of_the_last_one(monkeypatch: pytest.MonkeyPatch) -> None:
    read = [READ[0] | {"drawing": "circle 800 450 222 #c4cbd4"}]
    answer = DRAWN | {"tapped": "Piston", "same": "A gray steel disc", "view": "very close"}
    page = _picture("red")
    _, _, ask = await _page(
        monkeypatch, answer, **TAP, trail=read, prefetched_subject="Piston",
        condition_image_urls=[page], condition_roles=["page"],
    )
    asked = _asked(ask)
    assert "circle 800 450 222 #c4cbd4" in asked
    assert "image_url" not in asked, "the writer knows the page from its plan"
    order = _order(image_mod.generate_image)
    assert len(order["reference_urls"]) == 2, "the plan, and the last page for its look"
    assert "Image 2 is the page that the reader comes from" in order["reference_note"]
    assert "A gray steel disc." in order["reference_note"]


async def test_a_tap_in_the_picture_shows_the_writer_the_ring_and_the_plan(monkeypatch: pytest.MonkeyPatch) -> None:
    page = _picture("red")
    _, _, ask = await _page(
        monkeypatch, DRAWN | {"tapped": "Piston", "same": "a disc", "view": "close"}, **TAP,
        trail=[READ[0] | {"drawing": "circle 800 450 222"}], image=page, click={"x_pct": 0.5, "y_pct": 0.5},
        condition_image_urls=[page], condition_roles=["page"],
    )
    assert "image_url" in _asked(ask) and "circle 800 450 222" in _asked(ask)


async def test_the_reader_sees_the_plan_grow(monkeypatch: pytest.MonkeyPatch) -> None:
    whole = json.dumps(DRAWN)

    async def write(**asked: Any) -> dict[str, Any]:
        for end in range(200, len(whole), 40):
            asked["on_text"](whole[:end])
            await asyncio.sleep(0)
        return DRAWN

    monkeypatch.setattr(image_mod, "generate_image", AsyncMock(return_value=GeneratedImage(b"j", "image/jpeg", "m", "r")))
    monkeypatch.setattr(llm_mod, "_complete_json", write)
    body = GenerateBody(query="How does a steam engine work?", session_id="s1", web_search=False, world_mode=True)
    events = [json.loads(c.decode()[6:]) async for c in _event_stream(body, "t1") if c.startswith(b"data: ")]
    stages = [e.get("stage", e["type"]) for e in events]
    assert stages.index("drawing") < stages.index("generating_image")
    assert stages.count("drawing") > 3, "line by line, not all at once"
    grown = [stroke for e in events if e.get("stage") == "drawing" for stroke in e["strokes"]]
    assert grown == planner_mod.pencil.wire(planner_mod.pencil.read("\n".join(PLAN)))[: len(grown)]
    words = next(e for e in events if e.get("lesson"))
    assert words["stage"] == "planning" and words["lesson"]["text"] == ANSWER["text"]


# --- the first page: one hand writes, another one draws -----------------------------

EXPERT = DEFAULT_FIRST_PLAN_MODEL


async def _two_hands(
    monkeypatch: pytest.MonkeyPatch, answer: dict[str, Any], drawing: Any, **more: Any
) -> tuple[list[dict[str, Any]], dict[str, Any], list[dict[str, Any]]]:
    """The events of a page, the order for its painter, and the orders for the two writers."""
    spend.reset_for_tests()
    monkeypatch.delenv("LLM_FIRST_PLAN_MODEL")
    asked: list[dict[str, Any]] = []

    async def write(**order: Any) -> dict[str, Any]:
        asked.append(order)
        if order["model"] != EXPERT:
            order["on_text"](json.dumps(answer))
            await asyncio.sleep(0.01)
            asked.append({"model": "the writer is ready"})
            return answer
        if isinstance(drawing, Exception):
            raise drawing
        whole = json.dumps({"drawing": drawing})
        for end in range(100, len(whole), 60):
            order["on_text"](whole[:end])
            await asyncio.sleep(0.005)
        return {"drawing": drawing}

    painter = AsyncMock(return_value=GeneratedImage(b"jpeg", "image/jpeg", "m", "r1"))
    monkeypatch.setattr(llm_mod, "_complete_json", write)
    monkeypatch.setattr(image_mod, "generate_image", painter)
    body = GenerateBody(
        **{"query": "How does a steam engine work?", "session_id": "s1", "web_search": False, "world_mode": True} | more
    )
    events = [json.loads(c.decode()[6:]) async for c in _event_stream(body, "t1") if c.startswith(b"data: ")]
    return events, _order(painter), asked


async def test_one_hand_writes_the_first_page_and_a_better_one_draws_it(monkeypatch: pytest.MonkeyPatch) -> None:
    events, order, asked = await _two_hands(monkeypatch, ANSWER, PLAN)
    assert [a["model"] for a in asked] == [asked[0]["model"], EXPERT, "the writer is ready"], "the drawing does not wait for the writer"
    writer, expert = (json.dumps(a["messages"]) for a in asked[:2])
    assert "prompt: <=130 words" in writer and "drawing: the pencil plan" not in writer
    assert "drawing: the pencil plan" in expert and "decide if the query names" not in expert
    assert "Do not write this down" in expert, "it thinks before it answers, so notes only cost time"
    assert ANSWER["text"] in expert and "Boiler" in expert and "very long" not in expert, "it draws the words of the page"
    assert asked[1]["schema"] is None, "a strict answer comes in one piece, and then no line is there early"

    stages = [e.get("stage", e["type"]) for e in events]
    assert stages[:2] == ["planning", "planning"] and stages.count("drawing") > 3
    assert events[1]["lesson"]["text"] == ANSWER["text"], "the reader has the words before a line is drawn"
    assert events[-1]["lesson"]["drawing"].splitlines() == PLAN
    assert events[-1]["prompt_author_model"] == EXPERT
    assert order["reference_note"].startswith("Image 1 is a plain pencil plan")
    assert ANSWER["prompt"] not in order["prompt"], "the plan says it better"


@pytest.mark.parametrize("nothing", [RuntimeError("503 overloaded"), [], ["# only a note"]])
async def test_a_first_page_that_nobody_draws_is_painted_from_the_words(monkeypatch: pytest.MonkeyPatch, nothing: Any) -> None:
    events, order, _ = await _two_hands(monkeypatch, ANSWER, nothing)
    assert events[-1]["type"] == "final" and events[-1]["lesson"]["text"] == ANSWER["text"]
    assert ANSWER["prompt"] in order["prompt"] and order["reference_urls"] is None


async def test_the_better_hand_draws_only_the_first_page(monkeypatch: pytest.MonkeyPatch) -> None:
    town = {"place": True, "page_title": "Small Harbor", "prompt": "a bay", "facts": ["Reed Bank: a green spit"]}
    for answer, more in ((town, {}), (DRAWN, dict(TAP, trail=READ)), (DRAWN, {"aspect_ratio": "9:16"})):
        _, _, asked = await _two_hands(monkeypatch, answer, PLAN, **more)
        monkeypatch.setenv("LLM_FIRST_PLAN_MODEL", "none")
        assert EXPERT not in [a["model"] for a in asked], more


REFUSED = RuntimeError("422: content_policy_violation, the request was flagged by a content checker")


async def _painted_by(monkeypatch: pytest.MonkeyPatch, answer: dict[str, Any], *results: Any, **more: Any) -> tuple[list[dict[str, Any]], AsyncMock]:
    """The events of a page whose painter gives these results, one for each order."""
    spend.reset_for_tests()
    painter = AsyncMock(side_effect=list(results))
    monkeypatch.setattr(llm_mod, "_complete_json", AsyncMock(return_value=answer))
    monkeypatch.setattr(image_mod, "generate_image", painter)
    body = GenerateBody(query="How does a key open a lock?", session_id="s1", web_search=False, world_mode=True, **more)
    return [json.loads(c.decode()[6:]) async for c in _event_stream(body, "t1") if c.startswith(b"data: ")], painter


async def test_a_refused_page_is_ordered_once_more_without_its_subject(monkeypatch: pytest.MonkeyPatch) -> None:
    events, painter = await _painted_by(monkeypatch, DRAWN, REFUSED, GeneratedImage(b"jpeg", "image/jpeg", "flare", "r2"))
    assert events[-1]["type"] == "final" and events[-1]["image_model"] == "flare"
    assert "unpainted" not in events[-1]
    first, second = (dict(call.kwargs) for call in painter.await_args_list)
    assert "- Piston" in first["prompt"]
    said = second["prompt"] + second["reference_note"]
    assert "Piston" not in said and "Steam" not in said and "cylinder" not in said
    assert second["reference_urls"] == first["reference_urls"][:1], "the plan itself"


async def test_a_page_that_nobody_paints_stays_a_pencil_drawing(monkeypatch: pytest.MonkeyPatch) -> None:
    events, painter = await _painted_by(monkeypatch, DRAWN, REFUSED, REFUSED)
    page = events[-1]
    assert painter.await_count == 2
    assert page["type"] == "final" and page["image_model"] == "pencil" and page["lesson"]["text"] == DRAWN["text"]
    assert _color_and_size(page["image_data_url"])[1] == (1536, 864)
    assert "safety filter" in page["unpainted"]
    assert page["session_spend_estimate"] == pytest.approx(spend.PLAN_AHEAD), "the drawing costs nothing"


async def test_an_empty_purse_is_said_and_not_tried_twice(monkeypatch: pytest.MonkeyPatch) -> None:
    events, painter = await _painted_by(monkeypatch, DRAWN, RuntimeError("User is locked. Reason: Exhausted balance."))
    assert painter.await_count == 1
    assert events[-1]["image_model"] == "pencil" and "out of credit" in events[-1]["unpainted"]


async def test_a_page_without_a_plan_still_ends_with_its_error(monkeypatch: pytest.MonkeyPatch) -> None:
    events, painter = await _painted_by(monkeypatch, ANSWER, REFUSED)
    assert painter.await_count == 1
    assert events[-1]["type"] == "error" and "safety filter" in events[-1]["message"]


async def test_the_pencil_plan_is_the_draft(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "true")
    events, painter = await _painted_by(monkeypatch, DRAWN, GeneratedImage(b"jpeg", "image/jpeg", "flare", "r"))
    assert painter.await_count == 1, "no quick picture that knows nothing of the plan"
    assert events[-1]["type"] == "final"


async def test_only_a_wide_page_is_drawn(monkeypatch: pytest.MonkeyPatch) -> None:
    _, _, ask = await _page(monkeypatch, ANSWER, aspect_ratio="1:1")
    assert "drawing: the pencil plan" not in _asked(ask)


# --- a page that is written ahead ----------------------------------------------------

AHEAD = DRAWN | {"tapped": "Piston", "same": "A gray steel disc", "view": "very close"}


def _next_page() -> dict[str, Any]:
    page = _picture("red")
    read = [READ[0] | {"drawing": "circle 800 450 222 #c4cbd4"}]
    return dict(TAP, trail=read, prefetched_subject="Piston", condition_image_urls=[page], condition_roles=["page"])


async def test_a_page_is_written_while_the_last_one_is_read_and_painted_at_the_tap(monkeypatch: pytest.MonkeyPatch) -> None:
    painting = GeneratedImage(b"jpeg", "image/jpeg", "flare", "r")
    direct, painter = await _painted_by(monkeypatch, AHEAD, painting, **_next_page())
    usual_order = dict(painter.await_args.kwargs)

    ahead = _next_page() | {"prefetched_subject": None, "plan_words": ["Piston", "Flywheel"]}
    written, painter = await _painted_by(monkeypatch, AHEAD, **ahead)
    writer = llm_mod._complete_json
    assert painter.await_count == 0, "nobody has opened a page yet"
    assert {(e["type"], e["word"]) for e in written} == {("planned", "Piston"), ("planned", "Flywheel")}
    assert not any(":" in call.kwargs["model"] for call in writer.await_args_list), "the half-price queue took 50 s and more"
    assert sorted("Flywheel" in json.dumps(call.kwargs["messages"][-1]) for call in writer.await_args_list) == [False, True]
    assert written[-1]["session_spend_estimate"] == pytest.approx(2 * spend.PLAN_AHEAD)

    painted, painter = await _painted_by(monkeypatch, AHEAD, painting, plan=written[-1]["plan"], **_next_page())
    assert llm_mod._complete_json.await_count == 0, "it is written already"
    assert dict(painter.await_args.kwargs) == usual_order
    shown = [e.get("stage", e["type"]) for e in painted]
    assert shown == ["click_resolved", "planning", "planning", "drawing", "generating_image", "final"]
    assert painted[2]["lesson"]["text"] == direct[-1]["lesson"]["text"]
    assert painted[-1]["lesson"] == direct[-1]["lesson"]
    assert painted[-1]["page_title"] == direct[-1]["page_title"]
    assert painted[-1]["prompt_author_model"] == written[-1]["plan"]["author"]


async def test_the_meter_counts_what_a_page_costs(monkeypatch: pytest.MonkeyPatch) -> None:
    """The painting and its words. A better model draws the plan of a first page. A page that was written ahead has its words already."""
    flare = "openai/gpt-image-2.6/flare/edit"
    ahead = _next_page() | {"prefetched_subject": None, "plan_words": ["Piston"]}
    written, _ = await _painted_by(monkeypatch, AHEAD, **ahead)

    async def meter(answer: dict[str, Any], **more: Any) -> float:
        events, _ = await _painted_by(monkeypatch, answer, GeneratedImage(b"jpeg", "image/jpeg", flare, "r"), **more)
        return events[-1]["session_spend_estimate"]

    assert await meter(DRAWN) == pytest.approx(0.04 + spend.PLAN_AHEAD)
    assert await meter(AHEAD, plan=written[-1]["plan"], **_next_page()) == pytest.approx(0.04)
    monkeypatch.setenv("LLM_FIRST_PLAN_MODEL", "a/better-model")
    assert await meter(DRAWN) == pytest.approx(0.04 + spend.PLAN_AHEAD + spend.FIRST_PLAN)


async def test_a_plan_that_fails_leaves_the_others_alone(monkeypatch: pytest.MonkeyPatch) -> None:
    spend.reset_for_tests()
    monkeypatch.setattr(llm_mod, "_complete_json", AsyncMock(side_effect=[RuntimeError("the server is away"), AHEAD]))
    body = GenerateBody(query="q", session_id="s1", world_mode=True, **_next_page() | {"plan_words": ["Piston", "Flywheel"]})
    events = [json.loads(c.decode()[6:]) async for c in _event_stream(body, "t1") if c.startswith(b"data: ")]
    assert [e["type"] for e in events] == ["planned"]


async def _with_next_pages(monkeypatch: pytest.MonkeyPatch, answer: dict[str, Any], **more: Any) -> tuple[list[dict[str, Any]], AsyncMock]:
    """The events of a page whose painter waits until the next pages are in work, and the writer."""
    spend.reset_for_tests()
    started, ask = asyncio.Event(), AsyncMock(return_value=answer)

    async def write(*args: Any, **kwargs: Any) -> dict[str, Any]:
        if ask.await_count >= 2:
            started.set()
        return await ask(*args, **kwargs)

    async def paint(*_args: Any, **_kwargs: Any) -> GeneratedImage:
        await asyncio.wait_for(started.wait(), 2)
        return GeneratedImage(b"jpeg", "image/jpeg", "flare", "r")

    monkeypatch.setattr(llm_mod, "_complete_json", write)
    monkeypatch.setattr(image_mod, "generate_image", paint)
    body = GenerateBody(query="How does a steam engine work?", session_id="s1", web_search=False, world_mode=True, plan_next=2, **more)
    return [json.loads(c.decode()[6:]) async for c in _event_stream(body, "t1") if c.startswith(b"data: ")], ask


async def test_the_next_pages_are_written_while_this_one_is_painted(monkeypatch: pytest.MonkeyPatch) -> None:
    await _painted_by(monkeypatch, DRAWN, GeneratedImage(b"jpeg", "image/jpeg", "flare", "r"))
    alone = spend.session_total("s1")
    events, writer = await _with_next_pages(monkeypatch, DRAWN)
    page, *plans = events[[e["type"] for e in events].index("final"):]
    first = page["lesson"]["labels"][:2]
    assert sorted((e["type"], e["word"]) for e in plans) == sorted(("planned", word) for word in first)
    assert all(e["plan"]["drawing"] for e in plans)
    assert writer.await_count == 3
    for word, call in zip(first, writer.await_args_list[1:], strict=True):
        asked = json.dumps(call.kwargs["messages"], ensure_ascii=False)
        assert f"Query: {word}" in asked
        assert page["page_title"] in asked and page["lesson"]["text"] in asked, "the writer knows what the reader reads now"
        assert page["lesson"]["drawing"].splitlines()[0] in asked, "and how it is drawn"
    assert spend.session_total("s1") == pytest.approx(alone + 2 * spend.PLAN_AHEAD)
    assert [e["session_spend_estimate"] for e in plans] == [spend.session_total("s1")] * 2, "the meter never goes back"


async def test_the_next_pages_of_a_next_page_know_the_whole_way(monkeypatch: pytest.MonkeyPatch) -> None:
    events, writer = await _with_next_pages(monkeypatch, AHEAD, **_next_page())
    assert [e["type"] for e in events][-3:] == ["final", "planned", "planned"]
    asked = json.dumps(writer.await_args_list[-1].kwargs["messages"], ensure_ascii=False)
    assert READ[0]["title"] in asked and AHEAD["page_title"] in asked
    assert "222 #c4cbd4" not in asked, "only the last page shows its plan"


async def test_a_reader_who_leaves_stops_the_next_pages(monkeypatch: pytest.MonkeyPatch) -> None:
    stopped: list[str] = []

    async def write(*_args: Any, **_kwargs: Any) -> dict[str, Any]:
        write.calls += 1  # type: ignore[attr-defined]
        if write.calls == 1:  # type: ignore[attr-defined]
            return DRAWN
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            stopped.append("a plan")
            raise
        return DRAWN

    write.calls = 0  # type: ignore[attr-defined]
    monkeypatch.setattr(llm_mod, "_complete_json", write)
    monkeypatch.setattr(image_mod, "generate_image", AsyncMock(return_value=GeneratedImage(b"jpeg", "image/jpeg", "flare", "r")))
    painted = asyncio.Event()

    async def read() -> None:
        async for frame in _event_stream(GenerateBody(query="q", session_id="s1", web_search=False, world_mode=True, plan_next=2), "t1"):
            if b'"final"' in frame:
                painted.set()

    reader = asyncio.create_task(read())
    await asyncio.wait_for(painted.wait(), 2)
    reader.cancel()  # what the server does when the browser is gone
    await asyncio.wait([reader])
    await asyncio.sleep(0)
    assert stopped == ["a plan", "a plan"]


async def test_a_place_has_no_next_pages(monkeypatch: pytest.MonkeyPatch) -> None:
    town = {"place": True, "page_title": "Small Harbor", "prompt": "a bay", "facts": ["Reed Bank: a green spit"]}
    events, _, ask = await _page(monkeypatch, town, plan_next=3)
    assert events[-1]["type"] == "final" and ask.await_count == 1


async def test_a_plan_from_outside_has_limits() -> None:
    plan = dict(page_title="A", text="B", labels=["C"], style="D", drawing="circle 1 2 3 #ffffff " * 2000)
    with pytest.raises(ValueError, match="drawing"):
        GenerateBody(query="q", session_id="s1", plan=plan)
