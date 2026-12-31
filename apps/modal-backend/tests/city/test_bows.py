"""The round top of a door, where the painter painted one."""

import math

import numpy as np
import pytest

from city import bows, dressed, forms, kit, wild
from city.drawn import Ground, draw, normals
from city.fit import accessor, unpack
from city.masks import K
from city.pictures import larger
from city.planned import FAR, camera

CREAM, DARK, WOOD, STONE = (234, 215, 173), (40, 34, 30), (120, 78, 48), (176, 170, 160)
W, H = 4.0, 5.0  # the planned door


def shown(
    x: np.ndarray, y: np.ndarray, rise: float, wood: tuple = WOOD, w: float = W, h: float = H
) -> np.ndarray:
    """A wall with a door, a line of the pen around it, and its bow. x: from the middle of the door, y: up from its foot."""
    art = np.full((*x.shape, 3), CREAM, np.float32)
    for more, color in ((0.18, DARK), (0.0, wood)):
        r = w / 2 + more
        top = h + more + rise * np.sqrt(np.clip(1 - (x / r) ** 2, 0, 1))
        art[(np.abs(x) < r) & (y < top)] = color
    return art


@pytest.mark.parametrize("wood", [WOOD, (44, 98, 150), (52, 50, 50)])
def test_the_painter_says_how_high_the_bow_of_a_door_is(wood):
    x, y = np.arange(-4.8, 4.8, 0.04), np.arange(8, -0.8, -0.04)
    at = np.meshgrid(x, y)
    assert bows.rise(shown(*at, 0.0, wood), x, y, W, H) == 0
    for up in (1.0, 1.5, 2.0):
        assert bows.rise(shown(*at, up, wood), x, y, W, H) == pytest.approx(up, abs=0.25)


def test_the_frame_goes_up_to_the_outer_line_of_a_painted_ring():
    x, y = np.arange(-4.8, 4.8, 0.04), np.arange(9, -0.8, -0.04)
    a, b = np.meshgrid(x, y)
    art = shown(a, b, 1.5)
    assert bows.board(art, x, y, W, H, 1.5) == pytest.approx(0.44)
    for far, aside in ((0.8, 0.0), (1.2, 0.0), (1.2, 0.2)):  # a ring is not always in the middle
        r, up = W / 2 + far, np.maximum(b - H, 0) / (1.5 + far)
        ring = np.abs(np.hypot((a - aside) / r, up) - 1) * r < 0.08
        assert bows.board(np.where(ring[..., None], DARK, art), x, y, W, H, 1.5) == pytest.approx(
            far, abs=0.12
        )


def test_lamps_beside_a_door_and_a_ledge_above_it_are_no_ring():
    x, y = np.arange(-4.8, 4.8, 0.04), np.arange(9, -0.8, -0.04)
    a, b = np.meshgrid(x, y)
    art = shown(a, b, 0.5)
    lamps = (np.abs(np.abs(a) - W / 2 - 1.2) < 0.12) & (b < H)
    ledge = np.abs(b - H - 0.5 - 1.2) < 0.12
    art[lamps | ledge] = DARK
    assert bows.board(art, x, y, W, H, 0.5) == pytest.approx(0.44)


def test_what_hides_a_door_is_no_bow():
    """A roof before the door, or a painter who left the door out."""
    x, y = np.arange(-4.8, 4.8, 0.04), np.arange(8, -0.8, -0.04)
    art = shown(*np.meshgrid(x, y), 1.5)
    art[y < 3.4] = STONE
    assert bows.rise(art, x, y, W, H) == 0
    assert bows.rise(np.full_like(art, CREAM), x, y, W, H) == 0


def hall(*more: dict, door: tuple = (W, 0.5, H)) -> dict:
    part = {"at": [0, 0], "up": 0, "turn": 0, "color": "#ead7ad"}
    parts = [
        {**part, "form": "box", "size": [18, 10, 12]},
        {**part, "form": "door", "at": [0, -5], "size": door, "color": "#784e30"},
    ]
    return {"turn": 0, "look": "", "parts": [*parts, *more]}


def dressed_with(mark: dict, rise: float) -> tuple:
    b = kit.walled(forms.whole(mark), mark["parts"])
    big = larger(camera(FAR), K)
    ground = Ground((-60, -60), 60.0, np.zeros((3, 3)), np.zeros((120, 120, 3), np.uint8), 1.0)
    drawing, face = draw(big, ground, b.q, b.colors), dressed.shows(big, ground, b.q, b.colors).face
    x, y, z = np.moveaxis(drawing.at, -1, 0)
    front = (drawing.face >= 0) & (np.abs(z - 5) < 0.6) & (y < 11.9)
    w, _, h = mark["parts"][1]["size"]
    art = np.where(front[..., None], shown(x, y, rise, w=w, h=h), drawing.picture)
    doors = bows.doors(mark["parts"], 0.0)
    got = dressed.dress(camera(FAR), b.q, b.colors, b, face, art.astype(np.float32), doors=doors)
    j, data = unpack(got.glb)
    at, node = j["meshes"][0]["primitives"][0]["attributes"], j["nodes"][0]
    p = accessor(j, data, at["POSITION"])[:, :3] * node["scale"] + node["translation"]
    q = (p * got.half + got.middle).reshape(-1, 4, 3)
    return b, q[len(b.q) :], accessor(j, data, at["_KIND"])[4 * len(b.q) :: 4]


def test_a_painted_bow_stands_above_the_door_and_leaves_its_opening_free():
    _, more, kind = dressed_with(hall(), 1.4)
    stone, wood = (more[kind[:, 0] == k] for k in (wild.FRAME, wild.WOOD))
    assert len(stone) and len(wood)
    assert stone[..., 1].max() == pytest.approx(
        H + 1.4 + 0.4, abs=0.5
    )  # one pixel is a quarter of a meter
    assert wood[..., 1].min() == pytest.approx(H, abs=0.05)
    middle = more.mean(1)
    assert not ((np.abs(middle[:, 0]) < W / 2 - 0.05) & (middle[:, 1] < H - 0.05)).any()
    assert np.abs(more[..., 0]).max() == pytest.approx(W / 2 + 0.4, abs=0.2)
    before = normals(more)[:, 2] > 0.9
    assert (more[before][..., 2] > 5).all()  # before the wall
    assert (normals(more)[:, 2] > -0.1).all()  # nobody sees the back of a face
    color = kind[kind[:, 0] == wild.FRAME][0, 1:]
    assert np.allclose(color, np.multiply(CREAM, 1.08).clip(0, 255), atol=22)


def test_the_iron_bands_of_a_door_hide_nothing_from_the_painter():
    """They are thinner than the pen of a painter. But they took a third of this small door, and it lost its round top."""
    assert len(dressed_with(hall(door=(3.2, 0.5, 4.2)), 1.1)[1])


def test_a_flat_door_and_a_door_in_an_arch_of_the_plan_stay_as_they_are():
    assert len(dressed_with(hall(), 0.0)[1]) == 0
    arch = {
        "form": "arch",
        "at": [0, -6],
        "size": [8, 2, 9],
        "up": 0,
        "turn": 0,
        "color": "#ead7ad",
    }
    assert bows.doors(hall()["parts"], 0.0) == [(1, 0.0)]
    assert bows.doors(hall(arch)["parts"], 0.0) == []


def test_a_door_that_looks_away_from_the_painter_gets_no_bow():
    mark = hall()
    mark["parts"][1] |= {"at": [0, 5], "turn": 180}
    assert bows.doors(mark["parts"], 0.0) == [(1, math.pi)]
    assert len(dressed_with(mark, 1.4)[1]) == 0
