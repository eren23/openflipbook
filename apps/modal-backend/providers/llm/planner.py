"""Page planning (plan_page + its prompt clauses/citations) and the
prompt-polish helpers (motion rewrite, edit/fill polish). Moved verbatim from
the old providers/llm.py.

`_client` / `_complete_json` are called through the package namespace
(`_llm.*`) so tests that monkeypatch them on `providers.llm` still intercept.
"""

from __future__ import annotations

import asyncio
import contextlib
import dataclasses
import functools
import json
import os
import re
from collections.abc import Awaitable, Callable, Iterator
from dataclasses import dataclass
from typing import Any

from obs import log
from providers import llm as _llm
from providers import pencil

from .client import (
    _drawing_model,
    _first_plan_model,
    _log_cache_usage,
    _reasoning_extra,
    _system_message,
    _text_model,
    _vlm_model,
    _web_plugin_extra,
)


@dataclass
class Citation:
    url: str
    title: str | None = None


@dataclass
class Lesson:
    """The words of a page that explains. The planner decides them once. The picture, the
    text under it, the words to tap and the next page all use these."""

    text: str
    labels: list[str]  # the only words in the picture, the most interesting one first
    style: str  # one look for the whole book
    drawing: str = ""  # the pencil plan of the picture, one command on each line (providers/pencil.py)


@dataclass
class PagePlan:
    page_title: str
    prompt: str
    facts: list[str]
    sources: list[Citation]
    place: bool = False  # a typed place: its picture is the land itself, and `facts` are its landmarks
    lesson: Lesson | None = None
    same: str = ""  # the opened thing as the last page draws it, from a writer who saw that page
    view: str = ""  # how the new drawing looks at it
    author: str = ""  # the model that wrote it


PLAN_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "page_title": {"type": "string"},
        "prompt": {"type": "string"},
        "facts": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["page_title", "prompt"],
}
_LESSON_KEYS: dict[str, Any] = {
    "news": {"type": "boolean"},
    "page_title": {"type": "string"},
    "text": {"type": "string"},
    "labels": {"type": "array", "items": {"type": "string"}},
    "style": {"type": "string"},
    "prompt": {"type": "string"},
}
_DRAWING_KEY: dict[str, Any] = {"drawing": {"type": "array", "items": {"type": "string"}}}


def _lesson_schema(*, first: bool, seen: bool, draws: bool) -> dict[str, Any]:
    """The answer of the writer. `first`: a typed text, which can be a place. `seen`: the
    writer knows the last page. `draws`: a pencil plan in place of an order in words."""
    words = {key: kind for key, kind in _LESSON_KEYS.items() if key != "prompt"}
    picture = _DRAWING_KEY if draws else {"prompt": _LESSON_KEYS["prompt"]}
    if first:
        # A place has no words of a lesson, so only the title is always there.
        facts = PLAN_SCHEMA["properties"]["facts"]
        keys = {"place": {"type": "boolean"}, **words, **picture, "prompt": {"type": "string"}, "facts": facts}
        return _object(keys, ["place", "page_title"])
    text = {"type": "string"}
    keys = {**words, **({"same": text, "view": text} if seen else {}), **picture}
    needed = [key for key in keys if key not in ("news", "style")]
    return _object({"tapped": text, **keys}, ["tapped", *needed]) if seen else _object(keys, needed)


def _object(keys: dict[str, Any], required: list[str]) -> dict[str, Any]:
    return {"type": "object", "properties": keys, "required": required}


MAX_LABELS = 6
MAX_DRAWING = 12000
_LESSON = (
    "You write and draw one page of an illustrated book that explains things to a "
    "curious reader who knows nothing about the subject yet. One page explains ONE "
    "idea. Return JSON with these keys, in this order:\n"
    "news: true only if the right answer depends on something that may have changed in "
    "the last two years: news, prices, records, laws, versions, or who holds an office.\n"
    "page_title: 2 to 6 words.\n"
    "text: 2 or 3 short sentences, together 25 to 45 words. They answer the query "
    "directly: what happens, and what makes it happen. Every statement is true, also about "
    "an invented subject: leave out what you are not sure of, and repeat no popular mistake. "
    "Plain words. Explain a term of the trade in the same sentence, or leave it out. Say "
    "nothing about the drawing.\n"
    "labels: 3 to 6 things that one can point at in the drawing: its parts, or its steps "
    "in their order. They say the same as the text, in words that a child of twelve "
    "knows: no term that the text does not use. Each has 1 to 3 words, with a capital "
    "only at the start, and no two are alike. Each one is worth a page of its own. If "
    "they are not steps, the one that a reader wants to open next comes first.\n"
    "style: <=25 words: the art medium, the line, the colors and the paper. A beautiful "
    "printed book, drawn by hand, in a medium that fits the subject. No photo, no 3D "
    "render. All pages of this book get this look.\n"
)
_PICTURE_IN_WORDS = (
    "prompt: <=130 words: the one drawing that makes this idea clear at a glance. Choose "
    "the form that shows it best: a cutaway, the steps of a process in order, a close-up "
    "of a small part, two states side by side, or a scene with cause and effect. Say what "
    "stands where and how large, and what the arrows show. Few things, large and clear, "
    "and everything that is drawn is correct. Each label names something that is easy to "
    "see, with quiet space beside it. Do not mention a title, words, letters, numbers or "
    "formulas here: the labels are added later.\n"
)
_ONLY_JSON = "Do not include any text outside the JSON."
_DRAW_THE_WORDS = (
    "You draw the pencil plan for one page of an illustrated book that explains things to a "
    "curious reader who knows nothing about the subject yet. The words of this page are "
    "printed already: its title, its text and its labels. The plan shows what the text says. "
    "A detail of the text that is not true stays out of the plan. Return JSON with this key:\n"
)
_FIRST_PAGE = (
    "First decide if the query names or describes a PLACE that one could visit: a "
    "town, harbor, castle, island, valley, kingdom, park, station or planet. A "
    "question, a process, a thing, a person, an event or an idea is no place, also "
    "when a place is mentioned in it. Add the key `place` (true or false) to the "
    "JSON.\n"
    "If `place` is true, design no explainer page. Design the land itself, seen "
    "from high above, because people will walk in it later. prompt: <=150 words: "
    "its 6 to 10 landmarks and where each one stands in the picture (left, middle, "
    "right, back, front), the roads, coast or river that connect them, the "
    "material and color of the walls and roofs of its ordinary houses, the season, "
    "and one art medium. A landmark is a building or a natural thing that stands "
    "still. Each one is there once and looks different from the others. A large "
    "land like a kingdom or a planet becomes one compact land with one town, so "
    "that one can walk from each landmark to the next one. A well-known place "
    "keeps what makes it recognizable. No creatures, no persons and no lettering. "
    "facts: the landmarks, each as `name: what it looks like, in <=10 words`.\n"
    "If `place` is false: "
)


def _spatial_anchor_clause(render_mode: str | None, surroundings: str | None) -> str:
    """World Mode spatial anchor: keep the entered place's neighbours where the
    parent map had them. Empty unless we're entering a place AND the resolver
    reported surroundings — so classic + explainer pages are unaffected."""
    rmode = (render_mode or "explainer").lower()
    if rmode not in ("place_scene", "place_submap"):
        return ""
    if not surroundings or not surroundings.strip():
        return ""
    return (
        "SPATIAL ANCHOR (CRITICAL): you are entering this exact spot on the "
        "parent map — keep its neighbours where they are: "
        f"{surroundings.strip()}. Place these surrounding features in the same "
        "relative directions so the view continues the established map rather "
        "than inventing a new layout."
    )


def _render_base_instruction(
    render_mode: str | None, *, label_free: bool = False, draws: bool = False
) -> str:
    """The opening planner instruction, keyed by World Mode render mode.

    `place_scene` → an immersive scene the reader steps into (no diagram
    labels); `place_submap` → a closer cartographic map of a sub-area;
    `explainer` (default, and every classic non-world call) → a page that
    explains, with a `Lesson`. `label_free` (DOM-labels mode,
    suppress_map_labels) asks for a picture of a world with NO baked text:
    names ride a client overlay.
    """
    rmode = (render_mode or "explainer").lower()
    if rmode == "place_scene":
        return (
            "You design an illustrated SCENE the reader has just stepped into — "
            "a place to BE, not a diagram. Return JSON with keys: page_title "
            "(<=8 words, the place's name), prompt (<=120 words describing the "
            "view as if you just walked in — architecture, materials, light, "
            "weather, depth, and the people/creatures and goings-on, as one "
            "coherent illustrated scene with NO callout labels, annotation "
            "lines, or diagram arrows), facts (3-6 short sensory or landmark "
            "details a visitor would notice). Do not include any text outside "
            "the JSON."
        )
    if rmode == "place_submap":
        named = (
            "laid out clearly but NOT named in the image — no lettering, no "
            "text, no cartouches; the interface overlays names separately"
            if label_free
            else "laid out and named"
        )
        return (
            "You design a closer MAP of just this district/area — a zoom of the "
            "parent map into this region, in the same cartographic style. Return "
            "JSON with keys: page_title (<=8 words, the area's name), prompt "
            "(<=120 words describing an illustrated map of this sub-area — its "
            f"streets, sub-districts and landmarks {named}, drawn as a "
            "map and not a scene), facts (3-6 named sub-areas or landmarks shown "
            "on the map). Do not include any text outside the JSON."
        )
    if rmode == "scale_parent":
        return (
            "You design the WIDER VIEW that CONTAINS this place — one scale step "
            "OUT (a city as one district of its region; a planet as one dot in its "
            "star system). Return JSON with keys: page_title (<=8 words, the "
            "container's name), prompt (<=120 words describing the containing "
            "frame, with the SOURCE placed as a small but recognizable sub-region "
            "near its centre — the EXACT same palette, art medium and style, a "
            "wider view of the SAME world and NOT a new invention), facts (3-6 "
            "named sibling areas or landmarks that share this container). Do not "
            "include any text outside the JSON."
        )
    if not label_free:
        return _LESSON + (pencil.DRAWING if draws else _PICTURE_IN_WORDS) + _ONLY_JSON
    return (
        "You design a visual-explainer page for a given user query. Return "
        "JSON with keys: page_title (<=8 words, title case), prompt (<=120 "
        "words, a rich description of a single illustrated image suitable "
        "for an image model — include layout hints but NO text in the "
        "image: no labels, lettering, annotations or callouts; the "
        "interface overlays names separately), facts (list of 3-6 short "
        "factual details the illustration should depict). Do not include "
        "any text outside the JSON."
    )


_PLAN_USER_CLOSERS: dict[str, str] = {
    "place_scene": (
        "Paint the scene as if the reader just stepped into it. Keep it "
        "readable at 1280x720."
    ),
    "place_submap": (
        "Draw the district map. Keep the labels readable at 1280x720."
    ),
    "scale_parent": (
        "Draw the containing frame with the source as a small central "
        "sub-region. Keep the same art medium; readable at 1280x720."
    ),
    "first_page": "Design the first picture.",
}
_DEFAULT_PLAN_USER_CLOSER = (
    "Design the illustrated page. Keep the layout readable at 1280x720."
)


def _has_parent_frame(
    parent_title: str | None,
    parent_query: str | None,
    subject_context: str | None,
) -> bool:
    return bool(
        (parent_title and parent_title.strip())
        or (parent_query and parent_query.strip())
        or (subject_context and subject_context.strip())
    )


def _domain_lock_clause(
    parent_title: str | None,
    parent_query: str | None,
    subject_context: str | None,
) -> str:
    if not _has_parent_frame(parent_title, parent_query, subject_context):
        return ""
    anchor = subject_context.strip() if subject_context else ""
    parent = (parent_title or parent_query or "").strip()
    clause = (
        "DOMAIN LOCK (CRITICAL): the user is exploring this subject AS A "
        f'CHILD of the parent page "{parent}". The page you design '
        "MUST stay in the parent's domain — do NOT drift to a different "
        "field even if web search surfaces a more popular meaning of "
        "the subject phrase."
    )
    if anchor:
        clause += (
            f" Treat this as the authoritative definition of the "
            f'subject in this domain: "{anchor}". Every fact, label, '
            "and callout you produce MUST be consistent with that "
            "definition. If a web-search result contradicts the "
            "definition, ignore it."
        )
    return clause


def _build_plan_system_prompt(
    *,
    rmode: str,
    label_free: bool,
    style_anchor: str | None,
    output_locale: str | None,
    parent_title: str | None,
    parent_query: str | None,
    subject_context: str | None,
    world_context: list[dict[str, Any]] | None,
    surroundings: str | None,
    draws: bool = False,
) -> str:
    base = _render_base_instruction(rmode, label_free=label_free, draws=draws)
    system_parts = [_FIRST_PAGE + base if rmode == "first_page" else base]
    domain_clause = _domain_lock_clause(parent_title, parent_query, subject_context)
    if domain_clause:
        system_parts.append(domain_clause)
    if style_anchor and not draws:  # a pencil plan has no medium: the painter gets the style
        system_parts.append(
            "VISUAL STYLE / MEDIUM LOCK (CRITICAL): the new illustration MUST be "
            f'drawn in this exact style — "{style_anchor}". Match the art '
            "MEDIUM above all (engraving, woodcut, ink line-work, watercolour, "
            "flat infographic, blueprint, etc.), plus its palette, line work, "
            "level of stylization and perspective. Do NOT switch to a different "
            "medium — never photorealism, a 3D render, or isometric line-art — "
            "however much the subject (a building interior, a portrait) might "
            "invite it. Begin the `prompt` with a leading clause that NAMES the "
            'medium explicitly (e.g. "Hand-drawn engraving with cross-hatching '
            'and sepia ink, ..."), and END the prompt with a one-line lock like '
            '"Rendered strictly as <medium> — not photoreal, not 3D, not '
            'isometric line-art." so the image model cannot drift.'
        )
    if output_locale and output_locale.lower() not in ("en", "auto", ""):
        system_parts.append(
            "OUTPUT LANGUAGE LOCK (CRITICAL): `page_title`, `text` and every entry "
            f"in `labels` and `facts` MUST be written in language code '{output_locale}'. The "
            "image-gen prompt itself stays in English (the renderer is "
            "English-trained), BUT it MUST instruct the renderer to draw all "
            "in-image labels, callouts, and on-page text in "
            f"'{output_locale}'. Include a sentence like \"All labels, "
            "callouts, and text inside the illustration are written in "
            f'{output_locale}." near the start of the prompt.'
        )
    anchor_clause = _spatial_anchor_clause(rmode, surroundings)
    if anchor_clause:
        system_parts.append(anchor_clause)
    world_clause = _format_world_context_clause(world_context)
    if world_clause:
        system_parts.append(world_clause)
        if rmode == "place_scene":
            system_parts.append(
                "KNOWN PLACE RULE: when describing a place already in the "
                "world context, follow its stored appearance strictly. Do not "
                "invent new domes, wings, towers, spires, or material changes."
            )
    return " ".join(system_parts)


def _already_read(trail: list[dict[str, Any]]) -> str:
    """What the reader knows when this page opens, so that the page can go on from there."""
    pages = "\n".join(
        f"{n}. {page['title']}: {page['text']} (labels: {', '.join(page.get('labels') or [])})"
        for n, page in enumerate(trail, 1)
    )
    return (
        f"The reader has already read these pages, the last one just now:\n{pages}\n"
        "The query is what the reader opened on the last page. Explain exactly this, one "
        "level deeper: what it is made of, how it works inside, or why it happens. The "
        "reader must learn something new: repeat no sentence, no fact and no drawing from "
        "the pages above. Draw at another scale than the last page: closer, cut open, or "
        "one moment in slow steps. The labels are new too."
    )


IN_THE_RING = "the thing in the red ring"  # the query of a tap in the picture


def _last_page_seen(query: str, ring: bool, picture: bool, drawing: str, draws: bool) -> str:
    """What the writer does with the last page: its picture, its pencil plan or both. Three
    decisions come out of it: which thing was opened, how it looks there, and what the new
    drawing does differently."""
    key = "drawing" if draws else "prompt"
    seen = "The attached picture is the last page, as the reader sees it. " if picture else ""
    if drawing:
        seen += f"The last page was painted over this pencil plan:\n{drawing}\n"
    opened = (
        "The reader tapped the spot in the red ring. The query is the thing under the middle "
        "of this ring. On a label it is the thing that the label names, and on empty paper "
        "it is the nearest thing."
        if ring
        else f'The query is the thing with the label "{query}".'
    )
    return (
        f"{seen}{opened}\n"
        "Put one more key FIRST in the JSON, before all others. tapped: <=8 words: this "
        "thing. The whole page is about exactly this thing.\n"
        "The new page shows the SAME thing, so that the reader knows it again at once: the "
        "same shape, material, colors and number of parts, joined to the same things. If the "
        "last page and your knowledge of the usual form differ, the last page wins.\n"
        f"Add two more keys, right before `{key}`:\n"
        "same: <=40 words: this thing exactly as the last page draws it: its shape, its "
        "material, its colors, how many there are, and what it is joined to.\n"
        "view: <=15 words: how the new drawing looks at this thing. It is clearly another "
        "view than the last page: a small part of it very close, from another side, cut open "
        "another way, or one moment in slow steps.\n"
        f"In `{key}`, draw this thing with these features in this view."
    )


def _build_plan_user_prompt(
    *,
    query: str,
    rmode: str,
    web_search: bool,
    style_anchor: str | None,
    parent_title: str | None,
    parent_query: str | None,
    subject_context: str | None,
    trail: list[dict[str, Any]] | None = None,
    seen: str = "",
) -> str:
    # Web-search benefits hugely from a parent-anchored query. "Memory Bank"
    # alone hits Cursor docs; "Memory Bank SAM 2 video segmentation" lands
    # on the right paper. We compose a search hint here rather than mutating
    # `query` so the planner's title still reflects the user's click target.
    user_parts = [f"Query: {query}"]
    if _has_parent_frame(parent_title, parent_query, subject_context):
        parent_label = (parent_title or parent_query or "").strip()
        if parent_label:
            user_parts.append(
                f"Parent page (anchor — do NOT drift away from this domain): "
                f'"{parent_label}".'
            )
        if subject_context and subject_context.strip():
            user_parts.append(
                f"Authoritative definition of the subject: "
                f"{subject_context.strip()}"
            )
        if web_search and parent_label:
            # Bias the web-search hop toward the parent's domain.
            user_parts.append(
                "When using web search, search for the subject AS IT "
                f'PERTAINS TO "{parent_label}" — not the popular meaning '
                "of the phrase in unrelated fields."
            )
    if trail:
        user_parts.append("\n".join(filter(None, (_already_read(trail), seen))))
    user_parts.append(_PLAN_USER_CLOSERS.get(rmode, _DEFAULT_PLAN_USER_CLOSER))
    user = "\n\n".join(user_parts)
    if style_anchor:
        user += f"\n\nVisual style to preserve verbatim: {style_anchor}"
    return user


def _lesson_from(parsed: dict[str, Any], style_anchor: str | None) -> Lesson | None:
    """The words of the page, or None when the model gave no text."""
    text = " ".join(str(parsed.get("text") or "").split())[:600]
    if not text:
        return None
    raw = parsed.get("labels")
    labels: dict[str, str] = {}
    for label in raw if isinstance(raw, list) else []:
        words = str(label).split()
        if 1 <= len(words) <= 3 and len(" ".join(words)) <= 32:
            labels.setdefault(" ".join(words).lower(), " ".join(words))
    style = style_anchor or " ".join(str(parsed.get("style") or "").split())[:300]
    return Lesson(text, list(labels.values())[:MAX_LABELS], style, _drawing_from(parsed.get("drawing")))


def _drawing_from(raw: Any) -> str:
    lines = [" ".join(line.split()) for line in raw if isinstance(line, str)] if isinstance(raw, list) else []
    return "\n".join(lines)[:MAX_DRAWING]


_STRING = re.compile(r'"(?:[^"\\]|\\.)*"')


def drawing_so_far(raw: str) -> str:
    """The finished lines of a pencil plan in an answer that is still being written."""
    lines = []
    for string in _STRING.findall(raw.partition('"drawing"')[2].partition("[")[2]):
        with contextlib.suppress(ValueError):
            lines.append(json.loads(string))
    return _drawing_from(lines)


def first_words(raw: str) -> dict[str, Any] | None:
    """Title, text and labels of an answer that is still being written. None for a place."""
    labels = re.search(r'"labels"\s*:\s*\[[^\]]*\]', raw)
    if labels is None or "{" not in raw:
        return None
    try:
        parsed = json.loads(raw[raw.index("{") : labels.end()] + "}")
    except ValueError:
        return None
    return None if parsed.get("place") else parsed


def _early_words(
    on_words: Callable[[PagePlan], None], style_anchor: str | None, *, last: bool
) -> Callable[[str], None]:
    """Reads an answer while it is written. It tells the words of the page once, and after
    them each new line of the drawing. `last` is false when a second answer from the web
    follows for news."""
    draw: Callable[[str], None] | None = None

    def listen(raw: str) -> None:
        nonlocal draw
        if draw is None:
            words = first_words(raw)
            if not words or (words.get("news") is True and not last):
                return
            lesson = _lesson_from(words, style_anchor)
            if lesson is None:
                return
            plan = PagePlan(str(words.get("page_title") or ""), "", [], [], lesson=lesson)
            on_words(plan)
            draw = _each_line(on_words, plan)
        draw(raw)

    return listen


def _each_line(tell: Callable[[PagePlan], None], plan: PagePlan) -> Callable[[str], None]:
    """Reads an answer while it is written. It tells each new line of the drawing."""

    def listen(raw: str) -> None:
        nonlocal plan
        assert plan.lesson is not None
        drawing = drawing_so_far(raw)
        if len(drawing) > len(plan.lesson.drawing):
            plan = _with_drawing(plan, drawing)
            tell(plan)

    return listen


def _with_drawing(plan: PagePlan, drawing: str) -> PagePlan:
    assert plan.lesson is not None
    return dataclasses.replace(plan, lesson=dataclasses.replace(plan.lesson, drawing=drawing))


def plan_wire(plan: PagePlan) -> dict[str, Any]:
    """A page that is written and not painted yet, for the browser. `plan_from` reads it again."""
    words = dataclasses.asdict(plan.lesson) if plan.lesson else {}
    return words | {key: getattr(plan, key) for key in ("page_title", "prompt", "same", "view", "author")}


def plan_from(written: dict[str, Any]) -> PagePlan:
    """The plan in the answer of `plan_wire`."""
    words = Lesson(**{field.name: written[field.name] for field in dataclasses.fields(Lesson)})
    rest = {key: written[key] for key in ("page_title", "prompt", "same", "view", "author")}
    return PagePlan(facts=[], sources=[], lesson=words, **rest)


def lesson_wire(plan: PagePlan) -> dict[str, Any]:
    """The field of an event that carries the words of a page to the browser."""
    return {"lesson": dataclasses.asdict(plan.lesson)} if plan.lesson else {}


def lesson_picture(plan: PagePlan) -> str:
    """The order for the painter of a page that explains."""
    assert plan.lesson is not None
    style = f"Style: {plan.lesson.style}\n\n" if plan.lesson.style else ""
    scene = f"{plan.prompt or f'The picture explains this: {plan.page_title}. {plan.lesson.text}'}\n\n"
    if pencil.drawn(plan.lesson.drawing):
        # The plan says it all. A harmless text can wake the safety filter of the painter:
        # it refused "Anatomy of a Key" for its cuts, its blade and its grip.
        scene = ""
    if not plan.lesson.labels:
        return f"{style}{scene}No words, letters or numbers in the picture."
    return (
        f"{style}{scene}These labels are the only words in the picture. Write each "
        "one once, letter by letter as it is given here, large enough to read, beside the "
        "thing that it names, with a thin line to it:\n- " + "\n- ".join(plan.lesson.labels)
    )


def lesson_reference(plan: PagePlan, *, drawn: bool = False, seen: bool = True) -> str:
    """What the painter does with the pictures: with `drawn` the pencil plan is the first one,
    and with `seen` the last page is the last one. Empty when there is nothing to say."""
    if drawn:
        assert plan.lesson is not None
        things = "; ".join(pencil.things(plan.lesson.drawing))
        named = f"The shapes of the plan, from back to front, are: {things}. These names are for you: do not write them.\n\n"
        return pencil.PAINT_OVER + (named if things else "") + (_the_page_before(plan) if seen else "")
    if not plan.same:
        return ""
    return (
        "Image 1 is the page that the reader comes from. The new picture shows one thing of "
        f"it: {plan.same} It is the same thing: keep its shape, its material, its colors and "
        "its parts, drawn by the same hand. But it is a new drawing with another view: "
        f"{plan.view} Do not repeat the composition of image 1, and take none of its words.\n\n"
    )


def quiet_order(plan: PagePlan) -> str:
    """The order for a painter whose safety filter refused the page. It names nothing of the
    subject: the plan shows the things, and it has the words."""
    style = f"Style: {plan.lesson.style}\n\n" if plan.lesson and plan.lesson.style else ""
    return f"{style}Write the words of the plan, each one once and letter by letter, and no other words."


def _the_page_before(plan: PagePlan) -> str:
    return (
        "Image 2 is the page that the reader comes from. You painted it too: the same hand, "
        f"the same colors and the same paper. The new picture shows one thing of it: {plan.same} "
        "It is the same thing, so it keeps its material, its colors and its parts. Take none of "
        "the words of image 2 and nothing of its composition.\n\n"
    )


def _sentence(value: Any, most: int) -> str:
    words = " ".join(str(value or "").split())[:most].rstrip(". ")
    return f"{words}." if words else ""


def _with_picture(user: str, picture: str | None) -> Any:
    if not picture:
        return user
    return [{"type": "text", "text": user}, {"type": "image_url", "image_url": {"url": picture}}]


async def _ask_planner(
    system: str,
    user: str,
    picture: str | None,
    schema: dict[str, Any] | None,
    effort: str,
    on_text: Callable[[str], None] | None,
    *,
    text_model: str,
    online: bool,
    draws: bool = False,
) -> tuple[dict[str, Any], list[Any]]:
    """One plan, and the raw answer with the pages of a web search."""
    from obs import span

    response_sink: list[Any] = []
    async with span("planner.plan_page", model=text_model, web_search=online) as ctx:
        parsed = await _llm._complete_json(
            model=text_model,
            messages=[
                _system_message(system),
                {"role": "user", "content": _with_picture(user, picture)},
            ],
            schema=schema,
            schema_name="page_plan",
            temperature=0.7,
            # 900 was sized for gemini-3-flash-preview; 3.7-flash pretty-prints
            # past it (live 2026-08-26: finish_reason=length -> salvage -> the
            # page title fell back to the raw query). Headroom is ~$0.001/plan.
            # A pencil plan has about 1500 tokens, and the longest one of 40 had 2700.
            max_tokens=5000 if draws else 1400,
            extra_body=_web_plugin_extra(text_model, online=online) | _reasoning_extra(effort) or None,
            span_ctx=ctx,
            response_sink=response_sink,
            on_text=on_text,
        )
    return parsed, response_sink


class _Expert:
    """Draws a page whose words another writer decides. It starts as soon as they are known,
    so the reader has something to read while it thinks."""

    def __init__(self, tell: Callable[[PagePlan], None] | None) -> None:
        self.model, self.tell = _first_plan_model(), tell
        self.work: asyncio.Task[str] | None = None

    def hear(self, plan: PagePlan) -> None:
        """The words of the page, from an answer that is still being written."""
        if self.tell:
            self.tell(plan)
        self.work = self.work or asyncio.create_task(self._draw(plan))

    async def draw_for(self, writer: Awaitable[PagePlan]) -> PagePlan:
        """The page with its drawing. Without one, the painter still has the order in words."""
        try:
            plan = await writer
            if plan.lesson is None:
                return plan  # a place
            self.work = self.work or asyncio.create_task(self._draw(plan))
            return await self._finished(plan)
        finally:
            if self.work:
                self.work.cancel()

    async def _finished(self, plan: PagePlan) -> PagePlan:
        assert self.work is not None
        try:
            drawing = await self.work
        except Exception as exc:
            log("warn", "planner.drawing_failed", model=self.model, error=f"{type(exc).__name__}: {exc}"[:300])
            return plan
        return dataclasses.replace(_with_drawing(plan, drawing), author=self.model)

    async def _draw(self, plan: PagePlan) -> str:
        assert plan.lesson is not None
        words = {"page_title": plan.page_title, "text": plan.lesson.text, "labels": plan.lesson.labels}
        parsed, _ = await _ask_planner(
            _DRAW_THE_WORDS + pencil.DRAWING_AFTER_THOUGHT + _ONLY_JSON,
            json.dumps(words, ensure_ascii=False),
            None,
            None,  # with a strict schema, this model gives all lines in one piece at the end
            "low",
            _each_line(self.tell, plan) if self.tell else None,
            text_model=self.model,
            online=False,
            draws=True,
        )
        return _drawing_from(parsed.get("drawing"))


def _writer_model(online: bool, draws: bool) -> str:
    """The model that writes the page: the drawing writer also plans the picture."""
    return _drawing_model(online) if draws else _text_model(online)


async def plan_page(
    query: str,
    web_search: bool,
    style_anchor: str | None = None,
    output_locale: str | None = None,
    parent_title: str | None = None,
    parent_query: str | None = None,
    subject_context: str | None = None,
    world_context: list[dict[str, Any]] | None = None,
    render_mode: str | None = None,
    surroundings: str | None = None,
    label_free: bool = False,
    trail: list[dict[str, Any]] | None = None,
    on_words: Callable[[PagePlan], None] | None = None,
    last_page: str | None = None,
    ring: bool = False,
    draws: bool = False,
    last_drawing: str = "",
) -> PagePlan:
    """Produce a page title, image-gen prompt, and factual snippets for the query.

    `style_anchor` (when set) is the parent illustration's visual style as
    described by the click-resolver VLM. We weave it into both the planner
    system prompt AND the final image-gen prompt so the renderer sees an
    explicit style instruction. Without this, generations drift across hops
    (a flat infographic parent can produce a photoreal child).

    `parent_title`, `parent_query`, and `subject_context` (when set) lock the
    semantic frame. Without them, an ambiguous click subject like "Memory
    Bank" defaults to the most popular web meaning (Cursor-style markdown
    docs) rather than what the user actually clicked on (e.g. SAM 2's
    per-object tracker memory). `subject_context` comes from the click VLM
    and is treated as authoritative — the planner must not contradict it.

    `trail` is what the reader has read on the way to this page, from the saved
    lessons of the pages before it. `on_words` gets the words of a page that
    explains, before the rest of the plan is written. With `draws` the page also gets the
    pencil plan of its picture, and `on_words` is called for each new line. The first page
    of a book is drawn by a better model (`_Expert`): nothing before it shows how its
    things look.

    `last_page` is the picture that the reader comes from. The new page then
    shows the same thing (`PagePlan.same`). With `ring`, a red ring in this
    picture marks the tapped thing, and `query` does not name it. `last_drawing` is the
    pencil plan of that page: with it a writer knows the thing without the picture.
    """
    # World Mode reframes the page from a labelled explainer into a PLACE: a
    # scene the reader has stepped into, or a closer cartographic sub-map.
    # `explainer` (the default) is today's behaviour, untouched.
    rmode = (render_mode or "explainer").lower()
    explains = rmode in ("explainer", "first_page") and not label_free
    draws = draws and explains
    seen = bool(last_page or last_drawing)
    writer = functools.partial(_writer_model, draws=draws)
    expert = _Expert(on_words) if draws and not (seen or trail) and _first_plan_model() else None
    draws = draws and expert is None
    system = _build_plan_system_prompt(
        rmode=rmode,
        label_free=label_free,
        style_anchor=style_anchor,
        output_locale=output_locale,
        parent_title=parent_title,
        parent_query=parent_query,
        subject_context=subject_context,
        world_context=world_context,
        surroundings=surroundings,
        draws=draws,
    )
    user = _build_plan_user_prompt(
        query=query,
        rmode=rmode,
        web_search=web_search,
        style_anchor=style_anchor,
        parent_title=parent_title,
        parent_query=parent_query,
        subject_context=subject_context,
        trail=trail,
        seen=_last_page_seen(query, ring, bool(last_page), last_drawing, draws) if seen else "",
    )
    schema = _lesson_schema(first=rmode == "first_page", seen=seen, draws=draws) if explains else PLAN_SCHEMA

    tell = (expert.hear if expert else on_words) if explains else None
    # The reader waits for the words, and short words need no long thoughts.
    effort = "low" if explains else ""

    async def ask(*, online: bool) -> tuple[dict[str, Any], list[Any]]:
        return await _ask_planner(
            system,
            user,
            last_page,
            schema,
            effort,
            _early_words(tell, style_anchor, last=online or not web_search) if tell else None,
            text_model=writer(online),
            online=online,
            draws=draws,
        )

    async def write() -> PagePlan:
        # Most questions need no news. A web search costs ten seconds and more than the plan.
        parsed, response_sink = await ask(online=web_search and not explains)
        if web_search and explains and parsed.get("news") is True:
            parsed, response_sink = await ask(online=True)
        return _plan_from_reply(
            parsed,
            response_sink,
            query=query,
            rmode=rmode,
            explains=explains,
            style_anchor=style_anchor,
            seen=seen,
            author=writer(False) if draws else "",
        )

    return await (expert.draw_for(write()) if expert else write())


def _facts_from(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    return [f.strip() for f in raw if isinstance(f, str) and f.strip()]


def _plan_from_reply(
    parsed: dict[str, Any],
    response_sink: list[Any],
    *,
    query: str,
    rmode: str,
    explains: bool,
    style_anchor: str | None,
    seen: bool,
    author: str,
) -> PagePlan:
    """Read and clean the answer of the planner."""
    page_title = str(parsed.get("page_title", query)).strip() or query
    place = rmode == "first_page" and parsed.get("place") is True
    lesson = _lesson_from(parsed, style_anchor) if explains and not place else None
    prompt = str(parsed.get("prompt") or ("" if lesson and lesson.drawing else query)).strip()
    # A reply about the last page counts only when the writer saw one.
    about_last = parsed if seen else {}
    return PagePlan(
        page_title=page_title,
        prompt=prompt,
        facts=_facts_from(parsed.get("facts", [])),
        sources=_extract_citations(response_sink[0]) if response_sink else [],
        place=place,
        lesson=lesson,
        same=_sentence(about_last.get("same"), 400),
        view=_sentence(about_last.get("view"), 200),
        author=author,
    )


def _world_size_hint(entry: dict[str, Any]) -> str:
    """A compact size clause for a world-context entity, when its geometry is
    known (footprint/height in world units, carried from its WorldEntityGeo).
    Keeps recurring entities at a consistent relative scale across pages.
    Returns '' when no size is carried — today's behaviour."""
    fp = entry.get("footprint")
    w = d = None
    if isinstance(fp, dict):
        w, d = fp.get("w"), fp.get("d")
    h = entry.get("height")
    parts: list[str] = []
    if isinstance(w, (int, float)) and isinstance(d, (int, float)):
        parts.append(f"footprint ~{round(float(w))}x{round(float(d))} ground units")
    if isinstance(h, (int, float)):
        parts.append(f"~{round(float(h))} units tall")
    return "; size " + ", ".join(parts) if parts else ""


def _aliases_part(raw: Any) -> str:
    """` (aka: a, b, c)` for the first three names, or ''."""
    if not isinstance(raw, list):
        return ""
    names = [str(a).strip() for a in raw if isinstance(a, str) and a.strip()]
    return f" (aka: {', '.join(names[:3])})" if names else ""


def _state_part(raw: Any) -> str:
    """`; state=k=v, ...` for the first four plain values, or ''."""
    if not isinstance(raw, dict):
        return ""
    pairs = [
        f"{k}={v}"
        for k, v in raw.items()
        if isinstance(k, str) and isinstance(v, (str, int, float, bool))
    ][:4]
    return "; state=" + ", ".join(pairs) if pairs else ""


def _world_context_line(entry: Any) -> str | None:
    """One entity as one line of the continuity clause. None when the entry
    lacks a name or an appearance."""
    if not isinstance(entry, dict):
        return None
    name = str(entry.get("name", "")).strip()
    appearance = str(entry.get("appearance", "")).strip()
    if not name or not appearance:
        return None
    kind = str(entry.get("kind", "")).strip().lower() or "entity"
    line = (
        f"- [{kind}] {name}{_aliases_part(entry.get('aliases'))}"
        f" — {appearance[:240]}{_state_part(entry.get('state'))}"
    )
    # Carry geometric size so recurring entities keep a consistent relative
    # scale across pages (a place rendered large once shouldn't come back
    # tiny). Best-effort; absent → no hint.
    line += _world_size_hint(entry)
    # The spatial half of continuity: where the world map pins this entity
    # ("the north-west of the map"). Without it the model relocates
    # landmarks to fit the composition — the palace-on-the-riverbank drift.
    location = str(entry.get("location_hint", "") or "").strip()
    if location:
        line += f"; fixed position: {location}"
    return line


def _format_world_context_clause(
    world_context: list[dict[str, Any]] | None,
) -> str:
    """Compose the continuity-injection clause for the planner system prompt.

    Each entity contributes a single line: `[kind] Name (aka: ...) —
    appearance descriptor; state=k:v,k:v`. The planner is instructed to
    weave these descriptors into the image-gen prompt verbatim whenever
    the entity is depicted, so a recurring character stays visually
    consistent across pages without the user re-typing their look.

    Returns an empty string when world_context is empty — the planner
    behaves exactly as before in cold-start sessions.
    """
    if not world_context:
        return ""
    lines = [
        line
        for entry in world_context[:16]
        if (line := _world_context_line(entry)) is not None
    ]
    if not lines:
        return ""
    return (
        "WORLD CONTINUITY (CRITICAL): the session already established the "
        "following recurring entities. Whenever any of them would naturally "
        "appear in this page, render them USING THE APPEARANCE DESCRIPTOR "
        "BELOW verbatim — same outfit, build, palette, props. Do NOT "
        "re-imagine their look. Weave each used descriptor into the image "
        "prompt as a clause like \"<Name>, <appearance descriptor>, ...\". "
        "Keep each entity at a CONSISTENT RELATIVE SCALE across pages — where a "
        "size is given below (footprint/height in world units), respect those "
        "proportions so a place drawn large once is not shrunk later. "
        + (
            # Additive: the position rule only enters the prompt when at least
            # one entity actually carries a hint (no hints -> byte-identical).
            "Where a `fixed position` is given, the entity LIVES at that "
            "position of the established world — keep it there relative to "
            "the other landmarks; do NOT relocate it to suit this page's "
            "composition. "
            if any("fixed position:" in line for line in lines)
            else ""
        )
        + "If an entity is NOT relevant to this page, simply omit it; do not "
        "force entities into the scene.\n\n"
        "CAUSALITY (CRITICAL): each entity's `state=` flags below describe "
        "the CURRENT condition of the entity from prior pages. The "
        "renderer MUST honour these — e.g. `state=door=open` means draw "
        "the door open, `state=lit=true` means the lantern is glowing, "
        "`state=wounded=true` means the character bears their wound. Do "
        "NOT reset state without an explicit narrative reason in the "
        "user's query for this page. If the query itself implies a state "
        "change (e.g. \"shut the door\"), prefer the new state.\n\n"
        + "\n".join(lines)
    )


def _citation_domain(url: str) -> str:
    try:
        from urllib.parse import urlparse

        return urlparse(url).netloc.lower()
    except Exception:
        return url


def _iter_raw_citations(choice: Any) -> Iterator[tuple[Any, Any]]:
    msg = getattr(choice, "message", None)
    # Newer shape: message.annotations[].url_citation
    annotations = getattr(msg, "annotations", None) if msg else None
    if isinstance(annotations, list):
        for ann in annotations:
            if isinstance(ann, dict) and ann.get("type") == "url_citation":
                cite = ann.get("url_citation") or {}
                yield cite.get("url"), cite.get("title")
    # Legacy shape: choice.citations = [url, ...] or [{url, title}]
    legacy = getattr(choice, "citations", None)
    if isinstance(legacy, list):
        for entry in legacy:
            if isinstance(entry, str):
                yield entry, None
            elif isinstance(entry, dict):
                yield entry.get("url"), entry.get("title")


def _extract_citations(response: Any, max_sources: int = 3) -> list[Citation]:
    """Pull URL citations out of an OpenRouter web-search response.

    OpenRouter's web plugin (and `:online` suffix) attaches `annotations` to
    the message, each shaped like:
        {"type": "url_citation",
         "url_citation": {"url": "...", "title": "...", "content": "..."}}
    The SDK round-trips these as plain dicts on `.message.annotations`.
    Different routers occasionally use the legacy `citations` key on the
    choice itself; tolerate both. Returns top `max_sources` deduped by domain.
    """
    out: list[Citation] = []
    seen: set[str] = set()
    try:
        for url, title in _iter_raw_citations(response.choices[0]):
            if not isinstance(url, str):
                continue
            u = url.strip()
            if not u.startswith(("http://", "https://")):
                continue
            domain = _citation_domain(u)
            if domain in seen:
                continue
            seen.add(domain)
            clean_title = title.strip() if isinstance(title, str) and title.strip() else None
            out.append(Citation(url=u, title=clean_title))
            if len(out) >= max_sources:
                return out
    except Exception as exc:
        # Runs after the plan_page span has closed, so nothing else logs this;
        # a provider shape change would otherwise drop citations forever.
        from obs import log

        log(
            "warn",
            "planner.citations_parse_error",
            error=f"{type(exc).__name__}: {exc}",
        )
        return out
    return out


async def rewrite_motion_prompt(
    *,
    page_title: str,
    page_prompt: str | None = None,
    image_data_url: str | None = None,
    duration_seconds: int = 5,
) -> str:
    """Rewrite a page title/prompt into a motion-rich video prompt.

    LTX/Wan/Hunyuan i2v models are extremely sensitive to prompt detail —
    feeding them a bare page title produces near-static clips. This helper
    asks a VLM (when an image is supplied) or LLM (when not) to compose a
    cinematographic prompt naming a camera move, the primary subject's
    action, and a short atmospheric beat, capped to one sentence.

    Strictly additive: failures fall back to the original page_title so
    animate never breaks if OpenRouter is misconfigured.
    """
    seed = (page_title or "").strip()
    if not seed:
        return page_prompt or ""
    if os.environ.get("ANIMATE_PROMPT_REWRITE", "true").lower() in (
        "0",
        "false",
        "no",
    ):
        return seed

    client = _llm._client()
    system = (
        "You convert a still illustration's caption into a one-sentence "
        "image-to-video prompt for a diffusion video model (LTX, Wan, "
        "Hunyuan-class). The clip is short — about "
        f"{duration_seconds} seconds — and starts from the supplied still. "
        "Name ONE camera move (slow dolly-in, gentle pan-left, push-out, "
        "static with parallax), ONE subject action that fits the caption, "
        "and ONE atmospheric beat (lighting shift, dust motes, rising steam). "
        "Stay faithful to the caption — do not invent unrelated subjects or "
        "switch art styles. Return ONLY the rewritten sentence, 25-45 words, "
        "no preamble, no quotes."
    )
    user_text_parts = [f"Caption: {seed}"]
    if page_prompt and page_prompt.strip() and page_prompt.strip() != seed:
        user_text_parts.append(f"Scene description: {page_prompt.strip()}")
    user_text = "\n".join(user_text_parts)

    from obs import span

    try:
        async with span("llm.rewrite_motion") as ctx:
            if image_data_url:
                response = await client.chat.completions.create(
                    model=_vlm_model(),
                    messages=[
                        _system_message(system),
                        {
                            "role": "user",
                            "content": [
                                {"type": "text", "text": user_text},
                                {
                                    "type": "image_url",
                                    "image_url": {
                                        "url": image_data_url,
                                        "detail": "low",
                                    },
                                },
                            ],
                        },
                    ],
                    temperature=0.4,
                    max_tokens=_llm.REASONING_HEADROOM + 160,
                )
            else:
                response = await client.chat.completions.create(
                    model=_text_model(online=False),
                    messages=[
                        _system_message(system),
                        {"role": "user", "content": user_text},
                    ],
                    temperature=0.4,
                    max_tokens=_llm.REASONING_HEADROOM + 160,
                )
            _log_cache_usage(ctx, response)
        rewritten = (response.choices[0].message.content or "").strip()
        return rewritten or seed
    except Exception:
        return seed


async def polish_edit_instruction(
    instruction: str,
    page_title: str | None = None,
    style_anchor: str | None = None,
) -> str:
    """Expand a terse edit instruction into a model-friendly prompt.

    Skipped at the call site if the instruction is already long. Keeps the
    polish strictly additive — never invents a different operation than what
    the user asked for.
    """
    instruction = instruction.strip()
    if not instruction:
        return instruction
    if len(instruction.split()) > 20:
        # Already detailed enough to skip the LLM polish — but still pin the
        # medium so a long edit (especially on Kontext, which takes no style
        # ref image) can't drift the art style.
        if style_anchor:
            return f"{instruction} Keep the existing art medium: {style_anchor}."
        return instruction
    client = _llm._client()
    system = (
        "You rewrite a short image-edit instruction into a single sentence "
        "that is concrete enough for an image-editing model to act on. Keep "
        "the user's intent EXACTLY — never add operations they didn't ask "
        "for, never remove ones they did. Aim for 15-30 words. Mention the "
        "subject, where in the frame, and any relevant style cues. Return "
        "ONLY the rewritten instruction, no preamble."
    )
    context_parts = [f"User instruction: {instruction}"]
    if page_title:
        context_parts.append(f"Current page: {page_title}")
    if style_anchor:
        context_parts.append(f"Existing visual style to preserve: {style_anchor}")
    user = "\n".join(context_parts)
    from obs import span

    text_model = _text_model(online=False)
    try:
        async with span("llm.polish_edit") as ctx:
            response = await client.chat.completions.create(
                model=text_model,
                messages=[
                    _system_message(system),
                    {"role": "user", "content": user},
                ],
                temperature=0.3,
                max_tokens=_llm.REASONING_HEADROOM + 120,
            )
            _log_cache_usage(ctx, response)
        polished = (response.choices[0].message.content or "").strip()
        return polished or instruction
    except Exception:
        return instruction


async def polish_fill_description(
    instruction: str,
    page_title: str | None = None,
    style_anchor: str | None = None,
) -> str:
    """Rewrite an edit COMMAND as a DESCRIPTION of the masked region's final
    content — inpaint fills (flux-pro/v1/fill, the primary since the mask
    smoke) paint what you describe, they don't follow commands. "add a red
    balloon here" -> "a single bright red hot-air balloon floating over the
    sea". Removals describe the background that should remain. The medium
    lock AND a scale anchor are appended deterministically (fill takes no
    style ref image, and it paints the WHOLE mask — without the anchor a
    "small ferry" comes out region-sized, the Ankh-Morpork lesson).

    Unlike polish_edit_instruction there is no long-instruction skip: a
    command stays a command however long it is — the register conversion IS
    the point. LLM failure degrades to the raw instruction + the locks.
    """
    instruction = instruction.strip()
    if not instruction:
        return instruction

    def _locked(text: str) -> str:
        # Fill's mask IS its canvas: anchor size to the surroundings or the
        # subject inflates to fill the selection edge-to-edge.
        anchored = (
            f"{text} Drawn to scale with the surrounding scene — nearby "
            "buildings, figures and objects set the size reference; the "
            "subject does not fill the region edge-to-edge."
        )
        if style_anchor:
            return f"{anchored} In the existing art medium: {style_anchor}."
        return anchored

    client = _llm._client()
    system = (
        "You convert an image-edit request into a description of what the "
        "edited region should look like AFTER the edit, for an inpainting "
        "model that repaints only that region. Describe the region's final "
        "content — subjects, their look, how they sit in their surroundings "
        "— never the operation: no imperative verbs like add, remove or "
        "replace, and never mention what was there before. For removals, "
        "describe the background that should remain. Aim for 10-30 words. "
        "Return ONLY the description, no preamble."
    )
    context_parts = [f"Edit request: {instruction}"]
    if page_title:
        context_parts.append(f"Current page: {page_title}")
    if style_anchor:
        context_parts.append(f"Existing visual style to preserve: {style_anchor}")
    user = "\n".join(context_parts)
    from obs import span

    text_model = _text_model(online=False)
    try:
        async with span("llm.polish_fill") as ctx:
            response = await client.chat.completions.create(
                model=text_model,
                messages=[
                    _system_message(system),
                    {"role": "user", "content": user},
                ],
                temperature=0.3,
                max_tokens=_llm.REASONING_HEADROOM + 120,
            )
            _log_cache_usage(ctx, response)
        described = (response.choices[0].message.content or "").strip()
        return _locked(described or instruction)
    except Exception:
        return _locked(instruction)
