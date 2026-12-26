"""VLM-as-judge scoring — production home (moved from the continuity bench).

Each judge renders a verdict over images/text pairs through one VLM call and
returns a JudgeResult(score 0-10, rationale, raw). Used by the paid benches
AND by the render loop (the critic-guided retry on steep view transforms), so
it lives in providers/ — tests/continuity_bench/_score.py re-exports.

Model resolution: CONTINUITY_BENCH_JUDGE_MODEL > OPENROUTER_VLM_MODEL >
gemini-3-flash — in production the bench pin is unset, so judging rides the
same VLM + key the click resolver already requires.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

_SCORE_RE = re.compile(r"\"score\"\s*:\s*(\d+(?:\.\d+)?)")
# The one unparseable sentinel. Emitted by _parse_judgement (and the empty-reply
# default) and the ONLY thing _ask_judge retries on — with the colon-space so a
# valid reply whose rationale merely starts with the word can't be retried away.
_UNPARSEABLE_PREFIX = "UNPARSEABLE: "


@dataclass(frozen=True)
class JudgeResult:
    score: float
    rationale: str
    raw: str
    feature_marks: tuple[dict[str, str], ...] = ()
    neighbor_marks: tuple[dict[str, str], ...] = ()


_VALID_FEATURE_STATUS = frozenset({"kept", "changed", "missing", "occluded", "out_of_view"})
_VALID_NEIGHBOR_STATUS = frozenset({"correct", "moved", "missing", "occluded", "out_of_view"})
_STRUCTURED_FAIL_CAP = 4.5


def extract_expected_features(
    appearance: str | None, facts: list[str] | None = None, *, limit: int = 6
) -> list[str]:
    """Split a stored appearance description into short checkable visual features."""
    items: list[str] = []
    seen: set[str] = set()
    sources = [appearance or "", *(facts or ())]
    for src in sources:
        for part in re.split(r"[;,.]+|\band\b|\bwith\b", src, flags=re.IGNORECASE):
            cleaned = " ".join(part.strip().split())
            if len(cleaned) < 4:
                continue
            key = cleaned.lower()
            if key in seen:
                continue
            seen.add(key)
            items.append(cleaned[:80])
            if len(items) >= limit:
                return items
    return items


_BEARINGS = (
    "north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west",
)


def _behind_camera(clause: str, facing_deg: float) -> bool:
    """A map clause "to the <bearing>, ..." more than 90 degrees off the camera."""
    match = re.match(r"to the ([a-z-]+),", clause)
    if not match or match[1] not in _BEARINGS:
        return False
    off = (_BEARINGS.index(match[1]) * 45.0 - facing_deg + 180.0) % 360.0 - 180.0
    return abs(off) > 90.0


def extract_expected_neighbors(
    surroundings: str | None, *, limit: int = 6, facing_deg: float | None = None
) -> list[str]:
    """Split a structured surroundings string into whole neighbor clauses."""
    if not surroundings:
        return []
    out: list[str] = []
    for part in re.split(r"[;\n]+", surroundings):
        cleaned = " ".join(part.strip().split())
        behind = facing_deg is not None and _behind_camera(cleaned, facing_deg)
        if len(cleaned) >= 3 and not behind:
            out.append(cleaned[:90])
        if len(out) >= limit:
            break
    return out


def _reply_object(raw: str) -> dict[str, Any]:
    try:
        parsed = json.loads(raw[raw.find("{") : raw.rfind("}") + 1])
    except ValueError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _marks_by_id(
    raw_items: Any, prefix: str, names: list[str], valid: frozenset[str]
) -> tuple[dict[str, str], ...]:
    """Marks for the items the reply names by id. Items without one are unchecked."""
    items = raw_items if isinstance(raw_items, list) else []
    statuses = {
        str(item.get("id", "")).strip().upper(): str(item.get("status", "")).strip().lower()
        for item in items
        if isinstance(item, dict)
    }
    marks: list[dict[str, str]] = []
    for i, name in enumerate(names, 1):
        status = statuses.get(f"{prefix}{i}")
        if status in valid:
            # The web app knows "occluded"; "out_of_view" has the same effect.
            marks.append({"name": name, "status": "occluded" if status == "out_of_view" else status})
    return tuple(marks)


def _feature_check_complete(res: JudgeResult, features: list[str]) -> bool:
    marks = _marks_by_id(
        _reply_object(res.raw).get("features"), "F", features, _VALID_FEATURE_STATUS
    )
    return 2 * len(marks) >= len(features)


def _apply_structured_marks(res: JudgeResult, features: list[str], neighbors: list[str]) -> JudgeResult:
    """Parse per-feature and per-neighbor marks and cap score on visible failures."""
    parsed = _reply_object(res.raw)
    f_marks = _marks_by_id(parsed.get("features"), "F", features, _VALID_FEATURE_STATUS)
    n_marks = _marks_by_id(parsed.get("neighbors"), "N", neighbors, _VALID_NEIGHBOR_STATUS)
    bad_f = [m["name"] for m in f_marks if m["status"] in ("changed", "missing")]
    bad_n = [m["name"] for m in n_marks if m["status"] in ("moved", "missing")]
    in_view = sum(m["status"] != "occluded" for m in n_marks)
    # One wrong neighbor is only named: it takes two, and half of those in view.
    wrong_surroundings = len(bad_n) >= 2 and 2 * len(bad_n) >= in_view
    score = res.score
    if bad_f or wrong_surroundings:
        score = min(score, _STRUCTURED_FAIL_CAP)
    notes = []
    if bad_f:
        notes.append("features failed: " + ", ".join(bad_f[:3]))
    if bad_n:
        notes.append("neighbors failed: " + ", ".join(bad_n[:3]))
    rationale = res.rationale
    if notes:
        detail = "; ".join(notes)
        rationale = f"{detail}. {rationale}"[:300] if rationale else detail[:300]
    return JudgeResult(
        score=score,
        rationale=rationale,
        raw=res.raw,
        feature_marks=f_marks,
        neighbor_marks=n_marks,
    )


def _judge_model() -> str:
    return os.environ.get(
        "CONTINUITY_BENCH_JUDGE_MODEL",
        os.environ.get("OPENROUTER_VLM_MODEL", "google/gemini-3.7-flash"),
    )


def _bounded_int_env(name: str, default: int, *, floor: int, ceiling: int) -> int:
    try:
        value = int(os.environ.get(name, "") or default)
    except ValueError:
        value = default
    return max(floor, min(ceiling, value))


def _judge_transport_bytes(image_bytes: bytes) -> bytes:
    """Bound VLM judge payload size without changing judge semantics.

    OpenRouter sees the full base64 data URL, even with image detail="low".
    Generated bench artifacts are often multi-MB JPEGs, so normalise them to a
    smaller RGB JPEG before transport. If Pillow cannot decode the bytes (unit
    stubs, corrupt inputs), preserve the original block exactly.
    """
    max_side = _bounded_int_env("VLM_JUDGE_MAX_SIDE_PX", 512, floor=256, ceiling=2048)
    quality = _bounded_int_env("VLM_JUDGE_JPEG_QUALITY", 72, floor=45, ceiling=95)
    try:
        from PIL import Image, ImageOps

        with Image.open(io.BytesIO(image_bytes)) as src:
            img = ImageOps.exif_transpose(src).convert("RGB")
            if max(img.size) > max_side:
                img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=quality, optimize=True)
            compact = buf.getvalue()
    except Exception:
        return image_bytes
    return compact if compact and len(compact) < len(image_bytes) else image_bytes


def _image_block(image_bytes: bytes) -> dict[str, object]:
    b64 = base64.b64encode(_judge_transport_bytes(image_bytes)).decode("ascii")
    return {
        "type": "image_url",
        "image_url": {"url": f"data:image/jpeg;base64,{b64}", "detail": "low"},
    }


def _parse_judgement(raw: str) -> JudgeResult:
    cleaned = raw.strip()
    match = _SCORE_RE.search(cleaned)
    score = float(match.group(1)) if match else None
    rationale = ""
    try:
        parsed = json.loads(cleaned[cleaned.find("{") : cleaned.rfind("}") + 1])
        if isinstance(parsed, list):  # list-wrapped reply (see llm._coerce_json_dict)
            parsed = next((p for p in parsed if isinstance(p, dict)), {})
        if not isinstance(parsed, dict):
            raise ValueError("non-object judge reply")
        rationale = str(parsed.get("rationale", ""))[:300]
        if "score" in parsed:
            score = float(parsed["score"])
    except Exception:
        # Truncated/reasoning-preambled reply (gemini-3-flash prepends a "thought"
        # then a JSON that max_tokens cuts off — the boxes-bug class). Walk the
        # partial with the shared salvage decoder before giving up.
        from providers.llm.client import salvage_json

        salvaged, _ = salvage_json(cleaned)
        if isinstance(salvaged, dict):
            rationale = str(salvaged.get("rationale", ""))[:300]
            if "score" in salvaged:
                score = float(salvaged["score"])
        if not rationale:
            rationale = cleaned[:300]
    if score is None:
        # LOUD, not silent: a judge that can't produce a score used to default to
        # 0.0 and read as "totally unlike" — corrupting every recon/descent cell
        # it touched. Surface it so a broken judge call can't hide as a real 0.
        from obs import log

        log(
            "warn",
            "judge.unparseable",
            raw_head=cleaned[:120],
            model=_judge_model(),
        )
        return JudgeResult(score=0.0, rationale=f"{_UNPARSEABLE_PREFIX}{cleaned[:200]}", raw=cleaned[:500])
    return JudgeResult(score=score, rationale=rationale, raw=cleaned)


async def _ask_judge(
    system: str,
    user_text: str,
    image_blocks: list[dict[str, object]],
    complete: Callable[[JudgeResult], bool] | None = None,
) -> JudgeResult:
    from providers import llm

    client = llm._client()
    # Suppress the reasoning preamble: gemini-3-flash (the default judge) prepends
    # a "thought" before the JSON on hard comparisons, which then blows the token
    # budget and truncates the score — a silent 0. Forcing JSON-only keeps the
    # content parseable; the bumped budget is headroom for the rationale.
    system_json_only = (
        system + " Respond with ONLY the JSON object and nothing else — "
        "no reasoning, no preamble, no markdown fences."
    )
    messages: list[Any] = [
        {"role": "system", "content": system_json_only},
        {
            "role": "user",
            "content": [{"type": "text", "text": user_text}, *image_blocks],
        },
    ]
    # _create_with_retry only retries API-level errors; a 200 with EMPTY content
    # (a transient judge-model failure) parses to a loud UNPARSEABLE score-0
    # without raising, so it slips past that retry AND the benches' own
    # exception-only retry — banking a blank reply as a real 0. Re-issue the
    # call when the reply can't be parsed.
    # NOTE: this is a total-attempts cap (cost bound), not additional retries —
    # default 3 = up to 3 calls before banking the loud UNPARSEABLE 0.
    attempts = _bounded_int_env("VLM_JUDGE_EMPTY_RETRIES", 3, floor=1, ceiling=5)
    result = JudgeResult(score=0.0, rationale=f"{_UNPARSEABLE_PREFIX}no judge response", raw="")
    for _ in range(attempts):
        response = await llm._create_with_retry(
            client,
            model=_judge_model(),
            messages=messages,
            temperature=0.0,
            max_tokens=llm.REASONING_HEADROOM + (1400 if '"neighbors"' in system else 400),
        )
        raw = response.choices[0].message.content or ""
        result = _parse_judgement(raw)
        if not result.rationale.startswith(_UNPARSEABLE_PREFIX) and (
            complete is None or complete(result)
        ):
            return result
    return result


async def score_style_pair(image_a: bytes, image_b: bytes) -> JudgeResult:
    system = (
        "You are a strict visual-style judge. Compare two illustrations and "
        "score how well the SECOND image matches the FIRST image's visual "
        "style: medium (flat infographic, watercolor, photoreal, line "
        "drawing, etc.), palette, line work, level of stylization, "
        "perspective. Ignore subject matter — score style only."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short sentence>"}.'
    )
    user_text = (
        "Image 1 is the reference style. Image 2 is the candidate. Score "
        "how well image 2 matches image 1's style on a 0-10 scale (10 = "
        "indistinguishable, 0 = completely different medium/palette)."
    )
    return await _ask_judge(
        system, user_text, [_image_block(image_a), _image_block(image_b)]
    )


async def score_place_match(image_a: bytes, image_b: bytes) -> JudgeResult:
    """Medium-AGNOSTIC twin of score_style_pair — the descent bench's real-child
    judge. style_pair conflates two things a cross-medium descent can never win
    on at once: is it the same PLACE, and is it the same MEDIUM. Descending from
    an illustrated map into a real photographed church yields a correct
    illustrated church that style_pair scores ~0 against the photo, sinking
    style_lift even though region-conditioning carried the place over perfectly.
    This judge scores ONLY place identity — same structure, layout, key features
    — and is explicitly told to ignore medium, palette and art style, so descent
    recon measures place fidelity across illustration->photo golden chains."""
    system = (
        "You judge whether two images depict the SAME PLACE — the same physical "
        "structure, architecture, spatial layout and distinctive features — "
        "REGARDLESS of how they are rendered. Image 1 is the real reference "
        "place; image 2 is a candidate. IGNORE the artistic medium entirely: a "
        "photograph, an illustration, a painting and a 3D render of the SAME "
        "place must all score high. Ignore palette, lighting, line work and art "
        "style. Score ONLY place identity. 10 = unmistakably the same SPECIFIC "
        "place: the same structural layout AND the same key features in the same "
        "arrangement; 5 = the right KIND of place but a different specific one "
        "(matching the type or layout alone is NOT a 10); 0 = an unrelated place."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short sentence>"}.'
    )
    user_text = (
        "Image 1 = the real place. Image 2 = the candidate. Are they the SAME "
        "place / same structured place — same layout and features — ignoring "
        "medium, palette and style? Score 0-10."
    )
    return await _ask_judge(
        system, user_text, [_image_block(image_a), _image_block(image_b)]
    )


async def score_entity_consistency(
    entity_name: str, appearance: str, image_a: bytes, image_b: bytes
) -> JudgeResult:
    system = (
        "You are an identity-consistency judge. You are shown two pages of "
        "an illustrated explorable. Both pages should contain the same "
        f"entity: \"{entity_name}\". Stated appearance: \"{appearance}\". "
        "Score 0-10 how confidently the entity in image 2 is visually the "
        "same instance as in image 1: shape, color, proportions, "
        "distinctive features. Score 0 if the entity is absent in image 2."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short sentence>"}.'
    )
    user_text = (
        f"Both pages should depict \"{entity_name}\". Score the visual "
        "identity match on a 0-10 scale."
    )
    return await _ask_judge(
        system, user_text, [_image_block(image_a), _image_block(image_b)]
    )


async def score_outward_place(source: bytes, candidate: bytes) -> JudgeResult:
    return await _ask_judge(
        "Judge identity and spatial continuity in a camera pull-back. Image 2 must "
        "contain the exact place from image 1, smaller at its centre, with the same "
        "distinctive structures, labels and relative positions. Surrounding terrain "
        "must connect continuously. Reject a similar invented city, an inset map, "
        "a framed painting, or a pasted sheet even if style matches. 10 = the exact "
        "place in continuous wider surroundings; 5 = similar but reinvented; 0 = unrelated. "
        'Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short sentence>"}.',
        "Image 1 is the source. Image 2 is the proposed wider view. Score 0-10.",
        [_image_block(source), _image_block(candidate)],
    )


_SOURCE_DESC = {
    "map": ("a map", "a cropped region of a top-down map showing a specific place", "the map region you entered"),
    "ground": ("a ground-level view", "a cropped region of a ground-level view showing a specific place", "the ground-level view region you entered"),
    "interior": ("an indoor view", "a cropped region of an indoor view showing a specific room or opening", "the indoor view region you entered"),
}

_STEP_IN_DESC = {
    "map": ("a cropped region of a map showing a specific place", "the tapped map region (the reference)"),
    "ground": ("a cropped region of a ground-level view showing a specific place", "the tapped ground-level view region (the reference)"),
    "interior": ("a cropped region of an indoor view showing a specific room or opening", "the tapped indoor view region (the reference)"),
}


async def score_continuation(
    region_crop: bytes, candidate: bytes, *, source_kind: str = "map"
) -> JudgeResult:
    """B3 — visual coherence of an ENTERED place vs the source region it came from."""
    kind_noun, image1_desc, user_image1 = _SOURCE_DESC.get(source_kind, _SOURCE_DESC["map"])
    system = (
        f"You judge VISUAL CONTINUITY between {kind_noun} and a closer view. Image 1 is "
        f"{image1_desc}. Image 2 is a "
        "generated closer / entered view that is SUPPOSED to be that same place, "
        "just nearer. Score 0-10 how faithfully image 2 continues image 1: the same "
        "structures, colours, landmarks and layout — recognisably the SAME place, "
        "not a new invention. 10 = unmistakably the same place seen closer; 5 = the "
        "right kind of place but invented details; 0 = an unrelated place."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short sentence>"}.'
    )
    user_text = (
        f"Image 1 = {user_image1}. Image 2 = the rendered closer view. "
        "Score how faithfully image 2 is a continuation of the SAME place (0-10)."
    )
    return await _ask_judge(
        system, user_text, [_image_block(region_crop), _image_block(candidate)]
    )


async def score_step_in(
    region_crop: bytes, candidate: bytes, *, source_kind: str = "map"
) -> JudgeResult:
    """Production twin of score_continuation with the ZOOM DIRECTION made
    explicit. The live failure it exists for: an "enter" edit that redraws
    the WHOLE CITY around the tapped courtyard scores 10/10 on plain
    same-place (a wider view of a place IS that place) and sails through
    the render loop. A step IN must be closer/tighter than its reference —
    wider is a failure even when the place is right. The enter bench keeps
    score_continuation so its committed baseline stays comparable."""
    image1_desc, user_image1 = _STEP_IN_DESC.get(source_kind, _STEP_IN_DESC["map"])
    system = (
        "You judge whether image 2 is a faithful STEP INTO image 1. Image 1 is "
        f"{image1_desc}. Image 2 is a "
        "generated view that is SUPPOSED to be that same place seen CLOSER or "
        "from within — a tighter framing covering LESS area than image 1. "
        "Score 0-10: 10 = unmistakably the same place, clearly closer or "
        "inside; 5 = the same place at roughly the SAME framing (no step in); "
        "0-2 = a different place, OR a WIDER view that shows more area around "
        "the place (zoomed out — e.g. the whole city around a tapped "
        "courtyard). Zooming OUT is a failure no matter how consistent."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short sentence>"}.'
    )
    user_text = (
        f"Image 1: {user_image1}. Image 2: the entered "
        "view. Is image 2 that same place seen CLOSER (high) — or the same "
        "framing (5), a wider/zoomed-out view (low), or a different place "
        "(low)? Score 0-10."
    )
    return await _ask_judge(
        system, user_text, [_image_block(region_crop), _image_block(candidate)]
    )


async def score_step_in_structured(
    region_crop: bytes,
    candidate: bytes,
    *,
    source_kind: str = "map",
    expected_features: list[str] | None = None,
    expected_neighbors: list[str] | None = None,
) -> JudgeResult:
    """Step-in continuity judge with explicit per-feature and per-neighbor marks.

    A holistic score alone let redesigned gardens pass at 9/10. Requiring a
    mark for every listed feature and neighbor makes silent architecture drift
    fail deterministically below the acceptance floor.
    """
    features = [f.strip(" .") for f in (expected_features or []) if f and f.strip(" .")][:6]
    neighbors = [n.strip(" .") for n in (expected_neighbors or []) if n and n.strip(" .")][:6]
    if not features and not neighbors:
        return await score_step_in(region_crop, candidate, source_kind=source_kind)
    f_list = "; ".join(f"F{i}: {f}" for i, f in enumerate(features, 1)) or "none listed"
    n_list = "; ".join(f"N{i}: {n}" for i, n in enumerate(neighbors, 1)) or "none listed"
    system = (
        "You judge whether image 2 is a faithful closer view of the SAME specific "
        "place shown in image 1. Mark each expected feature as kept, changed, "
        "missing, occluded, or out_of_view. Mark each expected neighbor as correct, "
        "moved, missing, occluded, or out_of_view. Use out_of_view when the camera "
        "of image 2 cannot see the item, for example because it is behind the camera "
        "or too close. Zooming out or changing a visible feature fails. "
        'Return JSON exactly: {"score": <0-10>, "rationale": "<one short sentence>", '
        '"features": [{"id": "F1", "status": "kept|changed|missing|occluded|out_of_view"}], '
        '"neighbors": [{"id": "N1", "status": "correct|moved|missing|occluded|out_of_view"}]}.'
    )
    user_text = (
        f"Image 1 is {_STEP_IN_DESC.get(source_kind, _STEP_IN_DESC['map'])[0]}. "
        "Image 2 is the generated closer view. Answer with each id exactly once. "
        f"Expected features: {f_list}. Expected neighbors: {n_list}. "
        "Score 0-10 and mark every listed feature and neighbor."
    )
    raw_res = await _ask_judge(
        system,
        user_text,
        [_image_block(region_crop), _image_block(candidate)],
        complete=lambda res: _feature_check_complete(res, features),
    )
    if raw_res.rationale.startswith(_UNPARSEABLE_PREFIX) or not _feature_check_complete(
        raw_res, features
    ):
        # A failed judge, not a low score: the loop leaves the picture unjudged.
        raise RuntimeError("Identity check is incomplete")
    return _apply_structured_marks(raw_res, features, neighbors)


async def score_map_legibility(arrival: bytes) -> JudgeResult:
    """The zoom gate's second axis (TAP_ZOOM_DETAIL): is the arrived MAP
    actually DRAWN at this scale — crisp linework, fine architectural detail —
    or a crop-upscale's smeared mush? score_step_in can't catch mush: an
    upscaled blur IS the same region seen closer, so it sails through.
    Single-image by design — blur is visible without the reference crop."""
    system = (
        "Score this MAP image's craft 0-10. 10 = crisp linework, fine "
        "architectural detail (individual buildings, streets), any lettering "
        "legible. 4-6 = soft but readable. 0-2 = blurry upscale mush: smeared "
        "texture, illegible or garbled lettering, no fine detail."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short sentence>"}.'
    )
    user_text = "Score this map image's craft and legibility on a 0-10 scale."
    return await _ask_judge(system, user_text, [_image_block(arrival)])


async def score_interior(region_or_parent: bytes, arrival: bytes) -> JudgeResult:
    """INTERIOR ENTERS' gate: is the arrival actually INDOORS, and does that
    interior plausibly belong to the tapped building? Replaces the step-in
    judge on interior enters — an indoor view can't show the exterior's
    structures, so 'same place, closer' would fail every correct interior;
    what CAN be judged is indoor-ness plus material/era/scale kinship."""
    system = (
        "Image 1 shows a building (possibly within a larger scene). Image 2 "
        "claims to be INSIDE that building. Score 0-10: 10 = image 2 is "
        "unmistakably an INDOOR view (enclosed interior: inner walls, floor, "
        "ceiling/rafters) that plausibly belongs to the building in image 1 "
        "— matching materials, palette, era and scale. 5-6 = clearly indoors "
        "but weak material/scale kinship. 0-2 = it is an EXTERIOR, a facade, "
        "a street, a courtyard, or an aerial/map view — i.e. NOT indoors at "
        "all. Judge indoor-ness FIRST: any outdoor arrival caps at 2."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short sentence>"}.'
    )
    user_text = (
        "Image 1 = the building (seen from outside / in context). Image 2 = "
        "the claimed interior. Is image 2 an INDOOR view that plausibly "
        "belongs inside the building in image 1? Score 0-10."
    )
    return await _ask_judge(
        system, user_text, [_image_block(region_or_parent), _image_block(arrival)]
    )


async def score_prompt_alignment(prompt: str, image: bytes) -> JudgeResult:
    system = (
        "You are a prompt-alignment judge. Score on a 0-10 scale how "
        "faithfully the image renders the given prompt. 10 = every "
        "explicit element is present and visually correct, 0 = the image "
        "ignores the prompt. Mention any missing or misrendered elements."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short sentence>"}.'
    )
    user_text = f"Prompt:\n{prompt}\n\nScore the rendering on a 0-10 scale."
    return await _ask_judge(system, user_text, [_image_block(image)])


async def score_map_plausibility(
    image: bytes, genre: str, description: str
) -> JudgeResult:
    """Is this a COHERENT, physically plausible map of its genre? The recon
    bench's sanity judge — geometry scores can be high on a map that is
    locally right but globally nonsense (collaged panels, rivers that stop
    dead, three projections at once)."""
    system = (
        "You are a strict cartographic plausibility judge. Score on a 0-10 "
        "scale how much the image reads as ONE coherent, physically "
        "plausible map of the stated genre: a single consistent scale and "
        "projection, connected features (roads, rivers and coasts continue "
        "rather than stopping dead), no impossible geometry, no collaged "
        "panels, lettering (if any) sparse and legible. Ignore artistic "
        "quality — judge coherence only."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short sentence>"}.'
    )
    user_text = (
        f"Genre: {genre}. The map is meant to depict: {description[:400]}\n\n"
        "Score the map's plausibility on a 0-10 scale."
    )
    return await _ask_judge(system, user_text, [_image_block(image)])


async def score_view_conformance(image: bytes, projection: str) -> JudgeResult:
    """Does the render actually use the INTENDED projection? (the view grammar's
    conformance judge). Per-projection criteria spelled out so the judge can
    discriminate the hard pair — isometric (parallel verticals, no vanishing
    point) vs oblique perspective (the known iso failure mode, V1 finding 10)."""
    # Calibrated to the PRODUCT promise, not pedantry (first live run scored a
    # genuine castle PLAN 1.5 because map-convention side-view landmarks
    # tripped "no facades"): hand-drawn cartography draws landmarks in
    # elevation on plans, and the iso pill promises the game-art register, not
    # strict axonometry. The hard fails stay hard: a ground-level or wholly
    # tilted view can never pass top_down; ground/top-down can never pass iso.
    criteria = {
        "top_down": (
            "a flat top-down PLAN view: the GROUND LAYOUT reads as a plan — "
            "positions and footprints laid out as seen from straight above, "
            "no horizon, no overall perspective tilt. Hand-drawn map "
            "conventions are FINE and not violations: decorative side-view "
            "landmark drawings, a compass rose, labels. Score low only when "
            "the overall view itself is tilted, perspective, or ground-level"
        ),
        "oblique": (
            "a high-angle oblique aerial view: clearly elevated and tilted "
            "(roughly 30-60 degrees below horizontal), rooftops AND building "
            "facades both visible, NOT straight down and NOT at ground level"
        ),
        "isometric": (
            "an isometric-register illustration: an elevated three-quarter "
            "game-art diorama view — rooftops and facades both visible, the "
            "scene reads as a tilted parallel-ish projection. Ideal = strictly "
            "parallel verticals with no vanishing point; minor perspective "
            "convergence costs a point or two, NOT a failure. Score low only "
            "when the view is ground-level, straight top-down, or a sweeping "
            "wide-angle perspective"
        ),
        "eye_level": (
            "a ground-level first-person view: camera at standing eye height "
            "inside the scene, natural perspective with a visible horizon line, "
            "near things large and far things small"
        ),
    }
    want = criteria.get(projection, projection)
    system = (
        "You are a strict camera-projection judge for illustrations. Classify "
        "the image's actual camera and score 0-10 how well it matches the "
        "INTENDED projection. 10 = unmistakably the intended projection; 5 = "
        "leaning the right way but compromised (e.g. perspective convergence "
        "in a supposed isometric, facades visible in a supposed plan view); "
        "0 = a different projection entirely. Judge geometry only — ignore "
        "subject and art style."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one '
        'short sentence naming the actual projection and pitch>"}.'
    )
    user_text = (
        f"Intended projection: {projection} — {want}.\n"
        "Score how faithfully the image uses that projection (0-10)."
    )
    return await _ask_judge(system, user_text, [_image_block(image)])


async def score_annotation(
    image: bytes, description: str, labels: list[str]
) -> JudgeResult:
    """Annotation-quality judge — drives the corpus ensemble-annotate auto-promote
    gate (tests/map_corpus/annotate.py). Given the image, the prose meant to let a
    painter redraw it, and the catalogued entity labels, score how COMPLETE and
    ACCURATE the annotation is. The rationale is fed back into the refine pass, so
    it must name what is missing or wrong."""
    named = ", ".join(label.strip() for label in labels if label and label.strip())[:400]
    system = (
        "You are a strict annotation-quality judge for a ground-truth map/scene "
        "corpus. You are given an image, a prose description meant to let a painter "
        "redraw it, and the list of entities that were catalogued. Score 0-10 how "
        "COMPLETE and ACCURATE the annotation is: every prominent feature named and "
        "correctly placed in the prose, no invented features absent from the image, "
        "no major visible feature missed. 10 = a faithful, complete annotation; 5 = "
        "roughly right but missing or misdescribing notable features; 0 = wrong or "
        "badly incomplete. Judge fidelity to the image only — ignore art quality."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short '
        'sentence naming what is missing or wrong>"}.'
    )
    user_text = (
        f"Catalogued entities: {named or '(none)'}.\n\nDescription:\n{description[:1200]}\n\n"
        "Score the annotation's completeness and accuracy against the image (0-10)."
    )
    return await _ask_judge(system, user_text, [_image_block(image)])


async def score_feature_articulation(
    image: bytes, place_label: str, features: list[str]
) -> JudgeResult:
    """The richness critic — does the render ARTICULATE the place's own parts,
    or did it collapse into a sealed/simplified mass? Closes the render loop's
    critic gap: a retry that fixed the projection while roofing over the bailey
    scored 10/10 on the other axes (the Goodhart failure this judge exists to
    catch). A single building has no courtyard: a good lighthouse got 2 points
    from the question for compounds."""
    named = "; ".join(f.strip() for f in features if f and f.strip())[:300]
    system = (
        "You judge STRUCTURAL RICHNESS of an illustrated place. Score 0-10 "
        "how well the image articulates the parts that THIS kind of place has. "
        "A compound (castle, campus, market, walled quarter): courtyards drawn "
        "OPEN with their inner buildings, walls/gates/towers individually "
        "drawn. A single building, tower or monument: its base, storeys, doors "
        "and windows, roof and attached parts each distinct; one building is "
        "complete by itself, so never ask it for courtyards or for more "
        "buildings. 10 = richly articulated; 5 = the right outline but mostly "
        "empty or generic; 0 = a compound sealed into one simplified mass "
        "(e.g. covered by a single invented roof), or a building without any "
        "parts. What is hidden from this viewpoint is not missing. Judge "
        "structure only — ignore art style and camera angle."
        ' Return JSON exactly: {"score": <0-10 number>, "rationale": "<one short sentence>"}.'
    )
    user_text = (
        f'The place is "{place_label}".'
        + (f" Expected features: {named}." if named else "")
        + " Score how richly its parts are articulated (0-10)."
    )
    return await _ask_judge(system, user_text, [_image_block(image)])
