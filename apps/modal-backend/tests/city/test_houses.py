"""Painted houses with flat roofs, and the solids that stand for them."""

import numpy as np

from city import houses
from city.export import walls_of
from city.fit import Camera

CAM, K = Camera(tilt=36, fov=20, width=900, height=520, distance=300), 2


def painted(q):
    """What the finder gives for one house: its outline, and the map with its number."""
    solid, _ = houses.shapes(CAM, q, K)
    label = houses.draw((900 * K, 520 * K), (0, 0), [solid]).astype(int)
    ys, xs = np.nonzero(label)
    x0, y0, x1, y1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
    return {"box": (x0, y0, x1, y1), "m": label[y0:y1, x0:x1] > 0}, label


def test_a_flat_roof_does_not_become_a_steep_one():
    q = [4.0, -6.0, 0.35, 11.0, 8.0, 5.6, 0.0]
    item, label = painted(q)
    got = houses.fit_all(CAM, K, [item], label, flat=True)[0]["q"]
    assert got[6] == 0
    assert abs(got[5] - 5.6) < 0.8 and np.hypot(got[0] - 4, got[1] + 6) < 1.2, got
    assert abs(got[3] * got[4] - 88) < 18, got


def test_a_town_of_mud_has_no_timber_houses():
    usual = {"walls": [0.7, 0.1, 0.2, 0], "upper": 0.3}
    mud, frame = walls_of(usual, "pale mud"), walls_of(usual, "cream plaster with dark timber")
    assert mud["walls"][4] > 0.9 and mud["upper"] == 0
    assert frame["walls"][0] > 0.5 and frame["upper"] == 0.3
    assert walls_of(usual, "none")["walls"] == [0.7, 0.1, 0.2, 0, 0]
