"""The walk through a planned place. The plan knows all positions, so nothing is guessed from the painting and nobody is asked or paid."""

import json
import math
from pathlib import Path

import numpy as np
import pytest
from PIL import Image
from shapely.geometry import LineString, Point

import city
from city import mock, pictures
from city.fit import load
from city.planned import Planned, draft

PLAN = json.loads((Path(city.__file__).parent / "reed-bank.json").read_text())
STONE = (150, 60, 170)  # the painter gives the castle a color that nothing else has


MUD = "#c2794e"
DRY = {
    **PLAN,
    "ground": "sand",
    "street_ground": "sand or earth",
    "districts": [
        {**d, "roof": "flat", "walls": "brick", "wall_color": MUD} for d in PLAN["districts"]
    ],
}


def built(at: Path, plan: dict) -> Path:
    """The usual steps, for the drawing itself as the painting. Only the castle has another color there."""
    (at / "orders").mkdir(parents=True)
    place = Planned(plan := draft(plan))
    picture, owner = pictures.view(place)
    first = next(i for i, m in enumerate(place.marks) if m["name"] == "Leven Castle")
    picture = np.where((owner == first)[..., None], np.uint8(STONE), picture)
    Image.fromarray(picture).save(at / "city.png")
    (at / "draft.json").write_text(json.dumps(plan))
    (at / "job.json").write_text(json.dumps({"name": "Reed Bank", "max_usd": "0", "places": []}))
    assert mock.run(at) == 0
    return at


@pytest.fixture(scope="module")
def folder(tmp_path_factory) -> Path:
    return built(tmp_path_factory.mktemp("place") / "reed-bank", PLAN)


@pytest.fixture(scope="module")
def desert(tmp_path_factory) -> dict:
    """The same town, built of mud in a dry land."""
    at = built(tmp_path_factory.mktemp("place") / "dry-bank", DRY)
    plan = Planned(json.loads((at / "draft.json").read_text()))
    return {**json.loads((at / "out/city.json").read_text()), "rows": plan.rows}


@pytest.fixture(scope="module")
def place(folder) -> Planned:
    return Planned(json.loads((folder / "draft.json").read_text()))


@pytest.fixture(scope="module")
def walk(folder) -> dict:
    return json.loads((folder / "out/city.json").read_text())


def test_it_asks_nobody(folder):
    state = json.loads((folder / "state.json").read_text())
    assert state["state"] == "ready" and float(state["spent_usd"]) == 0
    assert [p.name for p in (folder / "orders").iterdir()] == ["areas"]


def test_each_landmark_stands_where_the_plan_has_it(walk, place):
    got = {m["name"]: m["at"] for m in walk["models"]}
    assert got.keys() == {m["name"] for m in place.marks}
    for m in place.marks:
        assert math.dist(got[m["name"]], m["foot"].envelope.centroid.coords[0]) < 1.5, m["name"]


def test_all_houses_are_the_houses_of_the_plan(walk, place):
    assert len(walk["houses"]) == len(place.rows)
    got = np.array([h[:2] for h in walk["houses"]]) / 10
    want = np.array([[r["x"], r["z"]] for r in place.rows])
    assert np.linalg.norm(got[:, None] - want[None], axis=2).min(0).max() < 0.2


def test_a_way_leads_to_each_door(walk, place):
    ways, far = [LineString(e[3]) for e in walk["edges"]], []
    for r in place.rows:
        out = r["deep"] / 2 + 0.9
        door = Point(r["x"] + math.cos(r["a"]) * out, r["z"] + math.sin(r["a"]) * out)
        if min(door.distance(w) for w in ways) > 9.5:
            far.append((r["x"], r["z"]))
    assert len(far) <= 0.01 * len(place.rows), far


def test_streets_bridges_and_gates_have_the_names_of_the_plan(walk, place):
    names = {s["name"] for s in walk["streets"]}
    assert {s["name"] for s in place.plan["streets"]} <= names
    assert [b["name"] for b in walk["bridges"]] == [b["name"] for b in place.bridges]
    assert [g["name"] for g in walk["gates"]] == [g["name"] for g in place.walls[0]["gates"]]


def test_a_landmark_wears_the_painting(folder):
    """The castle is painted in a color of its own. Its 3D model has this color on all sides, also at the back, and no other model has it."""
    names = [t["name"] for t in json.loads((folder / "plan.json").read_text())["things"]]
    want = np.array(STONE) / sum(STONE)
    for m in json.loads((folder / "marks.json").read_text()):
        color = load(m["model"])[2] + 1
        away = np.abs(color / color.sum(1, keepdims=True) - want).max(1)
        if names[m["i"]] == "Leven Castle":
            assert np.quantile(away, 0.95) < 0.05
        else:
            assert np.median(away) > 0.05, names[m["i"]]


def test_a_dark_lane_does_not_make_its_houses_dark(desert):
    """Half of the walls stand in the shade of the drawing. All houses are of the same mud. Only the dice of the plan and the turn to the sun make some a bit lighter."""
    at = np.array([[r["x"], r["z"]] for r in desert["rows"]])
    light = [
        desert["rows"][np.linalg.norm(at - np.array(h[:2]) / 10, axis=1).argmin()]["light"]
        for h in desert["houses"]
    ]
    bright = np.array([sum(h[12]) for h in desert["houses"]]) / light
    low, high = np.quantile(bright, [0.03, 0.97])
    assert high / low < 1.35


def test_the_page_learns_how_light_the_shade_is(desert):
    """No roof has a side in the shade there, so the walls tell it."""
    want = desert["painting"]["want"]
    assert 0.55 < sum(want["dark"]) / sum(want["bright"]) < 0.85


def test_houses_in_a_dry_land_are_made_of_mud(desert, walk):
    for d in desert["districts"][1:]:
        timber, _, brick, _, plaster = d["look"]["walls"]
        assert timber == brick == 0 and plaster > 0.9 and d["look"]["glass"] == 0
    assert all("glass" not in d["look"] for d in walk["districts"])
