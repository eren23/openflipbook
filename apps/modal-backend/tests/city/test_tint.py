"""The painted colors of the land: both maps give a place the same color."""

from types import SimpleNamespace

import numpy as np

from city.masks import K
from city.painted import CELL
from city.tint import Tint


def test_the_town_map_takes_its_margin_from_the_big_map() -> None:
    """The map of the town is larger than the area that the builder reads. Its last row must not run on over the foot of a mountain."""
    shape, zero = (40, 60), np.array([-15.0, -10.0])
    work = SimpleNamespace(shape=shape, zero=zero, size=(60 * K, 40 * K))
    t = Tint.__new__(Tint)
    t.b = SimpleNamespace(w=work, peaks=[True], bare=lambda at: np.zeros(at.shape[:-1]))
    t.at, t.base = np.zeros((*shape, 3)), np.ones((2, *shape, 3))
    t.both, t.rock = np.full((2, *shape, 3), 3.0), np.ones((2, 1, 3))
    t.seen, t.high = np.ones(shape, bool), np.zeros(shape, bool)
    frame = [-40, -30, 80, 60]
    land = np.full((50, 50, 4), 128, np.uint8)
    got = t.near(frame, ([-100.0, -100.0], 4.0, land))

    z, x = np.indices(got.shape[:2])
    x, z = x * 2 + 1 + frame[0], z * 2 + 1 + frame[1]
    inside = (np.abs(x) < 15 - CELL) & (np.abs(z) < 10 - CELL)
    beyond = (np.abs(x) > 15 + CELL) | (np.abs(z) > 10 + CELL)
    assert (got[inside] == round(128 * 3 ** (1 / 3))).all()
    assert (got[beyond] == 128).all()
