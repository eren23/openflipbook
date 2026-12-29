"""The painter's shore, found from the colors of the painting alone. The paintings are made here, so their true shore is known."""

import numpy as np

from city import coast
from city.painted import CELL

SIZE = 400  # squares of half a metre
SEA, GRASS, SHADE = (60, 120, 150), (120, 150, 70), (150, 170, 190)
Z, X = np.mgrid[:SIZE, :SIZE] * CELL
FREE = np.full((SIZE, SIZE), 99.0)  # nothing of a town is near
NONE = np.zeros((SIZE, SIZE), bool)  # nothing hides the ground
LEAVES = (30, 60, 20)


def paint(water: np.ndarray, *spots: tuple) -> np.ndarray:
    art = np.where(water[..., None], SEA, GRASS).astype(float)
    for where, color in spots:
        art[where] = color
    noise = np.random.default_rng(1).normal(0, 14, art.shape)
    return (art + noise).clip(0, 255).astype(np.uint8)


def shore(water: np.ndarray) -> np.ndarray:
    """Metres from the west to the sea, for each row."""
    return water.argmax(1) * CELL


def test_the_shore_is_where_the_painter_drew_it():
    drawn = 120 + 9 * np.sin(Z / 18)
    got = coast.painted(paint(drawn < X), X > 120, NONE, NONE, FREE)
    assert np.abs(shore(got) - drawn[:, 0]).mean() < 0.8
    assert np.abs(shore(got) - drawn[:, 0]).max() < 3


def test_where_the_town_stands_at_the_water_the_shore_stays():
    drawn = 120 - 10 * np.ones_like(Z)
    room = np.hypot(np.maximum(0, np.abs(X - 110) - 8), np.maximum(0, np.abs(Z - 100) - 20))
    got = shore(coast.painted(paint(drawn < X), X > 120, room == 0, NONE, room))
    town = np.abs(Z[:, 0] - 100) < 20
    assert np.abs(got[town] - 120).max() < 2.5
    assert np.abs(got[np.abs(Z[:, 0] - 100) > 45] - 110).max() < 2
    assert np.abs(np.diff(got)).max() < 3, "it goes from one to the other without a step"


def test_a_blue_roof_and_a_pond_are_no_sea():
    pond = np.hypot(X - 60, Z - 60) < 12
    got = coast.painted(paint(X > 120, (pond, SEA)), X > 120, NONE, NONE, FREE)
    assert not got[pond].any()


def test_without_colors_the_plan_decides():
    got = coast.painted(paint(X > 500), X > 120, NONE, NONE, FREE)
    assert np.abs(shore(got) - 120).max() < 1.5


def test_a_river_stays_near_its_place():
    """The shade on the snow beside it has nearly its color."""
    river, drawn = np.abs(X - 100) < 6.5, np.abs(X - 103) < 6.5
    shade = (X > 109.5) & (X < 130) & (np.abs(Z - 100) < 15)
    got = coast.painted(paint(drawn, (shade, SHADE)), river, NONE, NONE, FREE)
    assert np.abs(shore(got) - 96.5).max() < 1.5
    wide = got.sum(1) * CELL
    assert wide.min() > 11
    assert wide.max() < 19


def test_behind_a_tree_the_shore_goes_on_as_beside_it():
    drawn = X > 112
    tree = (np.abs(X - 112) < 7) & (np.abs(Z - 100) < 6)
    art = paint(drawn, (tree, LEAVES))
    for house, leaves in ((tree, NONE), (NONE, tree)):
        got = coast.painted(art, X > 120, house, leaves, FREE)
        assert np.abs(shore(got) - 112).max() < 2


def test_a_forest_that_the_painter_left_out_hides_nothing():
    drawn = X > 112
    plan = (X > 60) & (X < 126) & (Z > 40)  # the forest of the plan
    art = paint(drawn, (plan & (X < 95), LEAVES))
    got = coast.painted(art, X > 120, NONE, plan, FREE)
    assert np.abs(shore(got) - 112).max() < 2


def test_the_shore_has_no_teeth():
    """The shade of a single tree and a stroke of the brush are smaller than a bay."""
    teeth = (np.abs(X - 120) < 5) & (np.abs(Z % 20 - 10) < 2.5)
    for side in (X > 120, X < 120):
        got = coast.painted(paint((X > 120) ^ (teeth & side)), X > 120, NONE, NONE, FREE)
        assert np.ptp(shore(got)) < 3.5


def test_a_brook_stays_a_brook():
    brook = np.abs(X - 100) < 2
    got = coast.painted(paint(brook), brook, NONE, NONE, FREE)
    assert np.abs(got.sum(1) * CELL - 4).max() < 1.6


def test_a_wall_across_a_river_is_no_dam():
    """The painter draws the foot of a wall over the water, and wider than the plan."""
    for half, foot in ((2.5, 6), (2.5, 20), (5, 6), (8, 14)):
        river, wall = np.abs(X - 100) < half, np.abs(Z - 100) < foot / 2
        got = coast.painted(paint(river & ~wall), river, NONE, NONE, FREE)
        assert (got & river).sum(1).min() * CELL > 1.2 * half, "the water goes on below it"


def test_between_a_new_bank_and_the_old_one_no_ditch_is_left():
    river, here = np.abs(X - 100) < 10, np.abs(Z - 100) < 30
    tongue = here & (X > 98) & (X < 107)  # snow on the ice, and the shade of the old bank behind it
    got = coast.painted(paint(river & ~tongue), river, NONE, NONE, FREE)
    assert not got[(np.abs(Z - 100) < 20) & (X > 101)].any()
    assert got[np.abs(X - 94) < 2].all()
