"""The forms that a plan has for its landmarks: what a mason builds, and what grows, shines or waves."""

import cv2
import numpy as np
import pytest
from scipy.spatial import ConvexHull

from city import crafts, drawn, forms, layout, wild
from city.fit import Camera

ALL = [*layout.FORMS, *layout.WILD, *layout.FLAT]


def one(form: str, **more) -> dict:
    size = {"size": [6, 4, 9], "at": [0, 0], "up": 0, "turn": 0}
    return {"form": form, "color": "#c08850", **size, **more}


def test_the_planner_can_ask_only_for_forms_that_can_be_drawn():
    part = layout.SCHEMA["properties"]["landmarks"]["items"]["properties"]["parts"]["items"]
    assert part["properties"]["form"]["enum"] == ALL and set(ALL) <= forms.FORMS.keys()
    assert all(f"{form}: " in layout.question("a town") for form in ALL)


@pytest.mark.parametrize("form", ALL)
def test_a_form_fills_its_size_and_stands_on_the_ground(form):
    q, colors = forms.body(one(form))
    p = q.reshape(-1, 3)
    wide, high, deep = np.ptp(p, 0)
    assert len(colors) == len(q) and abs(p[:, 1].min()) < 1e-6
    assert abs(high - 9) < 0.01 and 5.6 < wide < 6.3
    assert deep < 4.1 if form == "flag" else 3.7 < deep < 4.1


@pytest.mark.parametrize("form", layout.WILD)
def test_a_wild_form_has_no_open_side(form):
    """Nobody looks into it, also when it stands on a tower. The faces of a closed body look out, and their directions add up to nothing."""
    q, _ = forms.body(one(form, up=20))
    out = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1]) / 2
    assert np.abs(out.sum(0)).max() < 1e-6 * np.linalg.norm(out, axis=1).sum()
    assert (out * (q.mean(1) - q.mean((0, 1)))).sum() > 0


def shape(q: np.ndarray, side: int) -> np.ndarray:
    """What hides the sky: its outline from the front (side 0) or from its left side (2), from the foot up."""
    page, p = np.zeros((200, 200), np.uint8), q[..., [side, 1]]
    low = p.min((0, 1))
    for f in (p - low) / (p.max((0, 1)) - low) * 199:
        cv2.fillConvexPoly(page, np.int32(f), 1)
    return page.astype(bool)


def test_a_statue_of_an_animal_has_legs_and_looks_to_the_front():
    seen = shape(forms.body(one("beast", size=[3, 6, 4]))[0], 2)
    legs = np.flatnonzero(np.diff(seen[20].astype(int)) == 1)
    assert (
        len(legs) == 2 and not seen[20, 90:110].any()
    )  # from the side: two legs, and the air between them
    assert seen[-8:, 100:].any() and not seen[-8:, :100].any()  # the head is the highest part


def ahead(size: list) -> np.ndarray:
    """The corners of the front tenth of an animal: its muzzle. As shares of its size."""
    q, _ = forms.body(one("beast", size=size))
    w, d, h = size
    return q[(q[..., 2] > 0.4 * d).all(1)].reshape(-1, 3) / (w, h, d)


@pytest.mark.parametrize("size", [[4, 5.5, 4], [2, 4, 2.4], [1.7, 6, 5.4]])
def test_an_animal_has_round_legs(size):
    """When a fat one was only a wide horse, its legs were boards."""
    q, _ = forms.body(one("beast", size=size))
    _, _, h = size
    foot = q[(q[..., 1] < 0.12 * h).all(1) & (q[..., 0] > 0).all(1) & (q[..., 2] > 0).all(1)]
    wide, _, deep = np.ptp(foot.reshape(-1, 3), 0)
    assert 0.6 < wide / deep < 1.6


def test_a_heavy_animal_has_a_big_low_head_and_a_slender_one_holds_it_high():
    """Its size makes it a hippo or a horse. Statues of hippos looked like bears: a small head stood above a fat body."""
    hippo, horse = ahead([4, 5.5, 4]), ahead([1.7, 6, 5.4])
    assert np.ptp(hippo[:, 0]) > 0.45 and hippo[:, 1].max() < 0.75
    assert np.ptp(horse[:, 0]) < 0.6 and horse[:, 1].min() > 0.6


@pytest.mark.parametrize("size", [[4, 5.5, 4], [1.7, 6, 5.4]])
def test_an_animal_has_two_eyes(size):
    q, c = forms.body(one("beast", size=size))
    eyes = q[c.sum(1) < 0.5 * np.median(c.sum(1))].mean(1) / (size[0], size[2], size[1])
    left, right = (eyes[eyes[:, 0] * s > 0].mean(0) for s in (-1, 1))
    assert np.allclose(left, right * (-1, 1, 1), atol=0.01)
    assert left[1] > 0.5 and left[2] > 0.2


def test_statues_of_brass_shine_and_the_stone_below_them_does_not():
    """The words of a plan name the metal, and the color of a part says which part it is."""
    lion = dict(form="beast", at=[0, 0], size=[2, 4, 3], up=2.0, turn=0.0)
    parts = [
        dict(form="box", at=[0, 0], size=[3, 5, 2], up=0.0, turn=0.0, color="#8f877a"),
        dict(lion, color="#d0a03c"),
        dict(lion, color="#a8a49a", at=[6, 0]),
    ]

    def looks(words: str) -> list:
        mark = dict(look=words, parts=parts, turn=0.0)
        body = forms.whole(dict(mark, parts=crafts.grown(mark)))
        return [set(body.on[body.part == n]) for n in range(3)]

    assert looks("A gleaming brass lion and a stone lion") == [{0}, {wild.METAL}, {wild.PLAIN}]
    assert looks("Two painted lions") == [{0}, {wild.PLAIN}, {wild.PLAIN}]


def test_a_statue_of_a_person_has_a_head_on_shoulders():
    wide = shape(forms.body(one("figure", size=[2, 1.4, 5]))[0], 0).sum(1)
    assert wide[186] < 0.6 * wide[150] and wide[186] > 20


def test_dice_give_the_same_stone_each_time():
    """The painter's drawing and the walk are made one after the other. Two stones side by side are not the same."""
    a, b, other = (forms.body(one("rock", size=s))[0] for s in ([3, 2, 6], [3, 2, 6], [3, 2, 7]))
    assert np.array_equal(a, b)
    assert a.shape != other.shape or not np.allclose(a / (3, 6, 2), other / (3, 7, 2), atol=0.05)


def test_a_stone_has_a_round_top():
    """With points in random directions one stone was a needle, and the top of the next one was cut off."""

    def area(q: np.ndarray, share: float) -> float:
        y, ends = share * q[..., 1].max(), []
        for a, b in ((q[:, i], q[:, i - 1]) for i in range(4)):
            m = (a[:, 1] - y) * (b[:, 1] - y) < 0
            k = (y - a[m, 1]) / (b[m, 1] - a[m, 1])
            ends.append(a[m] + (b[m] - a[m]) * k[:, None])
        return ConvexHull(np.concatenate(ends)[:, [0, 2]]).volume

    for size in ((2.5, 2.0, 6.0), (15.0, 11.0, 11.0)):
        for i in range(60):
            q, _ = wild.rock(*(v + i / 100 for v in size), (140, 137, 128))
            assert 0.07 < area(q, 0.93) / area(q, 0.4) < 0.4, (size, i)


def test_an_altar_among_standing_stones_is_no_masonry():
    slab, stone = dict(form="box", up=1.6), dict(form="rock", up=0.0)
    assert wild.surface(slab, [slab, stone]) == wild.STONE
    house = [slab, stone, dict(form="gable", up=3.0)]
    assert wild.surface(slab, house) == 0  # a house beside a stone keeps its walls


def test_the_sun_reaches_each_side_of_a_ball_that_looks_to_it():
    """Small steep faces once threw a shadow beside themselves, and the painter got a ball with dark spots."""
    q, colors = forms.body(one("ball", size=[9, 9, 9]))
    lawn = drawn.Ground([-30, -30], 3, np.zeros((21, 21)), np.full((60, 60, 3), 90, np.uint8), 1)
    got = drawn.draw(Camera(38, 5, 400, 300, 200), lawn, q, colors)
    to_sun = drawn.normals(q)[got.face] @ drawn.SUN
    lit = (got.face >= 0) & (to_sun > 0.25)
    assert lit.sum() > 5000 and (got.light[lit] > 0).mean() > 0.995


def test_a_tree_has_leaves_on_a_trunk_of_wood():
    trunk, crown = one("cylinder", size=[2, 2, 8]), one("crown", up=6, size=[12, 12, 9])
    body = forms.whole({"turn": 30, "parts": [trunk, crown, one("cylinder", at=[9, 0])]})
    assert [set(body.on[body.part == n]) for n in range(3)] == [{wild.WOOD}, {wild.LEAVES}, {0}]


def test_the_trunk_of_a_tree_has_roots_and_limbs():
    """A plain cylinder below a crown looks like the pillar of a building."""

    def wide(*parts: dict) -> np.ndarray:
        """From its left to its right side, at each height."""
        body = forms.whole({"turn": 0, "parts": parts})
        return np.array([np.ptp(np.flatnonzero(r)) for r in shape(body.q[body.part == 0], 0)]) / 199

    trunk, crown = one("cylinder", size=[4, 4, 8]), one("crown", up=6, size=[19, 17, 13])
    got = wide(trunk, crown)
    foot, middle, top = got[:4].max(), got[70:100].max(), got[-6:].max()
    assert min(foot, top) > 1.4 * middle and middle > 0.4
    door = one("door", size=[1.4, 0.3, 2.4], at=[0, -2])
    assert wide(trunk, crown, door).min() > 0.95, "a house in a tree has a round wall"
    well = one("cylinder", size=[3, 3, 1.2], at=[4, 0])
    assert wide(well, trunk, crown).min() > 0.95, "a well below a tree is no trunk"


def test_you_see_the_sky_between_spokes_and_between_sails():
    """A clock and a round window are closed, also brown ones."""
    parts = [one(f, color="#5e3f26", size=[6, 1, 6]) for f in ("disk", "wheel", "sails")]
    disk, wheel, sails = (shape(forms.body(p)[0], 0) for p in parts)
    assert disk.mean() > 0.75 and wheel.mean() < 0.6 and sails.mean() < 0.5
    assert sails[95:105, 95:105].all(), "four arms around one axle"
    assert not sails[:40, 95:105].any(), "no arm hangs before the door"
    body = forms.whole({"turn": 0, "parts": parts})
    looks = [set(body.on[body.part == n]) for n in range(3)]
    assert looks == [{wild.PLAIN}, {wild.WOOD}, {wild.WOOD}]


def test_nobody_looks_through_the_beam_of_a_door():
    door = {"form": "door", "size": [2, 0.3, 3], "color": "#5a4030", "up": 0, "turn": 0}
    q, _ = forms.body(door)
    down = drawn.normals(q)[:, 1] < -0.9
    beam = q[down & (q[..., 1].max(1) > 2)]
    assert np.isclose(np.ptp(beam[..., 0]), 2 - 2 * forms.frame(2))
    assert np.isclose(np.ptp(beam[..., 2]), 0.3)


@pytest.mark.parametrize("w, bands", [(1.4, 1), (3.0, 2)])
def test_a_shut_door_has_the_iron_bands_of_the_open_one(w, bands):
    """The page puts two bands on each leaf that opens (city.js). Without them here they came out of nothing."""
    q, c = forms.body({"form": "door", "size": [w, 0.5, 4], "color": "#7a3b22", "up": 0, "turn": 0})
    iron = (c.max(1) - c.min(1) < 12) & (np.ptp(q[..., 2], 1) < 1e-6) & (q[..., 2].mean(1) > 0)
    rows = q[iron][..., 1]
    high = 4 - forms.frame(w) - 0.02
    assert {(round(a, 2), round(b, 2)) for a, b in zip(rows.min(1), rows.max(1), strict=True)} == {
        (0.3, 0.44),
        (round(high - 0.5, 2), round(high - 0.36, 2)),
    }
    assert iron.sum() == 2 * bands
