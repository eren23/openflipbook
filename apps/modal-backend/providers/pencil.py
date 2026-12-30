"""The pencil plan of a page: a writer who knows the subject draws it, a painter paints over it.

The plan is a list of short commands, one on each line. So each line is on the sheet as
soon as the writer has written it, a bad line costs only itself, and nothing that the
writer sends reaches a browser as markup. What a writer often puts in the wrong place is
worked out here: the tips of arrows, the thin lines of labels, and each point where one
thing is joined to another. For that the writer gives a thing a name, and later says
`up @cable` in place of two numbers.
"""

from __future__ import annotations

import io
import math
import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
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
_SHEET = (
    "drawing: the pencil plan of the one picture that makes this idea clear at a glance, as "
    "an array of strings. A painter paints over it later. The painter is skilled, but knows "
    "nothing about the subject: what the plan shows wrong, the book teaches wrong. So the "
    "plan is true: the right parts, joined at the right points, in the right order and state, "
    "and every arrow in the right direction. The sheet is white, 1600 wide and 900 high, and "
    "0 0 is its top left corner. Each string is one command:\n"
    "# name: a note to yourself. The lines that follow draw this thing. Its name is one word\n"
    "rect X Y WIDTH HEIGHT #fill   (r20 makes round corners)\n"
    "circle X Y RADIUS #fill\n"
    "ellipse X Y RADIUSX RADIUSY #fill\n"
    "shape #fill X Y X Y X Y ...   a closed outline with straight sides\n"
    "curve #fill M ... C ... Q ... A ... Z   an outline as SVG path data. Without the Z it is "
    "an open line, and the color is the color of the line\n"
    "line X Y X Y ... #color   (w12 makes it 12 wide, dash makes it broken)\n"
    "With soft, a line or a shape is round and goes exactly through each of its points: "
    "line 520 200 800 360 1080 200 soft #333333 w8 is a hanging cable, and its lowest point is "
    "800 360. In a curve, the middle points of Q and C do not lie on the line.\n"
    "A circle, an ellipse, a rect or a shape with dash is only its broken outline in that "
    "color, for example an orbit.\n"
    "arrow X Y X Y ... #color   the tip is at the last point. Three or more points bend it\n"
    "label X Y X Y Words   the middle of the words, then the point on the thing that they name\n"
    "In a line, an arrow or a label, a joint can take the place of any X Y. It is a point "
    "exactly on a thing that stands on the sheet already:\n"
    "@cable   the nearest point of the thing with the name cable\n"
    "up @cable   straight up from the point before, until it meets cable. Also down, left, right\n"
    "@cable.middle   its middle. Also .top .bottom .left .right\n"
    "For example: line 640 560 up @cable #444444 w4\n"
    "arrow @sac.middle @vessel #2b6cb0 w6\n"
    "label 300 120 @cable Main cable\n"
)
_FORM = (
    "Choose the form that shows the idea best: a cutaway, the steps of a process in order, a "
    "close-up of a small part, two states side by side, or a scene with cause and effect. "
)
_HAND = (
    "from back to front. Before each thing, one short note: its name, what "
    "it is, and to which other things it is joined.\n"
    "- Few things, large. The main thing fills most of the sheet. Draw each thing with the "
    "outline that a reader knows it by, not as a plain box.\n"
    "- Draw the main things first, with numbers. Whatever is joined to them ends on a joint "
    "and not on numbers: a rope, a wire, a beam of light, a pipe (a line as wide as the pipe), "
    "an arrow from one thing into another, and the point of each label.\n"
    "- Fill each thing with one plain light color that says what it is: metal, wood, water, "
    "fire, air, skin, leaf. Outlines are dark gray without a word from you.\n"
    "- Last, each label once, letter by letter as in `labels`, in free space beside its thing. "
    "The letters are 40 high and about 20 wide. No label covers a thing or another label. The "
    "drawing has no other words, numbers or letters, and no title.\n"
)
DRAWING = (
    f"{_SHEET}First, notes of together at most 90 words. {_FORM}Then say for each statement of "
    f"the text which part or arrow shows it, where it is joined, and which way it goes.\nThen the drawing, {_HAND}"
)
# The same for a writer that thinks before it answers: notes would only cost time.
DRAWING_AFTER_THOUGHT = (
    f"{_SHEET}{_FORM}For each statement of the text, think which part or arrow shows it, where it "
    f"is joined, and which way it goes. Do not write this down.\nDraw {_HAND}"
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
    soft: bool = False

    def pairs(self, least: int = 2) -> list[Point]:
        n = self.numbers
        if len(n) < 2 * least:
            raise ValueError("too few points")
        return list(zip(n[::2], n[1::2], strict=False))

    def way(self, least: int, closed: bool = False) -> list[Point]:
        return _bend(self.pairs(least), closed) if self.soft else self.pairs(least)

    def area(self, points: Iterable[Point]) -> Stroke:
        if self.dash:  # an orbit goes around a thing and does not cover it
            return Stroke(tuple(points), True, color=self.color or INK, width=self.width, dash=True)
        return Stroke(tuple(points), True, self.color, width=self.width)

    def open(self, points: Iterable[Point]) -> Stroke:
        return Stroke(tuple(points), color=self.color or INK, width=self.width, dash=self.dash)


@dataclass(frozen=True)
class _Joint:
    """A point on a thing that stands on the sheet already: `@cable`, `@cable.top` or `up @cable`."""

    thing: str
    side: str
    way: str


@dataclass
class _Sheet:
    """What stands on the sheet so far: the places of all words, and each thing that has a name."""

    taken: list[Box] = field(default_factory=list)
    things: dict[str, list[tuple[Point, Point]]] = field(default_factory=dict)
    name: str = ""

    def add(self, strokes: list[Stroke]) -> None:
        """The straight pieces of all outlines belong to the thing whose note was the last one."""
        for s in strokes if self.name else ():
            ring = (*s.points, s.points[0]) if s.closed else s.points
            self.things.setdefault(self.name, []).extend(pairwise(ring))

    def point(self, joint: _Joint, near: Point | None) -> Point:
        pieces = self.things.get(joint.thing)
        if not pieces:
            raise ValueError("a joint on nothing")
        middle = _middle(pieces)
        if joint.side == "middle":
            return middle
        if joint.side:  # the last point of the thing on this side of its middle
            return _meets(middle, _WAYS[joint.side], pieces)[-1]
        near = near or middle
        return (_meets(near, _WAYS[joint.way], pieces) if joint.way else [_nearest(near, pieces)])[0]


_WAYS = {"up": (0, -1), "down": (0, 1), "left": (-1, 0), "right": (1, 0), "top": (0, -1), "bottom": (0, 1)}


def _middle(pieces: list[tuple[Point, Point]]) -> Point:
    xs, ys = zip(*(p for piece in pieces for p in piece), strict=True)
    return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2


def _nearest(to: Point, pieces: list[tuple[Point, Point]]) -> Point:
    def on(a: Point, b: Point) -> Point:
        dx, dy = b[0] - a[0], b[1] - a[1]
        long = dx * dx + dy * dy
        part = max(0.0, min(1.0, ((to[0] - a[0]) * dx + (to[1] - a[1]) * dy) / long)) if long else 0.0
        return a[0] + dx * part, a[1] + dy * part

    return min((on(a, b) for a, b in pieces), key=lambda p: math.dist(p, to))


def _meets(start: Point, way: tuple[int, int], pieces: list[tuple[Point, Point]]) -> list[Point]:
    """Where the straight way from this point meets the thing, from near to far. A way that
    misses the thing ends at its nearest point."""
    along, across = (0, 1) if way[0] else (1, 0)
    found = []
    for a, b in pieces:
        part = (start[across] - a[across]) / (b[across] - a[across]) if a[across] != b[across] else -1
        far = (a[along] + (b[along] - a[along]) * part - start[along]) * way[along]
        if 0 <= part <= 1 and far >= 0:
            found.append(far)
    return [(start[0] + way[0] * far, start[1] + way[1] * far) for far in sorted(found)] or [_nearest(start, pieces)]


_TOKEN = re.compile(r"[^\s,]+")
_COLOR = re.compile(r"#(?:[0-9a-fA-F]{3}){1,2}")
_NUMBER = re.compile(r"-?\d*\.?\d+")
_NAME = re.compile(r"#\s*([\w-]+)\s*(?::|$)")
_JOINT = re.compile(r"@([\w-]+)(?:\.(top|bottom|left|right|middle))?")


def _number(value: str | float) -> float:
    return max(-SHEET[0], min(2 * SHEET[0], float(value)))


def _order(rest: str, sheet: _Sheet) -> _Order:
    look: dict[str, Any] = {}
    numbers: list[float | _Joint] = []
    way = ""
    for token in _TOKEN.findall(rest):
        if _COLOR.fullmatch(token):
            look["color"] = token.lower()
        elif re.fullmatch(r"w\d{1,3}", token):
            look["width"] = max(1, int(token[1:]))
        elif re.fullmatch(r"r\d{1,3}", token):
            look["round"] = float(token[1:])
        elif token in ("dash", "soft"):
            look[token] = True
        elif token in _WAYS:
            way = token
        elif _NUMBER.fullmatch(token):
            numbers.append(_number(token))
        elif joint := _JOINT.fullmatch(token.lower()):
            numbers.append(_Joint(joint[1], joint[2] or "", way))
            way = ""
    return _Order(_joined(numbers, sheet), rest, **look)


def _joined(numbers: list[float | _Joint], sheet: _Sheet) -> list[float]:
    """Each joint becomes the two numbers of its point. It looks from the point before it, and
    the first one looks from the point after it."""
    out: list[float] = []
    for i, n in enumerate(numbers):
        if isinstance(n, _Joint):
            out += sheet.point(n, (out[-2], out[-1]) if len(out) > 1 else _after(n, numbers[i + 1 : i + 3], sheet))
        else:
            out.append(n)
    return out


def _after(first: _Joint, numbers: list[float | _Joint], sheet: _Sheet) -> Point | None:
    if numbers and isinstance(numbers[0], _Joint):  # the short way between the two things
        return sheet.point(numbers[0], sheet.point(_Joint(first.thing, "middle", ""), None))
    x, y = numbers if len(numbers) == 2 else (None, None)
    return (x, y) if isinstance(x, float) and isinstance(y, float) else None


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


def _bend(points: list[Point], closed: bool = False) -> list[Point]:
    """A soft line through all the points."""
    if len(points) < 3:
        return points
    ends = [points[-1], *points, *points[:2]] if closed else [points[0], *points, points[-1]]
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


_LABEL = re.compile(r"((?:-?\d*\.?\d+[\s,]+){2}(?:(?:-?\d*\.?\d+[\s,]+){2}|(?:(?:up|down|left|right)\s+)?@\S+\s+(?:(?:-?\d*\.?\d+[\s,]+){2})?))(.+)")


def _label(rest: str, sheet: _Sheet) -> list[Stroke]:
    """The words, a dot on the thing that they name, and a thin line between them. The words
    stay on the sheet and off the words that stand there already."""
    found = _LABEL.match(rest.strip())
    if not found:
        return []
    try:
        x, y, *target = _order(found[1], sheet).numbers
        target = target[-2:]  # some writers give a thing and also the point on it
    except ValueError:  # its thing is not there, but the words are never lost
        x, y = target = _order(" ".join(found[1].split()[:2]), sheet).numbers
    words = found[2].strip().strip('"')[:60]
    half, high = words_width(words) / 2, WORDS / 2
    x = max(EDGE + half, min(SHEET[0] - EDGE - half, x))
    box = _free_box(x, y, half, high, sheet.taken)
    sheet.taken.append(box)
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
    "shape": lambda o: [o.area(o.way(3, closed=True))],
    "line": lambda o: [o.open(o.way(2))],
    "curve": _curve,
    "arrow": _arrow,
}


def _line(line: str, sheet: _Sheet) -> list[Stroke]:
    command, _, rest = line.strip().partition(" ")
    if command.startswith("#"):
        name = _NAME.match(line.strip())
        sheet.name = name[1].lower() if name else ""
    make = _COMMANDS.get(command)
    try:
        strokes = _label(rest, sheet) if command == "label" else make(_order(rest, sheet)) if make else []
    except ValueError:
        return []
    sheet.add(strokes)
    return strokes


def read(plan: str) -> list[Stroke]:
    """All that the plan draws, from back to front. More lines at its end change nothing before them."""
    sheet = _Sheet()
    return [stroke for line in plan.splitlines()[:400] for stroke in _line(line, sheet)]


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
            half = stroke.width * scale / 2
            for x, y in piece[1:-1] if half > 6 else []:  # the bend of a pipe has slits without this
                draw.ellipse((x - half, y - half, x + half, y + half), stroke.color)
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
