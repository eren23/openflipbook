"""MOCK_PROVIDERS=1 — the zero-key stack.

The OSS-health unlock: a contributor (or CI, or a public demo) can run the
WHOLE app — taps, enters, edits, judges, extraction — without a single API
key. Two seams cover everything:

  - `llm._client()` returns `mock_llm_client()` — one OpenAI-compatible fake
    that routes on the request's system text and answers with deterministic,
    schema-valid JSON (the judges share this client, so they're covered too).
  - the four image provider entry points return `mock_image(...)` — a
    PIL-drawn parchment card, deterministic per (op, prompt), so flows are
    reproducible and visually distinguishable. No binary fixtures in the
    repo; the "fixtures" are drawn at runtime.

Determinism rule: same inputs → same bytes/JSON (hash-seeded), so e2e runs
and snapshot-y assertions are stable. Everything here is best-effort
plausible, not beautiful — it exists so the *plumbing* is exercised.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from _env import env_flag

_SUBJECTS = (
    "The Clock Tower",
    "The River Quarter",
    "The Old Market",
    "The Lighthouse",
    "The Guild Hall",
    "The Harbor Gate",
)

_STYLE = "hand-inked map, sepia, fine linework"

# The real click/candidates prompts embed: titled '<T>' (user query: '<Q>').
# (providers/llm/click.py — click_to_subject + precompute_click_candidates
# both use exactly this shape.) GREEDY groups + the literal separators keep
# inner apostrophes intact: "the smith's tavern" must NOT truncate at the
# possessive — a truncated extraction loses the trigger word and silently
# mis-steers e2e specs. Lazy `(.*?)` would stop at the same inner apostrophe;
# greedy is safe because neither classified prompt contains a later "')" for
# the tail group to overshoot to.
# DOTALL: mock page titles for TAP pages embed the composed planner text —
# newlines included — and a template that dies on a newline sent _classify
# into the full-prompt fallback, where the static instruction examples
# ("a tower, house…") classified EVERYTHING interior (live-caught twice).
_TEMPLATE_RE = re.compile(r"titled '(.*)' \(user query: '(.*)'\)", re.DOTALL)

_CLASSIFY_RULES: tuple[tuple[tuple[str, ...], tuple[str, str]], ...] = (
    (
        ("tower", "lighthouse", "tavern", "hall", "conservatory", "keep"),
        ("scene", "interior"),
    ),
    (("district", "quarter", "market", "harbor"), ("submap", "complex")),
    (("valley", "coast", "forest", "garden"), ("scene", "landscape")),
)


def _classify(text: str) -> tuple[str, str]:
    """Deterministic (enter_as, place_form) keyed on lowercase substrings, so
    e2e specs steer classification from the OUTSIDE via /play?q=… — the real
    prompts embed parent_query/parent_title, and "tower" in the query makes
    every mock classification scene/interior, "district" submap/complex, etc.

    When the text carries the prompts' embedded `titled '…' (user query:
    '…')` template, ONLY the user-query group is matched. The TITLE is
    excluded on purpose (live-caught by the first spec run): mock page
    titles are hash-picked from _SUBJECTS ("The Harbor Gate", "The River
    Quarter"…) and leak trigger words of their OWN — a "market district"
    query rolled interior because its mock-minted title carried an
    interior word. The query is the ONE channel a spec controls; nothing
    else may steer. The prompts' static instruction text is excluded for
    the same reason (it names "a tower, house, temple … harbor, market
    square" as EXAMPLES and would classify every request scene/interior).

    Precedence: the rule ladder runs top-down on the query, first match
    wins (interior-first)."""
    t = text.lower()
    m = _TEMPLATE_RE.search(t)
    if m is None:
        # No parsed query = no steering. Scanning the raw prompt here is the
        # false-positive machine (its static examples name towers/markets),
        # so an unparseable prompt gets the neutral default, full stop.
        return ("explainer", "")
    t = m.group(2)
    for keys, result in _CLASSIFY_RULES:
        if any(k in t for k in keys):
            return result
    return ("explainer", "")


def on() -> bool:
    return env_flag("MOCK_PROVIDERS")


def _h(*parts: str) -> int:
    return int.from_bytes(
        hashlib.sha1("|".join(parts).encode()).digest()[:4], "big"
    )


# ── Images ─────────────────────────────────────────────────────────────────


@dataclass
class MockImage:
    jpeg_bytes: bytes
    mime_type: str
    model: str
    request_id: str


def mock_image(prompt: str, *, op: str, aspect_ratio: str = "16:9") -> MockImage:
    """A deterministic parchment card: op + prompt snippet as text, plus a
    few hash-placed blocks so different prompts are visibly different."""
    from PIL import Image, ImageDraw

    w, h = (1280, 720) if aspect_ratio != "1:1" else (1024, 1024)
    seed = _h(op, prompt)
    im = Image.new("RGB", (w, h), (240, 235, 221))
    d = ImageDraw.Draw(im)
    d.rectangle((8, 8, w - 9, h - 9), outline=(60, 50, 40), width=4)
    for i in range(4):
        s = _h(op, prompt, str(i))
        x = 40 + (s % (w - 240))
        y = 80 + ((s >> 8) % (h - 260))
        tone = 150 + (s % 70)
        d.rectangle((x, y, x + 120, y + 90), fill=(tone, tone - 20, tone - 50))
    d.text((24, 20), f"MOCK {op}", fill=(60, 50, 40))
    d.text((24, 40), prompt[:110], fill=(90, 75, 60))
    d.text((24, h - 32), f"seed {seed}", fill=(120, 105, 90))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=80)
    return MockImage(buf.getvalue(), "image/jpeg", f"mock/{op}", "mock")


# ── Video ──────────────────────────────────────────────────────────────────

# A real 1-second 64x36 H.264 clip (parchment card, ~1.7KB) generated once
# with ffmpeg and embedded so the mock stack needs no video toolchain. Being
# a VALID mp4 matters: the client hands the URL straight to <video src>, so
# a fake payload would render as a broken player and read as a product bug.
_MOCK_CLIP_B64 = (
    "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAANDbW9vdgAAAGxtdmhkAAAAAAAAAAAA"
    "AAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAA"
    "AABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAm10cmFrAAAAXHRraGQAAAADAAAA"
    "AAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAA"
    "AAAAAAAAAABAAAAAAEAAAAAkAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAA"
    "AAHlbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZp"
    "ZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABkG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAA"
    "ACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAVBzdGJsAAAAuHN0c2QAAAAAAAAA"
    "AQAAAKhhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAJABIAAAASAAAAAAAAAABFUxhdmM2"
    "Mi4yOC4xMDEgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAALmF2Y0MBQsAK/+EAFmdCwAraEf58BEAA"
    "AAMAQAAABAPEiagBAAVozgGXIAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAABnIAAAAAAAA"
    "ABhzdHRzAAAAAAAAAAEAAAAIAAAIAAAAABRzdHNzAAAAAAAAAAEAAAABAAAAHHN0c2MAAAAAAAAA"
    "AQAAAAEAAAAIAAAAAQAAADRzdHN6AAAAAAAAAAAAAAAIAAAClQAAAGQAAAAOAAAACgAAAAoAAAAK"
    "AAAACgAAAAoAAAAUc3RjbwAAAAAAAAABAAADcwAAAGJ1ZHRhAAAAWm1ldGEAAAAAAAAAIWhkbHIA"
    "AAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALWlsc3QAAAAlqXRvbwAAAB1kYXRhAAAAAQAAAABM"
    "YXZmNjIuMTIuMTAxAAAACGZyZWUAAANBbWRhdAAAAlMGBf//T9xF6b3m2Ui3lizYINkj7u94MjY0"
    "IC0gY29yZSAxNjUgcjMyMjIgYjM1NjA1YSAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5"
    "bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRp"
    "b25zOiBjYWJhYz0wIHJlZj0xIGRlYmxvY2s9MDowOjAgYW5hbHlzZT0wOjAgbWU9ZGlhIHN1Ym1l"
    "PTAgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MCBtZV9yYW5nZT0xNiBjaHJvbWFf"
    "bWU9MSB0cmVsbGlzPTAgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0x"
    "IGNocm9tYV9xcF9vZmZzZXQ9MCB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRf"
    "dGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNv"
    "bnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0wIHdlaWdodHA9MCBrZXlpbnQ9MjUwIGtleWludF9t"
    "aW49OCBzY2VuZWN1dD0wIGludHJhX3JlZnJlc2g9MCByYz1jcmYgbWJ0cmVlPTAgY3JmPTUxLjAg"
    "cWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MACA"
    "AAAAOmWIhDoKYAEDXX34Ic4uy+LYt4vF/9ffH4AEVu6+r+N9LfxXFa6664QwOttRri18VYq//ffH"
    "/473/4AAAABgQZogE68FMIUMt6CwaRLBqnHBpEcGkccGqY4NU2xHxH8FUHBpEcGkccGkTeGW9EcM"
    "UwcMUwcMUtn+fz+f+CWEyCLegcMI/BwwiDhhHbEeI8KYAEVtd2lr4AumgzH7V//gAAAACkGaQBSh"
    "nEXfdeAAAAAGQZpgFKGwAAAABkGagBShsAAAAAZBmqAUobAAAAAGQZrAFKGwAAAABkGa4BWhsA=="
)


def mock_video_data_url() -> str:
    return "data:video/mp4;base64," + _MOCK_CLIP_B64

# ── The one fake LLM client ────────────────────────────────────────────────


class _Msg:
    def __init__(self, content: str):
        self.content = content
        self.annotations: list[Any] = []
        self.tool_calls: list[Any] = []


class _Choice:
    def __init__(self, content: str):
        self.message = _Msg(content)
        self.finish_reason = "stop"


class _Usage:
    prompt_tokens = 0
    completion_tokens = 0

    def model_dump(self) -> dict[str, int]:
        return {"prompt_tokens": 0, "completion_tokens": 0}


class _Response:
    def __init__(self, content: str):
        self.choices = [_Choice(content)]
        self.usage = _Usage()
        self.model = "mock/llm"


@dataclass(frozen=True)
class _RouteCtx:
    system: str
    user: str
    seed: int
    subject: str


def _candidates_reply(ctx: _RouteCtx) -> str:
    enter_as, place_form = _classify(ctx.system)
    spots = (
        (0.30, 0.30, 0.9),
        (0.70, 0.35, 0.8),
        (0.50, 0.70, 0.7),
        (0.25, 0.60, 0.6),
    )
    return json.dumps(
        {
            "candidates": [
                {
                    "x_pct": x,
                    "y_pct": y,
                    "subject": _SUBJECTS[(ctx.seed + i) % len(_SUBJECTS)],
                    "style": _STYLE,
                    "salience": sal,
                    "enter_as": enter_as,
                    "place_form": place_form,
                }
                for i, (x, y, sal) in enumerate(spots)
            ]
        }
    )


def _spots_reply(ctx: _RouteCtx) -> str:
    """The words stand side by side at the top, and each thing is a column below its word."""
    labels = json.loads(ctx.user.partition("Labels: ")[2])
    wide = 1000 // len(labels)
    return json.dumps(
        {
            "labels": [
                {
                    "label": label,
                    "word": [50, i * wide + 20, 120, (i + 1) * wide - 20],
                    "thing": [200, i * wide + 20, 900, (i + 1) * wide - 20],
                }
                for i, label in enumerate(labels)
            ]
        }
    )


def _neighbors_reply(ctx: _RouteCtx) -> str:
    scales = ("container", "peer", "peer", "component")
    return json.dumps(
        {
            "neighbors": [
                {
                    "subject": _SUBJECTS[(ctx.seed + i) % len(_SUBJECTS)],
                    "scale": scales[i],
                    "note": "a nearby subject in the mock world",
                }
                for i in range(4)
            ]
        }
    )


def _click_reply(ctx: _RouteCtx) -> str:
    enter_as, place_form = _classify(ctx.system)
    payload: dict[str, Any] = {
        "subject": ctx.subject,
        "style": _STYLE,
        "subject_context": f"{ctx.subject}, a notable place in this scene",
        "groundable": True,
        "confidence": 0.9,
        "enter_as": enter_as,
    }
    # "" is ClickResolution's neutral place_form; omitting the key keeps
    # the default (non-steered) reply byte-identical to the classic mock.
    if place_form:
        payload["place_form"] = place_form
    return json.dumps(payload)


TOWN = "a small harbor town"  # the one text that is a place for the planner of the mock stack


def _place_plan_reply(_ctx: _RouteCtx) -> str:
    from pathlib import Path

    return (Path(__file__).parents[1] / "city" / "reed-bank.json").read_text()


def _words_reply(user: str) -> dict[str, Any]:
    """The words of a page that explains, for a question and for a tap on such a page.
    The labels tell which page of the book it is, so a test sees that the trail arrived."""
    page = user.count("(labels: ") + 1
    if page == 1 and not re.search(r"^Query: (?:how|why|what)\b", user, re.IGNORECASE | re.MULTILINE):
        return {}
    opened = (re.search(r"^Query: (.*)", user, re.MULTILINE) or ["", ""])[1]
    return {
        "tapped": opened,
        "same": f"{opened}, as the last page draws it",
        "view": "one part of it, very close",
        "text": f"Mock text of page {page}. Fire heats the water, and the steam pushes the piston.",
        "labels": [f"Part {page}.{n}" for n in (1, 2, 3)],
        "style": _STYLE,
        "drawing": _drawing([f"Part {page}.{n}" for n in (1, 2, 3)]),
    }


def _drawing(labels: list[str]) -> list[str]:
    places = ("250 200 610 300", "1350 200 1000 300", "1350 620 1200 720")
    return [
        "# a cutaway: a wheel on a stand, and an arrow for its turn",
        "rect 300 700 1000 60 #d9d6ce",
        "shape #c4cbd4 700 700 800 430 900 700",
        "circle 800 430 240 #c4cbd4",
        "circle 800 430 40 #a4b0bd",
        "line 560 430 1040 430 w12",
        "arrow 560 200 800 130 1040 200 #aa3322",
        *(f"label {place} {label}" for place, label in zip(places, labels, strict=False)),
    ]


def _drawing_reply(ctx: _RouteCtx) -> str:
    """The second hand: it gets the words of a first page and draws them."""
    return json.dumps({"drawing": _drawing(json.loads(ctx.user)["labels"])})


def _plan_reply(ctx: _RouteCtx) -> str:
    return json.dumps(
        {
            **_words_reply(ctx.user),
            "place": f"Query: {TOWN}\n" in f"{ctx.user}\n",
            "page_title": f"Mock page: {ctx.user.strip()[:48] or ctx.subject}",
            "prompt": (
                "A detailed hand-inked illustration of "
                f"{ctx.user.strip()[:80] or ctx.subject}, aged parchment, sepia."
            ),
            "facts": ["The North Hall", "The Long Stair"],
        }
    )


def _static_json(payload: dict[str, Any]) -> Callable[[_RouteCtx], str]:
    encoded = json.dumps(payload)
    return lambda _ctx: encoded


_MOCK_ROUTES: tuple[tuple[Callable[[str], bool], Callable[[_RouteCtx], str]], ...] = (
    (lambda s: "plan places before somebody paints" in s, _place_plan_reply),
    (lambda s: "words of this page are printed already" in s, _drawing_reply),
    (lambda s: "printed labels name things" in s, _spots_reply),
    (lambda s: "content reviewer" in s, _static_json({"allowed": True, "reason": ""})),
    (
        lambda s: "score" in s and ("judge" in s or "rate" in s or "0-10" in s or "10" in s),
        _static_json({"score": 8.5, "rationale": "mock judge: accepted"}),
    ),
    # BEFORE the click catch-all: the candidates prompt also contains the word
    # "click(able)", so it used to fall into the click route — the ClickResolution
    # -shaped reply then validated to zero candidates and Wander stopped
    # instantly ("no-candidates"). Match on the prompt's own schema echo.
    (lambda s: '"candidates"' in s, _candidates_reply),
    # The expand-outward neighbour survey (providers/llm/world.py).
    (lambda s: "expand outward" in s, _neighbors_reply),
    (lambda s: "tapped" in s or "crosshair" in s or "click" in s, _click_reply),
    (lambda s: "page_title" in s or ("plan" in s and "image" in s), _plan_reply),
    (
        lambda s: "entities" in s and ("added" in s or "extract" in s),
        _static_json({"added": [], "updated": [], "removed": []}),
    ),
    (
        lambda s: "scene graph" in s or "place_kind" in s,
        _static_json(
            {"place_kind": "place", "entities": [], "relations": [], "clarifiers": []}
        ),
    ),
    (
        lambda s: "projection" in s and ("camera" in s or "view" in s),
        _static_json({"level": "map", "projection": "top_down", "confidence": 0.9}),
    ),
    # polish / freeform: echo a usable instruction
    (lambda s: "json" not in s, lambda ctx: ctx.user.strip()[:200] or "a quiet scene"),
)


def _route(system: str, user: str) -> str:
    """Deterministic, schema-valid JSON per request family. Routed on
    distinctive phrases in the system prompt; the tolerant parsers upstream
    make near-misses degrade instead of crash."""
    s = system.lower()
    # Stateless per-request failure switch for e2e: any prompt carrying
    # "mock_error" fails loudly here and propagates through _complete_json
    # into generate.py's stream except-handler — exercising the REAL SSE
    # error path (#153 friendly frames) with zero keys and zero state.
    if "mock_error" in s or "mock_error" in user.lower():
        raise RuntimeError("MOCK_ERROR: forced test failure")
    seed = _h(system[:120], user[:200])
    ctx = _RouteCtx(
        system=system,
        user=user,
        seed=seed,
        subject=_SUBJECTS[seed % len(_SUBJECTS)],
    )
    for matches, build in _MOCK_ROUTES:
        if matches(s):
            return build(ctx)
    return "{}"


class _Completions:
    async def create(self, **kwargs: Any) -> _Response:
        messages = kwargs.get("messages") or []
        system = ""
        user_parts: list[str] = []
        for m in messages:
            role = m.get("role")
            content = m.get("content")
            text = ""
            if isinstance(content, str):
                text = content
            elif isinstance(content, list):
                text = " ".join(
                    str(p.get("text", ""))
                    for p in content
                    if isinstance(p, dict) and p.get("type") == "text"
                )
            if role == "system":
                system += text
            else:
                user_parts.append(text)
        return _Response(_route(system, " ".join(user_parts)))


class _Chat:
    completions = _Completions()


class MockLLMClient:
    chat = _Chat()


_CLIENT: MockLLMClient | None = None


def mock_llm_client() -> MockLLMClient:
    global _CLIENT
    if _CLIENT is None:
        _CLIENT = MockLLMClient()
    return _CLIENT
