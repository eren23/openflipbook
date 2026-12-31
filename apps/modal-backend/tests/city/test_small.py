"""The whole builder on a small made-up town whose measures are known: every step runs, and nobody is asked or paid.

The builder sees the town only in one picture. A few pixels that change, or another processor, move the camera that it
finds by about a degree, and all distances by about 10%. The limits here leave room for this.
"""

import gzip
import json

import numpy as np
import pytest
from shapely.geometry import Point, Polygon
from shapely.ops import unary_union

from city import mock, reader, small, steps, woods
from city.fit import load, unpack
from city.forms import rgb
from city.painted import City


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


def drawn(folder, at):
    """Places of the built town -> places of the drawn one. The painting does not say how long a meter is, and not where the middle of the world lies."""
    want = {t.name: np.array(t.at) for t in small.town() if t.kind == "landmark"}
    got = {m["name"]: np.array(m["at"]) for m in read(folder, "out/city.json")["models"]}
    assert want.keys() <= got.keys()
    a, b = (np.array([v[n] for n in sorted(want)]) for v in (want, got))
    p, q = a - a.mean(0), b - b.mean(0)
    size = (p * q).sum() / (q * q).sum()
    assert 0.8 < size < 1.25
    assert np.linalg.norm(p - size * q, axis=1).max() < 8, "meters"
    return a.mean(0) + size * (np.asarray(at, float) - b.mean(0)), size


def test_each_large_building_stands_where_it_was_drawn(built):
    drawn(built, [0, 0])


def test_a_painted_forest_becomes_a_forest(built):
    """Nobody sees each tree of a closed forest. But it stands where it was painted, and its trees have the painted height."""
    firs = [t for t in small.town() if t.kind == "fir"]
    trees = read(built, "out/city.json")["forest"]["trees"]
    assert {kind for *_, kind in trees} == {woods.FIR}
    at, size = drawn(built, [[x / 10, z / 10] for x, z, *_ in trees])
    want = np.array([t.at for t in firs])
    assert 0.6 * len(firs) < len(trees) < 1.5 * len(firs), (len(trees), len(firs))
    away = np.linalg.norm(at[:, None] - want[None], axis=2)
    assert (away.min(1) < 9).mean() > 0.9, "no tree where none was painted"
    assert (away.min(0) < 9).mean() > 0.7, "no hole in the forest"
    high = np.median([t.faces[0][..., 1].max() for t in firs])
    got = np.median([s / 100 for _, _, s, _ in trees]) * woods.HIGH[woods.FIR] * size
    assert 0.75 < got / high < 1.3, (got, high)


def ground(folder):
    """Places of the ground (x, z) and its heights in meters, from the file that the page reads."""
    info = read(folder, "out/city.json")["terrain"]
    data = np.frombuffer(gzip.decompress((folder / "out/terrain.bin").read_bytes()), "<i2")
    n = np.arange(len(data))
    at = np.stack([n % info["wide"], n // info["wide"]], 1) * info["cell"]
    return np.add(at, [info["x"], info["z"]]), data * info["step"]


def test_a_painted_mountain_rises_where_it_was_painted(built):
    """The painting shows its foot and its top, and both say how far away it is and how high."""
    places, rise = ground(built)
    at, size = drawn(built, places)
    for one in small.mountains():
        wide, high, _ = one.faces[0].reshape(-1, 3).max(0)
        away = np.linalg.norm(at - one.at, axis=1)
        top = np.where(away < wide, rise, 0).argmax()
        assert away[top] < 0.5 * wide, (at[top], one.at)
        assert 0.75 < size * rise[top] / high < 1.25, (size * rise[top], high)
        assert size * rise[np.abs(away - 0.5 * wide) < 3].mean() > 0.2 * high


def test_the_town_beside_the_mountains_is_level(built):
    city, (places, rise) = read(built, "out/city.json"), ground(built)
    used = [[h[0] / 10, h[1] / 10] for h in city["houses"]] + city["nodes"]
    away = np.linalg.norm(places[rise > 0.5][:, None] - np.array(used)[None], axis=2)
    assert away.min() > 2


def test_no_way_and_no_house_in_the_closed_forest(built):
    """A tree has five others within 8 meters. A way may pass at the border, but it does not go in."""
    city = read(built, "out/city.json")
    trees = np.array([[x / 10, z / 10] for x, z, *_ in city["forest"]["trees"]])
    houses, corners = np.array([h[:2] for h in city["houses"]]) / 10, np.array(city["nodes"])
    for at, least in ((houses, 9), (corners, 6)):
        close = np.sort(np.linalg.norm(at[:, None] - trees[None], axis=2), axis=1)[:, 5]
        assert close.min() > least and (close > 9).mean() > 0.9, close.min()


def with_file(folder):
    got = [m for m in read(folder, "out/city.json")["models"] if "file" in m]
    assert {"Dome Hall", "Fountain"} <= {m["name"] for m in got}
    return got


def test_the_page_builds_small_buildings_from_their_parts(built):
    """The lighthouse and the market hall come as walls, roofs and doors in the painted colors, and no lump of them is left."""
    models = {m["name"]: m for m in read(built, "out/city.json")["models"]}
    _, size = drawn(built, [0, 0])
    for name, high, colors in (
        ("Old Lighthouse", 32, {"walls": (240, 236, 226)}),
        ("Market Hall", 13, {"walls": (232, 196, 96), "roof": (84, 104, 138)}),
    ):
        m = models[name]
        assert "file" not in m and abs(size * m["high"] / high - 1) < 0.12, m["high"]
        for part, want in colors.items():
            got = np.array(rgb(m["colors"][part]))
            assert 0.6 < got.sum() / sum(want) < 1.2, (name, part, got)
            assert np.abs(got / got.sum() - np.divide(want, sum(want))).max() < 0.06, (name, got)
    assert [p["n"] for p in models["Market Hall"]["parts"] if "n" in p] == [7, 7, 3, 3]
    assert not {"m1.glb", "m2.glb"} & {f.name for f in (built / "out").iterdir()}


def test_the_page_gets_each_body_in_its_right_size(built):
    """A service may count in any unit: the numbers for the page must not lose their digits."""
    for m in with_file(built):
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
    for m in with_file(built):
        v, f, color = load(built / "out" / m["file"])
        got, want = usual(v[f], color[f].mean(1)), usual(*drawn[m["name"]])
        assert 0.6 < got.sum() / want.sum() < 1.2, (m["name"], got, want)
        assert np.abs(got / got.sum() - want / want.sum()).max() < 0.06, (m["name"], got, want)


def test_the_houses_and_the_sea_are_there(built):
    city = read(built, "out/city.json")
    drawn = sum(t.kind == "house" for t in small.town())
    assert 0.6 * drawn < len(city["houses"]) + len(city["painted"]["houses"]) < 1.6 * drawn
    assert city["water"] and city["boats"] and city["piers"]


def test_a_mole_is_of_stone_and_a_wharf_needs_no_name(built):
    city = read(built, "out/city.json")

    def near(x, z):
        got = []
        for a, b, wide, *stone in city["piers"]:
            middle, _ = drawn(built, np.add(a, b) / 2)
            if np.linalg.norm(middle - (x, z)) < 12:
                got.append((wide, stone))
        return got

    assert [s for _, s in near(-78, small.shore(-78) + 16)] == [[1]], city["piers"]
    assert [s for _, s in near(-18, small.shore(-18) + 17)] == [[]], city["piers"]
    ((wide, stone),) = near(76, small.shore(76) + 6)
    assert wide > 6 and not stone, city["piers"]


def test_people_and_streets_have_names_of_this_place(built):
    city, names = read(built, "out/city.json"), read(built, "plan.json")["names"]
    assert city["life"]["names"] == {"first": names["first"], "last": names["last"]}
    assert city["life"]["trades"][0] == ["net mender", "tailor"]
    assert city["life"]["talk"] == names["talk"]
    assert city["streets"][0]["name"] == names["streets"][0]
    assert all(len(s["line"]) > 1 and s["wide"] > 0 for s in city["streets"])


def test_a_village_with_nothing_but_houses_can_be_built(tmp_path):
    """No wall, no sea, no trees and no large building: a step that waits for one of them must not stop the build."""
    houses = [t for t in small.town() if t.kind == "house"]
    (tmp_path / "job.json").write_text(json.dumps({"id": "v", "name": "", "max_usd": "2.00"}))
    small.write(tmp_path, houses, [a for a in small.land() if a[0] in ("outside", "ground")])
    assert steps.run(tmp_path, http=None) == 0
    city = read(tmp_path, "out/city.json")
    assert not city["models"] and not city["boats"]
    assert len(city["houses"]) + len(city["painted"]["houses"]) > 0.6 * len(houses)


def test_a_paper_frame_and_a_compass_are_no_land(tmp_path):
    """Maps often have both. The land ends at the frame, and the sea goes on below the compass."""
    (tmp_path / "job.json").write_text(json.dumps({"id": "f", "name": "", "max_usd": "2.00"}))
    small.write(tmp_path, paper=0.06)
    assert steps.run(tmp_path, http=None) == 0
    w, city = City(tmp_path), read(tmp_path, "out/city.json")
    edge = w.cam.see(np.array([(x, 0, z) for x, z in city["edge"]]))[:, :2] / [w.w, w.h]
    assert edge.min() > 0.06 and edge.max() < 0.94, edge
    ((x0, y0, x1, y1),) = [t["box"] for t in w.things("lettering")]
    at = Point(w.cam.ground((x0 + x1) / 2, (y0 + y1) / 2)[[0, 2]])
    sea = unary_union([Polygon(q) for q in city["water"][:1]])
    assert sea.contains(at) and not any(Polygon(q).contains(at) for q in city["water"][1:])
    assert "streaks" not in city["scene"], "the sea has the color of the paper in it"


def test_the_ready_answer_has_the_form_of_a_real_one():
    """Else the free town proves nothing about a real painting."""
    things, form = small.town(), reader.SCHEMA["properties"]
    answer = small.plan(things, small.draw(things, small.land())[1])
    assert answer.keys() == form.keys()
    assert answer["place"].keys() == form["place"]["properties"].keys()
    assert all(t.keys() == form["things"]["items"]["properties"].keys() for t in answer["things"])
