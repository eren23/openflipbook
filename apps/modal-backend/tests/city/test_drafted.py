"""The walk through a planned place. The plan knows all positions, so nothing is guessed from the painting and nobody is asked or paid."""

import gzip
import json
import math
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
import shapely
from PIL import Image
from shapely.geometry import LineString, Point, Polygon

import city
from city import crafts, drafted, drawn, forms, mock, pictures, wild
from city.areas import AREAS
from city.build import feet, plot
from city.fit import accessor, load, unpack
from city.materials import linear
from city.painted import join
from city.planned import GROUNDS, Planned, draft
from city.wanted import BRIGHT, DARK

PLAN = json.loads((Path(city.__file__).parent / "reed-bank.json").read_text())
HORN = {  # so far away that the painting ends before it
    "name": "White Horn",
    "look": "a summit under deep snow",
    "ground": "snow",
    "outline": [[-330, 480], [-220, 480], [-200, 540], [-230, 610], [-320, 610], [-350, 540]],
    "high": 60,
    "side": "steep",
}
PLAN["hills"].append(HORN)
TREE = next(m for m in PLAN["landmarks"] if m["name"] == "Old Linden")["parts"]
TREE[1]["color"] = "#eab6c4"  # it blossoms
PLAN["bridges"][0]["color"] = "#c9a23e"
PLAN["bridges"][0]["look"] = "arched brass"
STONE = (150, 60, 170)  # the painter gives the castle a color that nothing else has
WIDER = 2.5  # and draws it this much wider than the plan
SNOW = (225, 230, 235)  # and paints snow on some mountains and on a part of the meadow
DRIFT = (160, -60)
COVE = shapely.box(150, -210, 260, -110)  # here the painter gives the sea 8 m more
WILLOW = [191.0, -165.0, 1.0, 0, 0]  # a tree that the painter forgot there
BARE = 0.4  # in this share of the crown of the plan, the painter shows the trunk and the meadow
GROVE = [  # and trees that the painter added
    [float(x), float(z), 1.4, 4, 0] for x in range(95, 126, 6) for z in range(132, 151, 6)
]


MUD = "#c2794e"
MOUND = {
    "name": "Old Mound",
    "look": "the rubble of older towns",
    "ground": "sand",
    "outline": [[0, -125], [150, -100], [185, 20], [165, 130], [60, 185], [0, 185]],
    "high": 14,
    "side": "steep",
}
TOWN = Polygon(PLAN["walls"][0]["line"])
AROUND = (  # the fields of a town lie around it: this outline is open only in the south
    TOWN.buffer(45, join_style="mitre")
    .difference(TOWN.buffer(12))
    .difference(shapely.box(-12, -400, 12, 0))
)
DRY = {
    **PLAN,
    "zones": [
        *PLAN["zones"],
        {"kind": "field", "outline": [*map(list, AROUND.exterior.coords[:-1])]},
    ],
    "ground": "sand",
    "hills": [MOUND],
    "street_ground": "sand or earth",
    "districts": [
        {**d, "roof": "flat", "walls": "brick", "wall_color": MUD} for d in PLAN["districts"]
    ],
}


def built(at: Path, plan: dict) -> Path:
    """The usual steps, for the drawing itself as the painting. Only the castle has another color there, some land lies under snow, the sea has a cove, and there is one wood more."""
    (at / "orders").mkdir(parents=True)
    plan = draft(plan)
    plan["trees"].append(WILLOW)
    place = Planned(plan)
    picture, owner = pictures.view(Planned({**plan, "trees": plan["trees"] + GROVE}))
    first = next(i for i, m in enumerate(place.marks) if m["name"] == "Leven Castle")
    picture = np.where((owner == first)[..., None], np.uint8(STONE), picture)
    x, y, z = np.moveaxis(pictures.areas(place, 1)[2].at, 2, 0)
    picture[(owner < 0) & shapely.contains_xy(place.marks[first]["foot"].buffer(WIDER), x, z)] = (
        STONE
    )
    tree = next(i for i, m in enumerate(place.marks) if m["name"] == "Old Linden")
    low = place.marks[tree]["up"] + TREE[1]["up"]
    under = (owner == tree) & (y > low) & (y < low + BARE * TREE[1]["size"][2])
    left = x[under] < place.marks[tree]["at"][0]
    picture[under] = np.where(
        left[:, None], forms.rgb(TREE[0]["color"]), forms.rgb(GROUNDS["grass"])
    )
    white = (np.hypot(x - DRIFT[0], z - DRIFT[1]) < 15) | ((z < -220) & (y > 3) & (x > 90))
    picture[(owner < 0) & white] = SNOW
    sea, more = (
        (owner < 0) & shapely.contains_xy(place.still.buffer(by).intersection(COVE), x, z)
        for by in (-3, 8)
    )
    picture[more] = np.median(picture[sea], 0)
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
    plan, walk = (json.loads((at / f).read_text()) for f in ("draft.json", "out/city.json"))
    shape = walk["painting"]["height"], walk["painting"]["width"]
    seen = np.frombuffer(gzip.decompress((at / "out/seen.bin").read_bytes()), np.uint8)
    place = Planned(plan)
    return {**walk, "place": place, "rows": place.rows, "seen": seen.reshape(shape)}


@pytest.fixture(scope="module")
def place(folder) -> Planned:
    return Planned(json.loads((folder / "draft.json").read_text()))


@pytest.fixture(scope="module")
def walk(folder) -> dict:
    return json.loads((folder / "out/city.json").read_text())


def test_it_asks_nobody(folder):
    state = json.loads((folder / "state.json").read_text())
    assert state["state"] == "ready" and float(state["spent_usd"]) == 0
    assert [p.name for p in (folder / "orders").glob("[!.]*")] == ["areas"]


def test_each_landmark_stands_where_the_plan_has_it(walk, place):
    got = {m["name"]: m["at"] for m in walk["models"]}
    assert got.keys() == {m["name"] for m in place.marks}
    for m, thing in zip(place.marks, place.things, strict=False):
        middle = (thing.q.min((0, 1)) + thing.q.max((0, 1))) / 2
        assert math.dist(got[m["name"]], middle[[0, 2]]) < 1.5, m["name"]


def test_all_houses_are_the_houses_of_the_plan(walk, place):
    assert len(walk["houses"]) == len(place.rows)
    got = np.array([h[:2] for h in walk["houses"]]) / 10
    want = np.array([[r["x"], r["z"]] for r in place.rows])
    assert np.linalg.norm(got[:, None] - want[None], axis=2).min(0).max() < 0.2


def test_the_shore_is_where_the_painter_drew_it(walk, place):
    water = shapely.symmetric_difference_all([Polygon(q) for q in walk["water"]])
    for z in range(-195, -120, 15):
        shore = place.still.intersection(LineString([(150, z), (260, z)])).bounds[0]
        assert water.contains(Point(shore - 6, z)), "the sea of the painting"
        assert not water.contains(Point(shore - 10, z)), "and its beach"
    crossed = [LineString(q["line"]) for q in place.bridges + place.piers]
    town = shapely.union_all([place.street, place.feet, *crossed]).buffer(4)
    shore = shapely.get_coordinates(water.boundary.intersection(town).segmentize(1))
    assert len(shore) > 50
    assert place.water.boundary.distance(shapely.points(shore)).max() < 1, "the town stays dry"


def test_the_sea_goes_as_far_as_the_plan_has_it(walk, place):
    """The builder cut it where the painting ends and guessed the rest. Land lay in the sea, in the color of the sea."""
    water = shapely.symmetric_difference_all([Polygon(q) for q in walk["water"]])
    edge, (west, north, east, south) = Polygon(walk["edge"]).buffer(10), place.sheet.bounds
    behind = 0
    for z in np.linspace(north + 20, south - 20, 40):
        shore = Point(place.still.intersection(LineString([(west, z), (east, z)])).bounds[0], z)
        if not edge.contains(shore) and place.rivers.distance(shore) > 30:
            behind += 1
            assert water.contains(Point(shore.x + 12, z)), f"the sea at {shore}"
            assert not water.contains(Point(shore.x - 12, z)), f"the land beside {shore}"
    assert behind > 12


def test_no_tree_stands_in_the_painted_water(walk):
    water = shapely.symmetric_difference_all([Polygon(q) for q in walk["water"]])
    trees = [(t[0] / 10, t[1] / 10) for t in walk["trees"]]
    assert not [t for t in trees if water.contains(Point(t))]


def test_trees_that_the_painter_added_stand_in_the_walk(walk, place):
    def far(some, others) -> np.ndarray:
        a, b = (np.array(q)[:, :2] for q in (some, others))
        return np.linalg.norm(a[:, None] - b[None], axis=2).min(1)

    got = np.array([t[:2] for t in walk["trees"]]) / 10
    assert (far(GROVE, got) < 5).mean() > 0.8, "a wood of the painting"
    new = got[far(got, place.trees) > 0.5]
    assert 15 < len(new) < 35, "about as many as the painter added"
    assert far(new, GROVE + place.trees).max() < 8, "and no tree where it shows none"


def test_a_field_lies_inside_its_outline(desert):
    """A field was one rectangle around its outline. So the fields around a town covered its streets, and hardly a house had a way to its door."""
    got = [plot(f) for f in desert["painted"]["fields"]]
    outline = join([z["shape"] for z in desert["place"].zones if z["kind"] == "field"])
    assert all(outline.buffer(1).contains(q) for q in got)
    assert join(got).area > 0.5 * outline.intersection(Polygon(desert["edge"])).area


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


def test_each_wall_has_its_gates(place):
    """A garden or a school has a wall of its own. Its gate was a gap."""
    gate = {"name": "Garden Gate", "at": np.array([0.0, 20.0]), "along": (1.0, 0.0), "wide": 8.0}
    plan = {"name": "Garden Wall", "look": "brick wall", "color": "#a0523d", "high": 6.0}
    line = np.array([[-30.0, 20.0], [30.0, 20.0], [30.0, 50.0], [-30.0, 50.0]])
    inner = place.wall({**plan, "closed": True}, line, [gate])
    both = SimpleNamespace(walls=[*place.walls, inner], pieces=place.pieces)
    things = drafted.Drafted.walls(SimpleNamespace(place=both))
    (arch,) = [t for t in things if t["parts"][0]["shape"] == "arches"]
    assert arch["at"] == [0, 20] and arch["parts"][0]["h"] > inner["high"]
    assert arch["parts"][0]["open"] > 0.6 * gate["wide"], "a person and a cart go through it"
    beside = [t for t in things if t["at"][1] == 20 and t["size"][0] > 20]
    assert len(beside) == 2 and {round(t["a"] - arch["a"], 3) % 3.142 for t in beside} == {0}
    stands = join([feet(t) for t in things])
    street = LineString([(0, 10), (0, 30)]).buffer(0.3 * gate["wide"])
    assert not stands.intersects(street), "a street goes through the gate"
    assert stands.intersects(LineString([(4.8, 10), (4.8, 30)])), "but not through its post"


def test_each_bridge_has_its_painted_color(walk):
    brass, stone = (forms.rgb(b["color"]) for b in walk["bridges"])
    assert [b.get("metal") for b in walk["bridges"]] == [True, None], "the page draws no masonry"
    assert brass[0] > brass[1] > 1.4 * brass[2]
    assert max(stone) < 1.2 * min(stone), "no plan has this bridge: a street needed it"


def test_a_landmark_wears_the_painting(folder):
    """The castle is painted in a color of its own. Its 3D model has this color on all sides, also at the back, and no other model has it."""
    names = [t["name"] for t in json.loads((folder / "plan.json").read_text())["things"]]
    want = np.array(STONE) / sum(STONE)
    for m in json.loads((folder / "marks.json").read_text()):
        j, data = unpack(Path(m["model"]).read_bytes())
        kind = accessor(j, data, j["meshes"][0]["primitives"][0]["attributes"]["_KIND"])[:, 0]
        color = load(m["model"])[2][kind != wild.METAL] + 1  # nobody paints the iron of its door
        away = np.abs(color / color.sum(1, keepdims=True) - want).max(1)
        if names[m["i"]] == "Leven Castle":
            assert np.quantile(away, 0.95) < 0.05
        else:
            assert np.median(away) > 0.05, names[m["i"]]


def test_the_lantern_of_a_tower_shines(folder, walk, place):
    """Its 3D model says which of its points are glass with a light behind it (and which are the wood of its door)."""
    i = next(i for i, m in enumerate(place.marks) if m["name"] == "Lantern Tower")
    j, data = unpack((folder / f"slim/m{i}.glb").read_bytes())
    at = j["meshes"][0]["primitives"][0]["attributes"]
    kind, p = (accessor(j, data, at[k]) for k in ("_KIND", "POSITION"))
    kind = kind[:, 0]
    lit = kind == wild.LIGHT
    assert set(kind) == {0, wild.LIGHT, wild.WOOD, wild.METAL}
    assert 0.5 < p[lit, 1].min() < p[lit, 1].max() < p[~lit, 1].max()
    lamps = {m["name"]: m["lamps"] for m in walk["models"] if "lamps" in m}
    assert lamps.keys() == {"Lantern Tower"}
    (x, up, z), mark = lamps["Lantern Tower"][0], place.marks[i]
    assert math.dist((x, z), mark["at"]) < 0.5 and 44 < up - mark["up"] < 50


def test_each_wall_knows_the_usual_color_of_its_part(folder, place):
    """Up close the page gives a wall one color. A white tower can be red above, and a brown hall can have green flags."""
    q, colors, n = pictures.faces(place.things)
    for i, m in enumerate(place.marks):
        want = np.full((sum(n == i), 3), STONE) if m["name"] == "Leven Castle" else colors[n == i]
        walls = np.abs(drawn.normals(q[n == i])[:, 1]) < 0.45
        walls &= (colors[n == i] != crafts.IRON).any(1)
        j, data = unpack((folder / f"slim/m{i}.glb").read_bytes())
        got = accessor(j, data, j["meshes"][0]["primitives"][0]["attributes"]["_KIND"])[:, 1:]
        share = got[: 4 * len(want) : 4][walls] / np.maximum(want[walls], 8)
        assert (share.max(1) / share.min(1)).max() < 1.3, m["name"]


def test_the_page_knows_the_doors_of_the_landmarks(folder):
    """The castle has only an arch in its plan. The well and the tree have no room."""
    models = json.loads((folder / "out/city.json").read_text())["models"]
    got = {m["name"]: m["doors"] for m in models if m.get("doors")}
    assert got.keys() == {"Leven Castle", "Lantern Tower", "Grain Hall", "Water Mill"}
    for name, (door,) in got.items():
        x, z = np.subtract(door["at"], door["room"]["at"])
        away = x * math.cos(door["a"]) + z * math.sin(door["a"])
        assert away == pytest.approx(door["room"].get("d", 0) / 2 or 6, abs=0.3), name


def test_a_large_tree_has_real_leaves_in_the_painted_colors(folder, place):
    """The painter sees its crown as a cloud. In the walk bunches of leaves stand on this cloud, each in the color of its place."""
    i = next(i for i, m in enumerate(place.marks) if m["name"] == "Old Linden")
    j, data = unpack((folder / f"slim/m{i}.glb").read_bytes())
    at, half = j["meshes"][0]["primitives"][0]["attributes"], place.marks[i]["high"] / 2
    kind, p, spot = (accessor(j, data, at[k]) for k in ("_KIND", "POSITION", "TEXCOORD_0"))
    kind = kind[:, 0]
    cards = np.flatnonzero(kind == wild.TWIG).reshape(-1, 4)
    assert 200 < len(cards) < 1000 and (np.diff(cards, axis=1) == 1).all() and cards[0, 0] % 4 == 0
    assert (spot[cards] == spot[cards][:, :1]).all(), "one card has one color"
    crown = p[kind == wild.LEAVES] * half
    far = np.linalg.norm(p[cards].mean(1)[:, None] * half - crown[None], axis=2).min(1)
    assert far.max() < 1.5
    trunk = p[kind == wild.WOOD]
    assert p[cards][..., 1].min() > trunk[:, 1].min() + 0.2, "they do not lie on the ground"


def test_leaves_have_no_stains_of_what_stands_behind_them(folder, place):
    """A painter draws a crown smaller than the plan. Its lower part got the brown of the trunk and the green of the meadow."""
    i = next(i for i, m in enumerate(place.marks) if m["name"] == "Old Linden")
    j, data = unpack((folder / f"slim/m{i}.glb").read_bytes())
    kind = accessor(j, data, j["meshes"][0]["primitives"][0]["attributes"]["_KIND"])[:, 0]
    got, pink = linear(load(folder / f"slim/m{i}.glb")[2]), linear(forms.rgb(TREE[1]["color"]))
    away = np.abs(got / got.sum(1, keepdims=True) - pink / pink.sum()).max(1)
    leaves, trunk = np.isin(kind, (wild.LEAVES, wild.TWIG)), kind == wild.WOOD
    assert (away[leaves] > 0.06).mean() < 0.02
    assert np.median(away[trunk]) > 0.06, "the trunk stays brown"


def spread(houses: list, rows: list, color: int) -> float:
    """How much brighter the brightest houses are than the darkest, without the dice of the plan."""
    at = np.array([[r["x"], r["z"]] for r in rows])
    light = [
        rows[np.linalg.norm(at - np.array(h[:2]) / 10, axis=1).argmin()]["light"] for h in houses
    ]
    low, high = np.quantile(np.array([sum(h[color]) for h in houses]) / light, [0.03, 0.97])
    return high / low


def test_a_dark_lane_does_not_make_its_houses_dark(desert):
    """Half of the walls stand in the shade of the drawing. All houses are of the same mud. Only the dice of the plan and the turn to the sun make some a bit lighter."""
    assert spread(desert["houses"], desert["rows"], 12) < 1.35


def test_a_roof_that_looks_away_from_the_sun_has_the_tiles_of_the_others(walk, place):
    for n in (1, 2):
        assert spread([h for h in walk["houses"] if h[6] == n], place.rows, 11) < 1.35


def land(folder: Path, walk: dict, far: bool = False) -> tuple:
    """x and z of the points of the ground, and their numbers. far: on the grid of the mountains."""
    at, wide, name = walk["ground"], walk["tint"]["wide"], "tint.bin"
    x0, z0, cell, n = at[0] + 1, at[1] + 1, 2, 3
    if far:
        (x0, z0, cell, wide), n, name = (
            (walk["terrain"][k] for k in ("x", "z", "cell", "wide")),
            4,
            "land.bin",
        )
    rows = np.frombuffer(gzip.decompress((folder / "out" / name).read_bytes()), np.uint8)
    i, j = np.indices((len(rows) // n // wide, wide))
    return j * cell + x0, i * cell + z0, rows.reshape(-1, wide, n)


def test_snow_on_a_meadow_is_white(folder, walk, place):
    """The page has one color for all meadows. What it learns about this place must be enough to make it white."""
    x, z, tint = land(folder, walk)
    away = np.hypot(x - DRIFT[0], z - DRIFT[1])
    got = np.median((tint[away < 10] / 128) ** 3, 0)
    s = place.cam.see(np.array([DRIFT[0], 0, DRIFT[1] + 25], float))[:2].astype(int)
    grass = np.asarray(Image.open(folder / "city.png"))[s[1], s[0]]
    assert np.allclose(got, linear(SNOW) / linear(grass), rtol=0.12)


def test_the_color_of_a_landmark_does_not_run_onto_the_ground(folder, walk, place):
    """A painter does not end a landmark to the meter. The paving around a fountain was as blue as its water."""
    x, z, tint = land(folder, walk)
    castle = next(m for m in place.marks if m["name"] == "Leven Castle")["foot"]
    beside = shapely.contains_xy(castle.buffer(WIDER).difference(castle), x, z)
    red, green, blue = ((tint[beside] / 128) ** 3).T
    assert beside.sum() > 100
    assert (green < 0.75 * np.minimum(red, blue)).mean() < 0.05


def test_snow_on_a_mountain_is_white(folder, walk, place):
    """The usual rock here is gray."""
    want = linear(SNOW) / linear(forms.rgb(GROUNDS["rock"]))
    for far in (False, True):
        x, z, tint = land(folder, walk, far)
        there = (z > -258) & (z < -238) & (place.height(x, z) > 5)
        white, gray = (
            np.median((tint[there & (x > a) & (x < a + 50)][:, :3] / 128) ** 3, 0)
            for a in (120, -20)
        )
        assert np.allclose(white, want, rtol=0.35), white
        assert np.allclose(gray, 1, rtol=0.35), gray


def test_the_drawing_tells_the_colors_of_land_outside_the_painting(folder, walk, place):
    """Snow stays on a slope that is too steep for grass, and a summit is white from all sides."""
    x, z, tint = land(folder, walk, far=True)
    up = place.height(x, z)
    horn = (up > 8) & (x < -180)
    steep = np.hypot(*np.gradient(up, walk["terrain"]["cell"]))
    assert horn.sum() > 300 and np.median(steep[horn]) > 0.6
    white = linear(forms.rgb(GROUNDS["snow"])) / linear(forms.rgb(GROUNDS["grass"]))
    snow = horn & (tint[..., 3] < 50)
    assert snow.sum() > 0.6 * horn.sum()
    assert np.allclose(np.median((tint[snow][:, :3] / 128) ** 3, 0), white, rtol=0.2)


def test_rock_is_where_the_drawing_has_it(folder, walk, place):
    """The page once made rock of all high land, also of a hill under grass."""
    x, z, tint = land(folder, walk, far=True)
    inside = (abs(x) < 460) & (z > -690) & (z < 380)
    color = place.ground.look(np.float32(x), np.float32(z)).astype(int)
    far = np.abs(color - forms.rgb(GROUNDS["rock"])).max(-1)
    rock, up = tint[..., 3] / 255, place.height(x, z)
    assert rock[inside & (far < 5)].mean() > 0.95
    other = inside & (rock < 0.02) & (up > 6)
    assert other.sum() > 150 and np.quantile(far[other], 0.05) > 25


def test_a_shadow_is_no_color_of_the_ground(walk, folder, place):
    """The page makes its own shadows. A painted one on the ground would make them twice as dark."""
    tint = ((land(folder, walk)[2] / 128) ** 3).mean(2)
    kinds, own, view = pictures.areas(place, 2)
    (x, _, z), frame = np.moveaxis(view.at, 2, 0), walk["ground"]
    i, j = ((z - frame[1]) / 2).astype(int), ((x - frame[0]) / 2).astype(int)
    ground = (own < 0) & (kinds == AREAS["ground"][0]) & (place.height(x, z) < 1)
    ground &= (i >= 0) & (j >= 0) & (i < tint.shape[0]) & (j < tint.shape[1])
    dark, bright = ((view.light < 0.1) & ground, (view.light > 0.5) & ground)
    assert dark.sum() > 2000
    assert np.median(tint[i[dark], j[dark]]) / np.median(tint[i[bright], j[bright]]) > 0.88


def test_the_sun_of_the_walk_is_the_sun_of_the_drawing(walk):
    assert np.allclose(walk["scene"]["sun"], drawn.SUN, atol=0.01)


def test_the_page_learns_how_light_the_shade_is(desert):
    """No roof has a side in the shade there, so the walls tell it."""
    want = desert["painting"]["want"]
    assert 0.55 < sum(want["dark"]) / sum(want["bright"]) < 0.85


def test_the_page_measures_colors_on_the_wall_and_on_the_roofs_of_a_hill(desert):
    """This town stands on a mound. The page compares its colors with the painting at these points, so they must show the same thing in both."""
    kinds = np.array([t.kind for t in desert["place"].things] + ["none"])
    shown = kinds[pictures.areas(desert["place"], 1)[1]]
    for numbers, kind in (((1,), "wall"), ((2, DARK, BRIGHT), "houses")):
        points = np.isin(desert["seen"], numbers)
        assert points.sum() > 300 and (shown[points] == kind).mean() > 0.85, kind


def test_houses_in_a_dry_land_are_made_of_mud(desert, walk):
    for d in desert["districts"][1:]:
        timber, _, brick, _, plaster = d["look"]["walls"]
        assert timber == brick == 0 and plaster > 0.9 and d["look"]["glass"] == 0
    assert all("glass" not in d["look"] for d in walk["districts"])
