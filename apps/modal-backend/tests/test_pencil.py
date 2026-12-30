"""The pencil plan: each line is one thing on the sheet, and all of them are one picture."""

from __future__ import annotations

import io
import math
from itertools import pairwise

import pytest
from PIL import Image

from providers import pencil


def _one(line: str) -> pencil.Stroke:
    strokes = pencil.read(line)
    assert len(strokes) == 1, strokes
    return strokes[0]


def _box(stroke: pencil.Stroke) -> tuple[int, int, int, int]:
    xs, ys = zip(*stroke.points, strict=True)
    return round(min(xs)), round(min(ys)), round(max(xs)), round(max(ys))


@pytest.mark.parametrize(
    ("line", "box", "closed"),
    [
        ("circle 800 450 200 #c4cbd4", (600, 250, 1000, 650), True),
        ("ellipse 800 450 200 100 #c4cbd4", (600, 350, 1000, 550), True),
        ("rect 100 120 300 80 #ddd", (100, 120, 400, 200), True),
        ("rect 100 120 300 80 r20 #ddd", (100, 120, 400, 200), True),
        ("shape #ddd 10 10 90 10 90 60", (10, 10, 90, 60), True),
        ("line 10 10 90 10 90 60", (10, 10, 90, 60), False),
        ("curve #ddd M 100 100 L 200 100 L 200 300 Z", (100, 100, 200, 300), True),
        ("curve M100,100 h100 v200", (100, 100, 200, 300), False),
        # Half a circle, as each lit half of the moon is drawn.
        ("curve #ddd M 800 100 A 40 40 0 0 1 800 180 Z", (800, 100, 840, 180), True),
        ("curve M 0 0 C 0 100 200 100 200 0", (0, 0, 200, 75), False),
        ("curve M 0 0 Q 100 100 200 0", (0, 0, 200, 50), False),
        # Without a Z the color is that of the line, as in a pipe or a coil.
        ("curve #3399ee M 0 0 L 100 0 L 100 50", (0, 0, 100, 50), False),
    ],
)
def test_a_line_is_one_outline(line: str, box: tuple[int, ...], closed: bool) -> None:
    stroke = _one(line)
    assert _box(stroke) == pytest.approx(box, abs=1)
    assert stroke.closed is closed


def test_the_look_of_a_line() -> None:
    line = _one("line 0 0 100 0 w12 #aa0000 dash")
    assert (line.color, line.width, line.dash, line.fill) == ("#aa0000", 12, True, "")
    assert _one("circle 5 5 5 #aaccee").fill == "#aaccee"
    assert _one("circle 5 5 5").fill == ""


@pytest.mark.parametrize("line", ["ellipse 800 450 480 280 dash #ffffff", "circle 800 450 200 #ffffff dash", "rect 0 0 90 90 dash #ffffff", "curve #ffffff M 0 0 L 90 0 L 90 90 Z dash"])
def test_a_dashed_ring_covers_nothing(line: str) -> None:
    ring = _one(line)
    assert (ring.closed, ring.dash, ring.fill, ring.color) == (True, True, "", "#ffffff")


THINGS = """# cable: the main cable, over both towers
line 100 100 500 300 900 100 #222222 w12
# road: from bank to bank
rect 0 600 1600 40 #5a6268
# sac: one air sac
circle 1200 300 100 #ffe3e0
"""


def _end(line: str, at: int = -1) -> tuple[int, int]:
    x, y = pencil.read(THINGS + line)[3].points[at]
    return round(x), round(y)


@pytest.mark.parametrize(
    ("line", "end"),
    [
        ("line 300 600 up @cable #444444 w4", (300, 200)),
        ("line 700 0 down @cable", (700, 200)),
        ("line 1600 300 left @sac", (1300, 300)),
        ("line 1200 0 @sac", (1200, 200)),
        ("line 500 900 @cable", (500, 300)),
        ("line 1200 0 @sac.middle", (1200, 300)),
        ("line 0 0 @road.top", (800, 600)),
        ("line 0 0 @road.bottom", (800, 640)),
        ("line 0 0 @sac.left", (1100, 300)),
        ("line 0 0 @Sac.right", (1300, 300)),
        # Nothing stands on this way, so it is the nearest point.
        ("line 1500 300 up @sac", (1300, 300)),
    ],
)
def test_a_joint_lies_exactly_on_its_thing(line: str, end: tuple[int, int]) -> None:
    assert _end(line) == end


def test_a_joint_can_be_the_first_point() -> None:
    assert _end("line @cable.bottom 500 600", 0) == (500, 300)
    assert _end("line @sac 1200 900", 0) == (1200, 400)
    # Two joints: the nearest points of the two things.
    assert (_end("line @sac @road", 0), _end("line @sac @road")) == ((1200, 400), (1200, 600))


def test_an_arrow_goes_from_the_middle_through_the_wall() -> None:
    shaft, tip = pencil.read(THINGS + "arrow @sac.middle @road #cc0000")[3:]
    assert shaft.points[0] == pytest.approx((1200, 300), abs=1)
    assert tip.points[0] == pytest.approx((1200, 600), abs=1)


def test_the_dot_of_a_label_lies_on_its_thing() -> None:
    _, dot, words = pencil.read(THINGS + "label 500 80 @cable Main cable")[3:]
    box = _box(dot)
    assert words.words == "Main cable"
    # The nearest point of the cable, between the two sides of the sag.
    x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    assert y == pytest.approx(100 + 200 * (1 - abs(x - 500) / 400), abs=1)


def test_a_joint_on_a_thing_that_is_not_there_draws_nothing() -> None:
    assert len(pencil.read(THINGS + "line 0 0 @moon")) == 3
    assert len(pencil.read("line 0 0 @cable\n" + THINGS)) == 3
    # But the words of a label are never lost.
    assert [s.words for s in pencil.read(THINGS + "label 500 80 @moon The Moon")[3:]] == ["The Moon"]


@pytest.mark.parametrize("note", ["#moon", "# moon", "# Moon:", "# moon : it is full"])
def test_a_writer_names_a_thing_in_many_ways(note: str) -> None:
    assert len(pencil.read(f"{note}\ncircle 300 300 90\nline 0 0 @moon")) == 2


def test_a_soft_line_goes_through_each_of_its_points() -> None:
    cable = _one("line 100 100 500 300 900 100 soft #222222")
    assert not cable.closed and len(cable.points) > 20
    for point in ((100, 100), (500, 300), (900, 100)):
        assert min(math.dist(point, p) for p in cable.points) < 1
    lens = _one("shape #cde 100 300 300 100 500 300 300 500 soft")
    assert lens.closed and lens.fill == "#cde"
    # It is round on all sides: a quarter of the way it is outside the straight side.
    assert min(math.dist((300, 300), p) for p in lens.points) > 150


def test_an_arrow_ends_with_its_tip_on_the_last_point() -> None:
    shaft, tip = pencil.read("arrow 100 100 300 100 #cc0000")
    assert max(x for x, _ in tip.points) == 300
    assert tip.closed and tip.fill == "#cc0000"
    # The shaft stops inside the tip, so it does not stick out in front of it.
    assert 260 < max(x for x, _ in shaft.points) < 300


def test_an_arrow_through_three_points_is_bent() -> None:
    shaft, _tip = pencil.read("arrow 100 300 200 200 300 300")
    assert len(shaft.points) > 10
    assert min(y for _, y in shaft.points) == pytest.approx(200, abs=8)


def test_a_label_has_its_words_and_a_thin_line_to_its_thing() -> None:
    line, dot, words = pencil.read("label 300 100 300 400 Connecting rod")
    assert words.words == "Connecting rod"
    assert words.points == ((300, 100),)
    assert line.points[-1] == (300, 400)
    assert 100 < line.points[0][1] < 150, "the line starts below the words, not in them"
    assert _box(dot)[1] < 400 < _box(dot)[3]


def test_a_label_stays_on_the_sheet() -> None:
    words = pencil.read("label 10 890 300 400 Connecting rod")[-1]
    (x, y), half = words.points[0], pencil.words_width("Connecting rod") / 2
    assert x - half >= 40
    assert y <= 860


def test_two_labels_never_stand_in_the_same_place() -> None:
    plan = "label 300 100 300 400 Hot steam\nlabel 320 110 500 400 Piston"
    first, second = (s.points[0] for s in pencil.read(plan) if s.words)
    assert first == (300, 100), "the words that stand there already do not move"
    assert abs(second[1] - first[1]) >= pencil.WORDS


def test_more_lines_change_nothing_before_them() -> None:
    plan = "circle 1 2 3\nlabel 300 100 300 400 Hot steam\nlabel 320 110 500 400 Piston"
    whole = pencil.read(plan)
    for n in (1, 2):
        part = pencil.read("\n".join(plan.splitlines()[:n]))
        assert whole[: len(part)] == part


def test_words_on_their_thing_need_no_line() -> None:
    assert [s.words for s in pencil.read("label 300 100 310 105 Earth")] == ["Earth"]


def test_a_label_can_begin_with_a_number() -> None:
    assert pencil.read("label 300 100 300 400 4 chambers")[-1].words == "4 chambers"


@pytest.mark.parametrize(
    "line",
    ["", "# a note", "circle 1 2", "sing 1 2 3", "label 1 2 x", "curve M", "circle a b c", "<svg>"],
)
def test_a_line_that_is_no_command_draws_nothing(line: str) -> None:
    assert pencil.read(line) == []


def test_one_bad_line_does_not_stop_the_drawing() -> None:
    assert len(pencil.read("circle 1 2 3\ncircle ?\ncircle 4 5 6")) == 2


def test_numbers_far_outside_the_sheet_are_pulled_in() -> None:
    assert _box(_one("line 0 0 99999999 0"))[2] <= 2 * pencil.SHEET[0]


def test_the_browser_gets_plain_path_data() -> None:
    wire = pencil.wire(pencil.read("line 0 0 100 0 dash\nlabel 300 100 300 400 A <b>"))
    assert wire[0] == {"d": "M0 0L100 0", "color": "#333333", "width": 4, "dash": True}
    assert wire[-1] == {"words": "A <b>", "x": 300, "y": 100}


def test_the_plan_becomes_a_picture_for_the_painter() -> None:
    png = pencil.picture(pencil.read("rect 0 0 800 900 #ff0000\nline 800 0 800 900 #0000ff w40"))
    image = Image.open(io.BytesIO(png)).convert("RGB")
    assert image.size == (1024, 576)
    assert image.getpixel((200, 300)) == (255, 0, 0)
    assert image.getpixel((512, 300)) == (0, 0, 255)
    assert image.getpixel((900, 300)) == (255, 255, 255)


def test_the_words_are_readable_on_a_dark_ground() -> None:
    dark = "rect 0 0 1600 900 #101830\n"
    words = "label 800 450 800 450 Lit half"
    plain, written = (
        Image.open(io.BytesIO(pencil.picture(pencil.read(plan)))).convert("L") for plan in (dark, dark + words)
    )
    assert plain.getextrema()[1] < 60
    assert written.getextrema() == (written.getextrema()[0], 255), "a light rim around the letters"


def test_the_notes_name_the_shapes_and_nothing_else() -> None:
    plan = """# Key warding slot insert (180, 150)
rect 1 2 3 4
#   upper canal water level y 210
circle 5 5 5
# labels
label 1 1 2 2 Bow
# Left gate: 12 34 56 78
"""
    assert pencil.things(plan) == ["Key warding slot insert", "upper canal water level", "Left gate"]


def test_a_label_can_name_a_thing_and_the_point_on_it() -> None:
    line, dot, words = pencil.read("# beam: light\nline 100 100 900 500 #22aa22\nlabel 1420 500 @beam 500 300 Reflected light")[-3:]
    assert words.words == "Reflected light"
    assert line.points[1] == (500, 300) and dot.closed


def test_a_wide_round_pipe_has_no_slits() -> None:
    pipe = pencil.read("line 200 700 400 300 800 200 1200 300 1400 700 soft #555555 w120")
    sheet = Image.open(io.BytesIO(pencil.picture(pipe, (1600, 900)))).convert("L")
    slits = 0
    for a, b in pairwise(pipe[0].points[1:-1]):
        long = math.dist(a, b)
        for side in (-50, 50):  # beside the middle of the pipe, and well inside it
            at = ((a[0] + b[0]) / 2 - (b[1] - a[1]) / long * side, (a[1] + b[1]) / 2 + (b[0] - a[0]) / long * side)
            slits += sheet.getpixel((round(at[0]), round(at[1]))) > 100
            joint = (b[0] - (b[1] - a[1]) / long * side, b[1] + (b[0] - a[0]) / long * side)
            slits += sheet.getpixel((round(joint[0]), round(joint[1]))) > 100
    assert slits == 0
