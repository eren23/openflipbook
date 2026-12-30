"""Real windows where the painter painted some."""

from collections.abc import Callable

import numpy as np
import pytest

from city import dressed, forms, kit, panes, wild
from city.drawn import Ground, draw, normals
from city.fit import accessor, unpack
from city.masks import K
from city.pictures import larger
from city.planned import FAR, camera

CREAM, DARK, WOOD = (234, 215, 173), (52, 46, 44), (96, 66, 44)


def wall(w: float, h: float) -> np.ndarray:
    return np.full((round(h * panes.PER), round(w * panes.PER), 3), CREAM, np.float32)


def put(art: np.ndarray, x: float, y: float, w: float, h: float, color: tuple) -> None:
    """A rectangle on a wall. x, y: its lower left corner in meters, from the lower left corner of the wall."""
    up, k = len(art), panes.PER
    art[round(up - (y + h) * k) : round(up - y * k), round(x * k) : round((x + w) * k)] = color


def arched(art: np.ndarray, x: float, y: float, w: float, h: float) -> None:
    put(art, x, y, w, h - w / 2, DARK)
    b, a = np.mgrid[: len(art), : art.shape[1]] / panes.PER
    away = np.hypot(a - x - w / 2, len(art) / panes.PER - b - (y + h - w / 2))
    art[(away < w / 2) & (len(art) / panes.PER - b > y + h - w / 2 - 0.1)] = DARK


def test_the_finder_sees_windows_and_no_beams_lines_doors_or_spots():
    art = wall(26, 11)
    for i, (w, h) in enumerate([(1.0, 1.9), (1.2, 2.0), (1.1, 2.1), (1.1, 2.0)]):
        put(art, 3 + 5 * i, 7 + 0.1 * (i % 2), w, h, DARK)
    for i in range(3):
        arched(art, 6 + 5 * i, 2.4, 1.6, 3.0)
    for y in (5.9, 9.8):
        put(art, 0, y, 26, 0.12, DARK)  # a line of the pen
    for x in (0.4, 25):
        put(art, x, 0, 0.35, 11, WOOD)  # a beam
    put(art, 21.5, 0, 2, 3.2, DARK)  # a door
    put(art, 24, 5, 0.4, 0.5, DARK)  # a hole
    got = panes.even(panes.find(art))
    up, low = ([p for p in got if (p.y > 6) == k] for k in (True, False))
    assert (len(up), len(low)) == (4, 3)
    assert len({(p.w, p.h, p.y) for p in up}) == 1  # one row, one size
    assert np.allclose(sorted(p.x for p in up), [3.5, 8.6, 13.55, 18.55], atol=0.12)
    assert np.allclose(sorted(p.x for p in low), [6.8, 11.8, 16.8], atol=0.12)
    assert np.allclose((up[0].w, up[0].h, low[0].w, low[0].h), (1.1, 2.0, 1.6, 3.0), atol=0.15)
    assert all(p.arch for p in low) and not any(p.arch for p in up)


def test_one_dark_blot_is_no_window_and_two_of_a_kind_are():
    """A crack or a shadow comes alone."""
    art = wall(12, 8)
    put(art, 3, 3, 0.9, 1.6, DARK)
    assert len(panes.find(art)) == 1 and panes.even(panes.find(art)) == []
    put(art, 7, 3, 0.9, 1.6, DARK)
    assert len(panes.even(panes.find(art))) == 2


def dressed_with(parts: list, paint: Callable) -> tuple:
    """Corners and surface numbers of the faces of a painted body. paint: gets the picture of the drawing and the place that each pixel shows."""
    b = kit.walled(forms.whole({"turn": 0, "parts": parts, "look": ""}), parts)
    big = larger(camera(FAR), K)
    ground = Ground((-60, -60), 60.0, np.zeros((3, 3)), np.zeros((120, 120, 3), np.uint8), 1.0)
    drawing = draw(big, ground, b.q, b.colors)
    art = drawing.picture.astype(np.float32)
    paint(art, np.where((drawing.face >= 0)[..., None], drawing.at, np.nan))
    got = dressed.dress(camera(FAR), b.q, b.colors, b, drawing.face, art)
    j, data = unpack(got.glb)
    at, node = j["meshes"][0]["primitives"][0]["attributes"], j["nodes"][0]
    p = accessor(j, data, at["POSITION"])[:, :3] * node["scale"] + node["translation"]
    return b, (p * got.half + got.middle).reshape(-1, 4, 3), accessor(j, data, at["_KIND"])[::4]


def test_a_dark_outline_with_a_grey_middle_is_a_window_and_a_panel_between_beams_is_none():
    """On a wall in the shade the painter gives a window only a dark line and a grey pane. A timbered house has light plaster in its dark frames."""
    art, wood = wall(20, 8), wall(20, 8)
    for x in (3, 8, 13):
        put(art, x, 3, 1.5, 2.4, DARK)
        put(art, x + 0.25, 3.25, 1, 1.9, (176, 160, 130))
        put(wood, x, 3, 1.5, 2.4, WOOD)
        put(wood, x + 0.25, 3.25, 1, 1.9, CREAM)
    assert len(panes.even(panes.find(art))) == 3
    assert panes.find(wood) == []


def test_a_window_below_the_eaves_ends_below_them():
    art = wall(20, 8)
    for x in (3, 8, 13):
        put(art, x, 5.6, 1.3, 2.4, DARK)  # up to the upper edge of the wall
    got = panes.even(panes.find(art))
    assert len(got) == 3 and all(7.5 < p.y + p.h < 7.9 for p in got)
    for x in (3, 8, 13):
        put(
            art, x + 0.2, 5.8, 0.9, 2.2, (176, 160, 130)
        )  # only its outline is dark, and the roof hides the upper line
    assert len(panes.even(panes.find(art))) == 3


def test_the_windows_whose_tops_you_see_say_if_all_of_their_kind_are_round():
    """The roof hides the tops of the upper row, and a cut looks like a flat top. These four outvoted the two round ones below."""
    art = wall(20, 10)
    for x in (2, 7, 12, 17):
        put(art, x, 7.4, 1.4, 2.6, DARK)  # up to the upper edge of the wall
    assert [p.arch for p in panes.even(panes.find(art))] == [False] * 4
    for x in (7, 12):
        arched(art, x, 3, 1.4, 2.6)
    assert [p.arch for p in panes.even(panes.find(art))] == [True] * 6


def test_a_darker_piece_of_the_shade_is_no_window():
    """Beside a wall in the sun all of its shady side is dark. A window has lighter wall on both of its sides."""
    art = wall(20, 8)
    art[:, round(10 * panes.PER) :] *= 0.66
    put(art, 10.8, 3, 1.3, 2.4, tuple(0.57 * c for c in CREAM))
    assert panes.find(art) == []


def test_ragged_spots_and_made_up_ones_are_no_windows():
    """A heart and a wedge are shadows. What the painting does not show was filled in from beside it, and that is no window."""
    art = wall(20, 8)
    y, x = np.mgrid[: len(art), : art.shape[1]] / panes.PER
    for m in (4, 9, 14):
        art[(y > 3) & (abs(x - m) < 1.1 * (1 - (y - 3) / 2.4)) & (y < 5.4)] = DARK
    assert panes.find(art) == []
    full, known = wall(20, 8), np.ones(art.shape[:2])
    for m in (3, 8, 13):
        put(full, m, 3, 1.3, 2.2, DARK)
    assert len(panes.find(full, known)) == 3
    known[:, round(7.5 * panes.PER) :] = 0
    assert len(panes.find(full, known)) == 1


HALL = {"form": "box", "color": "#ead7ad", "size": [18, 8, 9], "up": 0, "at": [0, 0], "turn": 0}


def test_painted_windows_of_a_hall_get_glass_and_a_frame_at_their_place():
    def paint(art: np.ndarray, at: np.ndarray) -> None:
        x, y, z = np.moveaxis(at, -1, 0)
        for m in (-5, 0, 5):
            art[(abs(x - m) < 0.7) & (abs(y - 5) < 1.2) & (z > 3.9)] = DARK

    _, q, kind = dressed_with([HALL], paint)
    glass, frame = (q[kind[:, 0] == n] for n in (wild.GLASS, wild.FRAME))
    front = glass[glass[..., 2].mean(1) > 3]
    assert np.allclose(np.sort(front[..., 0].mean(1)), [-5, 0, 5], atol=0.3)
    assert np.allclose(front[..., 1].mean(1), 5, atol=0.3)
    assert (front[..., 2] > 4.01).all() and (front[..., 2] < 4.2).all()
    assert (normals(front)[:, 2] > 0.99).all()
    assert len(frame) and (kind[kind[:, 0] == wild.FRAME][:, 1:].min(1) > 120).all()  # light


def test_a_wall_without_painted_windows_stays_as_it_is():
    b, q, kind = dressed_with([HALL], lambda art, at: None)
    assert len(q) == len(b.q) and not np.isin(kind[:, 0], (wild.GLASS, wild.FRAME)).any()


@pytest.mark.parametrize("wide", [7, 12])
def test_a_window_of_a_round_tower_lies_before_its_wall(wide: int):
    def paint(art: np.ndarray, at: np.ndarray) -> None:
        x, y, z = np.moveaxis(at, -1, 0)
        a = np.arctan2(x, z) * wide / 2
        for m in (-1.7, 1.2):
            art[(abs(a - m) < 0.6) & (abs(y - 8) < 1.1)] = DARK

    tower = {**HALL, "form": "cylinder", "size": [wide, wide, 14]}
    b, q, kind = dressed_with([tower], paint)
    glass = q[kind[:, 0] == wild.GLASS]
    assert len(glass) >= 2
    side = np.abs(normals(b.q)[:, 1]) < 0.1
    across = np.linspace(glass[:, 0], glass[:, 1], 9)  # also its middle has to lie before the wall
    away = [(across - f[0]) @ out for f, out in zip(b.q[side], normals(b.q)[side], strict=True)]
    assert np.max(away, 0).min() > 0.01
