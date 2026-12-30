"""The pencil plan of a page: a writer who knows the subject draws it, a painter paints over it.

The plan is a list of short commands, one on each line. So each line is on the sheet as
soon as the writer has written it, a bad line costs only itself, and nothing that the
writer sends reaches a browser as markup. The tips of arrows and the thin lines of labels
are worked out here, because a writer often puts them in the wrong place.
"""

from __future__ import annotations

import io
import math
import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from functools import lru_cache
from itertools import pairwise
from typing import Any

from PIL import Image, ImageDraw, ImageFont

Point = tuple[float, float]
Box = tuple[float, float, float, float]

SHEET = (1600, 900)
INK = "#333333"
EDGE = 40
WORDS = 40  # the height of the letters

# What the writer of a page reads about its key `drawing`.
DRAWING = (
    "drawing: the pencil plan of the one picture that makes this idea clear at a glance, as "
    "an array of strings. A painter paints over it later. The painter is skilled, but knows "
    "nothing about the subject: what the plan shows wrong, the book teaches wrong. So the "
    "plan is true: the right parts, joined at the right points, in the right order and state, "
    "and every arrow in the right direction. The sheet is white, 1600 wide and 900 high, and "
    "0 0 is its top left corner. Each string is one command:\n"
    "# a note to yourself\n"
    "rect X Y WIDTH HEIGHT #fill   (r20 makes round corners)\n"
    "circle X Y RADIUS #fill\n"
    "ellipse X Y RADIUSX RADIUSY #fill\n"
    "shape #fill X Y X Y X Y ...   a closed outline with straight sides\n"
    "curve #fill M ... C ... Q ... A ... Z   an outline as SVG path data. Without the Z it is "
    "an open line, and the color is the color of the line\n"
    "line X Y X Y ... #color   (w12 makes it 12 wide, dash makes it broken)\n"
    "A circle, an ellipse, a rect or a shape with dash is only its broken outline in that "
    "color, for example an orbit.\n"
    "arrow X Y X Y ... #color   the tip is at the last point. Three or more points bend it\n"
    "label X Y X Y Words   the middle of the words, then the point on the thing that they name\n"
    "First, notes of together at most 90 words. Choose the form that shows the idea best: a "
    "cutaway, the steps of a process in order, a close-up of a small part, two states side by "
    "side, or a scene with cause and effect. Then say for each statement of the text which "
    "part or arrow shows it, where it is joined, and which way it goes.\n"
    "Then the drawing, from back to front. Before each thing, one short note: its name and "
    "the points where it is joined.\n"
    "- Few things, large. The main thing fills most of the sheet. Draw each thing with the "
    "outline that a reader knows it by, not as a plain box.\n"
    "- Things that touch or are joined share exact points. Work the points out before you "
    "write them.\n"
    "- Fill each thing with one plain light color that says what it is: metal, wood, water, "
    "fire, air, skin, leaf. Outlines are dark gray without a word from you.\n"
    "- Last, each label once, letter by letter as in `labels`, in free space beside its thing. "
    "The letters are 40 high and about 20 wide. No label covers a thing or another label. The "
    "drawing has no other words, numbers or letters, and no title.\n"
)
# What the painter reads about the picture of this plan.
PAINT_OVER = (
    "Image 1 is a plain pencil plan for one page of a book that explains things. An expert "
    "made it, who knows the subject and cannot paint. You are the illustrator of the book: "
    "make a beautiful, rich, hand-made illustration from it.\n"
    "Keep the facts of the plan: what is joined to what and at which point, how many there "
    "are, what is open and what is closed, which side is which, the start and the tip of each "
    "arrow, and about the place and the size of each thing. Add no other arrow, no other flow "
    "and no other working part.\n"
    "Change the look: draw each thing as it really looks, with its true form, depth, material, "
    "light and shade and fine detail, in softly painted surroundings that belong to the "
    "subject. Nothing looks like a plain shape or like a diagram from a computer.\n\n"
)


@dataclass(frozen=True)
class Stroke:
    """One outline on the sheet, or the words of one label with their middle point."""

    points: tuple[Point, ...]
    closed: bool = False
    fill: str = ""
    color: str = INK
    width: int = 4
    dash: bool = False
    words: str = ""


@dataclass(frozen=True)
class _Order:
    """What stands behind a command: its numbers, and how the line looks."""

    numbers: list[float]
    rest: str
    color: str = ""
    width: int = 4
    round: float = 0
    dash: bool = False

    def pairs(self, least: int = 2) -> list[Point]:
        n = self.numbers
        if len(n) < 2 * least:
            raise ValueError("too few points")
        return list(zip(n[::2], n[1::2], strict=False))

    def area(self, points: Iterable[Point]) -> Stroke:
        if self.dash:  # an orbit goes around a thing and does not cover it
            return Stroke(tuple(points), True, color=self.color or INK, width=self.width, dash=True)
        return Stroke(tuple(points), True, self.color, width=self.width)

    def open(self, points: Iterable[Point]) -> Stroke:
        return Stroke(tuple(points), color=self.color or INK, width=self.width, dash=self.dash)


_TOKEN = re.compile(r"[^\s,]+")
_COLOR = re.compile(r"#(?:[0-9a-fA-F]{3}){1,2}")
_NUMBER = re.compile(r"-?\d*\.?\d+")


def _number(value: str | float) -> float:
    return max(-SHEET[0], min(2 * SHEET[0], float(value)))


def _order(rest: str) -> _Order:
    look: dict[str, Any] = {}
    numbers: list[float] = []
    for token in _TOKEN.findall(rest):
        if _COLOR.fullmatch(token):
            look["color"] = token.lower()
        elif re.fullmatch(r"w\d{1,3}", token):
            look["width"] = max(1, int(token[1:]))
        elif re.fullmatch(r"r\d{1,3}", token):
            look["round"] = float(token[1:])
        elif token == "dash":
            look["dash"] = True
        elif _NUMBER.fullmatch(token):
            numbers.append(_number(token))
    return _Order(numbers, rest, **look)


def _ring(x: float, y: float, rx: float, ry: float, start: float = 0, turn: float = 360) -> list[Point]:
    steps = max(2, round(abs(turn) / 6))
    angles = (math.radians(start + turn * i / steps) for i in range(steps + 1))
    return [(x + rx * math.cos(a), y + ry * math.sin(a)) for a in angles]


def _rect(o: _Order) -> list[Stroke]:
    x, y, w, h = o.numbers[:4]
    r = min(o.round, abs(w) / 2, abs(h) / 2)
    if not r:
        return [o.area([(x, y), (x + w, y), (x + w, y + h), (x, y + h)])]
    corners = ((x + w - r, y + r, -90), (x + w - r, y + h - r, 0), (x + r, y + h - r, 90), (x + r, y + r, 180))
    return [o.area(p for cx, cy, at in corners for p in _ring(cx, cy, r, r, at, 90))]


def _ellipse(o: _Order) -> list[Stroke]:
    x, y, rx, ry = o.numbers[:4]
    return [o.area(_ring(x, y, rx, ry))]


def _circle(o: _Order) -> list[Stroke]:
    x, y, r = o.numbers[:3]
    return [o.area(_ring(x, y, r, r))]


def _bend(points: list[Point]) -> list[Point]:
    """A soft line through all the points."""
    if len(points) < 3:
        return points
    ends = [points[0], *points, points[-1]]
    out = [points[0]]
    for a, b, c, d in zip(ends, ends[1:], ends[2:], ends[3:], strict=False):
        near = (b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6)
        far = (c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6)
        out += _cubic(b, near, far, c)
    return out


def _cubic(a: Point, b: Point, c: Point, d: Point, steps: int = 14) -> list[Point]:
    out = []
    for i in range(1, steps + 1):
        t = i / steps
        k = ((1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t**3)
        out.append((_mix(k, (a[0], b[0], c[0], d[0])), _mix(k, (a[1], b[1], c[1], d[1]))))
    return out


def _mix(weights: tuple[float, ...], values: tuple[float, ...]) -> float:
    return sum(w * v for w, v in zip(weights, values, strict=True))


def _arrow(o: _Order) -> list[Stroke]:
    points = _bend(o.pairs())
    x, y = points[-1]
    long = 14 + 3 * o.width
    back = next((p for p in reversed(points) if math.dist(p, (x, y)) >= long), points[0])
    away = math.dist(back, (x, y))
    if not away:
        raise ValueError("an arrow without a direction")
    ux, uy = (x - back[0]) / away, (y - back[1]) / away
    foot, wide = (x - ux * long, y - uy * long), long * 0.45
    tip = [(x, y), (foot[0] - uy * wide, foot[1] + ux * wide), (foot[0] + uy * wide, foot[1] - ux * wide)]
    shaft = [p for p in points if math.dist(p, (x, y)) > long * 0.7]
    color = o.color or INK
    return [
        o.open([*shaft, (x - ux * long * 0.7, y - uy * long * 0.7)]),
        Stroke(tuple(tip), True, color, color, 1),
    ]


@lru_cache(1)
def _font(size: float) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    return ImageFont.load_default(size)


@lru_cache(256)
def words_width(words: str) -> float:
    return ImageFont.load_default(WORDS).getlength(words)


_LABEL = re.compile(r"((?:-?\d*\.?\d+[\s,]+){4})(.+)")


def _label(rest: str, taken: list[Box]) -> list[Stroke]:
    """The words, a dot on the thing that they name, and a thin line between them. The words
    stay on the sheet and off the words that stand there already."""
    found = _LABEL.match(rest.strip())
    if not found:
        return []
    x, y, *target = (_number(n) for n in _NUMBER.findall(found[1]))
    words = found[2].strip().strip('"')[:60]
    half, high = words_width(words) / 2, WORDS / 2
    x = max(EDGE + half, min(SHEET[0] - EDGE - half, x))
    box = _free_box(x, y, half, high, taken)
    taken.append(box)
    middle = (x, (box[1] + box[3]) / 2)
    written = Stroke((middle,), words=words)
    away = _way_out(middle, target, half + 10, high + 8)
    if away is None:
        return [written]
    line = Stroke((away, (target[0], target[1])), width=2)
    return [line, Stroke(tuple(_ring(target[0], target[1], 5, 5)), True, INK, INK, 1), written]


def _free_box(x: float, y: float, half: float, high: float, taken: list[Box]) -> Box:
    """The nearest place above or below where no other words stand."""
    boxes = []
    for step in (0, 1, -1, 2, -2, 3, -3):
        middle = max(EDGE + high, min(SHEET[1] - EDGE - high, y + step * 1.25 * WORDS))
        boxes.append((x - half, middle - high, x + half, middle + high))
    return next((b for b in boxes if not any(_meet(b, t) for t in taken)), boxes[0])


def _meet(a: Box, b: Box) -> bool:
    return a[0] < b[2] + 10 and b[0] < a[2] + 10 and a[1] < b[3] and b[1] < a[3]


def _way_out(middle: Point, target: list[float], half: float, high: float) -> Point | None:
    """Where the straight way from the words to their thing leaves the words."""
    dx, dy = target[0] - middle[0], target[1] - middle[1]
    part = min(half / abs(dx) if dx else math.inf, high / abs(dy) if dy else math.inf)
    return (middle[0] + dx * part, middle[1] + dy * part) if part < 1 else None


def _curve(o: _Order) -> list[Stroke]:
    parts = _outlines(re.sub(_COLOR, " ", o.rest))
    if not parts:
        raise ValueError("a curve without points")
    return [o.area(p) if closed else o.open(p) for p, closed in parts]


_PATH = re.compile(r"[MLHVCSQTAZmlhvcsqtaz]|-?\d*\.?\d+")
_NEEDS = {"M": 2, "L": 2, "H": 1, "V": 1, "C": 6, "S": 4, "Q": 4, "T": 2, "A": 7, "Z": 0}


def _outlines(data: str) -> list[tuple[list[Point], bool]]:
    """The points of SVG path data: one list for each outline, and if it is closed."""
    outlines: list[tuple[list[Point], bool]] = []
    points: list[Point] = []
    handle: Point | None = None
    for letter, n in _steps(data):
        kind = letter.upper()
        if kind == "Z":
            outlines.append((points, True))
            points = points[:1]
            continue
        here = points[-1] if points else (0.0, 0.0)
        n = _absolute(kind, n, here) if letter.islower() else n
        if kind == "M":
            outlines.append((points, False))
            points = [(n[0], n[1])]
            continue
        added, handle = _piece(kind, n, here, handle)
        points = [*points, *added]
    outlines.append((points, False))
    return [(p, closed) for p, closed in outlines if len(p) > 1]


def _steps(data: str) -> Iterable[tuple[str, list[float]]]:
    """Each letter of the path with its numbers. More numbers than it needs repeat the letter."""
    letter = ""
    numbers: list[float] = []
    for token in _PATH.findall(data):
        if token.isalpha():
            letter, numbers = token, []
        elif letter:
            numbers.append(_number(token))
        need = _NEEDS.get(letter.upper(), 0)
        if letter and len(numbers) == need:
            yield letter, numbers
            numbers = []
            letter = {"M": "L", "m": "l", "Z": "", "z": ""}.get(letter, letter)


def _absolute(kind: str, n: list[float], here: Point) -> list[float]:
    if kind == "V":
        return [n[0] + here[1]]
    if kind == "A":
        return [*n[:5], n[5] + here[0], n[6] + here[1]]
    return [v + here[i % 2] for i, v in enumerate(n)]


def _piece(kind: str, n: list[float], here: Point, handle: Point | None) -> tuple[list[Point], Point | None]:
    """The points of one step, and the handle that a soft next step mirrors."""
    if kind in "HV":
        return [(n[0], here[1]) if kind == "H" else (here[0], n[0])], None
    end = (n[-2], n[-1])
    if kind == "L":
        return [end], None
    if kind == "A":
        return _arc(here, n, end), None
    mirror = (2 * here[0] - handle[0], 2 * here[1] - handle[1]) if handle else here
    if kind in "CS":
        first = (n[0], n[1]) if kind == "C" else mirror
        second = (n[-4], n[-3])
        return _cubic(here, first, second, end), second
    middle = (n[0], n[1]) if kind == "Q" else mirror
    pull = [tuple(p[i] + (middle[i] - p[i]) * 2 / 3 for i in (0, 1)) for p in (here, end)]
    return _cubic(here, pull[0], pull[1], end), middle  # type: ignore[arg-type]


def _arc(here: Point, n: list[float], end: Point) -> list[Point]:
    """SVG's arc: two radii, a tilt, and which of the four ways to the end point."""
    rx, ry, tilt = abs(n[0]), abs(n[1]), math.radians(n[2])
    if not rx or not ry or here == end:
        return [end]
    cos, sin = math.cos(tilt), math.sin(tilt)
    hx, hy = (here[0] - end[0]) / 2, (here[1] - end[1]) / 2
    x, y = (cos * hx + sin * hy) / rx, (cos * hy - sin * hx) / ry
    far = math.hypot(x, y)
    if far > 1:  # the radii are too short for the way: SVG makes them longer
        rx, ry, x, y = rx * far, ry * far, x / far, y / far
        far = 1.0
    k = math.sqrt(max(0.0, 1 / (far * far) - 1)) * (-1 if bool(n[3]) == bool(n[4]) else 1)
    cx, cy = k * y, -k * x
    start = math.atan2(y - cy, x - cx)
    turn = math.atan2(-y - cy, -x - cx) - start
    turn += 2 * math.pi * ((turn < 0) - (turn > 0)) if (turn > 0) != bool(n[4]) else 0
    mid = ((here[0] + end[0]) / 2, (here[1] + end[1]) / 2)
    out = []
    for px, py in _ring(cx, cy, 1, 1, math.degrees(start), math.degrees(turn))[1:]:
        px, py = px * rx, py * ry
        out.append((mid[0] + cos * px - sin * py, mid[1] + sin * px + cos * py))
    return out


_COMMANDS: dict[str, Callable[[_Order], list[Stroke]]] = {
    "rect": _rect,
    "circle": _circle,
    "ellipse": _ellipse,
    "shape": lambda o: [o.area(o.pairs(3))],
    "line": lambda o: [o.open(o.pairs())],
    "curve": _curve,
    "arrow": _arrow,
}


def _line(line: str, taken: list[Box]) -> list[Stroke]:
    command, _, rest = line.strip().partition(" ")
    if command == "label":
        return _label(rest, taken)
    make = _COMMANDS.get(command)
    if not make:
        return []
    try:
        return make(_order(rest))
    except ValueError:
        return []


def read(plan: str) -> list[Stroke]:
    """All that the plan draws, from back to front. More lines at its end change nothing before them."""
    taken: list[Box] = []
    return [stroke for line in plan.splitlines()[:400] for stroke in _line(line, taken)]


_PLACES = re.compile(r"\(?-?\d+(?:[\s,]+-?\d+)+\)?|(?:\bat )?\b[xy] ?=? ?\d+")


def things(plan: str) -> list[str]:
    """What the shapes are, from back to front: the note that the writer made before each thing, without its numbers."""
    notes = (_PLACES.sub("", line[1:]) for line in plan.splitlines() if line.startswith("#"))
    clean = (" ".join(note.split()).strip(" .:;,")[:160] for note in notes)
    return [note for note in clean if note and not note.lower().startswith("label")]


def drawn(plan: str) -> bool:
    """If there is enough on the sheet for a painter."""
    strokes = read(plan)
    return sum(not s.words for s in strokes) >= 6 and any(s.words for s in strokes)


def wire(strokes: Iterable[Stroke]) -> list[dict[str, Any]]:
    """The strokes for a browser: path data and colors, and never markup."""
    return [_wired(s) for s in strokes]


def _wired(s: Stroke) -> dict[str, Any]:
    if s.words:
        return {"words": s.words, "x": round(s.points[0][0]), "y": round(s.points[0][1])}
    d = "M" + "L".join(f"{round(x)} {round(y)}" for x, y in s.points) + ("Z" if s.closed else "")
    out: dict[str, Any] = {"d": d, "color": s.color, "width": s.width}
    if s.fill:
        out["fill"] = s.fill
    if s.dash:
        out["dash"] = True
    return out


def picture(strokes: Iterable[Stroke], size: tuple[int, int] = (1024, 576)) -> bytes:
    """The plan as a PNG. The painter paints over it. At this size it needs 10 s, and 14 s
    at the size of its own picture, with the same result (twelve pictures, 2026-12-31)."""
    big = (2 * size[0], 2 * size[1])  # drawn twice as large, so the lines are smooth
    scale = big[0] / SHEET[0]
    sheet = Image.new("RGB", big, "#ffffff")
    draw = ImageDraw.Draw(sheet)
    for stroke in strokes:
        points = [(x * scale, y * scale) for x, y in stroke.points]
        if stroke.words:
            # The light rim keeps them readable on a dark night sky.
            draw.text(points[0], stroke.words, "#222222", _font(WORDS * scale), "mm", stroke_width=round(5 * scale), stroke_fill="#ffffff")
            continue
        if stroke.fill and len(points) > 2:
            draw.polygon(points, stroke.fill)
        ring = [*points, points[0]] if stroke.closed else points
        for piece in _dashes(ring, 22 * scale) if stroke.dash else [ring]:
            draw.line(piece, stroke.color, max(1, round(stroke.width * scale)), "curve")
    out = io.BytesIO()
    sheet.resize(size, Image.Resampling.LANCZOS).save(out, "PNG")
    return out.getvalue()


def _dashes(points: list[Point], long: float) -> list[list[Point]]:
    """Every second piece of the line."""
    even: list[Point] = []
    for a, b in pairwise(points):
        steps = max(1, round(math.dist(a, b) / (long / 4)))
        even += [(a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps) for i in range(steps)]
    even.append(points[-1])
    return [piece for i in range(0, len(even), 7) if len(piece := even[i : i + 5]) > 1]
