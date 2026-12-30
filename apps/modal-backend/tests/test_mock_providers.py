"""MOCK_PROVIDERS=1 — the zero-key stack, proven end-to-end.

NOTHING is monkeypatched here: the stream runs through the real generate.py
pipeline, the real provider modules, the real parsers — only the two mock
seams (the fake LLM client + the PIL image cards) stand in for the network.
If these pass with no keys in the environment, a contributor's first clone
works.
"""
from __future__ import annotations

import base64
import io
import json
import sys
from typing import Any
from unittest.mock import MagicMock

import pytest
from PIL import Image

sys.modules.setdefault("modal", MagicMock())

from generate import GenerateBody, _event_stream  # noqa: E402
from providers import llm, mock, pencil, spend  # noqa: E402
from providers.llm.client import DEFAULT_FIRST_PLAN_MODEL  # noqa: E402


@pytest.fixture(autouse=True)
def _mock_mode(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("MOCK_PROVIDERS", "1")
    monkeypatch.delenv("FAL_KEY", raising=False)
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.setenv("PROGRESSIVE_DRAFT", "false")
    spend.reset_for_tests()
    yield
    spend.reset_for_tests()


async def _collect(agen: Any) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    async for chunk in agen:
        text = chunk.decode() if isinstance(chunk, bytes) else chunk
        for block in text.strip().split("\n\n"):
            block = block.strip()
            if block.startswith("data:"):
                events.append(json.loads(block[len("data:") :].strip()))
    return events


def _decodable_jpeg(data_url: str) -> bool:
    assert data_url.startswith("data:image/jpeg;base64,")
    raw = base64.b64decode(data_url.split(",", 1)[1])
    Image.open(io.BytesIO(raw)).verify()
    return True


async def test_query_stream_end_to_end_with_zero_keys() -> None:
    events = await _collect(
        _event_stream(
            GenerateBody(query="a small harbor town", session_id="s1", web_search=False),
            "t1",
        )
    )
    final = next(e for e in events if e["type"] == "final")
    assert _decodable_jpeg(final["image_data_url"])
    assert final["image_model"] == "mock/fresh"
    assert final["page_title"].startswith("Mock page:")
    assert final["session_spend_estimate"] > 0  # the meter runs on mocks too


async def test_tap_stream_resolves_and_renders() -> None:
    seed = await _collect(
        _event_stream(
            GenerateBody(query="a small harbor town", session_id="s2", web_search=False),
            "t1",
        )
    )
    parent = next(e for e in seed if e["type"] == "final")
    events = await _collect(
        _event_stream(
            GenerateBody(
                query="a small harbor town",
                session_id="s2",
                mode="tap",
                web_search=False,
                image=parent["image_data_url"],
                click={"x_pct": 0.5, "y_pct": 0.5},
            ),
            "t2",
        )
    )
    resolved = next(e for e in events if e.get("stage") == "click_resolved")
    assert resolved["subject"]  # the mock client routed the click prompt
    final = next(e for e in events if e["type"] == "final")
    assert _decodable_jpeg(final["image_data_url"])


async def test_mock_determinism() -> None:
    a = mock.mock_image("the same prompt", op="fresh")
    b = mock.mock_image("the same prompt", op="fresh")
    c = mock.mock_image("a different prompt", op="fresh")
    assert a.jpeg_bytes == b.jpeg_bytes
    assert a.jpeg_bytes != c.jpeg_bytes


# ── World/interior routes: the candidates + neighbors prompts through the
# REAL provider functions (parsers and validators run for real; only the model
# reply is canned), steered via the query the prompts embed. ────────────────

_IMG = "data:image/jpeg;base64,AAAA"  # never decoded — the mock ignores images


async def test_candidates_route_validates_and_steers() -> None:
    from providers.llm.click import precompute_click_candidates

    tower = await precompute_click_candidates(_IMG, "A Tall Tower", "a tall stone tower")
    assert 3 <= len(tower) <= 4
    assert all(0.0 <= c.x_pct <= 1.0 and 0.0 <= c.y_pct <= 1.0 for c in tower)
    saliences = [c.salience for c in tower]
    assert saliences == sorted(saliences, reverse=True)
    assert all(c.subject and c.style for c in tower)
    assert tower[0].enter_as == "scene"
    assert tower[0].place_form == "interior"

    district = await precompute_click_candidates(
        _IMG, "The Merchant District", "the merchant district"
    )
    assert district[0].enter_as == "submap"
    assert district[0].place_form == "complex"


async def test_neighbors_route_via_real_propose() -> None:
    from providers.llm.world import propose_neighbors

    out = await propose_neighbors(_IMG, "The Old Keep", "the old keep")
    assert len(out) == 4
    assert all(n.subject for n in out)
    assert len({n.subject.lower() for n in out}) == 4  # _build_neighbors dedupes
    assert all(n.scale in ("component", "peer", "container") for n in out)


async def test_world_routes_deterministic() -> None:
    from providers.llm.click import precompute_click_candidates
    from providers.llm.world import propose_neighbors

    a = await precompute_click_candidates(_IMG, "A Tall Tower", "a tall stone tower")
    b = await precompute_click_candidates(_IMG, "A Tall Tower", "a tall stone tower")
    assert a == b
    n1 = await propose_neighbors(_IMG, "The Old Keep", "the old keep")
    n2 = await propose_neighbors(_IMG, "The Old Keep", "the old keep")
    assert n1 == n2


def _q(query: str) -> str:
    """Wrap a query in the prompts' template — since the no-template default
    landed, ONLY a parsed user query can steer, so the matrix goes through
    the same channel the specs use."""
    return f"page titled 'X' (user query: '{query}'). tail"


def test_classifier_matrix() -> None:
    assert mock._classify(_q("The Clock Tower")) == ("scene", "interior")
    assert mock._classify(_q("a smoky tavern by the docks")) == ("scene", "interior")
    assert mock._classify(_q("a market district")) == ("submap", "complex")
    assert mock._classify(_q("the harbor gate")) == ("submap", "complex")
    assert mock._classify(_q("a wooded valley")) == ("scene", "landscape")
    assert mock._classify(_q("the palace garden")) == ("scene", "landscape")
    assert mock._classify(_q("photosynthesis")) == ("explainer", "")
    # Embedded-quote narrowing: the real prompts' STATIC text names tower /
    # harbor / forest as examples — only the quoted title/query may steer.
    assert mock._classify(
        "page titled 'Photosynthesis' (user query: 'how leaves work'). "
        "Examples: a tower, a harbor, a forest."
    ) == ("explainer", "")


def test_click_route_default_stays_byte_identical() -> None:
    system = (
        "You examine a generated illustration of the page titled 'Photosynthesis' "
        "(user query: 'how leaves work'). A red crosshair marks the click."
    )
    user = "Look at the red crosshair marker on the image."
    subject = mock._SUBJECTS[mock._h(system[:120], user[:200]) % len(mock._SUBJECTS)]
    # The exact pre-world reply: enter_as explainer, NO place_form key.
    assert mock._route(system, user) == json.dumps(
        {
            "subject": subject,
            "style": "hand-inked map, sepia, fine linework",
            "subject_context": f"{subject}, a notable place in this scene",
            "groundable": True,
            "confidence": 0.9,
            "enter_as": "explainer",
        }
    )


async def test_click_route_steers_enter_as_and_place_form() -> None:
    from providers.llm.click import click_to_subject

    res = await click_to_subject(
        _IMG, 0.5, 0.5, parent_title="A Tall Tower", parent_query="a tall stone tower"
    )
    assert res.enter_as == "scene"
    assert res.place_form == "interior"


async def test_apostrophes_survive_template_extraction() -> None:
    """"the smith's tavern": a lazy/char-class quote match truncates at the
    possessive, drops "tavern", and the spec silently classifies default —
    the template-anchored regex must keep the trigger word, on BOTH routes."""
    from providers.llm.click import click_to_subject, precompute_click_candidates

    res = await click_to_subject(
        _IMG,
        0.5,
        0.5,
        parent_title="The Smith's Tavern",
        parent_query="the smith's tavern",
    )
    assert res.enter_as == "scene"
    assert res.place_form == "interior"

    cands = await precompute_click_candidates(
        _IMG, "The Smith's Tavern", "the smith's tavern"
    )
    assert cands[0].enter_as == "scene"
    assert cands[0].place_form == "interior"

    # An apostrophe in the title must not eat the query: the district word
    # still steers.
    district = await precompute_click_candidates(
        _IMG, "The Weaver's Row", "the cloth district"
    )
    assert district[0].enter_as == "submap"
    assert district[0].place_form == "complex"


def test_classifier_steers_on_the_query_ONLY() -> None:
    """The user query is the ONE channel a spec controls, so it is the only
    text that steers — live-caught: mock-minted page titles are hash-picked
    from _SUBJECTS and leak trigger words of their own (a "market district"
    query rolled interior off its own title). Title words must NOT steer."""
    # Title carries an interior word; the query says district → the QUERY wins.
    assert mock._classify(
        "page titled 'The Bell Tower' (user query: 'the old district'). x"
    ) == ("submap", "complex")
    # And the reverse: a district-ish title cannot demote a tower query.
    assert mock._classify(
        "page titled 'The Old District' (user query: 'the bell tower'). x"
    ) == ("scene", "interior")
    # Inner apostrophes in the query survive extraction; the static tail
    # after the template (naming a market district) is still excluded.
    assert mock._classify(
        "page titled 'The Smith's Tavern' (user query: 'the smith's tavern'). "
        "Examples: a market district."
    ) == ("scene", "interior")


def test_classifier_multiline_title_and_no_template() -> None:
    """Live-caught (second spec run): TAP pages get mock titles embedding the
    composed planner text — newlines included — and a non-DOTALL template
    died on the newline, sending _classify into a full-prompt scan where the
    static examples classified everything interior. Pins: (a) multiline
    titles still parse and the QUERY steers; (b) with NO template at all the
    result is the neutral default, never a raw-prompt scan."""
    assert mock._classify(
        "page titled 'Mock page: Query: The Harbor Gate\n\nParent page "
        "(anchor)' (user query: 'a market district'). Examples: a tower."
    ) == ("submap", "complex")
    assert mock._classify(
        "no template here at all. Examples: a tower, house, temple."
    ) == ("explainer", "")


async def test_a_question_gets_words_and_a_place_gets_none() -> None:
    """The free stack has both kinds of pages, so the browser tests can read a book."""
    page = await llm.plan_page("How does a steam engine work?", web_search=False, render_mode="first_page")
    assert page.lesson and page.lesson.labels == ["Part 1.1", "Part 1.2", "Part 1.3"]
    trail = [{"title": page.page_title, "text": page.lesson.text, "labels": page.lesson.labels}]
    deeper = await llm.plan_page("Part 1.2", web_search=False, trail=trail, last_page="data:image/jpeg;base64,YQ==")
    assert "Part 1.2" in llm.lesson_reference(deeper) and not llm.lesson_reference(page)
    assert deeper.lesson and deeper.lesson.labels[0] == "Part 2.1"
    assert deeper.lesson.text != page.lesson.text
    for wish in ("a quiet harbour at dawn", "an old stone tower"):
        assert (await llm.plan_page(wish, web_search=False, render_mode="first_page")).lesson is None


async def test_the_first_page_is_drawn_by_the_second_hand() -> None:
    told: list[Any] = []
    plan = await llm.plan_page(
        "How does a steam engine work?", web_search=False, render_mode="first_page", draws=True, on_words=told.append
    )
    assert plan.lesson is not None and pencil.drawn(plan.lesson.drawing)
    assert all(label in plan.lesson.drawing for label in plan.lesson.labels)
    assert told[0].lesson.text == plan.lesson.text and not told[0].lesson.drawing, "the words come first"
    assert plan.author == DEFAULT_FIRST_PLAN_MODEL


async def test_mock_error_lever_raises() -> None:
    with pytest.raises(RuntimeError, match="MOCK_ERROR"):
        await mock.mock_llm_client().chat.completions.create(
            messages=[{"role": "user", "content": "please mock_error now"}]
        )


async def test_mock_error_reaches_sse_error_frame(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The lever's whole point: the forced failure propagates through
    _complete_json into generate.py's except-handler and comes out as the
    REAL friendly SSE error frame (#153)."""
    # Pin the flag: with FRIENDLY_ERRORS off, the frame carries no `detail`
    # key, so `err.get("detail", "") == ""` would let ANY error false-pass.
    monkeypatch.setenv("FRIENDLY_ERRORS", "true")
    events = await _collect(
        _event_stream(
            GenerateBody(query="mock_error town", session_id="s-err", web_search=False),
            "t-err",
        )
    )
    err = next(e for e in events if e["type"] == "error")
    # Friendly frames put the exception text in `detail`, raw frames in
    # `message` — checking both keeps the assertion honest under either shape.
    assert ("MOCK_ERROR" in err.get("detail", "")) or (
        "MOCK_ERROR" in err.get("message", "")
    )


async def test_expand_pan_and_zoomout_are_gated() -> None:
    """Live-caught 2026-07-20: expand_image was the one image op WITHOUT the
    mock gate, so EXPAND_MAP_PAN "mock" stacks billed real BRIA calls per
    Around click. The fixture deletes FAL_KEY, so any regression re-raises
    the key-missing error here instead of billing anyone."""
    from providers.image_edit import expand_image, expand_image_zoomout

    src = mock.mock_image("seed", op="fresh")
    data_url = "data:image/jpeg;base64," + base64.b64encode(src.jpeg_bytes).decode()

    pan = await expand_image(data_url, "west")
    assert pan.model == "mock/expand"
    Image.open(io.BytesIO(pan.jpeg_bytes)).verify()

    out = await expand_image_zoomout(data_url, factor=3.0, prompt="ink map")
    assert out.model == "mock/zoomout"
    Image.open(io.BytesIO(out.jpeg_bytes)).verify()


async def test_animate_is_gated_and_returns_a_playable_clip() -> None:
    """Finding #7 from the 2026-07-20 ledger, same class as the expand hole:
    Animate had no mock gate. The fixture deletes FAL_KEY, so a regression
    re-raises the key-missing error. The payload must be a VALID mp4 — the
    client hands it straight to <video src>."""
    from providers.video import animate_image

    src = mock.mock_image("seed", op="fresh")
    data_url = "data:image/jpeg;base64," + base64.b64encode(src.jpeg_bytes).decode()

    clip = await animate_image(image_data_url=data_url, prompt="gentle drift")
    assert clip.model == "mock/animate"
    assert clip.video_url.startswith("data:video/mp4;base64,")
    raw = base64.b64decode(clip.video_url.split(",", 1)[1])
    # ftyp box at offset 4 = the mp4 magic; enough to prove it's not junk.
    assert raw[4:8] == b"ftyp"


async def test_segment_sam3_flag_respects_mock(monkeypatch: pytest.MonkeyPatch) -> None:
    """SEGMENTER_PROVIDER=sam3_fal is one paid fal call PER LABEL — under mock
    it must reroute to the VLM arm (which rides the mocked llm client)."""
    from providers import segmenter

    monkeypatch.setenv("SEGMENTER_PROVIDER", "sam3_fal")
    called = {"sam3": False}

    async def _boom(*a: Any, **k: Any) -> list[Any]:
        called["sam3"] = True
        raise AssertionError("sam3 path must not run under mock")

    monkeypatch.setattr(segmenter, "_segment_sam3", _boom)
    out = await segmenter.segment(
        mock.mock_image("seed", op="fresh").jpeg_bytes, ["tower"]
    )
    assert called["sam3"] is False
    assert isinstance(out, list)
