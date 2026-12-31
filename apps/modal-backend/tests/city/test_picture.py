"""The rules of the steps that read the painting: masks, outlines, pieces, camera, the choice of models."""

import math
import tracemalloc
from types import SimpleNamespace

import numpy as np
import pytest
from PIL import Image, ImageDraw

from city.areas import AREAS, classes
from city.body import move, plate
from city.clean import pointers
from city.climb import lift, rise
from city.cutter import by_color, carried, matched, one, same, trusted, without
from city.export import Export
from city.eye import rounds, tilt
from city.finder import pieces
from city.fit import Camera
from city.masks import K, common, merge
from city.painted import blind
from city.shaper import choose
from city.stand import lowest
from city.wanted import BRIGHT, DARK, SHADED, SUNNY, before_ink, slopes, wanted


def test_masks_that_overlap_become_one():
    def mask(x, size, score, cut=False):
        return {
            "box": (6 * x, 0, 6 * (x + size), 6 * size),
            "m": np.ones((6 * size, 6 * size), bool),
            "score": score,
            "cut": cut,
        }

    a, b, c = mask(0, 4, 0.9), mask(2, 4, 0.8, True), mask(0, 8, 0.99)
    assert common(a, b) == 8 * 36
    assert common(a, {"box": (90, 90, 91, 91), "m": np.ones((1, 1), bool)}) == 0
    assert len(merge([a, b])) == 2 and len(merge([c, a])) == 1


def test_boxes_and_what_stands_on_a_rock():
    assert same((0, 0, 2, 2), (1, 0, 3, 2)) == 1 / 3 and same((0, 0, 1, 1), (2, 2, 3, 3)) == 0
    kinds = (
        ("landmark", (40, 10, 60, 50)),
        ("landmark", (200, 10, 220, 50)),
        ("hill", (20, 30, 90, 90)),
        ("small building", (62, 30, 66, 40)),
    )
    rock = [{"kind": k, "box": b} for k, b in kinds]
    assert carried(rock, range(4)) == {0: [3, 2]}, "a castle on a rock, and not the house beside it"


def test_pieces_cover_the_picture():
    assert pieces(100, 100, 1) == [(0, 0, 100, 100)]
    p = pieces(1344, 768, 3)
    assert (
        min(b[0] for b in p) == 0
        and max(b[2] for b in p) == 1344
        and max(b[3] for b in p) == 768
        and p[0][2] > p[1][0]
    )


def test_one_model_for_things_that_look_the_same():
    def thing(kind, look):
        return {"kind": kind, "look": look}

    plan = [
        thing("landmark", "a"),
        thing("small building", "statue"),
        thing("small building", "statue"),
        thing("gate", "b"),
    ]
    plan += [thing("hill", str(n)) for n in range(6)]
    assert choose(plan, {i: (0, 0, 10, 10 + i) for i in range(10)}, {1}) == [0, 1, 6, 7, 8, 9]


def test_the_angle_of_each_building_gives_the_tilt():
    h, f = 768, 1800
    looks = [
        (v, 33 + math.degrees(math.atan((v - h / 2) / f)), 1) for v in np.linspace(100, 700, 9)
    ]
    looks.append((400, 70, 1))  # one body that was turned wrongly
    assert abs(tilt((1344, h), looks, math.degrees(2 * math.atan(h / 2 / f))) - 33) < 1.5


def test_round_things_tell_the_angle_when_there_is_no_large_building():
    circles = [{"what": "pond", "box": [100, 200, 200, 300]}, {"what": "line", "box": [0, 0, 9, 9]}]
    ((row, tilt, _),) = rounds(circles, (1000, 500))
    assert row == 125 and abs(tilt - 30) < 0.1, "100 pixels wide and 50 high"
    assert rounds([], (1000, 500)) == [(250, 42.0, 0.3)], "the usual angle of such pictures"


def test_a_few_changed_pixels_do_not_move_the_lens():
    """Next to the best field of view the values are almost equal, and their order changes with each processor."""
    views = np.geomspace(18, 34, 9)
    misfit, noise = 4 + 3 * np.log(views / 25) ** 2, 0.02 * (-1.0) ** np.arange(9)
    one, two = (lowest(views, misfit + d) for d in (noise, -noise))
    assert abs(one - 25) < 0.5 and abs(two - 25) < 0.5, (one, two)
    # A curve that only falls has its bottom at the end of the range and not outside of it.
    assert lowest(views, 5 - np.log(views)) == pytest.approx(34)


def test_the_map_of_areas_corrects_an_outline_that_shows_only_the_quay():
    colors = np.zeros((40, 60), int)
    colors[5:20, 10:40] = AREAS["large"][0]
    colors[20:35, 5:55] = AREAS["boats"][0]
    quay = {"box": (5, 20, 55, 35), "m": np.ones((15, 50), bool)}
    house = {"box": (10, 5, 40, 20), "m": np.ones((15, 30), bool)}
    assert trusted(quay, house, colors) is house
    assert trusted(house, house, colors) is house
    # A map without this building, or with only a corner of it, says nothing.
    assert trusted(quay, None, colors) is quay
    assert trusted(quay, {"box": (10, 5, 14, 9), "m": np.ones((4, 4), bool)}, colors) is quay


def test_a_hill_without_an_outline_comes_from_the_map_of_areas():
    a = np.full((100, 200), AREAS["water"][0], np.uint8)
    a[40:80, 50:150] = AREAS["outside"][0]  # rocks
    a[30:45, 70:130] = AREAS["green"][0]
    a[15:32, 90:100] = AREAS["large"][0]  # a tower on top
    a[85:95, 60:70] = AREAS["outside"][0]  # a small rock in the sea
    hill = {"kind": "hill", "box": [200, 100, 800, 990]}
    g = by_color(a, {"things": [hill]}, 0)
    assert g["box"] == (50, 15, 150, 80) and g["m"].sum() > 4500


def test_what_has_an_outline_belongs_to_no_other_thing():
    a = np.full((40, 60), AREAS["outside"][0], np.uint8)
    rock = {"box": (10, 5, 20, 30), "m": np.ones((25, 10), bool)}
    left = without(a, [rock])
    assert not (left[5:30, 10:20] == AREAS["outside"][0]).any()
    assert (left[:, 30:] == AREAS["outside"][0]).all() and (a == AREAS["outside"][0]).all()


def test_the_glass_of_a_tower_on_a_hill_is_no_water():
    a = np.full((120, 200), AREAS["water"][0], np.uint8)
    a[70:110, 20:180] = AREAS["green"][0]
    tower = {"box": (90, 10, 110, 80), "m": np.ones((70, 20), bool), "score": 0.9}
    hill = {"box": (20, 60, 180, 118), "m": np.ones((58, 160), bool), "score": 0.9}
    g = one([tower, hill], a)
    whole = np.zeros(a.shape, bool)
    x0, y0, x1, y1 = g["box"]
    whole[y0:y1, x0:x1] = g["m"]
    assert whole[10:80, 90:110].all()  # the sea shines through the lamp room: it stays
    assert not whole[113:, 20:180].any() and not whole[60:66, 30:80].any()  # the sea goes


def test_no_outline_at_all():
    box = {"x_min": 0, "y_min": 0, "x_max": 9, "y_max": 9}
    assert matched([3], [box], []) == {}
    twin = {
        "x_min": 2,
        "y_min": 0,
        "x_max": 12,
        "y_max": 10,
    }  # two boats side by side, and the service saw one
    assert list(matched([3, 4], [box, twin], [{"box": [0, 0, 10, 10]}])) == [3]


def test_a_model_takes_the_colors_of_the_painting():
    rng = np.random.default_rng(0)
    a = rng.normal(size=(5000, 3)) @ np.array([[20, 5, 0], [0, 12, 3], [0, 0, 6]]) + [90, 70, 30]
    want = rng.normal(size=(5000, 3)) @ np.array([[25, 0, 0], [8, 14, 0], [2, 1, 9]]) + [
        170,
        160,
        140,
    ]
    got = move(a, want)(a)
    assert np.allclose(got.mean(0), want.mean(0), atol=1), "one step of color"
    assert np.allclose(np.cov(got.T), np.cov(want.T), rtol=0.12, atol=16)


def test_the_plate_of_ground_under_a_house_is_found():
    n = 24
    v, f = [], []

    def tile(p, u, w):
        i = len(v)
        v.extend([p, p + u, p + u + w, p + w])
        f.extend([[i, i + 1, i + 2], [i, i + 2, i + 3]])

    e = np.eye(3)
    for s, t in [
        (x / n, y / n) for x in range(n) for y in range(n)
    ]:  # a house of 1 x 1 on a plate of 2 x 2
        tile(np.array([s * 2, 0.02, t * 2]), e[0] * 2 / n, e[2] * 2 / n)
        tile(np.array([0.5 + s, 1, 0.5 + t]), e[0] / n, e[2] / n)
        for side in (0.5, 1.5):
            tile(np.array([side, s, 0.5 + t]), e[1] / n, e[2] / n)
            tile(np.array([0.5 + t, s, side]), e[1] / n, e[0] / n)
    v, f = np.array(v), np.array(f)
    off = plate(v, f)
    mid = v[f].mean(1)
    inside = (np.abs(mid[:, 0] - 1) < 0.5) & (np.abs(mid[:, 2] - 1) < 0.5)
    assert (
        off.sum() > 0.6 * 2 * n * n and not off[mid[:, 1] > 0.12].any() and not (off & inside).any()
    )
    assert not plate(v[f[~off]].reshape(-1, 3), np.arange(3 * (~off).sum()).reshape(-1, 3)).any()


def test_a_way_up_has_the_same_slope_everywhere():
    cam = Camera(45, 5, 1000, 1000, 2000)
    line = np.column_stack([np.linspace(1200, 800, 90), np.linspace(700, 1200, 90)])
    h, long = rise(cam, line, 0, 20)
    p = cam.ground(line[:, 1] / K, line[:, 0] / K, h)
    slope = np.diff(h) / np.hypot(*np.diff(p[:, [0, 2]], axis=0).T)
    assert np.allclose(slope, 20 / long, rtol=0.02)


def test_the_surface_follows_the_way_softly():
    gx, gz = np.meshgrid(np.arange(-20, 21.0), np.arange(-20, 21.0))
    v = np.column_stack([gx.ravel(), 0 * gx.ravel(), gz.ravel()])
    f = np.array(
        [
            t
            for i in range(40)
            for j in range(40)
            for t in (
                (i * 41 + j, i * 41 + 41 + j, i * 41 + j + 1),
                (i * 41 + j + 1, i * 41 + 41 + j, i * 41 + 42 + j),
            )
        ]
    )
    on = np.flatnonzero((np.abs(v[:, 0]) < 1.5) & (np.abs(v[:, 2]) < 1.5))
    up = lift(v, f, on, np.full(len(on), 5.0), np.abs(v[:, 0]) > 19, fade=6)
    assert np.allclose(up[on], 5) and np.allclose(up[np.abs(v[:, 0]) > 19], 0)
    assert (
        0.4 < up[(v[:, 0] == 5) & (v[:, 2] == 0)][0] < 3
        and up[(v[:, 0] == 0) & (v[:, 2] == 18)][0] < 0.6
    )


def test_the_painted_colors_of_the_materials():
    from PIL import Image, ImageDraw

    cam, k = Camera(30.0, 26.0, 400, 240, 150.0), 2
    rows = [
        [x, z, a, 9, 7, 5, 1.0]
        for a, x0 in ((0.7, -30), (-0.7, 6))
        for x in range(x0, x0 + 30, 12)
        for z in range(-30, 31, 12)
    ]
    pic, lab = np.full((480, 800, 3), 120.0), np.full((480, 800), 5, np.uint8)
    for turn, q in slopes(cam, rows, k):
        im = Image.new("1", (800, 480))
        ImageDraw.Draw(im).polygon(q, fill=1)
        pic[np.asarray(im)], lab[np.asarray(im)] = (
            ((90, 40, 30) if turn == 1 else (200, 110, 80)),
            2,
        )
    want, seen = wanted(cam, pic, lab, lab, rows, k)
    assert (
        want["sand"] == [120] * 3
        and want["dark"] == [90, 40, 30]
        and want["bright"] == [200, 110, 80]
    )
    assert seen.shape == (240, 400) and {0, 5, DARK, BRIGHT} <= set(np.unique(seen).tolist())
    ink = {"paper": "#ebd7b2", "wash": 0.72, "lift": 0.65}
    assert (
        np.allclose(before_ink([235, 215, 178], ink), [225.4, 206.2, 170.7], atol=0.5)
        and before_ink([60, 55, 50], ink).max() < 12
    )


def test_the_light_of_the_shade_comes_from_roofs_of_one_color():
    """Red roofs with a side in the sun and one in the shade. More roofs are white or blue, and all of these lie in the sun."""
    cam, k = Camera(30.0, 26.0, 400, 240, 150.0), 2
    red, white, blue = 1, 2, 3
    streets = {  # x: district, turn of its houses, their length
        -54: (red, -0.7, 7),
        -42: (red, 0.7, 7),
        -30: (white, 0.7, 8),
        -18: (white, 0.7, 8),
        -6: (white, 0.7, 8),
        7: (blue, 0.7, 9),
        20: (blue, 0.7, 9),
        33: (blue, -0.7, 9),
        46: (blue, -0.7, 9),
    }
    paint = {
        red: [(200, 110, 80), (90, 40, 30)],
        white: [(250, 250, 250)] * 2,
        blue: [(84, 115, 156), (80, 110, 150)],
    }
    rows, parts = [], []
    pic, lab = np.full((480, 800, 3), 120.0), np.full((480, 800), 5, np.uint8)
    for x, (part, a, long) in streets.items():
        street = [[x, z, a, long, 6, 5, 1.0] for z in range(-52, 36, 7)]
        rows, parts = rows + street, parts + [part] * len(street)
        for turn, q in slopes(cam, street, k):
            im = Image.new("1", (800, 480))
            ImageDraw.Draw(im).polygon(q, fill=1)
            pic[np.asarray(im)], lab[np.asarray(im)] = paint[part][turn == 1], 2
    want, seen = wanted(cam, pic, lab, lab, rows, k, parts=parts)
    assert want["dark"] == [90, 40, 30] and want["bright"] == [200, 110, 80]
    assert (pic[::k, ::k][seen == BRIGHT] == (200, 110, 80)).all()


def test_the_light_of_the_shade_comes_from_the_shadows_on_the_ground():
    """A roof that looks away from the sun still gets a little of it, a shadow on the ground gets none. Only a drawing tells where they are."""
    cam, k = Camera(30.0, 26.0, 400, 240, 150.0), 2
    rows = [
        [x, z, a, 7, 6, 5, 1.0] for x, a in ((-50, -0.7), (-38, 0.7)) for z in range(-52, 36, 7)
    ]
    pic, lab = np.full((480, 800, 3), (120.0, 150.0, 60.0)), np.full((480, 800), 4, np.uint8)
    for turn, q in slopes(cam, rows, k):
        im = Image.new("1", (800, 480))
        ImageDraw.Draw(im).polygon(q, fill=1)
        pic[np.asarray(im)], lab[np.asarray(im)] = ((200, 110, 80), (90, 40, 30))[turn == 1], 2
    light = np.where(lab == 4, 0.66, np.nan)
    lab[:, 500:], pic[:, 500:] = 3, (190, 180, 140)  # a street, with the shadow of a wall
    light[100:400, 600:650], pic[100:400, 600:650] = 0.0, (115, 115, 85)
    light[20:40, 420:440], pic[20:40, 420:440] = 0.0, (60, 75, 30)  # a small one on the grass
    want, seen = wanted(cam, pic, lab, lab, rows, k, light=light)
    assert want["dark"] == [115, 115, 85] and want["bright"] == [190, 180, 140]
    assert (pic[::k, ::k][seen == SHADED] == (115, 115, 85)).all()
    assert (pic[::k, ::k][seen == SUNNY] == (190, 180, 140)).all()
    assert min((seen == n).sum() for n in (SHADED, SUNNY, 3)) > 1000
    assert not np.isin(seen, (DARK, BRIGHT)).any()


def test_a_flat_roof_has_no_side_in_the_shade():
    cam = Camera(30.0, 26.0, 400, 240, 150.0)
    rows = [
        [x, z, a, 9, 7, 5, 0.0]
        for a, x0 in ((0.7, -30), (-0.7, 6))
        for x in range(x0, x0 + 30, 12)
        for z in range(-30, 31, 12)
    ]
    assert slopes(cam, rows, 2) == []


def test_the_pointer_line_of_a_label_goes_with_its_label():
    from PIL import ImageDraw

    town = Image.new("RGB", (1000, 600), (90, 110, 120))
    pen = ImageDraw.Draw(town)
    for x in range(40, 960, 60):  # houses with white edges and dark roofs
        pen.rectangle((x, 380, x + 40, 440), (200, 190, 180), (250, 250, 250))
        pen.line((x, 380, x + 40, 380), (30, 30, 30), 2)
    before, after = town.copy(), Image.new("RGB", town.size, (90, 110, 120))
    after.paste(town, (1, 1))  # a painter never keeps each line at its pixel
    pen = ImageDraw.Draw(before)
    pen.line((300, 90, 320, 230), (245, 245, 245), 2)
    pen.line((323, 250, 330, 300), (245, 245, 245), 2)
    pen.ellipse((326, 300, 336, 310), (245, 245, 245))
    m = pointers(before, after)
    assert m[150, 309] and m[275, 326] and m[305, 331], "both pieces and the dot at the end"
    assert m[240, 321:324].any(), "also between the pieces, where the line is hard to see"
    assert m.sum() < 7000 and not m[360:].any(), "nothing else changes"


def test_the_sky_and_the_haze_are_not_the_color_of_the_sea():
    art = np.full((200, 200, 3), (40, 70, 90), np.uint8)
    art[:, :110] = (60, 90, 105)
    art[:80] = (190, 200, 205)  # above the place, and the sea far away
    sea, none = np.ones((400, 400), bool), np.zeros((400, 400), bool)
    blind = none.copy()
    blind[:80] = True
    w = SimpleNamespace(art=art, area=lambda *n: sea, mask=lambda *n: none, blind=blind)
    w.cam = Camera(30.0, 26.0, 200, 200, 150.0)
    colors = Export.two(SimpleNamespace(w=w), ("water",))
    assert np.max(colors) < 115, colors


def test_a_rare_color_of_a_body_stays_the_same_color():
    """The painting shows a door with a few points only. What it says about the walls must not turn a blue door violet."""
    rng = np.random.default_rng(1)
    model = np.repeat(
        np.array([[237, 226, 198], [215, 176, 109], [91, 150, 120]], np.float32), 800, 0
    )
    painted = model * (0.9 + 0.12 * rng.normal(size=(len(model), 1))) + rng.normal(
        0, 4, model.shape
    )
    change = move(model + rng.normal(0, 2, model.shape), painted)
    walls = change(model).reshape(3, 800, 3).mean(1)
    assert np.abs(walls - painted.reshape(3, 800, 3).mean(1)).max() < 12
    door = np.array([[44, 62, 120], [75, 58, 48]], np.float32)
    got = change(door)
    assert np.abs(got / got.sum(1)[:, None] - door / door.sum(1)[:, None]).max() < 0.03, got


def test_the_edge_between_a_lawn_and_wild_land_is_no_forest(tmp_path):
    """A soft edge between pure green and black has the color of the forest."""
    a = np.zeros((60, 200, 3), np.uint8)
    a[:, 100:] = (0, 255, 0)
    a[:, 98:102] = (0, 100, 0)
    a[:, :40] = (0, 100, 0)
    Image.fromarray(a).save(tmp_path / "areas.png")
    got = classes(tmp_path / "areas.png", (200, 60))
    forest, green = AREAS["woods"][0], AREAS["green"][0]
    assert (got[:, :38] == forest).all() and not (got[:, 45:] == forest).any()
    assert (got[:, 103:] == green).all() and (got[:, 45:97] == 0).all()


def test_the_map_of_areas_needs_little_memory(tmp_path):
    """The map of a large painting has 17 million pixels. Each byte for one pixel counts."""
    rng, size = np.random.default_rng(3), (800, 600)
    Image.fromarray(rng.integers(0, 256, (300, 400, 3), np.uint8)).save(tmp_path / "areas.png")
    tracemalloc.start()
    classes(tmp_path / "areas.png", size)
    most = tracemalloc.get_traced_memory()[1]
    tracemalloc.stop()
    assert most < 40 * size[0] * size[1], f"{most / size[0] / size[1]:.0f} bytes for each pixel"


def test_what_is_printed_on_a_map_shows_no_place():
    label = np.zeros((100, 200), np.uint8)
    label[:, 100:] = 2  # the sea
    label[40:60, 140:160] = 0  # a legend on the sea
    label[45:50, 145:155] = 2
    inner, legend, all_ = (10, 5, 190, 95), (138, 38, 162, 62), (0, 0, 200, 100)
    m = blind(label, inner, [legend, all_])
    assert m[:5].all() and m[:, :10].all() and m[95:].all() and m[:, 190:].all(), "the frame"
    assert m[41, 141] and not m[47, 150], "the legend, but not the sea in its box"
    assert not m[10:90, 14:90].any(), "a frame that is listed as lettering does not hide the land"
    assert m[6, 50] and m[39, 150], "its edge has the color of the paper and of the land"
