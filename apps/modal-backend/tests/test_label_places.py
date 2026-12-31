"""The app writes the names of the things on a painting: beside the thing, on quiet paper, and never over another name."""

from __future__ import annotations

import io
import itertools

import numpy as np
import pytest
from PIL import Image, ImageDraw

from providers.label_places import Spot, place

PAPER, INK = "#f6eedc", "#54463a"


def painting(*things: tuple[float, float, float, float], paper: str = PAPER, ink: str = INK) -> bytes:
    """A sheet with rough dark things on it. A box is left, top, right, bottom, from 0 to 1."""
    im = Image.new("RGB", (1536, 864), paper)
    draw, dice = ImageDraw.Draw(im), np.random.default_rng(3)
    for left, top, right, bottom in things:
        box = (left * 1536, top * 864, right * 1536, bottom * 864)
        draw.rectangle(box, fill=ink)
        for x, y in dice.uniform((box[0], box[1]), (box[2], box[3]), (400, 2)):
            draw.ellipse((x - 4, y - 4, x + 4, y + 4), fill=paper)
    out = io.BytesIO()
    im.save(out, "PNG")
    return out.getvalue()


def spot(label: str, thing: tuple[float, float, float, float]) -> Spot:
    left, top, right, bottom = thing
    return {"label": label, "thing": list(thing), "point": [(left + right) / 2, (top + bottom) / 2]}


def shared(a: list[float] | tuple[float, ...], b: list[float] | tuple[float, ...]) -> float:
    return max(0.0, min(a[2], b[2]) - max(a[0], b[0])) * max(0.0, min(a[3], b[3]) - max(a[1], b[1]))


def test_a_name_stands_on_plain_paper_near_its_thing() -> None:
    engine = (0.3, 0.3, 0.7, 0.8)
    ((word, light),) = place(painting(engine), [spot("Engine", (0.3, 0.3, 0.45, 0.8))])
    assert shared(word, engine) == 0, "not on the busy part"
    assert not light
    assert max(word[0] - 0.375, 0.375 - word[2], 0) < 0.25, "and not far away"


@pytest.mark.parametrize("crowd", [2, 4, 6])
def test_no_name_lies_on_another_one_or_on_a_point(crowd: int) -> None:
    things = [(0.4 + n * 0.035, 0.4, 0.42 + n * 0.035, 0.6) for n in range(crowd)]
    spots = [spot(f"Little part {n}", thing) for n, thing in enumerate(things)]
    words = [word for word, _ in place(painting(*things), spots)]
    assert len(words) == crowd
    for a, b in itertools.combinations(words, 2):
        assert shared(a, b) == 0
    for word, one in itertools.product(words, spots):
        x, y = one["point"]
        assert not (word[0] < x < word[2] and word[1] < y < word[3])
    assert all(word[0] >= 0 and word[1] >= 0 and word[2] <= 1 and word[3] <= 1 for word in words)


def test_a_name_does_not_cover_a_small_thing_with_another_name() -> None:
    """On the middle of a pale valve, the name "Chamber" would name the valve."""
    chamber, valve = (0.02, 0.02, 0.98, 0.98), (0.35, 0.44, 0.65, 0.56)
    im = Image.open(io.BytesIO(painting(chamber)))
    ImageDraw.Draw(im).rectangle((0.35 * 1536, 0.44 * 864, 0.65 * 1536, 0.56 * 864), fill=PAPER)
    out = io.BytesIO()
    im.save(out, "PNG")
    upper: Spot = {"label": "Chamber", "thing": list(chamber), "point": [0.5, 0.38]}
    words = [word for word, _ in place(out.getvalue(), [upper, {"label": "Valve", "thing": list(valve), "point": [0.4, 0.5]}])]
    assert shared(words[0], valve) == 0


def test_a_long_name_gets_two_lines() -> None:
    wide, tall = (word for word, _ in place(painting(), [spot("Lung", (0.2, 0.2, 0.3, 0.3)), spot("Right lower chamber", (0.6, 0.6, 0.7, 0.7))]))
    assert (tall[3] - tall[1]) > 1.6 * (wide[3] - wide[1])


def test_the_letters_are_light_on_a_dark_painting() -> None:
    night = painting((0.4, 0.4, 0.6, 0.6), paper="#0c1226", ink="#c9b27a")
    ((_, light),) = place(night, [spot("Moon", (0.4, 0.4, 0.6, 0.6))])
    assert light


def test_nothing_to_name_is_no_error() -> None:
    assert place(painting(), []) == []
