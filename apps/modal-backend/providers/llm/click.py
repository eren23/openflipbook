"""Click/stroke resolution: tap -> subject + style, plus the hover-prefetch
click-candidate precompute. Moved verbatim from the old providers/llm.py.

`_complete_json` is called through the package namespace (`_llm.*`) so tests
that monkeypatch `providers.llm._client` / `_complete_json` still intercept.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
from dataclasses import dataclass, field
from typing import Any, NotRequired, TypedDict

from providers import llm as _llm
from providers.coordinate_scale import coerce_unit as _coerce_scaled_unit
from providers.label_places import Spot, place

from .client import _coerce_scale, _reasoning_extra, _system_message, _vlm_model


@dataclass
class ClickResolution:
    subject: str
    style: str
    # One-sentence definition of `subject` *as it appears in the parent
    # illustration*. The VLM is the only call site that actually sees the
    # parent image, so it's the right place to disambiguate ambiguous
    # phrases ("Memory Bank" in a SAM 2 diagram vs in a Cursor agent doc).
    # Threaded into plan_page as ground truth so the planner can't drift
    # domains even when web search surfaces a more popular meaning.
    subject_context: str = ""
    # Groundability: did the VLM actually see something meaningful under the
    # crosshair, or is it confabulating? GroundingME (arXiv:2512.17495)
    # reports ~0% rejection rate on current VLMs, so we ask explicitly.
    # ``confidence`` is 0..1; the client can render a "tap something
    # specific?" hint when low. Default True/1.0 keeps the field backward-
    # compatible when older callers / models omit it.
    groundable: bool = True
    confidence: float = 1.0
    # VLM's own best-estimate centroid + bounding box of the resolved
    # subject (0..1 normalised in the image's own frame). Powers the
    # "we think you tapped this — yes/try again" overlay UX. Both optional
    # because not every VLM emits them; older payloads default to None.
    point: tuple[float, float] | None = None
    bbox: tuple[float, float, float, float] | None = None
    # Scale of `subject` relative to the parent's focal subject: "component"
    # (a part of it / smaller), "peer" (beside it / similar), or "container"
    # (it is part of this / bigger). Powers the scale-space map + zoom
    # level-of-detail. Default "peer" keeps older payloads valid.
    scale: str = "peer"
    # World Mode: the VLM's read of what the tapped thing is — "scene" (a place
    # to step INTO), "submap" (a sub-area to map closer), or "explainer" (an
    # object/concept to diagram). Drives the planner's render framing. Default
    # "explainer" keeps classic tap=learn behaviour for non-world callers.
    enter_as: str = "explainer"
    # World Mode: the tapped place's FORM ("interior" | "complex" | "landscape"
    # | "generic"), judged from the IMAGE so it is locale-proof — the view
    # policy's strongest scene signal (beats the English word tables). Empty
    # for classic callers / older payloads.
    place_form: str = ""
    # Semi-autonomy: up to two short clarifying questions to ask before entering
    # (e.g. "Day or night?"). Empty in auto mode and in classic (non-world) mode.
    clarifiers: list[str] = field(default_factory=list)
    # World Mode spatial anchor: what is adjacent to the tapped spot and in which
    # direction, so the entered place keeps its neighbours where the parent map
    # had them. Empty in classic mode.
    surroundings: str = ""


@dataclass
class ClickCandidate:
    """One pre-resolved tappable region for a freshly rendered page.

    Coordinates are 0..1 normalised in the parent image's own frame. Used to
    warm the hover-prefetch cache so a click that lands inside a candidate
    bucket skips the VLM round-trip entirely.
    """

    x_pct: float
    y_pct: float
    subject: str
    style: str
    salience: float
    # scene | submap | explainer — same classification as ClickResolution, so a
    # warm tap on a precomputed bucket can route to the faithful zoom without a
    # second resolve (TAP_ZOOM_CONTINUE).
    enter_as: str = "explainer"
    # The place's FORM ("interior" | "complex" | "landscape" | "generic") —
    # same classification as ClickResolution.place_form, so a warm tap keeps
    # the cold tap's enter behavior (INTERIOR_ENTERS). Empty when the VLM
    # omitted or fumbled it — "unknown", never a guess.
    place_form: str = ""


# JSON Schemas for the structured-output ladder. Used as the `tool` rung's
# function parameters and as a shape hint for the `prompt` rung. They are an
# upstream nudge only — the `_build_*` / `_parse_*` coercers below remain the
# source of truth, which is why a weak model degrades to "thinner but valid".
CLICK_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "subject": {"type": "string"},
        "style": {"type": "string"},
        "subject_context": {"type": "string"},
        "groundable": {"type": "boolean"},
        "confidence": {"type": "number"},
        "point": {
            "type": "object",
            "properties": {"x": {"type": "number"}, "y": {"type": "number"}},
        },
        "bbox": {
            "type": "object",
            "properties": {
                "x": {"type": "number"},
                "y": {"type": "number"},
                "w": {"type": "number"},
                "h": {"type": "number"},
            },
        },
        "scale": {"type": "string", "enum": ["component", "peer", "container"]},
        "enter_as": {"type": "string", "enum": ["scene", "submap", "explainer"]},
        "place_form": {
            "type": "string",
            "enum": ["interior", "complex", "landscape", "generic"],
        },
        "clarifiers": {"type": "array", "items": {"type": "string"}},
        "surroundings": {"type": "string"},
    },
    "required": ["subject"],
}


CANDIDATES_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "candidates": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "x_pct": {"type": "number"},
                    "y_pct": {"type": "number"},
                    "subject": {"type": "string"},
                    "style": {"type": "string"},
                    "salience": {"type": "number"},
                    "enter_as": {
                        "type": "string",
                        "enum": ["scene", "submap", "explainer"],
                    },
                    "place_form": {
                        "type": "string",
                        "enum": ["interior", "complex", "landscape", "generic"],
                    },
                },
                # Deliberately ALL SEVEN fields: each is prompt-mandated and
                # enum/number-constrained, and _validate_candidates stays
                # defensive about absence — all-required is what makes this
                # schema strict-rung eligible (_schema_strictifiable rejects
                # partial `required`), and CANDIDATES is the coordinate-dice
                # killer the strict rung exists for.
                "required": [
                    "x_pct",
                    "y_pct",
                    "subject",
                    "style",
                    "salience",
                    "enter_as",
                    "place_form",
                ],
            },
        }
    },
    "required": ["candidates"],
}


async def click_to_subject(
    image_data_url: str,
    x_pct: float,
    y_pct: float,
    parent_title: str,
    parent_query: str,
    output_locale: str | None = None,
    user_hint: str | None = None,
    prior_rejected_subject: str | None = None,
    world_mode: bool = False,
    autonomy: str = "auto",
) -> ClickResolution:
    """Resolve the click region to a subject phrase AND a style descriptor.

    The image has a red crosshair at the click point (see
    `apps/web/lib/image-click.ts:annotateClickPoint`); numeric coords are a
    fallback. We also ask the VLM to summarise the illustration's visual
    style so the next page can match it — cheapest way to keep aesthetic
    continuity across hops without a second VLM round-trip.

    Also asks the VLM to self-report ``groundable`` + ``confidence`` and
    its best-estimate ``point``/``bbox`` of the resolved subject. The
    client uses these for the "we think you tapped this — yes/try again"
    UX and to suppress page-generation on empty-region taps.

    ``prior_rejected_subject`` lets the caller signal that the user just
    rejected a previous resolution near this tap, which gives the VLM a
    multi-turn conversational refer signal ("you said X — what else
    could this be?"). Inspired by SAMA / MM-Conv dialog grounding.
    """
    locale_clause = (
        f" The `subject` MUST be written in language code '{output_locale}' — "
        "the next page is being generated in that language and the subject "
        "phrase will be the page title."
        if output_locale and output_locale.lower() not in ("en", "auto", "")
        else ""
    )
    # World Mode adds a classification field so the caller can decide whether a
    # tap ENTERS a place (scene / closer sub-map) or explains a concept, and —
    # in semi autonomy — proposes a couple of short questions to ask first.
    world_clause = ""
    if world_mode:
        world_clause = (
            " (9) `enter_as` — one of \"scene\", \"submap\", or \"explainer\": "
            "\"scene\" when the crosshair is on a PLACE the user would step INTO "
            "(a building, street, district, room, landscape, ship/vehicle "
            "interior); \"submap\" when it is a sub-region of a map or area best "
            "shown as a CLOSER MAP; \"explainer\" when it is an object, "
            "mechanism, or concept best shown as a labelled diagram."
            " (10) `surroundings` — a short phrase (<=30 words) naming what sits "
            "immediately AROUND the crosshair and in which direction, read from "
            "the parent image's own layout (e.g. \"the river runs along the "
            "south, a row of timbered houses to the west, a market square to the "
            "north-east\"). This anchors the entered place so its neighbours "
            "stay where they are. Empty string if nothing is discernible."
            " (12) `place_form` — the tapped place's FORM, judged from the image "
            "(not from the words, which may be in any language): \"interior\" = "
            "a single enclosed volume you'd stand inside (a room, hall, tavern, "
            "shop, workshop) OR a discrete roofed building you would step into "
            "next (a tower, house, temple, church, keep, windmill, lighthouse, "
            "conservatory, dome, glasshouse, hall). Judge the FORM of the "
            "SUBJECT you named in (1) itself, not everything else visible "
            "in the crop: a SINGLE roofed building — however grand, even "
            "when other buildings surround it — is \"interior\". "
            "\"complex\" = the subject ITSELF is multiple separate "
            "structures or a walkable outdoor area (a castle compound, "
            "campus, harbor, market square, "
            "village); \"landscape\" = open terrain (a valley, coastline, "
            "forest); \"generic\" = none of these / unclear. When the PAGE "
            "ITSELF shows an interior, a doorway, archway, staircase, "
            "corridor or hatch is \"interior\" too — it leads to the next "
            "enclosed space the reader would step into. This picks the "
            "entered view's camera (interior -> eye level; complex/landscape -> "
            "a high establishing shot)."
        )
        if autonomy == "semi":
            world_clause += (
                " (11) `clarifiers` — an array of AT MOST 2 very short questions "
                "(<=8 words each) whose answers would change how this place is "
                "drawn (e.g. \"Day or night?\", \"Bustling or abandoned?\"). "
                "Return an empty array when you are confident or when `enter_as` "
                "is \"explainer\"."
            )
    else:
        # Classic mode classifies too (TAP_ZOOM_CONTINUE): a tap on a concrete
        # place/thing zoom-continues the tapped pixels instead of fresh-generating
        # a lookalike; abstract concepts keep the fresh labelled explainer.
        world_clause = (
            " (9) `enter_as` — one of \"scene\", \"submap\", or \"explainer\": "
            "\"scene\" when the crosshair is on a concrete place or physical "
            "thing the user would move CLOSER to (a building, landmark, room, "
            "vehicle, creature, terrain feature); \"submap\" when the parent "
            "image reads as a map or plan and the target is a sub-area best "
            "shown as a closer map; \"explainer\" when it is an abstract "
            "concept, mechanism, process, or diagram element best served by a "
            "fresh labelled diagram."
        )
    system = (
        "You examine a generated illustration of the page titled "
        f"'{parent_title}' (user query: '{parent_query}'). A red crosshair with "
        "a white halo has been drawn on the image to mark where the user "
        "clicked. Return ONE JSON object with these fields: "
        "(1) `subject` — a 2-8 word noun phrase naming the specific thing "
        "under the crosshair (ignore the crosshair itself); should make a "
        "good next query for a visual explainer. When the crosshair is on a "
        "text label, callout box, or legend entry, the subject is the place "
        "or thing that text names, never the label itself. "
        "(2) `style` — a single sentence (<=30 words) describing the "
        "illustration's visual style: art medium (e.g. flat infographic, "
        "watercolor, technical line drawing, photoreal, anime, blueprint), "
        "dominant palette, line work, level of detail, perspective. "
        "(3) `subject_context` — a single sentence (<=35 words) defining what "
        "the subject IS in this specific illustration's domain. Be concrete: "
        "name the parent system, what role the subject plays inside it, and "
        "why it's there. This is the disambiguation. If `subject` is "
        "\"Memory Bank\" inside a video-segmentation architecture, the context "
        "is \"per-object memory store the tracker uses to keep object "
        "identity across frames\" — NOT a generic definition. "
        "(4) `groundable` — boolean. Decide this FIRST, before you name a "
        "subject. Return false whenever the crosshair sits on empty or "
        "non-meaningful pixels: open sky, plain water/sea, blank "
        "paper/parchment or a flat background fill, a solid colour area, the "
        "empty GAP or margin BETWEEN depicted objects, or a decorative "
        "border/frame. Return true only when a concrete depicted object, "
        "place, or labelled feature is actually under the crosshair. Empty "
        "taps are common and expected — false is the correct, useful answer, "
        "NOT a failure or a fallback. Still fill in a best-guess subject, but "
        "never let the urge to name something flip an honest false to true. "
        "(5) `confidence` — number in [0,1]; how sure you are that the "
        "subject you named is what the user intended to tap. "
        "(6) `point` — your best-estimate centroid of the resolved "
        "subject as {\"x\": <0-1>, \"y\": <0-1>} in the image's own frame "
        "(0,0 top-left). Use the crosshair location as a strong prior. "
        "(7) `bbox` — optional axis-aligned bounding box around the "
        "subject as {\"x\": <0-1>, \"y\": <0-1>, \"w\": <0-1>, \"h\": <0-1>}. "
        "Omit if you cannot give a tight box. "
        "(8) `scale` — the subject's size relative to the page's overall focal "
        "subject: \"component\" (a part of it / smaller), \"peer\" (a separate "
        "thing of similar size), or \"container\" (a larger thing the focal "
        "subject is part of). Default to \"peer\" when unsure."
        + world_clause
        + locale_clause
    )
    hint_clause = ""
    if user_hint:
        hint_clause = (
            "\n\nUser's note for this click (treat as guidance for what they "
            f"want from the subject phrase): \"{user_hint}\". "
            "Let it shape the angle/framing of the subject if relevant, but "
            "keep the subject concrete and grounded in what's actually under "
            "the crosshair."
        )
    refer_clause = ""
    if prior_rejected_subject:
        refer_clause = (
            "\n\nMulti-turn refer: the user just rejected the previous "
            f"resolution \"{prior_rejected_subject}\" near this tap. Pick a "
            "DIFFERENT plausible subject under the crosshair — favour a "
            "neighbouring element, a sibling label, or a part-of-X if the "
            "previous reading was an X. Do NOT return the same subject again."
        )
    user_text = (
        "Look at the red crosshair marker on the image and tell me the "
        "specific subject beneath it. Also describe the visual style of "
        "the illustration so the next page can be drawn in the SAME style. "
        "If the crosshair is not visible for any reason, fall back to the "
        f"numeric position x={x_pct:.3f}, y={y_pct:.3f} "
        "(0-1 normalized, origin top-left)."
        + hint_clause
        + refer_clause
    )
    from obs import span

    async with span("vlm.click_to_subject", model=_vlm_model()) as ctx:
        parsed = await _llm._complete_json(
            model=_vlm_model(),
            messages=[
                _system_message(system),
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": user_text},
                        {
                            "type": "image_url",
                            "image_url": {"url": image_data_url, "detail": "high"},
                        },
                    ],
                },
            ],
            schema=CLICK_SCHEMA,
            schema_name="click_resolution",
            temperature=0.2,
            # Every cold tap waits on this call. At the default effort a tap
            # took a median 9-12 s; at "low" 6-7 s with no reasoning tokens and
            # the same subjects (2026-09-23: 2 maps x 8 taps x 2 runs). Without
            # reasoning the model named callout text ("Fish Market Wharf
            # label"), which the label rule in the prompt fixes.
            # CLICK_REASONING_EFFORT="" restores the model's default.
            extra_body=_reasoning_extra(os.environ.get("CLICK_REASONING_EFFORT", "low").strip()) or None,
            # The reply leaves room for arrival and surroundings in the
            # multi-field schema.
            max_tokens=_llm.REASONING_HEADROOM + 1600,
            span_ctx=ctx,
        )
    return _build_click_resolution(parsed, x_pct=x_pct, y_pct=y_pct, fallback_subject=parent_title)


def _coerce_unit(
    value: Any, *, clamp: bool = True, percent: bool = False
) -> float | None:
    """Coerce a JSON value to a [0,1] float, or None if non-numeric.

    ``percent=True`` (COORDINATE fields only): the VLM mixes coordinate
    scales WITHIN one reply — live-caught flavours include
    ``{"x_pct": 0.55, "y_pct": 71.3}`` (fraction + percent) and
    ``{"x_pct": 0.509, "y_pct": 238}`` (fraction + PER-MILLE: the same
    model's good rolls put the same cathedral at y=0.238). So: (2, 100]
    reads as a percentage, (100, 1000] as per-mille, and anything beyond
    is unsalvageable. Values in (1, 2] stay overshot fractions and clamp —
    a 1.5 is a right-edge overshoot, not "1.5%". Ceiling: a raw PIXEL
    value in (100, 1000] is indistinguishable from per-mille and lands
    slightly off; the tap-side judges catch those downstream.
    Non-coordinate fields (confidence, salience) keep plain clamp
    semantics: a "5" there is an off-scale score, not 5%.

    ``clamp=True`` (points/bboxes): out-of-range values pin to the nearest
    edge — a rough position beats none. ``clamp=False`` (tap candidates):
    still-out-of-range values return None so a garbage coordinate can't
    mint an edge-of-page auto-tap target.
    """
    return _coerce_scaled_unit(value, clamp=clamp, percent=percent)


def _parse_point(raw: Any) -> tuple[float, float] | None:
    """Accept {"x": .., "y": ..} or [x, y] or null. Out-of-range → clamped."""
    if isinstance(raw, dict):
        x = _coerce_unit(raw.get("x"), percent=True)
        y = _coerce_unit(raw.get("y"), percent=True)
    elif isinstance(raw, (list, tuple)) and len(raw) >= 2:
        x = _coerce_unit(raw[0], percent=True)
        y = _coerce_unit(raw[1], percent=True)
    else:
        return None
    if x is None or y is None:
        return None
    return (x, y)


def _parse_bbox(raw: Any) -> tuple[float, float, float, float] | None:
    """Accept {x,y,w,h} or [x,y,w,h]. Returns None if any component invalid."""
    if isinstance(raw, dict):
        x = _coerce_unit(raw.get("x"), percent=True)
        y = _coerce_unit(raw.get("y"), percent=True)
        w = _coerce_unit(raw.get("w") or raw.get("width"), percent=True)
        h = _coerce_unit(raw.get("h") or raw.get("height"), percent=True)
    elif isinstance(raw, (list, tuple)) and len(raw) >= 4:
        x = _coerce_unit(raw[0], percent=True)
        y = _coerce_unit(raw[1], percent=True)
        w = _coerce_unit(raw[2], percent=True)
        h = _coerce_unit(raw[3], percent=True)
    else:
        return None
    if x is None or y is None or w is None or h is None:
        return None
    if w == 0.0 or h == 0.0:
        return None
    return (x, y, w, h)


def _build_click_resolution(
    parsed: dict[str, Any],
    *,
    x_pct: float,
    y_pct: float,
    fallback_subject: str,
) -> ClickResolution:
    """Map the VLM's JSON payload onto a ClickResolution with safe defaults.

    Older models / out-of-distribution prompts may omit the groundability /
    point / bbox fields entirely. We fill them in with conservative
    defaults (groundable=True, confidence=1.0, point=crosshair) so the
    upstream UX never breaks; downstream code can still inspect for
    explicit ``False`` to render the low-confidence warning.
    """
    subject = str(parsed.get("subject", "")).strip()
    style = str(parsed.get("style", "")).strip()
    subject_context = str(parsed.get("subject_context", "")).strip()

    groundable_raw = parsed.get("groundable")
    if isinstance(groundable_raw, bool):
        groundable = groundable_raw
    elif isinstance(groundable_raw, str):
        groundable = groundable_raw.lower() not in ("false", "no", "0")
    else:
        groundable = True

    confidence = _coerce_unit(parsed.get("confidence"))
    if confidence is None:
        confidence = 1.0

    point = _parse_point(parsed.get("point"))
    if point is None:
        # Crosshair location is the strongest fallback — that's where the
        # user actually tapped, even if the VLM didn't echo it back.
        point = (
            _coerce_unit(x_pct) or 0.0,
            _coerce_unit(y_pct) or 0.0,
        )
    bbox = _parse_bbox(parsed.get("bbox"))
    scale = _coerce_scale(parsed.get("scale"))

    # World Mode fields — absent on classic payloads, so default to the
    # explainer framing with no questions (keeps tap=learn behaviour intact).
    enter_as = str(parsed.get("enter_as", "")).strip().lower()
    if enter_as not in ("scene", "submap", "explainer"):
        enter_as = "explainer"
    place_form = str(parsed.get("place_form", "")).strip().lower()
    if place_form not in ("interior", "complex", "landscape", "generic"):
        place_form = ""
    clarifiers_raw = parsed.get("clarifiers")
    clarifiers = (
        [c.strip() for c in clarifiers_raw if isinstance(c, str) and c.strip()][:2]
        if isinstance(clarifiers_raw, list)
        else []
    )
    surroundings = str(parsed.get("surroundings", "")).strip()

    return ClickResolution(
        subject=subject or fallback_subject,
        style=style,
        subject_context=subject_context,
        groundable=groundable,
        confidence=confidence,
        point=point,
        bbox=bbox,
        scale=scale,
        enter_as=enter_as,
        place_form=place_form,
        clarifiers=clarifiers,
        surroundings=surroundings,
    )


async def precompute_click_candidates(
    image_data_url: str,
    parent_title: str,
    parent_query: str,
    output_locale: str | None = None,
    max_candidates: int = 4,
) -> list[ClickCandidate]:
    """Ask the VLM for the most click-worthy regions on a fresh page.

    Returns `max_candidates` items at most, ordered by salience descending.
    Coordinates are 0..1 in the image's frame. Falls back to an empty list on
    parse failure — the click handler still works via on-demand resolution.
    """
    locale_clause = (
        f" Each `subject` MUST be written in language code '{output_locale}'."
        if output_locale and output_locale.lower() not in ("en", "auto", "")
        else ""
    )
    system = (
        "You examine an illustrated explainer page titled "
        f"'{parent_title}' (user query: '{parent_query}'). Identify the "
        f"{max_candidates} MOST clickable subjects on this page — discrete, "
        "named objects or annotated regions a curious reader would tap to "
        "drill into. Avoid background filler, overlapping picks, and the "
        "centre of empty regions. Return JSON: "
        "{\"candidates\": [{\"x_pct\": 0..1, \"y_pct\": 0..1, "
        "\"subject\": \"2-8 word noun phrase\", "
        "\"style\": \"<=30 word visual style sentence — same for every "
        "candidate, describing this illustration's medium/palette/line-work\", "
        "\"salience\": 0..1, "
        "\"enter_as\": \"scene|submap|explainer\", "
        "\"place_form\": \"interior|complex|landscape|generic\"}, ...]}. "
        "`enter_as`: "
        "\"scene\" = a concrete place or physical thing the reader would move "
        "CLOSER to; \"submap\" = the page reads as a map/plan and this is a "
        "sub-area best shown as a closer map; \"explainer\" = an abstract "
        "concept, mechanism, or diagram element best served by a fresh "
        "labelled diagram. "
        # place_form definition mirrors the click classifier's widened #161
        # wording so a warm (precomputed) tap classifies EXACTLY like a cold
        # one — this is what keeps interiors independent of cache temperature.
        "`place_form` — the subject's FORM, judged from the image (not from "
        "the words, which may be in any language): \"interior\" = a single "
        "enclosed volume you'd stand inside (a room, hall, tavern, shop, "
        "workshop) OR a discrete roofed building you would step into next (a "
        "tower, house, temple, church, keep, windmill, lighthouse, "
        "conservatory, dome, glasshouse, hall). Judge the FORM of each "
        "subject itself, not everything else visible around it: a SINGLE "
        "roofed building — however grand, even when other buildings surround "
        "it — is \"interior\". \"complex\" = the subject ITSELF is multiple "
        "separate structures or a walkable outdoor area (a castle compound, "
        "campus, harbor, market square, village); \"landscape\" = "
        "open terrain (a valley, coastline, forest); \"generic\" = none of "
        "these / unclear. When the PAGE ITSELF shows an interior, doorways, "
        "archways, staircases, corridors and hatches are PRIME subjects — "
        "classify them enter_as \"scene\", place_form \"interior\" (each "
        "leads to the next enclosed space); loose furniture and objects stay "
        "\"generic\" unless the reader would walk INTO them. If the page is "
        "a scenic illustration or a map "
        "rather than an annotated diagram, treat its distinct objects, "
        "buildings, creatures, and landmarks as the clickable subjects — a "
        "rich scene is never empty. Coordinates are 0..1 with origin at the "
        "top-left of the image. Sort by salience descending."
        + locale_clause
    )
    user_text = (
        "List the most click-worthy regions on this illustration. Return "
        f"at most {max_candidates}; fewer is fine if the page is sparse."
    )
    from _env import env_flag
    from obs import span

    # gemini-flash occasionally reads a scenic (non-diagram) page as having no
    # "annotated subjects" and returns a well-formed empty list — which
    # silently starves candidate warmup and stops Wander runs mid-flight. One
    # hotter retry flips almost all of those empty rolls; a genuinely sparse
    # page just comes back empty twice.
    # Retry on a VALIDATED-empty roll, not just a raw-empty one: the live
    # failure was 8 raw items whose mixed-scale coordinates all fell to the
    # validator, which is the same starvation as a bare [].
    attempts = 2 if env_flag("PRECOMPUTE_EMPTY_RETRY", "true") else 1
    out: list[ClickCandidate] = []
    for attempt in range(attempts):
        async with span("vlm.precompute_candidates", model=_vlm_model()) as ctx:
            parsed = await _llm._complete_json(
                model=_vlm_model(),
                messages=[
                    _system_message(system),
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": user_text},
                            {
                                "type": "image_url",
                                "image_url": {"url": image_data_url, "detail": "high"},
                            },
                        ],
                    },
                ],
                schema=CANDIDATES_SCHEMA,
                schema_name="click_candidates",
                temperature=0.2 if attempt == 0 else 0.5,
                # 8 items x (~90 tokens incl. the 30-word style sentence) plus
                # the new one-word place_form enum — 900 was sized before that
                # field (#127 right-sizing); 1000 keeps the same headroom.
                # 8 pretty-printed candidate objects; the #157-159 truncation
                # surface. Headroom for 3.7-flash.
                max_tokens=1600,
                span_ctx=ctx,
            )
        out = _validate_candidates(parsed.get("candidates", []), max_candidates)
        if out:
            break
        if attempt + 1 < attempts:
            _llm._safe_log("warn", "vlm.precompute_candidates.empty_retry")
    return out


def _validate_candidates(items: Any, max_candidates: int) -> list[ClickCandidate]:
    """Validate a raw VLM candidate list into ClickCandidates.

    Coordinates ride ``_coerce_unit(clamp=False)``: percent-scale values
    ((1, 100], the live-caught mixed-convention reply) rescale to fractions;
    anything still out of range drops the entry — a clamped garbage
    coordinate would mint an edge-of-page auto-tap target for Wander.
    """
    out: list[ClickCandidate] = []
    if not isinstance(items, list):
        return out
    for entry in items:
        if not isinstance(entry, dict):
            continue
        x = _coerce_unit(entry.get("x_pct"), clamp=False, percent=True)
        y = _coerce_unit(entry.get("y_pct"), clamp=False, percent=True)
        if x is None or y is None:
            continue
        try:
            sal = float(entry.get("salience", 0.5))
        except (TypeError, ValueError):
            continue
        subject = str(entry.get("subject", "")).strip()
        style = str(entry.get("style", "")).strip()
        if not subject:
            continue
        enter_as_raw = str(entry.get("enter_as", "")).strip().lower()
        place_form_raw = str(entry.get("place_form", "")).strip().lower()
        out.append(
            ClickCandidate(
                x_pct=x,
                y_pct=y,
                subject=subject,
                style=style,
                salience=max(0.0, min(1.0, sal)),
                enter_as=(
                    enter_as_raw
                    if enter_as_raw in ("scene", "submap", "explainer")
                    else "explainer"
                ),
                # Same whitelist as the click classifier; "" = unknown (the
                # warm tap then behaves like no classification), NOT a guess.
                place_form=(
                    place_form_raw
                    if place_form_raw
                    in ("interior", "complex", "landscape", "generic")
                    else ""
                ),
            )
        )
        if len(out) >= max_candidates:
            break
    out.sort(key=lambda c: c.salience, reverse=True)
    return out


# Gemini learned boxes in this form: [ymin, xmin, ymax, xmax], 0 to 1000.
_NUMBERS: dict[str, Any] = {"type": ["array", "null"], "items": {"type": "integer"}}
SPOTS_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "things": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"label": {"type": "string"}, "box": _NUMBERS, "point": _NUMBERS},
                "required": ["label", "box", "point"],
            },
        }
    },
    "required": ["things"],
}
_FIND_THINGS = (
    "The picture is a painting for a page of a book that explains things. It has no words in it. "
    "The book prints labels beside the painting, each with a thin line to its thing. For each "
    "thing in the list, look for it in the painting and give:\n"
    "box: the whole thing as it is painted, [ymin, xmin, ymax, xmax], each number from 0 to 1000.\n"
    "point: the best place for the end of the line, [y, x] from 0 to 1000: on the thing itself, "
    "where nobody can take it for another thing. For a hollow room, a point inside it. For a case, "
    "a shell or a wall with other things inside, a point on its own cut edge or outer side, and not "
    "on a thing inside it. For a tube or a wire, a point on its middle. For a thing that is there "
    "more than once, on one of them that stands free.\n"
    "Look closely: trust the painting and not the words that the painter got. If a thing is not in "
    "the painting, or you cannot tell which one it is, give null for both.\n"
    'Return only compact JSON: {"things":[{"label":"...","box":[0,0,0,0],"point":[0,0]}]}'
)


class LabelSpot(TypedDict):
    """A thing in the painting of a page, and the place where the app writes its name. A box is
    [left, top, right, bottom] and a point is [across, down]. All numbers go from 0 to 1."""

    label: str
    word: list[float]  # the box of the name
    thing: list[float]
    point: list[float]  # where the thin line of the name ends
    light: NotRequired[bool]  # the letters are light, because the paint is dark here


def _spot_box(raw: Any) -> list[float] | None:
    if not isinstance(raw, list) or len(raw) != 4 or not all(isinstance(v, (int, float)) for v in raw):
        return None
    top, left, bottom, right = (min(1.0, max(0.0, v / 1000)) for v in raw)
    return [left, top, right, bottom] if left < right and top < bottom else None


def _spot_point(raw: Any) -> list[float] | None:
    if not isinstance(raw, list) or len(raw) != 2 or not all(isinstance(v, (int, float)) for v in raw):
        return None
    down, across = (min(1.0, max(0.0, v / 1000)) for v in raw)
    return [across, down]


def _spot(raw: Any, wanted: dict[str, str]) -> Spot | None:
    if not isinstance(raw, dict):
        return None
    label = wanted.get(str(raw.get("label", "")).strip().casefold())
    thing, point = _spot_box(raw.get("box")), _spot_point(raw.get("point"))
    return {"label": label, "thing": thing, "point": point} if label and thing and point else None


def _with_names(image_data_url: str, spots: list[Spot]) -> list[LabelSpot]:
    """The spots with the places of their names."""
    names = place(base64.b64decode(image_data_url.partition(",")[2]), spots)
    found: list[LabelSpot] = []
    for spot, (word, light) in zip(spots, names, strict=True):
        found.append({**spot, "word": word, "light": True} if light else {**spot, "word": word})
    return found


async def find_labels(
    image_data_url: str, labels: list[str], *, text: str = "", scene: str = ""
) -> list[LabelSpot]:
    """Where the things of a page are in its painting, and where the app writes their names. One
    look finds all of them (6 to 10 s, $0.002). A thing that is not in the painting is left out,
    so the picture never points at something else. `text` and `scene` are the words of the page
    and the order for the painter."""
    from obs import span
    from providers.image import small_picture

    ask = f"The text of the page: {text}\nWhat the painter was told: {scene}\nThings: {json.dumps(labels, ensure_ascii=False)}"
    async with span("vlm.find_labels", model=_vlm_model()) as ctx:
        parsed = await _llm._complete_json(
            model=_vlm_model(),
            messages=[
                _system_message(_FIND_THINGS),
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": ask},
                        {"type": "image_url", "image_url": {"url": small_picture(image_data_url, 1024)}},
                    ],
                },
            ],
            schema=SPOTS_SCHEMA,
            schema_name="things",
            temperature=0.0,
            max_tokens=3000,
            extra_body=_reasoning_extra("low") or None,
            span_ctx=ctx,
        )
    wanted = {label.casefold(): label for label in labels}
    found = {spot["label"]: spot for raw in parsed.get("things") or [] if (spot := _spot(raw, wanted))}
    # In the order of the words, because a small window numbers them.
    spots = [found[label] for label in wanted.values() if label in found]
    return await asyncio.to_thread(_with_names, image_data_url, spots)
