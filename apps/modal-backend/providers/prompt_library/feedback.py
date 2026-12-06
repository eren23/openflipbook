"""The retry feedback clause — a critic's rationale becomes instruction text.

The render loop's voice: when a steep view transform fails its judge, the
NEXT attempt's instruction gains this clause — the judge's own diagnosis plus
the projection's register re-asserted (the prototype that proved the loop:
attempt 1 = 3.0 conformance, this clause folded in, attempt 2 = 10.0).
Pure + deterministic; both rationales None -> "".
"""
from __future__ import annotations

from providers.prompt_library.camera import register_reminder

_MAX_RATIONALE = 300  # _parse_judgement caps here already; defend anyway


def _clean(rationale: str | None) -> str:
    return (rationale or "").strip()[:_MAX_RATIONALE]


def _feedback_item(rationale: str | None, lead: str, follow_up: str) -> str:
    cleaned = _clean(rationale)
    if not cleaned:
        return ""
    text = f"{lead}{cleaned}"
    if not text.endswith("."):
        text += "."
    if follow_up:
        text += f" {follow_up}"
    return text


_RETRY_FEEDBACK_SPECS: tuple[tuple[str, str, str], ...] = (
    (
        "same_place",
        "It also drifted from the source place — the judge saw: ",
        "It must remain recognisably the SAME place as the reference; "
        "only the camera changes.",
    ),
    (
        "detail",
        "It also lost interior richness — the judge saw: ",
        "Keep the place's internal structure fully articulated: open "
        "courtyards stay open with their inner buildings drawn; do not "
        "simplify or seal the compound.",
    ),
    (
        "medium",
        "It also drifted from the reference's ART MEDIUM — the judge saw: ",
        "Match the reference image's medium, palette, linework and paper "
        "texture exactly; the new view must look drawn by the same hand.",
    ),
    (
        "interior",
        "It also failed the interior check — the judge saw: ",
        "Render the view from INSIDE the building — an enclosed INDOOR "
        "space with its inner walls, floor and ceiling or rafters "
        "visible; never its exterior, its facade, or the streets and "
        "grounds around it.",
    ),
)


def retry_feedback_clause(
    projection: str,
    *,
    conformance_rationale: str | None = None,
    same_place_rationale: str | None = None,
    detail_rationale: str | None = None,
    medium_rationale: str | None = None,
    interior_rationale: str | None = None,
    family: str | None = None,
) -> str:
    parts: list[str] = []
    if _clean(conformance_rationale):
        reminder = register_reminder(projection, family)
        follow_up = f"Correct exactly that: {reminder}" if reminder else ""
        parts.append(
            _feedback_item(
                conformance_rationale,
                "IMPORTANT — your previous attempt failed the projection check. "
                "The judge saw: ",
                follow_up,
            )
        )
    rationales = {
        "same_place": same_place_rationale,
        "detail": detail_rationale,
        "medium": medium_rationale,
        "interior": interior_rationale,
    }
    for key, lead, follow_up in _RETRY_FEEDBACK_SPECS:
        item = _feedback_item(rationales[key], lead, follow_up)
        if item:
            parts.append(item)
    return " ".join(parts)


def edit_retry_feedback_clause(
    *,
    alignment_rationale: str | None = None,
    medium_rationale: str | None = None,
    outside_exceeded: bool = False,
) -> str:
    """The edit loop's voice (the mask-scoped sibling of the clause above):
    a failed inpaint attempt folds its critics' diagnoses into the next
    attempt's fill description. Pure + deterministic; all-None/False -> ""."""
    parts: list[str] = []
    align_item = _feedback_item(
        alignment_rationale,
        "IMPORTANT — your previous attempt did not show the requested "
        "content. The judge saw: ",
        "Render exactly what is described, clearly visible in the region.",
    )
    if align_item:
        parts.append(align_item)
    medium_item = _feedback_item(
        medium_rationale,
        "It also drifted from the surrounding artwork's medium — the judge saw: ",
        "Match the surrounding artwork's medium, palette and linework "
        "exactly; the repainted region must blend in seamlessly.",
    )
    if medium_item:
        parts.append(medium_item)
    if outside_exceeded:
        parts.append(
            "It also changed pixels beyond the selected region. Confine the "
            "edit STRICTLY to the masked area; everything outside it must "
            "remain untouched."
        )
    return " ".join(parts)
