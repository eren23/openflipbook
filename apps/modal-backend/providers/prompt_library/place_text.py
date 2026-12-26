"""Keep the place, drop the drawing.

A saved description comes from a look at a map, so it often ends with words such as "rendered in
hand-inked plan view on aged parchment". The painter of a street view then paints a plan, and the judge
marks the missing plan as a changed feature. The style reference and the style judge cover the drawing.
"""
from __future__ import annotations

import re
from itertools import pairwise

_ART = r"(?:rendered|depicted|drawn|illustrated|sketched|shown|painted)"
_VERB = rf"(?:{_ART}|marked|viewed|seen|located|situated|positioned)"
_PREP = r"(?:in|on|as|at|with|using|featuring|across|from|by)"
_LEAD = rf"(?:(?:all|and)\s+)?(?:{_VERB}\s+)?{_PREP}\b"
# A clause starts at a punctuation mark, at "rendered in", at a preposition or at "and".
_START = re.compile(rf"[,;.()]\s*(?:{_LEAD})?|\b{_LEAD}|\band\b", re.IGNORECASE)
_OPENS = re.compile(rf"[,;.(]?\s*(?:{_LEAD}|and\b)", re.IGNORECASE)
_ART_OPENS = re.compile(rf"[,;.(]?\s*(?:(?:all|and)\s+)?{_ART}\b", re.IGNORECASE)
_SHEET = re.compile(
    r"\b(?:on|of|across|through|as)\s+(?:(?:the|a|an|this|aged|antique|old|cream|yellowed|parchment|city|urban)\s+)*"
    r"(?:parchment|paper|map|page|image|illustration|picture|architectural plan)\b",
    re.IGNORECASE,
)
_INK = re.compile(
    r"hand[- ]?(?:inked|drawn|painted)|\bink(?:ed)?\b|\bsepia\b|line ?work|line art|hatching|halftone|woodcut"
    r"|lithograph|watercolou?r|engraving|cartographic|storybook|\bplan[- ]view|\btop[- ]down\b|bird'?s[- ]eye"
    r"|\bisometric\b|\blabell?ed (?:districts|areas|sections|rooms)\b|\bthe label\b",
    re.IGNORECASE,
)
_LIST_WORD = re.compile(r"\b(with|featuring)\b", re.IGNORECASE)


def _clauses(text: str) -> list[str]:
    cuts = [0, *(m.start() for m in _START.finditer(text) if m.start()), len(text)]
    return [text[a:b] for a, b in pairwise(cuts)]


def _without_drawing(clause: str) -> str:
    """The clause, or what is left of it. A clause that does not open like "in ..." is never cut."""
    if not _OPENS.match(clause):
        return clause
    if _INK.search(clause):
        return ""
    sheet = _SHEET.search(clause)
    return clause[sheet.end():] if sheet else clause


def place_only(text: str) -> str:
    """The description without its words about ink, paper, map and point of view."""
    kept: list[str] = []
    lead = ""  # "with" of a list whose first item went away: the next item takes it
    for clause in _clauses(text):
        # "rendered in a soft, hand-painted style": the comma is inside the phrase.
        if len(kept) > 1 and _INK.search(clause) and _ART_OPENS.match(kept[-1]):
            kept.pop()
            continue
        rest = _without_drawing(clause) if kept else clause
        if rest == clause and lead:
            rest = re.sub(r"^and\b", lead, rest)
        dropped = _LIST_WORD.search(clause) if not rest.strip() else None
        lead = dropped[1] if dropped else ""
        if rest.strip():
            kept.append(rest)
    text = text.strip()
    if "".join(kept).strip() == text:
        return text
    out = " ".join(" ".join(kept).split())
    end = "." if text.endswith(".") else ""
    return re.sub(r"\s+([,;.)])", r"\1", out).replace("( ", "(").rstrip(" ,;.") + end
