"""The whole builder on a small made-up town whose measures are known: every step runs, and nobody is asked or paid."""

import json

import numpy as np
import pytest

from city import mock, small, steps
from city.fit import load, unpack


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    folder = tmp_path_factory.mktemp("place") / "small"
    assert mock.run(folder) == 0
    return folder


def read(folder, name):
    return json.loads((folder / name).read_text())


def test_it_costs_nothing(built):
    state = read(built, "state.json")
    assert state["state"] == "ready" and float(state["spent_usd"]) == 0
    assert not list((built / "orders").glob("*.reserve"))


def test_the_camera_of_the_painter_is_found(built):
    got = read(built, "camera.json")["camera"]
    assert abs(got["tilt"] - small.TILT) < 4 and abs(got["fov"] - small.FOV) < 5, got


def test_each_large_building_stands_where_it_was_drawn(built):
    want = {t.name: np.array(t.at) for t in small.town() if t.kind == "landmark"}
    got = {m["name"]: np.array(m["at"]) for m in read(built, "out/city.json")["models"]}
    assert want.keys() <= got.keys()
    names = sorted(want)
    a, b = (np.array([v[n] for n in names]) for v in (want, got))
    a, b = a - a.mean(0), b - b.mean(0)
    size = (a * b).sum() / (b * b).sum()  # the painting does not say how long a meter is
    assert 0.8 < size < 1.25
    assert np.linalg.norm(a - size * b, axis=1).max() < 8, "meters"


def test_the_page_gets_each_body_in_its_right_size(built):
    """A service may count in any unit: the numbers for the page must not lose their digits."""
    for m in read(built, "out/city.json")["models"]:
        file = built / "out" / m["file"]
        unit = unpack(file.read_bytes())[0]["nodes"][0]["scale"][1]
        tall = np.ptp(load(file)[0][:, 1]) * unit * m["size"] * m["tall"]
        assert abs(m["foot"] + tall - m["high"]) < 0.05 * m["high"], m


def test_the_page_gets_each_body_in_its_own_colors(built):
    """In a street nobody sees the painting on a body, so its own picture must be right."""

    def usual(corners, color):
        size = np.linalg.norm(
            np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]), axis=1
        )
        return (color * size[:, None]).sum(0) / size.sum()

    drawn = {t.name: t.faces for t in small.town()}
    for m in read(built, "out/city.json")["models"]:
        v, f, color = load(built / "out" / m["file"])
        got, want = usual(v[f], color[f].mean(1)), usual(*drawn[m["name"]])
        assert 0.6 < got.sum() / want.sum() < 1.2, (m["name"], got, want)
        assert np.abs(got / got.sum() - want / want.sum()).max() < 0.06, (m["name"], got, want)


def test_the_houses_and_the_sea_are_there(built):
    city = read(built, "out/city.json")
    drawn = sum(t.kind == "house" for t in small.town())
    assert 0.6 * drawn < len(city["houses"]) + len(city["painted"]["houses"]) < 1.6 * drawn
    assert city["water"] and city["boats"] and city["piers"]


def test_a_village_with_nothing_but_houses_can_be_built(tmp_path):
    """No wall, no sea, no trees and no large building: a step that waits for one of them must not stop the build."""
    houses = [t for t in small.town() if t.kind == "house"]
    (tmp_path / "job.json").write_text(json.dumps({"id": "v", "name": "", "max_usd": "2.00"}))
    small.write(tmp_path, houses, [a for a in small.land() if a[0] in ("outside", "ground")])
    assert steps.run(tmp_path, http=None) == 0
    city = read(tmp_path, "out/city.json")
    assert not city["models"] and not city["boats"]
    assert len(city["houses"]) + len(city["painted"]["houses"]) > 0.6 * len(houses)
