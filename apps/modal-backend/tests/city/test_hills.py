"""Mountains of known size, as a painter sees them."""

import numpy as np
import pytest
from shapely.geometry import box

from city import hills
from city.fit import Camera

LAND = box(-300, -300, 300, 300)


def seen(cam, at, wide, high):
    """The box around a cone in the picture."""
    a = np.arange(48) / 48 * 2 * np.pi
    foot = np.stack([at[0] + wide * np.cos(a), 0 * a, at[1] + wide * np.sin(a)], 1)
    s = cam.see(np.vstack([foot, [(at[0], high, at[1])]]))
    return s[:, 0].min(), s[-1, 1], s[:, 0].max(), s[:, 1].max()


@pytest.mark.parametrize("tilt,fov", [(22, 14), (34, 26), (49, 8), (30, 50)])
@pytest.mark.parametrize("wide,high", [(30, 27), (60, 70), (25, 45)])
def test_foot_and_top_show_where_a_mountain_is(tilt, fov, wide, high):
    cam, at = Camera(tilt, fov, 1600, 900, 120 / np.tan(np.radians(fov / 2))), (60.0, -40.0)
    if high / wide < 1.2 * np.tan(np.radians(tilt)):
        pytest.skip("the painter sees the back of it, and then nobody knows its height")
    got = hills.peak(cam, seen(cam, at, wide, high))
    assert np.hypot(got.x - at[0], got.z - at[1]) < 0.35 * wide, got
    assert 0.8 < got.wide / wide < 1.2 and 0.7 < got.deep / wide < 1.3, got
    assert 0.75 < got.high / high < 1.25, got


def test_a_cloud_is_no_mountain():
    cam = Camera(10, 40, 1600, 900, 400)
    assert hills.peak(cam, (100, 5, 300, 60)) is None


def test_the_map_has_the_height_of_the_mountain_and_ends_at_its_foot():
    one = hills.Peak(20.0, -30.0, 60.0, 40.0, 50.0, -1.57)
    rise = hills.heights((-200, -200), (100, 100), 4.0, [one])
    i, j = np.unravel_index(rise.argmax(), rise.shape)
    assert np.hypot(j * 4 - 200 - one.x, i * 4 - 200 - one.z) < 6
    assert 44 < rise.max() < 52
    z, x = np.nonzero(rise > 1.5)
    assert np.abs(x * 4 - 200 - one.x).max() < 70 and np.abs(z * 4 - 200 - one.z).max() < 48
    assert np.abs(np.diff(rise, axis=0)).max() < 4 * 2.2, "a slope and no wall"


def test_the_ground_is_level_at_a_house():
    rise = hills.heights((-200, -200), (100, 100), 4.0, [hills.Peak(0, 0, 80, 80, 60, 0)])
    house = np.zeros(rise.shape, bool)
    house[64:66, 50:52] = True
    got = hills.flat(rise, house, 4.0)
    assert rise[house].min() > 5 and got[house].max() == 0
    assert np.array_equal(got[:50], rise[:50])
    assert np.abs(np.diff(got, axis=0)).max() < 4 * 2.2


def test_the_painter_sees_only_the_front_of_a_mountain():
    cam, one = Camera(30, 20, 1600, 900, 700), hills.Peak(0, 0, 80, 80, 90, -1.57)
    rise = hills.heights((-200, -200), (100, 100), 4.0, [one])
    seen = hills.seen(cam, rise, (-200, -200), 4.0)
    assert seen[60, 50] and seen[62, 45], "its front"
    assert not seen[38, 50] and not seen[40, 53], "its back"
    assert seen[5, 5] and seen[95, 95], "level ground"


def test_the_outline_of_a_mountain_does_not_count():
    shown = np.zeros((60, 120), bool)
    for i in range(50):
        shown[5 + i, 60 - i : 61 + i] = True
    got = hills.sure(shown)
    assert got[40, 60] and got[45, 40] and not got[8, 60] and not got[45, 22]
    assert (got & ~shown).sum() == 0 and got.sum() > 0.4 * shown.sum()


def test_mountains_go_on_behind_the_painting():
    rng = np.random.default_rng(1)
    edge, middle = hills.Peak(0, -260, 50, 50, 60, -1.57), hills.Peak(0, 0, 50, 50, 60, -1.57)
    more = hills.behind(LAND, [edge], rng)
    assert more and all(p.z < -330 for p in more), "away from the land, and never on it"
    assert not hills.behind(LAND, [middle], rng)
