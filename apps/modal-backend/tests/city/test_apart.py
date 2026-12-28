"""A painted building that a vision model takes apart. The camera, the building and the answers are made up, so its true measures are known."""

import json
import math

import numpy as np
import pytest
from PIL import Image

from city import apart, forms, kit
from city.drawn import normals
from city.fit import Camera, load, place
from city.masks import K
from city.orders import NoAnswer

CAMERA = {"tilt": 42.0, "fov": 20.0, "width": 720, "height": 480, "distance": 330.0}
GROUND = (96, 128, 72)


def part(what, form, on, color, at, size, up=0.0, turn=0.0, count=1):
    named = {"what": what, "form": form, "on": on, "color": color, "count": count}
    return {**named, "at": list(at), "size": list(size), "up": up, "turn": turn}


HALL = [
    part("hall", "box", "timber", "#d8c49a", (0, 0), (18, 9, 6)),
    part("roof", "gable", "tiles", "#a8442c", (0, 0), (19, 10, 5), up=6),
    part("tower", "cylinder", "stone", "#a0a098", (13, 1), (6, 6, 13)),
    part("cap", "cone", "slate", "#48586c", (13, 1), (7, 7, 5), up=13),
    part("door", "door", "planks", "#503020", (-4, -5.2), (1.6, 0.3, 2.6), turn=180),
    part("windows", "window", "timber", "#303030", (3, -4), (7, 0.3, 1.4), up=2, count=4),
]


def shot(parts, q=(12.0, -9.0, 0.0, 1.0, 1.0, 0.0)):
    """What the painter sees of these parts at their place: the picture, and the pixels of the building."""
    b = kit.whole(parts)
    at = place(b.q.reshape(-1, 3), q).reshape(-1, 4, 3)
    size = (CAMERA["height"] * K, CAMERA["width"] * K)
    face = kit.shown(Camera(**CAMERA), at, np.ones(size, bool))
    return np.where(face[..., None] >= 0, b.colors[face], GROUND).astype(np.uint8), face >= 0


def cut(folder, parts, q, i=0):
    """The painting and the outline of the building, as the steps before this one leave them."""
    art, own = shot(parts, q)
    y, x = (np.flatnonzero(own.any(k)) for k in (1, 0))
    box = [int(v) for v in (x[0], y[0], x[-1] + 1, y[-1] + 1)]
    here = slice(box[1], box[3]), slice(box[0], box[2])
    (folder / "cut").mkdir(exist_ok=True)
    alone = np.dstack([art[here], 255 * own[here].astype(np.uint8)])
    Image.fromarray(alone).save(folder / "cut" / f"{i}.png")
    return art, own, {"camera": CAMERA, "box": box, "cut": str(folder / "cut" / f"{i}.png")}


def test_a_building_is_found_again_at_its_painted_place(tmp_path):
    want = np.array([12.0, -9.0, 6.0, 1.05, 1.0, 0.0])
    *_, job = cut(tmp_path, HALL, want)
    fit = apart.settle(job, HALL, (14.0, -7.0))
    assert fit.same > 0.93
    assert np.abs(fit.q - want)[:2].max() < 0.8 and abs(fit.q[2] - 6) < 3
    hall = apart.moved(HALL, fit)[0]
    assert np.allclose(hall["size"], [18 * 1.05, 9 * 1.05, 6 * 1.05], rtol=0.06)
    assert hall["turn"] == pytest.approx(fit.q[2])


@pytest.mark.parametrize("off", [(-2, -6), (4, 5)])
def test_a_wrong_first_place_makes_no_building_taller(tmp_path, off):
    """A building that stands farther away and is taller covers nearly the same pixels. The first search stopped there, 15% too tall."""
    want = np.array([12.0, -9.0, 6.0, 1.05, 1.0, 0.0])
    *_, job = cut(tmp_path, HALL, want)
    parts = [{**p, "at": np.add(p["at"], off).tolist()} for p in HALL]
    fit = apart.settle(job, parts, (14.0, -7.0))
    assert fit.same > 0.96 and fit.q[3] * fit.q[4] == pytest.approx(1.05, rel=0.03)


def test_a_stall_that_the_cut_out_does_not_have_spoils_no_fit(tmp_path):
    """The outline of a building often misses a stall beside it. The reader of the picture sees it."""
    want = (12.0, -9.0, 0.0, 1.0, 1.0, 0.0)
    *_, job = cut(tmp_path, HALL, want)
    stalls = [
        part("stall", "awning", "cloth", "#d08020", (x, -13), (7, 5, 4)) for x in (-6, 3, 12, 21)
    ]
    fit = apart.settle(job, HALL + stalls, (14.0, -7.0))
    assert fit.same > 0.93 and np.abs(np.subtract(fit.q, want))[:2].max() < 0.8
    assert apart.settle(job, HALL[2:4] + stalls, (14.0, -7.0)).same < apart.GOOD, "a wrong answer"


def test_a_cut_out_shows_no_gap_between_the_posts_of_an_open_hall(tmp_path):
    want = (12.0, -9.0, 0.0, 1.0, 1.0, 0.0)
    posts = [
        part("post", "box", "planks", "#705030", (x, y), (0.6, 0.6, 8))
        for x in (-10, 10)
        for y in (-5, 5)
    ]
    roof = part("roof", "gable", "tiles", "#a8442c", (0, 0), (22, 12, 4), up=8)
    counter = part("counter", "box", "stone", "#a0a098", (0, -5), (21, 2, 1.5))
    inside = part("dark", "box", "planks", "#302820", (0, 0), (20, 10, 8))
    *_, job = cut(tmp_path, [roof, counter, inside], want)
    assert apart.settle(job, [roof, counter, *posts], (12.0, -9.0)).same > 0.93


def page(parts, colors=None):
    """name of the part -> how the page builds it, around the middle of the place"""
    got = kit.shapes(kit.mounted(parts), colors or [(None, None)] * len(parts), (0, 0))
    return dict(zip([p["what"] for p in parts], got, strict=True))


def test_a_roof_lies_on_its_block_and_shows_the_wall_below_it():
    got = page(HALL)
    hall, roof = got["hall"], got["roof"]
    assert (hall["shape"], roof["shape"], roof["along"]) == ("body", "roof", "u")
    assert roof["y"] == hall["y"] + hall["h"] and roof["wall"]["on"] == "timber"
    assert [roof["w"], roof["d"]] == [hall["w"], hall["d"]] and 0.2 < roof["over"] < 1
    assert got["cap"]["y"] == 13 and got["cap"]["sides"] == got["tower"]["sides"]
    across = page([{**HALL[0], "size": [9, 18, 6]}, {**HALL[1], "size": [10, 19, 5]}])
    assert across["roof"]["along"] == "v"


def test_a_hip_roof_has_a_short_ridge():
    hip = {**HALL[1], "form": "hip", "size": [19, 11, 5]}
    q = kit.whole([hip]).q.reshape(-1, 3)
    ridge = q[q[:, 1] > 10.99]
    assert np.ptp(ridge[:, 0]) == pytest.approx(8) and np.ptp(ridge[:, 2]) == 0
    got = page([HALL[0], hip])["roof"]
    assert (got["shape"], got["hip"], got["along"], got["y"]) == ("roof", 5.5, "u", 6)


def looks(p):
    """Where the front of a part looks on the page: x to the right, z to the painter."""
    t = math.radians(p["turn"])
    return np.array([-math.sin(t), math.cos(t)])


def test_a_door_lies_on_its_wall_and_looks_outward():
    got = page(HALL)
    door, row = got["door"], got["windows"]
    assert door["at"] == [-4, 4.5] and row["at"] == [3, 4.5], "0.7 m before it, 0.5 m behind it"
    assert looks(door) @ (0, 1) > 0.99 and looks(row) @ (0, 1) > 0.99
    assert (row["shape"], row["n"], row["w"]) == ("openings", 4, 7)
    assert door["door"]["on"] == "planks" and "door" not in row
    turned = [{**HALL[0], "turn": 30}, {**HALL[4], "at": [7.1, 6.4], "turn": -60}]
    side = page(turned)["door"]  # the right end of the hall: 9 m from its middle
    assert np.linalg.norm(side["at"]) == pytest.approx(9, abs=1.5)
    assert looks(side) @ (math.cos(math.radians(30)), -math.sin(math.radians(30))) > 0.99


def test_a_window_on_a_round_tower_looks_away_from_its_middle():
    tower = part("tower", "cylinder", "stone", "#a0a098", (0, 0), (8, 8, 12))
    window = part("window", "window", "stone", "#303030", (3.4, -3.2), (1, 0.3, 1.6), up=6, turn=40)
    got = page([tower, window])["window"]
    assert np.linalg.norm(got["at"]) == pytest.approx(4, abs=0.05)
    assert looks(got) @ np.divide(got["at"], 4) > 0.99


def test_a_window_does_not_sit_on_a_wall_inside_of_another_block():
    """The end of the hall is hidden in the tower beside it. So the window belongs to the tower."""
    tower = part("tower", "box", "stone", "#a0a098", (11, 0), (5, 12, 12))
    window = part("window", "window", "stone", "#303030", (9.6, -6.2), (1, 0.3, 1.4), up=3)
    got = page([HALL[0], tower, window])["window"]
    assert got["at"] == [9.6, 6]


def test_no_window_hangs_in_the_air():
    """Nobody sees the back, so its windows can be read some meters behind it."""
    far = part("far", "window", "timber", "#303030", (-2, 9.6), (7, 0.3, 1.4), up=2, turn=180)
    high = part("high", "window", "timber", "#303030", (2, 9.6), (1, 0.3, 1.4), up=40, turn=180)
    got = kit.mounted([HALL[0], far, high])
    assert [p["what"] for p in got] == ["hall", "far"]
    assert np.allclose(got[1]["at"], (-2, 4.5))


def test_a_parapet_stands_on_the_edge_of_its_block():
    block = part("block", "box", "plaster", "#c0a070", (0, 0), (16, 12, 4), turn=30)
    left = part("left", "box", "plaster", "#c0a070", (-7.7, -4.5), (0.8, 12, 0.4), up=4.2, turn=30)
    rail = part("rail", "box", "planks", "#806040", (0, -9), (10, 0.2, 1), up=0, turn=30)
    got = kit.mounted([block, left, rail])
    assert np.allclose(got[1]["at"], kit.beside(block, -7.6), atol=0.01), "it hung 0.5 m beside it"
    assert got[2] == rail, "a fence stays where it is"


def test_a_thin_gable_is_the_wall_below_its_roof():
    """The page builds this wall together with the roof."""
    face = part("face", "gable", "stone", "#c0b8a0", (9, 0), (9, 0.5, 4), up=6, turn=90)
    assert [p["what"] for p in apart.read(json.dumps({"parts": [*HALL[:2], face]}))] == [
        "hall",
        "roof",
    ]


def test_equal_things_side_by_side_are_one_part():
    row = part("arcade", "arch", "stone", "#c0b8a0", (0, 0), (20, 2, 5), count=5)
    got = page([row])["arcade"]
    assert (got["shape"], got["n"], got["w"]) == ("arches", 5, 20)
    assert got["open"] == pytest.approx(2.4), "0.6 of the width of each arch, as in the outline"
    assert len(kit.whole([row]).q) == 5 * len(kit.whole([{**row, "count": 1}]).q)


def lighter(color, by=30):
    return "#" + "".join(f"{min(255, v + by):02x}" for v in forms.rgb(color))


def test_only_a_striped_awning_has_stripes():
    got = page(
        [
            part("striped awning", "awning", "cloth", "#6f9fd8", (0, 0), (8, 5, 4)),
            part("awning", "awning", "cloth", "#c04020", (9, 0), (8, 5, 4)),
        ]
    )
    assert got["striped awning"]["striped"] and got["striped awning"]["second"] == "cream"
    assert not got["awning"]["striped"] and got["awning"]["second"] == "#c04020"


def test_goods_of_stone_or_metal_are_no_barrels():
    fish = part("fish", "goods", "metal", "#a9bed4", (0, 0), (6, 3, 0.6), up=1.8, count=3)
    crates = part("crates", "goods", "planks", "#8a6236", (0, 5), (6, 2, 2), count=3)
    got = apart.read(json.dumps({"parts": [fish, crates]}))
    assert [p["form"] for p in got] == ["box", "box", "box", "goods"]


def test_the_color_of_a_part_is_the_painted_one():
    q = (12.0, -9.0, 0.0, 1.0, 1.0, 0.0)
    art, own = shot(HALL, q)
    fit = apart.Fit(np.array(q), 0.0, 1.0)
    said = [{**p, "color": lighter(p["color"])} for p in HALL]
    here = apart.moved(said, fit)
    got = kit.painted(Camera(**CAMERA), here, own, art)
    for name, n in (("hall", 0), ("roof", 1), ("tower", 2)):
        assert np.allclose(forms.rgb(got[n][0]), forms.rgb(HALL[n]["color"]), atol=6), name
    behind = {**said[4], "at": [0, 5.2], "color": "#00ff00"}  # the painter cannot see this door
    assert kit.painted(Camera(**CAMERA), apart.moved([*said, behind], fit), own, art)[-1] == (
        None,
        None,
    )
    assert page([*HALL, behind])["door"]["door"]["color"] == "#00ff00", "then the answer counts"


def test_a_beam_or_a_window_in_a_wall_does_not_change_its_color():
    """Of all pixels of the wall those count that are most like the answer. Nothing like it: the answer counts."""
    q = (12.0, -9.0, 0.0, 1.0, 1.0, 0.0)
    art, own = shot(HALL, q)
    rng = np.random.default_rng(3)
    art[own & (rng.random(own.shape) < 0.6)] = (60, 40, 30)
    fit = apart.Fit(np.array(q), 0.0, 1.0)
    said = [{**p, "color": lighter(p["color"])} for p in HALL]
    got = kit.painted(Camera(**CAMERA), apart.moved(said, fit), own, art)[0][0]
    assert np.allclose(forms.rgb(got), forms.rgb(HALL[0]["color"]), atol=6)
    said[0]["color"] = "#d87a30"
    assert kit.painted(Camera(**CAMERA), apart.moved(said, fit), own, art)[0][0] is None


def test_the_wall_below_a_gable_shows_the_color_of_its_block():
    """Of a low house with a steep roof the painter mostly sees this wall."""
    q = (12.0, -9.0, 0.0, 1.0, 1.0, 0.0)
    house = [{**HALL[0], "size": [9, 18, 3]}, {**HALL[1], "size": [9, 18, 9], "up": 3}]
    art, own = shot(house, q)
    fit = apart.Fit(np.array(q), 0.0, 1.0)
    here = apart.moved(house, fit)
    face = kit.shown(Camera(**CAMERA), kit.whole(here).q, own)
    upright = np.abs(normals(kit.whole(here).q)[:, 1]) < 0.1
    gable = (kit.whole(here).part[face] == 1) & upright[face] & (face >= 0)
    assert gable.sum() > 100
    art[own & ~gable] = art[own & ~gable] // 2
    art[gable] = forms.rgb(HALL[0]["color"])
    got = kit.painted(Camera(**CAMERA), here, own, art)[0][0]
    assert np.allclose(forms.rgb(got), forms.rgb(HALL[0]["color"]), atol=6)


def test_a_stall_beside_the_cut_out_has_the_color_of_the_answer():
    q = (12.0, -9.0, 0.0, 1.0, 1.0, 0.0)
    stall = part("stall", "awning", "cloth", "#d08020", (-2, -6), (7, 5, 4))
    art, own = shot([*HALL, stall], q)
    alone = shot([stall], q)[1]
    alone[:, : np.flatnonzero(alone.any(0))[8]] = False  # some pixels of it are in the cut-out
    own &= ~alone
    fit = apart.Fit(np.array(q), 0.0, 1.0)
    got = kit.painted(Camera(**CAMERA), apart.moved([*HALL, stall], fit), own, art)
    assert got[-1] == (None, None)


def test_one_material_has_one_color():
    """Two roofs of the same tiles, and one lies in the shade: both get the color of the light."""
    wing = [{**HALL[0], "at": [-15, 2], "size": [9, 9, 6]}, {**HALL[1], "at": [-15, 2]}]
    wing[1] |= {"size": [10, 10, 5], "color": "#6a3020"}
    q = (12.0, -9.0, 0.0, 1.0, 1.0, 0.0)
    art, own = shot(HALL + wing, q)
    same = [*HALL, wing[0], {**wing[1], "color": HALL[1]["color"]}]
    got = kit.painted(
        Camera(**CAMERA), apart.moved(same, apart.Fit(np.array(q), 0.0, 1.0)), own, art
    )
    assert got[1][0] == got[-1][0] == HALL[1]["color"]


def test_an_answer_that_nobody_can_build_is_left_out():
    assert apart.read("no list") == [] == apart.read("[1, 2]") == apart.read('{"parts": 3}')
    good = HALL[0]
    flat = {**good, "size": [4, 0, 2]}
    odd = {"what": "shed", "form": "tent", "size": [3, 3, 3], "count": -4, "on": 7}
    got = apart.read(json.dumps({"parts": [good, flat, "?", odd]}))
    assert [p["what"] for p in got] == ["hall", "shed"]
    assert got[1]["count"] == 1 and got[1]["at"] == [0, 0] and got[1]["on"] in apart.SURFACES
    odd = [{**good, "color": c} for c in ("red", "", "#12", "#D8B27A")]
    codes = [p["color"] for p in apart.read(json.dumps({"parts": odd}))]
    assert codes == ["#c8b496"] * 3 + ["#d8b27a"], "the page knows only codes"


def test_small_buildings_are_asked_for_first_and_equal_ones_once():
    def thing(kind="landmark", look="", like="hall"):
        return {"kind": kind, "look": look, "like": like, "name": ""}

    plan = [
        thing(look="great hall"),
        thing(look="palace on a rock"),
        thing("hill", "rock"),
        thing("small building", "hut"),
        thing("small building", "hut"),
        thing("small building", "horse of bronze", "statue"),
        thing(look="long shed"),
        *(thing(look=f"mill {n}") for n in range(12)),
        thing("small building", "hut"),
    ]
    size = {0: 90, 1: 50, 3: 20, 4: 24, 5: 12, 6: 40, **{7 + n: 41 + n for n in range(12)}, 19: 9}
    things = {str(i): {"box": [0, 0, s, s]} for i, s in size.items()}
    things["1"]["with"] = things["19"]["with"] = [2]
    marks = [{"i": i, "service": "tripo" if i == 0 else "sam", "same": 0.9} for i in size]
    got = apart.choose(plan, things, marks)
    assert len(got) == apart.MOST and got[:3] == [[3, 4], [6], [7]]
    assert not {0, 1, 5, 19} & {i for same in got for i in same}


def test_a_large_building_keeps_its_model_unless_it_is_broken():
    """A 3D model of many painted pixels shows more than simple parts do, also when it does not fit well."""
    looks = "hut", "market", "broken market", "tower", "tower"
    pixels = (0.9, 100), (0.66, 200), (0.56, 210), (0.9, 100), (0.9, 130)
    plan = [{"kind": "landmark", "look": v, "like": "hall", "name": ""} for v in looks]
    things = {str(i): {"box": [0, 0, s * K, 40]} for i, (_, s) in enumerate(pixels)}
    marks = [{"i": i, "service": "sam", "same": v} for i, (v, _) in enumerate(pixels)]
    assert apart.choose(plan, things, marks) == [[0], [3, 4], [2]]


class Answers:
    """Orders whose questions have an answer that is already there. None: the model says nothing."""

    def __init__(self, answer):
        self.answer, self.asked = answer, []

    def ask(self, name, *_, images=(), **__):
        self.asked.append(name)
        assert all(p.exists() for p in images)
        if self.answer is None:
            raise NoAnswer("nothing")
        return self.answer


@pytest.fixture
def folder(tmp_path):
    """A place with one painted building, before this step."""
    q = (12.0, -9.0, 0.0, 1.0, 1.0, 0.0)
    art, _, job = cut(tmp_path, HALL, q)
    big = Image.fromarray(art)
    big.resize((big.width * 2, big.height * 2), Image.Resampling.NEAREST).save(
        tmp_path / "clean-4x.png"
    )
    thing = {"kind": "landmark", "name": "Reed Hall", "look": "timber hall", "like": "hall"}
    files = {
        "camera": {"camera": CAMERA},
        "plan": {"things": [thing]},
        "things": {"0": {"box": job["box"]}},
        "marks": [{"i": 0, "service": "sam", "model": "old.glb", "q": list(q), "same": 0.9}],
    }
    for name, body in files.items():
        (tmp_path / f"{name}.json").write_text(json.dumps(body))
    return tmp_path


def test_the_step_writes_parts_for_the_page_and_a_body_for_the_floors(folder):
    off = [{**p, "at": np.add(p["at"], (-2, -6)).tolist()} for p in HALL]
    orders = Answers(json.dumps({"parts": off}))
    apart.apart(folder, orders)
    got = json.loads((folder / "apart.json").read_text())["0"]
    assert orders.asked == ["parts-0"] and got["same"] > 0.9
    v, f, _ = load(got["model"])
    p = place(v, got["q"])
    assert abs(np.ptp(p[:, 0]) - 26) < 2 and abs(p[:, 1].max() - 18) < 1.5
    assert len(f) > 2000, "dense enough to find its pixels"
    hall = got["kit"]["parts"][0]
    assert np.allclose(np.add(hall["at"], got["q"][:2]), (12, -9), atol=1)
    assert got["kit"]["walls"] == "timber"
    (door,) = got["kit"]["doors"]
    assert np.allclose(np.add(door["at"], got["q"][:2]), (8, -4.5), atol=1)
    assert abs(door["y"]) < 1 and np.allclose(door["room"]["at"], hall["at"], atol=0.1)


@pytest.mark.parametrize("answer", [None, "[]", json.dumps({"parts": HALL[3:4]})])
def test_without_a_good_answer_the_old_body_stays(folder, answer):
    apart.apart(folder, Answers(answer))
    assert json.loads((folder / "apart.json").read_text()) == {}


def test_a_building_that_stops_the_program_costs_no_paid_place(folder, monkeypatch):
    def broken(*_):
        raise ValueError("an answer that nobody thought of")

    monkeypatch.setattr(apart.Place, "built", broken)
    apart.apart(folder, Answers(json.dumps({"parts": HALL})))
    assert json.loads((folder / "apart.json").read_text()) == {}
