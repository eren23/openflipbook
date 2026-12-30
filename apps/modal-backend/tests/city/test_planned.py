"""A place that is planned before anybody paints it: the plan is a list of positions in meters, and the program repairs what a language model gets wrong."""

import copy
import json
from pathlib import Path

import numpy as np
import pytest
from shapely import affinity
from shapely.geometry import LineString, Point, Polygon

import city
from city import layout, pictures
from city.homes import corners
from city.layout import complete
from city.painted import join, parts
from city.planned import Planned, draft

PLAN = json.loads((Path(city.__file__).parent / "reed-bank.json").read_text())


def built(**change) -> Planned:
    return Planned(draft(copy.deepcopy({**PLAN, **change})))


@pytest.fixture(scope="module")
def place() -> Planned:
    return built()


def solid(row: dict) -> Polygon:
    return Polygon(corners([row["x"], row["z"], row["a"], row["deep"], row["front"]]))


def moved(name: str, at: list) -> list:
    return [{**m, "at": at} if m["name"] == name else m for m in PLAN["landmarks"]]


def mark(place: Planned, name: str) -> dict:
    return next(m for m in place.marks if m["name"] == name)


def test_any_answer_of_a_language_model_becomes_a_plan():
    assert complete(PLAN) == PLAN
    part = {"form": "torus", "size": [4, "wide"], "color": None}
    bad = {"at": ["1", None], "turn": float("inf"), "parts": [part], "extra": 1}
    got = complete({"title": 5, "waters": "none", "landmarks": [bad, 7], "streets": [{}] * 5000})
    assert got.keys() == PLAN.keys() and got["title"] == "" and got["waters"] == []
    one, two = got["landmarks"]
    assert one["at"] == [0, 0] and one["turn"] == 0 and two["parts"] == []
    assert one["parts"][0]["form"] == "box" and one["parts"][0]["size"] == [4, 0, 0]
    assert (
        len(got["streets"]) == 400
        and complete({"hills": [{"high": 1e9}]})["hills"][0]["high"] == 2000
    )


def test_the_words_for_the_painter_name_the_parts_of_the_plan(place):
    """A painter believes words more than a drawing. "An open-air wardrobe" got open doors, and "a round-cosy porch" a round one: the words were older than the parts."""
    landmark = list(layout.SCHEMA["properties"]["landmarks"]["items"]["properties"])
    assert landmark.index("parts") < landmark.index("look")
    assert "Name nothing that has no part" in layout.question("a town")
    assert "each landmark keeps exactly the parts" in pictures.wish(place)


def test_water_and_bridges_look_as_the_plan_says(place):
    """Somebody typed a muddy brown river and a bridge of brass. The drawing had both in the usual colors, no word named them, and the painter painted a blue river."""
    mud, brass = [122, 90, 52], [201, 162, 62]
    river, bay = PLAN["waters"]
    odd = built(
        waters=[{**river, "color": "#7a5a34", "look": "slow muddy-brown river"}, bay],
        bridges=[{**b, "color": "#c9a23e", "look": "arched brass"} for b in PLAN["bridges"]],
    )
    old = built(
        waters=[{k: w[k] for k in ("name", "kind", "line", "wide")} for w in PLAN["waters"]],
        bridges=[{k: b[k] for k in ("name", "ends", "wide")} for b in PLAN["bridges"]],
    )

    def seen(p: Planned, at: list) -> np.ndarray:
        """The usual color of the ground at these places of the plan."""
        q = ((p.xz(at) - p.ground.zero) * p.ground.scale).astype(int)
        return np.median(p.ground.colors[q[:, 1], q[:, 0]], 0)

    stream, sea = [[x, 8 - 0.14 * (x + 60)] for x in range(-50, 30, 8)], [[300, -90], [300, 60]]
    assert np.abs(seen(odd, stream) - mud).max() < 8
    assert np.abs(seen(odd, sea) - seen(place, sea)).max() == 0, "the bay stays as it is"
    assert np.abs(seen(old, stream) - seen(place, sea)).max() == 0, "an older plan: water"
    bridge = next(t for t in odd.things if t.kind == "bridge")
    assert np.abs(np.median(bridge.colors, 0) - brass).max() < 8
    told = pictures.wish(odd)
    assert "water: slow muddy-brown river" in told and "bridge: arched brass" in told
    assert "water:" not in pictures.wish(old)


@pytest.mark.parametrize(
    ("look", "metal"),
    (
        ("arched brass", True),
        ("an old iron footbridge with two lamps", True),
        ("a bridge of gilded steel", True),
        ("a stone bridge with brass lamps", False),
        ("stone bridge, copper roofs beside it", False),
        ("grey stone with lamps of bronze", False),
    ),
)
def test_a_bridge_of_metal_says_so(look, metal):
    got = built(bridges=[{**b, "look": look, "color": "#c9a23e"} for b in PLAN["bridges"]])
    assert bool(got.bridges[0].get("metal")) is metal


def test_all_that_people_built_lies_inside_the_picture(place):
    """Also the tops of the highest towers. A painter squeezes into the picture what the drawing cuts off."""
    q = np.concatenate([t.q for t in place.things if t.kind not in ("woods", "green")])
    s = place.cam.see(q.reshape(-1, 3))
    size = np.array([place.cam.w, place.cam.h])
    assert (s[:, :2] > 0.02 * size).all() and (s[:, :2] < 0.98 * size).all()
    wide = np.ptp(s[:, :2], 0) / size
    assert wide.max() > 0.85, "and it fills the picture"


def test_a_gate_on_a_corner_of_the_wall_is_a_gate(place):
    wall = place.walls[0]
    assert [g["name"] for g in wall["gates"]] == ["South Gate", "East Gate"]
    for g in wall["gates"]:
        way = LineString([np.array(g["at"]) - 9 * g["out"], np.array(g["at"]) + 9 * g["out"]])
        for x, z, *_ in wall["towers"]:
            assert way.distance(Point(x, z)) > 4, g["name"]
        assert min(way.distance(s["line"]) for s in place.streets) < 1, "a street goes through it"
        town = Polygon(wall["line"])
        assert not town.contains(Point(way.coords[1])) and town.contains(Point(way.coords[0]))


def test_no_house_stands_where_something_else_is(place):
    houses = join([solid(r) for r in place.rows])
    assert len(place.rows) > 80
    for name, shape in {
        "water": place.water,
        "street": place.street,
        "square": place.square,
        "landmark": join([m["foot"] for m in place.marks]),
        "wall": join([LineString(w["ring"]).buffer(1.5) for w in place.walls]),
        "garden": place.green,
    }.items():
        assert houses.intersection(shape).area < 1, name
    assert houses.area > 0.99 * sum(solid(r).area for r in place.rows), "nor in another house"


@pytest.mark.parametrize("turn", [0, 180])
def test_a_visitor_can_stand_before_each_landmark(turn):
    """The front of a building is no use when a row of houses stands right before it."""
    place = built(landmarks=[{**m, "turn": turn} for m in PLAN["landmarks"]])
    houses = join([solid(r) for r in place.rows])
    for m in place.marks:
        far = min(20, 0.4 * m["high"])
        before = affinity.translate(m["foot"], 0, far if turn == 0 else -far)  # z: to the south
        assert houses.intersection(before).area < 1, m["name"]


def test_no_part_of_the_town_is_empty(place):
    """The two districts of the plan leave out the west of the town. The wall says that it belongs to the town. A yard behind the houses may stay open."""
    town = Polygon(place.walls[0]["line"]).buffer(-8)
    full = join(
        [
            *(solid(r).buffer(13) for r in place.rows),
            *(m["foot"].buffer(16) for m in place.marks),
            *(s["shape"].buffer(6) for s in place.squares),
            place.street.buffer(6),
            place.water.buffer(8),
            place.green.buffer(8),
            place.steep.buffer(8),
        ]
    )
    assert max([p.area for p in parts(town.difference(full))], default=0) < 150


@pytest.mark.parametrize("at", [[-62, 6], [152, 60], [66, 66], [2, -60]])
def test_a_landmark_finds_free_ground(at):
    """In the river, in the wall, in another landmark, on a street: it goes to the nearest free place."""
    place = built(landmarks=moved("Water Mill", at))
    mill = mark(place, "Water Mill")
    others = join([m["foot"] for m in place.marks if m is not mill])
    wall = LineString(place.walls[0]["ring"]).buffer(1.5)
    for shape in (place.water, others, wall, place.street):
        assert mill["foot"].intersection(shape).area < 0.05 * mill["foot"].area
    want = np.array([at[0] + place.move[0], place.move[1] - at[1]])
    assert np.linalg.norm(want - mill["at"]) < 40


def test_a_landmark_stays_on_its_side_of_the_wall():
    for at, inside in ([-151, 30], True), ([-166, 30], False):
        place = built(landmarks=moved("Water Mill", at))
        assert (
            Polygon(place.walls[0]["line"]).contains(Point(mark(place, "Water Mill")["at"]))
            == inside
        )


def test_a_street_crosses_water_on_a_bridge(place):
    """With the name of the plan, or with its own when the plan forgot the bridge. The mill gets its lane on its own side of the river."""
    assert {b["name"] for b in place.bridges} == {"Leven Bridge", "Quay Street Bridge"}
    forgotten = built(bridges=[])
    assert {b["name"] for b in forgotten.bridges} == {"Long Street Bridge", "Quay Street Bridge"}
    for b in (*place.bridges, *forgotten.bridges):
        a, z = (Point(p) for p in b["line"])
        assert not place.water.buffer(-0.5).contains(a) and not place.water.buffer(-0.5).contains(z)
        assert LineString(b["line"]).intersection(place.water).length > 10


def test_all_streets_squares_gates_and_landmarks_hang_together():
    lost = [{"name": "Lost Lane", "line": [[60, 100], [104, 84]], "wide": 5}]
    place = built(streets=PLAN["streets"] + lost)
    net = join([place.street.buffer(1.6), place.square.buffer(1.6)])
    assert len(parts(net)) == 1
    for m in place.marks:
        assert m["foot"].distance(net) < 6, m["name"]


def test_a_street_climbs_a_hill_and_does_not_jump(place):
    """The castle stands on level ground on its rock, and people can walk up to it."""
    castle = mark(place, "Leven Castle")
    assert castle["up"] > 10
    road = next(s for s in place.streets if s["name"] == "Castle Road")["line"]
    s = np.arange(0, road.length, 2.0)
    h = place.height(*np.array([road.interpolate(v).coords[0] for v in s]).T)
    assert np.abs(np.diff(h)).max() / 2 < 0.55 and h.max() > 8
    foot = np.array(castle["foot"].buffer(-1).exterior.segmentize(3).coords)
    assert np.ptp(place.height(*foot.T)) < 0.5


def test_an_island_is_a_hill_in_the_water():
    rock = {
        "name": "Gull Rock",
        "ground": "rock",
        "outline": [[226, -60], [250, -66], [262, -44], [246, -28], [228, -36]],
        "high": 5,
        "side": "steep",
    }
    place = built(hills=[*PLAN["hills"], rock])
    x, z = 243 + place.move[0], 48 + place.move[1]
    assert not place.water.contains(Point(x, z)) and place.height(x, z) > 3


def test_the_painter_sees_each_landmark(place):
    assert min(pictures.shares(place).values()) > 0.6


def test_ships_lie_in_the_water_and_piers_begin_on_land():
    place = built(ships=[{"at": [180, 60], "turn": 0, "long": 12}, *PLAN["ships"]])
    for s in place.ships:
        assert place.water.contains(Point(s["at"]))
    assert len(place.piers) == 1
    a, b = place.piers[0]["line"]
    assert not place.water.contains(Point(a)) and place.water.contains(Point(b))


def test_the_map_from_above_and_the_view_show_the_same_place(place):
    """Both pictures come from the same numbers: at the place of each landmark both show its body."""
    above, _ = pictures.above(place)
    view, owner = pictures.view(place)
    assert above.shape[1] > 900 and view.shape[:2] == (place.cam.h, place.cam.w)
    names = {i: t.name for i, t in enumerate(place.things)}
    for m in place.marks:
        u, v = place.cam.see(np.array([m["at"][0], m["up"] + 0.8 * m["high"], m["at"][1]]))[:2]
        near = owner[int(v) - 6 : int(v) + 7, int(u) - 6 : int(u) + 7]
        assert m["name"] in {names.get(int(i)) for i in np.unique(near)}, m["name"]


def test_what_dice_decided_is_saved(place):
    """The walk is built later, maybe by a newer program: the houses and trees must stay where the painter saw them."""
    saved = json.loads(json.dumps(draft(copy.deepcopy(PLAN))))
    again = Planned({**saved, "houses": saved["houses"][:50]})
    assert [(r["x"], r["z"]) for r in again.rows] == [
        (h["x"], h["z"]) for h in saved["houses"][:50]
    ]
    assert len(place.trees) == len(saved["trees"]) > 100


@pytest.mark.parametrize(
    "change",
    [
        {"walls": [], "bridges": [], "piers": [], "ships": []},
        {"hills": [], "zones": [], "squares": [], "waters": [], "bridges": []},
        {"districts": [], "walls": []},
        {"streets": []},
    ],
)
def test_a_plan_may_leave_things_out(change):
    place = built(**change)
    assert len(place.things) > 5
    assert pictures.view(place)[0].std() > 5
