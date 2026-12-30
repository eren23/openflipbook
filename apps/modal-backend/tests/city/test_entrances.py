"""The doors of a landmark, and the rooms that people find behind them."""

import math

import numpy as np
import pytest

from city import entrances, forms, kit, wild


def part(form: str, at: list, size: list, up: float = 0, turn: float = 0) -> dict:
    return {"form": form, "at": at, "size": size, "up": up, "turn": turn, "color": "#806040"}


HALL = part("box", [0, 0], [30, 20, 12])
ARCH = part("arch", [0, -11], [8, 2, 7])


def one(*parts: dict) -> dict:
    """The only door of these parts."""
    (door,) = [p for p in entrances.hung(list(parts)) if p["form"] == "door"]
    return door


def test_a_door_lies_flat_on_its_wall_and_leads_into_the_block_behind_it():
    """The answer of a language model is not exact: this door floats a meter before the wall."""
    door = one(HALL, part("door", [4, -11], [3, 0.3, 4]))
    assert door["at"] == pytest.approx([4, -10]) and door["turn"] == pytest.approx(0)
    assert entrances.room(door, [HALL]) == {"at": [0, 0], "w": 30, "d": 20, "h": 12}


def test_somebody_who_comes_from_the_side_sees_the_length_of_the_hall():
    door = one(HALL, part("door", [15, 0], [3, 0.3, 4], turn=90))
    room = entrances.room(door, [HALL])
    assert (room["w"], room["d"]) == (20, 30)


def test_an_arch_before_a_hall_has_a_door_and_a_free_arch_has_none():
    """The painter paints a door into it, also when the plan forgot it."""
    assert one(HALL, ARCH)["at"] == pytest.approx([0, -10])
    assert not [p for p in entrances.hung([ARCH]) if p["form"] == "door"]
    planned = part("door", [9, -10], [2, 0.3, 3])
    assert one(HALL, ARCH, planned)["at"] == pytest.approx([9, -10]), "the plan knows it better"


def test_a_door_in_a_porch_leads_to_the_hall_behind_the_porch():
    porch = part("box", [0, -12], [6, 4, 6])
    door = one(HALL, porch, part("door", [0, -14], [2, 0.3, 3]))
    assert door["at"] == pytest.approx([0, -14])
    assert entrances.room(door, [HALL, porch])["w"] == 30


def test_a_door_stands_at_the_upper_end_of_its_stairs():
    stairs = part("steps", [0, -13], [8, 6, 1.8])
    assert one(HALL, stairs, part("door", [0, -10], [2, 0.3, 3]))["up"] == 1.8


def test_stairs_before_a_row_of_columns_reach_the_door():
    """The plan puts the stairs before the columns and the door in the wall behind them. Nobody stands on the last step before a hole."""
    columns = [part("cylinder", [x, -13], [1.5, 1.5, 9]) for x in (-6, -2, 2, 6)]
    stairs = part("steps", [0, -16], [14, 3, 1.2])
    got = entrances.hung([HALL, *columns, stairs, part("door", [0, -10], [2, 0.3, 3])])
    (door,) = [p for p in got if p["form"] == "door"]
    assert door["up"] == 1.2
    for north in np.arange(-14.4, -10, 0.2):  # from the last step to the wall
        assert any(kit.within(p, (0, north)) and kit.top(p) == 1.2 for p in got)


def test_stairs_that_lead_elsewhere_get_no_floor_to_the_door():
    away = part("steps", [40, -16], [8, 3, 1.2])
    assert len(entrances.hung([HALL, away, part("door", [0, -10], [2, 0.3, 3])])) == 3


@pytest.mark.parametrize("form", ["cylinder", "dome"])
def test_a_round_landmark_has_a_door_too(form):
    tower = part(form, [0, 0], [16, 16, 30])
    door = one(tower, part("door", [5, -7], [2, 0.3, 3], turn=30))
    room = entrances.room(door, [tower])
    assert math.hypot(*door["at"]) == pytest.approx(8) and 5 < room["r"] < 8


def test_a_block_without_space_has_no_room():
    stall = part("box", [0, 0], [4, 3, 3])
    assert entrances.room(one(stall, part("door", [0, -1.5], [1, 0.3, 2])), [stall]) is None


def test_the_page_gets_each_door_at_its_place_in_the_world():
    """This landmark looks to the east. a: the direction of its front, x to the right and z to the painter."""
    parts = entrances.hung([HALL, part("door", [4, -10], [3, 0.3, 4], up=1)])
    mark = {"at": np.array([100, 50]), "turn": math.radians(90), "up": 5.0, "parts": parts}
    (door,) = entrances.of(mark)
    assert door["at"] == [110, 46] and door["y"] == 6 and door["a"] == pytest.approx(0)
    assert door["room"] == {"at": [100, 50], "w": 30, "d": 20, "h": 11}
    assert 2 < door["w"] < 3 and 3 < door["high"] < 4, "the leaf without its frame"


def test_a_door_is_made_of_wood_with_iron_bands():
    body = forms.whole({"turn": 0, "parts": entrances.hung([HALL, ARCH])})
    assert set(body.on[body.part == 2]) == {wild.WOOD, wild.METAL}
    assert body.q[body.part == 2][..., 2].max() > 10, "it stands out from the wall"


def test_the_doors_go_with_their_building():
    room = {"at": [1.0, -2.0], "w": 9.0, "d": 6.0, "h": 4.0}
    door = {"at": [1.0, 1.0], "a": 1.57, "y": 0.2, "w": 1.0, "high": 2.0, "room": room}
    (got,) = entrances.carried([door], (100.0, -50.0), 3.0)
    assert got["at"] == [101, -49] and got["y"] == 3.2 and got["room"]["at"] == [101, -52]
    assert got["room"]["w"] == 9 and door["at"] == [1.0, 1.0]


def test_a_row_of_arches_is_no_door_and_each_room_has_only_one():
    """The market hall of the small town has seven arches on each side. They became doors 32 meters wide, all into one hall."""
    front, back = part("door", [0, -10], [3, 0.3, 4]), part("door", [0, 10], [3, 0.3, 4], turn=180)
    row, mark = {**front, "count": 7}, {"at": [0, 0], "turn": 0.0, "up": 0}
    assert entrances.of({**mark, "parts": [HALL, row]}) == []
    doors = entrances.of({**mark, "parts": [HALL, row, front, back]})
    assert [d["at"] for d in doors] == [[0, 10]]


def test_there_is_a_cave_behind_the_porch_of_a_rock():
    rock, porch = part("rock", [0, 0], [16, 12, 8]), part("box", [0, -6], [3.4, 2, 3.4])
    door = one(rock, porch, part("door", [0, -7], [2, 0.3, 2.6]))
    assert 3 < entrances.room(door, [rock, porch])["r"] < 6
