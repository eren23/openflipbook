"""The rules of the ground: houses, blocks, ways, the wall and where one can walk."""

import math
import random
from types import SimpleNamespace

import numpy as np
from shapely import affinity
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union
from shapely.strtree import STRtree

from city import blocks, build, homes, houses, land, pack, relief, rim
from city.fit import Camera


def test_houses_do_not_share_ground():
    a = {"q": [0, 0, 0.3, 10, 6, 5, 1], "loss": 0.1, "kind": "walls"}
    b = {"q": [8, 2, 0.3, 10, 6, 5, 1], "loss": 0.2, "kind": "walls"}
    c = {"q": [0.5, 0, 0.3, 9, 6, 5, 1], "loss": 0.3, "kind": "color"}
    k = homes.tidy([a, b, c])
    assert len(k) == 2, "the double must go"
    p, q = (Polygon(homes.corners(h["q"])) for h in k)
    assert p.intersection(q).area < 0.01 and p.area > 40 and q.area > 30


def test_lanes_cut_a_block():
    square = Polygon([(0, 0), (90, 0), (90, 70), (0, 70)])
    got = blocks.cut(square, random.Random(3))
    assert len(got) > 4 and max(p.area for p in got) < square.area / 4


def test_a_block_is_filled_with_houses():
    rng = random.Random(4)
    round_ = Polygon([(20 * math.cos(t), 14 * math.sin(t)) for t in np.linspace(0, 6.2, 60)])
    shapes = (
        (box(0, 0, 30, 24), 0.7),
        (affinity.rotate(box(0, 0, 44, 30), 31), 0.66),
        (round_, 0.45),
        (box(0, 0, 40, 6.6), 0.7),
    )
    for b, least in shapes:
        s = [pack.shape(r) for r in pack.pack(b, rng)]
        assert all(s[i].intersection(s[j]).area < 0.5 for i, j in STRtree(s).query(s).T if i < j)
        assert unary_union(s).intersection(b).area / b.area > least


def test_a_painted_house_is_found_at_its_place():
    cam, k, rng = Camera(33.2, 24.0, 1344, 768, 433.0), 2, np.random.default_rng(4)
    items, true = [], []
    for _ in range(6):
        q = [
            rng.uniform(-90, 90),
            rng.uniform(-50, 60),
            rng.uniform(0, math.pi),
            rng.uniform(9, 18),
            rng.uniform(6, 9),
            rng.uniform(4.5, 6.5),
            rng.uniform(0.85, 1.15),
        ]
        out, tops = houses.shapes(cam, q, k)
        xs, ys = zip(*out, strict=True)
        b = (int(min(xs)) - 2, int(min(ys)) - 2, int(max(xs)) + 3, int(max(ys)) + 3)
        size = (b[2] - b[0], b[3] - b[1])
        items.append(
            {"box": b, "m": houses.draw(size, b[:2], [out]), "roof": houses.draw(size, b[:2], tops)}
        )
        true.append(q)
    got = houses.fit_all(cam, k, items, np.zeros((768 * k, 1344 * k), int))
    e = np.array(
        [
            [
                math.dist(a["q"][:2], b[:2]),
                abs((a["q"][2] - b[2] + math.pi / 2) % math.pi - math.pi / 2),
                *(abs(a["q"][i] - b[i]) for i in (3, 4, 5)),
            ]
            for a, b in zip(got, true, strict=True)
        ]
    )
    assert (
        np.median(e[:, 0]) < 0.6
        and np.degrees(np.median(e[:, 1])) < 4
        and (np.median(e[:, 2:], 0) < 0.9).all()
    )


def _row(x, z, a=0.0, front=5.0, deep=5.0):
    return {"x": x, "z": z, "a": a, "front": front, "deep": deep, "ridge": 1}


def test_each_house_gets_a_door_on_free_ground():
    cross = [_row(0, 0), _row(-5, 0), _row(5, 0), _row(0, -5), _row(0, 5)]
    got = homes.doors(cross, LineString([(-20, 16), (20, 16)]))
    assert len(got) == 3 and all(math.hypot(r["x"], r["z"]) > 1 for r in got), (
        "the house in the middle has no free side"
    )
    assert abs(next(r for r in got if r["z"] == 5)["a"] - math.pi / 2) < 1e-6, (
        "the door looks at the way"
    )
    got = homes.doors(
        [_row(0, 0, math.pi), _row(-9, 0, 0, 40, 2)], LineString([(-12, -30), (-12, 30)])
    )
    assert math.cos(got[0]["a"]) > 0.9 or len(got) == 1, "no door toward a way behind another house"


def test_the_surface_of_a_model_comes_from_the_words():
    place = {"house_walls": "cream plaster and brown timber", "house_roofs": "red clay tiles"}
    for kind, look, on, want in (
        (
            "landmark",
            "grey stone castle with towers around a tall glowing lighthouse",
            ("hill",),
            ("stone", "tiles", 1),
        ),
        (
            "landmark",
            "large L-shaped timber hall with red tiled gable roofs",
            (),
            ("wood", "tiles", 0),
        ),
        (
            "landmark",
            "wide pale stone palace with wings, blue-grey roofs, walled formal gardens",
            (),
            ("stone", "slate", 0),
        ),
        (
            "landmark",
            "large walled court with green lawns and long grey-roofed buildings",
            (),
            ("plaster", "slate", 0),
        ),
        (
            "landmark",
            "Timber-framed playhouse with cream walls and dark beams, a golden thatched roof",
            (),
            ("plaster", "straw", 0),
        ),
        ("landmark", "half-timbered inn, red tiled roof", (), ("plaster", "tiles", 0)),
        ("small building", "green bronze hippo on stone pedestal", (), ("cloth", "cloth", 0)),
        ("landmark", "domed lodge of brown sticks, stone chimney", (), ("wood", "tiles", 0)),
        ("hill", "chain of grey rocky peaks", (), ("plaster", "tiles", 2)),
        # what a landmark has with it is not its wall
        (
            "landmark",
            "round tavern like a giant drum: orange walls, a flat roof with two brick chimneys. Closed door with a stone lion.",
            (),
            ("plaster", "tiles", 0),
        ),
        ("landmark", "flat-roofed brick wings around a court", (), ("brick", "tiles", 0)),
    ):
        assert build.skin({"kind": kind, "look": look}, place, on) == want, look


def test_the_middle_lines_of_the_free_ground():
    g = np.zeros((120, 160), bool)
    g[50:60, 5:155] = True
    g[10:110, 70:80] = True
    got = land.ways(g)
    assert len([q for q in got if len(q[0]) > 20]) == 4, "a crossing has four arms"
    assert all(abs(q[1] - 5) < 1.2 for q in got if len(q[0]) > 20)
    g[:] = False
    g[50:60, 5:155] = g[10:55, 60:66] = g[55:110, 66:72] = (
        True  # two streets that end a few squares apart
    )
    for seed in range(5):
        joined = [
            [tuple(np.round(q[0][k]).astype(int)) for k in (0, -1)]
            for q in land.ways(g, seed=seed)
            if q[2]
        ]
        reach = {min(joined)[0]}
        for _ in joined:
            reach |= {e for pair in joined if reach & set(pair) for e in pair}
        assert max(e[0] for e in reach) > 140, "the short link between the crossings must stay"


def test_a_pier_becomes_rectangles_and_open_ends_are_joined():
    gx, gz = np.meshgrid(np.arange(0, 60, 0.5), np.arange(0, 60, 0.5))
    turn = np.array([[math.cos(0.5), math.sin(0.5)], [-math.sin(0.5), math.cos(0.5)]])
    pier = np.column_stack([gx.ravel(), gz.ravel()])[
        ((np.abs(gx - 30) < 2) | ((gz > 48) & (np.abs(gx - 30) < 9))).ravel()
    ]
    got = land.decks(pier @ turn)
    size = len(pier) / 4
    assert (
        len(got) < 4
        and 0.9 * size < sum(math.dist(a, b) * wide for a, b, wide in got) < 1.12 * size
    )
    f = np.ones((60, 90), bool)
    line, alone = land.join_ends([(np.array([5, 5]), 20), (np.array([50, 80]), 20)], f, f, 10)
    assert len(line) == 1 and not alone


def test_the_wall_and_the_water_at_the_edge():
    a, b = np.array([0.0, 0]), np.array([100.0, 0])
    t = np.linspace(0, 100, 90)
    got = rim.bends(a, b, np.column_stack([t, -12 * np.sin(t / 100 * math.pi)]))
    assert len(got) >= 3 and max(-p[1] for p in got) > 10, "a wall that bulges keeps its bulge"
    assert not rim.bends(a, b, np.column_stack([t, 0 * t])), "a straight wall needs no more points"
    out = rim.reach(a, b, [(30, -20), (50, -40), (70, -20), (50, 30)])
    assert all(p[1] < 0 for p in out) and Polygon([a, *out, b]).buffer(0.1).contains(Point(50, -40))
    river = Polygon([(-200, -10), (200, -10), (200, 10), (-200, 10)])
    got = rim.flow(river, box(-100, -90, 100, 90), box(-150, -120, 150, 120), 20)
    assert (
        len(got) == 2
        and unary_union([river, *got]).bounds[2] > 2500
        and unary_union([river, *got]).geom_type == "Polygon"
    )


def test_a_coast_goes_on_in_bays_behind_the_painting():
    w = SimpleNamespace(
        inner=(0, 0, 400, 300),
        cam=SimpleNamespace(ground=lambda x, y: np.column_stack([x - 200, 0 * x, y - 150])),
    )
    got = rim.beyond(w, box(-200, -150, 0, 150), 20, "sea")  # the left half is the sea
    assert got.geom_type == "Polygon" and not got.interiors, "one sea without a gap"
    assert got.contains(Point(-900, -700)) and not got.contains(Point(900, -700))
    shore = np.array(
        [
            got.intersection(LineString([(-500, -z), (500, -z)])).bounds[2]
            for z in range(150, 1000, 10)
        ]
    )
    assert abs(shore[0]) < 8, "it begins where the painted coast ends"
    assert np.abs(np.diff(shore)).max() < 15, "no step in it"
    straight = np.linspace(shore[0], shore[-1], len(shore))
    assert np.abs(shore - straight).max() > 20, "a straight line is no coast"


def _block(x0, x1, y0, y1, z0, z1):
    v = np.array(
        [(x, y, z) for y in (y0, y1) for x, z in ((x0, z0), (x1, z0), (x1, z1), (x0, z1))], float
    )
    f = [
        (0, 1, 5),
        (0, 5, 4),
        (1, 2, 6),
        (1, 6, 5),
        (2, 3, 7),
        (2, 7, 6),
        (3, 0, 4),
        (3, 4, 7),
        (4, 5, 6),
        (4, 6, 7),
    ]
    return v, np.array(f)


def _blocks(*all_):
    vs, fs = zip(*(_block(*b) for b in all_), strict=True)
    return np.concatenate(vs), np.concatenate([f + 8 * k for k, f in enumerate(fs)])


def _at(x, z):
    return int((z + 10) / 0.5), int((x + 10) / 0.5)


def test_where_one_can_walk():
    # a block with two steps on one side, a roof on posts beside it, and a tower that nobody can climb
    v, f = _blocks(
        (0, 10, 0, 1.5, 0, 10),
        (0, 10, 0, 0.5, 12, 13.5),
        (0, 10, 0, 1.0, 10, 12),
        (20, 30, 4, 4.5, 0, 10),
        (40, 44, 0, 20, 0, 4),
    )
    high, shut = relief.walkable(v, f, np.array([-10.0, -10.0]), (80, 130), 0.5)
    assert abs(high[_at(5, 5)] - 1.5) < 0.2 and not shut[_at(5, 5)]
    assert abs(high[_at(5, 11)] - 1.0) < 0.2 and abs(high[_at(5, 12.8)] - 0.5) < 0.2
    assert high[_at(25, 5)] == 0 and not shut[_at(25, 5)], "one can walk below a roof"
    assert shut[_at(42, 2)] and not shut[_at(35, 5)]


def test_the_thin_walls_of_a_hollow_building_are_closed():
    # four walls of 20 cm with a door of two meters, and a loose splinter beside them
    v, f = _blocks(
        (0, 0.2, 0, 4, 0, 10),
        (9.8, 10, 0, 4, 0, 10),
        (0, 10, 0, 4, 9.8, 10),
        (0, 4, 0, 4, 0, 0.2),
        (6, 10, 0, 4, 0, 0.2),
        (15, 15.1, 0, 2, 5, 5.1),
    )
    _, shut = relief.walkable(v, f, np.array([-10.0, -10.0]), (80, 80), 0.5)
    along = np.arange(0.6, 9.6, 0.5)
    assert all(shut[_at(x, z)] for z in along for x in (0.1, 9.9)), "no way through a wall"
    assert all(shut[_at(x, 9.9)] for x in along)
    assert not shut[_at(5, 0.1)] and not shut[_at(5, 5)], "one goes in through the door"
    assert not shut[_at(15, 5)], "a splinter stops nobody"


def test_a_model_sinks_and_a_stair_goes_up_a_hill():
    v, f = _block(0, 12, 0, 1.0, 0, 12)
    s, high, _ = relief.settle(v, f, np.array([-10.0, -10.0]), (80, 80), 0.5, (0, -1.5))
    assert 0.2 < s < 0.7 and high.max() > 0.4, "a slab of one metre sinks until one can step on it"
    v, f = _blocks(*((k, 101, 0, (k + 1) / 2, 0, 6) for k in range(100)))
    high, _ = relief.walkable(v, f, np.array([-10.0, -10.0]), (60, 250), 0.5)
    assert abs(high[_at(99.7, 3)] - 50) < 0.2 and abs(high[_at(40.7, 3)] - 20.5) < 0.2


def test_a_bridge_keeps_its_number_when_a_small_one_before_it_goes_away():
    painted = SimpleNamespace(  # 40 x 40 m, seen from straight above
        size=(160, 160),
        zero=np.array([0.0, 0.0]),
        bridge_masks=[
            {"i": 4, "box": (0, 0, 2, 2), "m": np.ones((2, 2), bool)},
            {"i": 7, "box": (40, 60, 120, 76), "m": np.ones((16, 80), bool)},
        ],
        top=lambda picture, up: picture,
    )
    assert [b["i"] for b in land.bridges(painted, box(15, 0, 25, 40))] == [7]
