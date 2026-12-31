"""The door of a landmark that came as one 3D model."""

import math
from types import SimpleNamespace

import numpy as np
import pytest

from city import doorways, fit, forms, kit


def block(size: list, up: float = 0) -> dict:
    return {
        "form": "box",
        "color": "#887766",
        "at": [0, 0],
        "size": size,
        "up": up,
        "turn": 0,
    }


@pytest.fixture
def body(tmp_path):
    def make(*parts: dict) -> tuple:
        glb, q = kit.model(forms.whole({"turn": 0, "parts": list(parts)}))
        (tmp_path / "one.glb").write_bytes(glb)
        v, f, paint = fit.load(tmp_path / "one.glb")
        return fit.place(v, q), f, paint

    return make


def test_each_large_building_of_a_painting_gets_a_door(tmp_path):
    """A statue has no room, and a planned building has its own doors."""
    glb, q = kit.model(forms.whole({"turn": 0, "parts": [block([14, 10, 8])]}))
    (tmp_path / "hall.glb").write_bytes(glb)

    def mark(i: int, kit=None, **more) -> dict:
        at = [q[0] + 40 * i, *q[1:]]
        return {"i": i, "model": str(tmp_path / "hall.glb"), "q": at, "kit": kit, **more}

    hall, statue = ({"like": k, "front": "down", "look": f"grey {k}"} for k in ("hall", "statue"))
    w = SimpleNamespace(
        data={"landmarks": [mark(0), mark(1), mark(2, {"parts": []}), mark(3, parts=[])]},
        plan={"things": [hall, statue, hall, hall]},
        zero=(-20.0, -20.0),
        shape=(80, 320),
        height=lambda p: np.full(p.shape[:-1], 3.0),
    )
    models = [{} for _ in range(4)]
    assert doorways.add(w, models, np.full(w.shape, 3.0)) == 1
    [door] = models[0]["doors"]
    assert abs(door["y"] - 3) < 0.2 and door["bare"] and models[0]["words"] == "grey hall"
    assert models[1:] == [{}, {}, {}]
    assert doorways.add(w, [{} for _ in range(4)], np.full(w.shape, np.nan)) == 0


def flat(x, z):
    return np.zeros(np.shape(x))


def test_a_block_gets_a_door_in_the_middle_of_its_front(body):
    door = doorways.found(*body(block([14, 10, 8])), flat, "down")
    (x, z), room = door["at"], door["room"]
    assert abs(x) < 0.6 and abs(z - 5) < 0.3 and abs(door["a"] - math.pi / 2) < 0.1
    assert abs(door["y"]) < 0.2 and 1.2 < door["w"] < 2.5 and 2.2 < door["high"] < 3.5
    assert room["w"] >= 4.4 and room["d"] >= 4.2 and 3 <= room["h"] < 8
    assert abs(room["at"][1] - (z - room["d"] / 2)) < 0.1, "the room begins behind the door"
    assert room["w"] <= 14 and room["d"] <= 10


def test_the_side_that_the_picture_shows_as_the_front_comes_first(body):
    door = doorways.found(*body(block([14, 10, 8])), flat, "right")
    assert abs(door["at"][0] - 7) < 0.3 and abs(door["a"]) < 0.1


def test_a_door_stands_on_the_steps_of_its_building(body):
    def floor(x, z):
        return np.where((np.abs(x) < 9) & (np.abs(z) < 8), 1.0, 0.0)

    door = doorways.found(*body(block([18, 16, 1]), block([12, 9, 8], 1)), floor, "down")
    assert abs(door["y"] - 1) < 0.2 and abs(door["at"][1] - 4.5) < 0.3


def test_there_is_space_for_the_steps(body):
    """The way up to a high door is long, and a house stands in the way at one side."""

    def floor(x, z):
        return np.where((x > -6) & (z > 8), np.nan, 0.0)

    door = doorways.found(*body(block([26, 9, 2]), block([26, 10, 8], 2)), floor, "down")
    assert abs(door["y"] - 2) < 0.3 and door["at"][0] < -6


def test_the_door_is_where_the_painter_has_it(body):
    """The model is flat there, only its color tells."""
    v, f, paint = body(block([14, 10, 8]))
    door = (np.abs(v[:, 0] - 4) < 1.3) & (v[:, 2] > 4.9) & (v[:, 1] < 3.5)
    paint = np.where(door[:, None], [42, 28, 16], paint)
    found = doorways.found(v, f, paint, flat, "down")
    assert abs(found["at"][0] - 4) < 0.6 and found["at"][1] > 4.9


@pytest.mark.parametrize(("deep", "up", "under"), [(1.2, 2.4, np.nan), (1.9, 3.0, 0.0)])
def test_a_door_deep_in_its_arch(body, deep, up, under):
    """The dark wall of the arch is behind the front, and it begins high above the ground."""
    back, front = {**block([10, 10 - deep, 30]), "at": [0, deep / 2]}, [0, deep / 2 - 5]
    beside = [{**block([3.5, deep, 30]), "at": [x, front[1]]} for x in (-3.25, 3.25)]
    below, above = ({**block([3, deep, h], z), "at": front} for h, z in ((up, 0), (22, 8)))
    v, f, paint = body(back, *beside, below, above)
    dark = (np.abs(v[:, 0]) < 1.6) & (np.abs(v[:, 2] - 5 + deep) < 0.1)
    paint = np.where(dark[:, None], [42, 28, 16], paint)

    def floor(x, z):
        return np.where((np.abs(x) < 5.5) & (np.abs(z) < 5.5), under, 0.0)

    door = doorways.found(v, f, paint, floor, "down")
    assert abs(door["at"][0]) < 0.6 and abs(door["at"][1] - 5 + deep) < 0.2
    assert abs(door["y"] - up) < 0.4
    assert abs(door["flat"] - deep) < 0.2, (
        "the way through the arch is level, and its steps begin before it"
    )


def test_high_steps_lead_only_to_a_painted_door(body):
    house = block([25, 9, 2.5]), block([26, 10, 8], 2.5)

    def painted(v, paint):
        dark = (np.abs(v[:, 0]) < 1.5) & (np.abs(v[:, 2] - 5) < 0.1) & (v[:, 1] < 6)
        return np.where(dark[:, None], [42, 28, 16], paint)

    v, f, paint = body(*house)
    assert doorways.found(v, f, paint, flat, "down") is None
    door = doorways.found(v, f, painted(v, paint), flat, "down")
    assert abs(door["y"] - 2.5) < 0.3 and abs(door["at"][0]) < 0.6
    v, f, paint = body(*house, {**block([6, 9, 1]), "at": [0, -9]})
    assert doorways.found(v, f, painted(v, paint), flat, "down") is None, "a pier is in the way"


def test_the_door_of_a_large_building_is_large(body):
    small, large = (
        doorways.found(*body(block([24, 20, h])), flat, "down")["high"] for h in (7, 30)
    )
    assert small < 3 and large > 4.5


def test_a_pillar_of_an_arcade_has_no_door(body):
    """A roof on pillars, and a wall 4 m behind them: the door is in the wall."""
    pillars = [{**block([2, 1, 5]), "at": [x, -5.5]} for x in (-9, -3, 3, 9)]
    roof, hall = {**block([20, 12, 2], 5), "at": [0, 0]}, {**block([20, 7, 5]), "at": [0, 2.5]}
    door = doorways.found(*body(*pillars, roof, hall), flat, "down")
    assert door is None or door["at"][1] < 2, "not on the front of a pillar"


def test_an_open_hall_has_no_door(body):
    """Three rows of pillars. The near ones hide that beside a far one there is no wall."""
    rows = ((-5.5, (-9, -3, 3, 9)), (0, (-6, 0, 6)), (5.5, (-9, -3, 3, 9)))
    pillars = [{**block([2, 1, 5]), "at": [x, y]} for y, along in rows for x in along]
    assert doorways.found(*body(*pillars, block([20, 12, 2], 5)), flat, "down") is None


def test_nobody_goes_in_from_the_water(body):
    def shore(x, z):
        return np.where(np.asarray(z) > 0, np.nan, 0.0)

    door = doorways.found(*body(block([14, 10, 8])), shore, "down")
    assert door["at"][1] < 0


@pytest.mark.parametrize("size", [[2, 2, 9], [12, 12, 2], [3, 14, 8]])
def test_a_statue_a_terrace_and_a_thin_wall_have_no_room(body, size):
    assert doorways.found(*body(block(size)), flat, "down") is None
