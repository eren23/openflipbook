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
from openai.types.chat import ChatCompletion
from PIL import Image

sys.modules.setdefault("modal", MagicMock())

import providers.image as image_mod  # noqa: E402
import providers.llm as llm_mod  # noqa: E402
import providers.llm.planner as planner_mod  # noqa: E402
from generate import GenerateBody, _event_stream  # noqa: E402
from providers import spend  # noqa: E402
from providers.image import GeneratedImage  # noqa: E402
from providers.llm.client import DEFAULT_LESSON_MODEL, DEFAULT_TEXT_MODEL  # noqa: E402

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


async def test_a_question_has_words_before_the_picture_and_none_in_it(monkeypatch: pytest.MonkeyPatch) -> None:
    events, prompt, _ = await _page(monkeypatch, ANSWER)
    stages = {e.get("stage", e["type"]): e for e in events}
    lesson = stages["generating_image"]["lesson"]
    assert lesson["text"] == ANSWER["text"]
    assert stages["final"]["lesson"] == lesson
    # At most six, at most three words each, and no word two times.
    assert lesson["labels"] == ["Boiler", "Piston", "Flywheel", "Valve", "Crank", "Chimney"]
    # The painter gets what the picture shows. The app writes the labels on it.
    assert lesson["scene"] == ANSWER["prompt"] and ANSWER["prompt"] in prompt
    assert "no words, letters or numbers, no arrows" in prompt
    assert "Flywheel" not in prompt and ANSWER["text"] not in prompt


async def test_the_whole_book_has_one_look(monkeypatch: pytest.MonkeyPatch) -> None:
    events, prompt, _ = await _page(monkeypatch, ANSWER)
    assert events[-1]["lesson"]["style"] == ANSWER["style"] and ANSWER["style"] in prompt
    events, prompt, ask = await _page(monkeypatch, ANSWER, session_style_anchor="Old copper engraving")
    assert events[-1]["lesson"]["style"] == "Old copper engraving"
    assert "Old copper engraving" in prompt and ANSWER["style"] not in prompt
    assert "MEDIUM LOCK" not in _asked(ask), "the writer describes things, and the painter gets the style"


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
    assert "the picture wins" in order["reference_note"]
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


def test_the_pages_of_the_web_are_read_from_a_real_answer() -> None:
    """The SDK gives them as objects, not as plain dicts."""
    page = {"type": "url_citation", "url_citation": {"url": "https://example.org/a", "title": "A page", "start_index": 0, "end_index": 1}}
    message = {"role": "assistant", "content": "{}", "annotations": [page]}
    answer = ChatCompletion.model_validate(
        {"id": "x", "object": "chat.completion", "created": 1, "model": "m", "choices": [{"index": 0, "finish_reason": "stop", "message": message}]}
    )
    assert planner_mod._extract_citations(answer) == [planner_mod.Citation("https://example.org/a", "A page")]


async def test_words_and_title_are_in_the_language_of_the_reader(monkeypatch: pytest.MonkeyPatch) -> None:
    _, _, ask = await _page(monkeypatch, ANSWER, output_locale="de")
    assert "`text`" in _asked(ask) and "'de'" in _asked(ask)
    assert "in-image labels" not in _asked(ask), "the app writes the labels, not the painter"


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
    # The parts of an answer from the web carry the pages that it used. The SDK cannot put these
    # together and stops ("Expected list delta entry to have an `index` key"), so this answer comes whole.
    heard.clear()
    assert await llm_mod._complete_json(**order, extra_body={"plugins": [{"id": "web"}]}, on_text=heard.append) == {"a": 1}
    assert await llm_mod._complete_json(**order | {"model": "a/writer:online"}, on_text=heard.append) == {"a": 1}
    assert heard == ['{"a": 1}'] * 2 and completions.stream.call_count == 1
    # A client that cannot stream tells the whole answer at its end.
    heard.clear()
    del completions.stream
    assert await llm_mod._complete_json(**order, on_text=heard.append) == {"a": 1}
    assert heard == ['{"a": 1}']


# --- one writer for all pages -------------------------------------------------------


async def test_one_model_writes_the_words_and_the_description(monkeypatch: pytest.MonkeyPatch) -> None:
    events, _, ask = await _page(monkeypatch, ANSWER)
    assert [call.kwargs["model"] for call in ask.await_args_list] == [DEFAULT_LESSON_MODEL]
    assert events[-1]["prompt_author_model"] == DEFAULT_LESSON_MODEL
    asked = _asked(ask)
    assert asked.index("labels: ") < asked.index("shows: ") < asked.rindex("prompt: "), "first what must be seen, then the picture"
    await _page(monkeypatch, ANSWER, **BOOK, prefetched_subject="Boiler")
    assert llm_mod._complete_json.await_args.kwargs["model"] == DEFAULT_LESSON_MODEL  # type: ignore[attr-defined]


async def test_the_writer_can_be_another_model(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LLM_LESSON_MODEL", "a/writer")
    _, _, ask = await _page(monkeypatch, ANSWER)
    assert ask.await_args is not None and ask.await_args.kwargs["model"] == "a/writer"
    monkeypatch.delenv("LLM_LESSON_MODEL")
    monkeypatch.setenv("LLM_PROVIDER", "google")  # it does not have the usual writer
    _, _, ask = await _page(monkeypatch, ANSWER)
    assert ask.await_args is not None and ask.await_args.kwargs["model"] == DEFAULT_TEXT_MODEL


async def test_a_page_without_a_description_is_painted_from_its_text(monkeypatch: pytest.MonkeyPatch) -> None:
    events, prompt, _ = await _page(monkeypatch, {k: v for k, v in ANSWER.items() if k != "prompt"})
    assert ANSWER["page_title"] in prompt and ANSWER["text"] in prompt
    assert events[-1]["lesson"]["scene"] == ""


SCENE = "The boiler, an upright brass tank with blue water, stands left of a gray steel piston."


async def test_the_next_page_is_written_from_the_description_of_the_last_one(monkeypatch: pytest.MonkeyPatch) -> None:
    """The writer needs no look at the painting, so the page can be written before the painting is there."""
    read = [READ[0] | {"scene": SCENE}]
    _, _, ask = await _page(monkeypatch, ANSWER | SEEN, **BOOK | {"trail": read}, prefetched_subject="Boiler")
    asked = _asked(ask)
    assert SCENE in asked and "image_url" not in asked
    order = image_mod.generate_image.await_args.kwargs  # type: ignore[attr-defined]
    assert [_color_and_size(url)[0] for url in order["reference_urls"]] == ["blue"], "the painter sees the painting"
    assert SEEN["same"] in order["reference_note"]


async def test_a_tap_in_the_picture_shows_the_writer_the_ring_and_the_description(monkeypatch: pytest.MonkeyPatch) -> None:
    tap = {"click": {"x_pct": 0.5, "y_pct": 0.5}, "image": _picture("red")}
    _, _, ask = await _page(monkeypatch, ANSWER | SEEN, **BOOK | {"trail": [READ[0] | {"scene": SCENE}]}, **tap)
    assert "image_url" in _asked(ask) and SCENE in _asked(ask)


REFUSED = RuntimeError("422: content_policy_violation, the request was flagged by a content checker")


async def _painted_by(monkeypatch: pytest.MonkeyPatch, answer: dict[str, Any], *results: Any, **more: Any) -> tuple[list[dict[str, Any]], AsyncMock]:
    """The events of a page whose painter gives these results, one for each order."""
    spend.reset_for_tests()
    painter = AsyncMock(side_effect=list(results))
    monkeypatch.setattr(llm_mod, "_complete_json", AsyncMock(return_value=answer))
    monkeypatch.setattr(image_mod, "generate_image", painter)
    body = GenerateBody(query="How does a key open a lock?", session_id="s1", web_search=False, world_mode=True, **more)
    return [json.loads(c.decode()[6:]) async for c in _event_stream(body, "t1") if c.startswith(b"data: ")], painter


async def test_a_page_that_nobody_can_paint_ends_with_its_error(monkeypatch: pytest.MonkeyPatch) -> None:
    events, painter = await _painted_by(monkeypatch, ANSWER, REFUSED)
    assert painter.await_count == 1
    assert events[-1]["type"] == "error" and "safety filter" in events[-1]["message"]


# --- a page that is written ahead ----------------------------------------------------

AHEAD = ANSWER | {"labels": ["Piston", "Flywheel"], "tapped": "Piston", "same": "A gray steel disc", "view": "very close"}


def _next_page() -> dict[str, Any]:
    page = _picture("red")
    read = [READ[0] | {"scene": SCENE}]
    return dict(TAP, trail=read, prefetched_subject="Piston", condition_image_urls=[page], condition_roles=["page"])


async def test_a_page_is_written_while_the_last_one_is_read_and_painted_at_the_tap(monkeypatch: pytest.MonkeyPatch) -> None:
    painting = GeneratedImage(b"jpeg", "image/jpeg", "painter", "r")
    direct, painter = await _painted_by(monkeypatch, AHEAD, painting, **_next_page())
    usual_order = dict(painter.await_args.kwargs)

    ahead = _next_page() | {"prefetched_subject": None, "plan_words": ["Piston", "Flywheel"]}
    written, painter = await _painted_by(monkeypatch, AHEAD, **ahead)
    writer = llm_mod._complete_json
    assert painter.await_count == 0, "nobody has opened a page yet"
    assert {(e["type"], e["word"]) for e in written} == {("planned", "Piston"), ("planned", "Flywheel")}
    assert {call.kwargs["model"] for call in writer.await_args_list} == {DEFAULT_LESSON_MODEL}, "the half-price queue took 50 s and more"
    assert sorted("Flywheel" in json.dumps(call.kwargs["messages"][-1]) for call in writer.await_args_list) == [False, True]
    assert written[-1]["session_spend_estimate"] == pytest.approx(2 * spend.LESSON_WORDS)

    painted, painter = await _painted_by(monkeypatch, AHEAD, painting, plan=written[-1]["plan"], **_next_page())
    assert llm_mod._complete_json.await_count == 0, "it is written already"
    assert dict(painter.await_args.kwargs) == usual_order
    shown = [e.get("stage", e["type"]) for e in painted]
    assert shown == ["click_resolved", "planning", "planning", "generating_image", "final"]
    assert painted[2]["lesson"]["text"] == direct[-1]["lesson"]["text"]
    assert painted[-1]["lesson"] == direct[-1]["lesson"]
    assert painted[-1]["page_title"] == direct[-1]["page_title"]
    assert painted[-1]["prompt_author_model"] == direct[-1]["prompt_author_model"]


async def test_the_meter_counts_what_a_page_costs(monkeypatch: pytest.MonkeyPatch) -> None:
    """The painting and its words. A page that was written ahead has its words already."""
    painter = "openai/gpt-image-2.6/sunburst/edit"
    ahead = _next_page() | {"prefetched_subject": None, "plan_words": ["Piston"]}
    written, _ = await _painted_by(monkeypatch, AHEAD, **ahead)

    async def meter(answer: dict[str, Any], **more: Any) -> float:
        events, _ = await _painted_by(monkeypatch, answer, GeneratedImage(b"jpeg", "image/jpeg", painter, "r"), **more)
        return events[-1]["session_spend_estimate"]

    assert await meter(ANSWER) == pytest.approx(0.035 + spend.LESSON_WORDS)
    assert await meter(AHEAD, plan=written[-1]["plan"], **_next_page()) == pytest.approx(0.035)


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
        return GeneratedImage(b"jpeg", "image/jpeg", "painter", "r")

    monkeypatch.setattr(llm_mod, "_complete_json", write)
    monkeypatch.setattr(image_mod, "generate_image", paint)
    body = GenerateBody(query="How does a steam engine work?", session_id="s1", web_search=False, world_mode=True, plan_next=2, **more)
    return [json.loads(c.decode()[6:]) async for c in _event_stream(body, "t1") if c.startswith(b"data: ")], ask


async def test_the_next_pages_are_written_while_this_one_is_painted(monkeypatch: pytest.MonkeyPatch) -> None:
    await _painted_by(monkeypatch, ANSWER, GeneratedImage(b"jpeg", "image/jpeg", "painter", "r"))
    alone = spend.session_total("s1")
    events, writer = await _with_next_pages(monkeypatch, ANSWER)
    page, *plans = events[[e["type"] for e in events].index("final"):]
    first = page["lesson"]["labels"][:2]
    assert sorted((e["type"], e["word"]) for e in plans) == sorted(("planned", word) for word in first)
    assert all(e["plan"]["scene"] == ANSWER["prompt"] for e in plans)
    assert writer.await_count == 3
    for word, call in zip(first, writer.await_args_list[1:], strict=True):
        asked = json.dumps(call.kwargs["messages"], ensure_ascii=False)
        assert f"Query: {word}" in asked
        assert page["page_title"] in asked and page["lesson"]["text"] in asked, "the writer knows what the reader reads now"
        assert page["lesson"]["scene"] in asked, "and what the picture shows"
    assert spend.session_total("s1") == pytest.approx(alone + 2 * spend.LESSON_WORDS)
    assert [e["session_spend_estimate"] for e in plans] == [spend.session_total("s1")] * 2, "the meter never goes back"


async def test_the_next_pages_of_a_next_page_know_the_whole_way(monkeypatch: pytest.MonkeyPatch) -> None:
    events, writer = await _with_next_pages(monkeypatch, AHEAD, **_next_page())
    assert [e["type"] for e in events][-3:] == ["final", "planned", "planned"]
    asked = json.dumps(writer.await_args_list[-1].kwargs["messages"], ensure_ascii=False)
    assert READ[0]["title"] in asked and AHEAD["page_title"] in asked
    assert SCENE not in asked, "only the last page is described"


async def test_a_reader_who_leaves_stops_the_next_pages(monkeypatch: pytest.MonkeyPatch) -> None:
    stopped: list[str] = []

    async def write(*_args: Any, **_kwargs: Any) -> dict[str, Any]:
        write.calls += 1  # type: ignore[attr-defined]
        if write.calls == 1:  # type: ignore[attr-defined]
            return ANSWER
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            stopped.append("a plan")
            raise
        return ANSWER

    write.calls = 0  # type: ignore[attr-defined]
    monkeypatch.setattr(llm_mod, "_complete_json", write)
    monkeypatch.setattr(image_mod, "generate_image", AsyncMock(return_value=GeneratedImage(b"jpeg", "image/jpeg", "painter", "r")))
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
    plan = dict(page_title="A", text="B", labels=["C"], style="D", scene="a very long picture " * 400)
    with pytest.raises(ValueError, match="scene"):
        GenerateBody(query="q", session_id="s1", plan=plan)
