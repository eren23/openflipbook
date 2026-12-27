"""A picture that shows too little of its buildings becomes a landscape first."""

import json
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from city import small, view
from city.orders import OrderError, Orders
from city.reader import question

PLACES = [
    {"name": "Castle Hill", "box": [0.1, 0.1, 0.3, 0.3]},
    {"name": "Reed Bank", "box": [0.6, 0.6, 0.8, 0.8]},
]


def sent(folder, kind, new=None):
    """The picture of the app, and the ready answers. Without a network, any other order fails."""
    Image.new("RGB", (640, 360), "#eeddbb").save(folder / "city.png")
    (folder / "orders").mkdir()
    (folder / "orders/look.txt").write_text(json.dumps({"kind": kind}))
    (folder / "orders/look.done").write_text('{"cost": "0"}')
    if new is not None:
        small.answer(folder, "view", {}, {"view.png": small.coded(new)})
    return (folder / "city.png").read_bytes(), Orders(folder, "2.00", None)


def test_a_landscape_stays_as_it_is(tmp_path):
    before, orders = sent(tmp_path, "landscape")
    view.choose(tmp_path, orders, PLACES)
    assert (tmp_path / "city.png").read_bytes() == before and not (tmp_path / "map.png").exists()
    assert (tmp_path / "view.json").exists()


def test_a_map_is_painted_again_once(tmp_path):
    new = np.full((720, 1280, 3), (30, 90, 40), np.uint8)
    before, orders = sent(tmp_path, "map", new)
    for _ in range(2):  # the second time: the run stopped before the end of this step
        view.choose(tmp_path, orders, PLACES)
        (tmp_path / "view.json").unlink()
        assert (tmp_path / "map.png").read_bytes() == before, "the picture of the app is kept"
        assert (np.asarray(Image.open(tmp_path / "city.png").convert("RGB")) == new).all()


@pytest.mark.parametrize("trace", ["city-4x.png", "orders/big.reserve"])
def test_a_picture_that_was_already_read_stays(tmp_path, trace):
    """An older builder did not look first. Its paid answers belong to the picture that it began with."""
    before, orders = sent(tmp_path, "map")
    (tmp_path / trace).write_bytes(before)
    view.choose(tmp_path, orders, PLACES)
    assert (tmp_path / "city.png").read_bytes() == before and not (tmp_path / "map.png").exists()
    assert (tmp_path / "view.json").exists()


def test_a_stop_during_the_copy_leaves_no_broken_map(tmp_path, monkeypatch):
    new = np.full((720, 1280, 3), (30, 90, 40), np.uint8)
    before, orders = sent(tmp_path, "map", new)

    def half(source, target):
        Path(target).write_bytes(Path(source).read_bytes()[:100])
        raise KeyboardInterrupt

    with monkeypatch.context() as m, pytest.raises(KeyboardInterrupt):
        m.setattr(view.shutil, "copy", half)
        view.choose(tmp_path, orders, PLACES)
    view.choose(tmp_path, orders, PLACES)
    assert (tmp_path / "map.png").read_bytes() == before


@pytest.mark.parametrize("kind", ["inside", "none"])
def test_what_is_no_landscape_is_refused_before_it_costs_much(tmp_path, kind):
    _, orders = sent(tmp_path, kind)
    with pytest.raises(OrderError, match="place"):
        view.choose(tmp_path, orders, [])


def test_both_questions_name_the_places_of_the_app():
    text = view.order(PLACES)
    assert "Castle Hill: 20% from the left, 20% from the top" in text and "{" not in text
    assert "Castle Hill" not in view.order([])
    assert "map" in question(PLACES, moved=True) and "map" not in question(PLACES).split("\n\n")[-2]


def test_each_known_place_says_how_far_it_moved():
    things = [
        {"kind": "landmark", "name": "Castle Hill", "box": [200, 100, 400, 200]},
        {"kind": "landmark", "name": "New Tower", "box": [0, 0, 100, 100]},
    ]
    assert view.moved(PLACES, things) == [[0.2, 0.2, 0.3, 0.15]]
