"""A view of the walk that somebody paints once: what the painter is asked, what is accepted, and what it costs. No network."""

import base64
import gzip
import io
import json
from types import SimpleNamespace

import httpx
import numpy as np
import pytest
from PIL import Image
from scipy import ndimage as nd
from shapely.geometry import Point

from city import keep, mock, plate
from city.materials import color_name

W, H = 640, 384
PLACE = {
    "title": "Small Harbor",
    "intro": "A quiet place at the River Leven.",
    "house_walls": "cream plaster",
    "house_roofs": "red clay tiles",
    "wall": "none",
    "water": "green river",
    "streets": "grey paving",
}
THINGS = [
    {"kind": "district", "name": "Reed Bank", "look": "small houses"},
    {"kind": "landmark", "name": "Castle Hill", "look": "round stone tower with a red cap"},
    {"kind": "landmark", "name": "Reed Hall", "look": "long hall with a blue roof"},
]
SHOWS = [
    {"model": 1, "share": 0.2, "box": [0.1, 0.0, 0.5, 0.6]},
    {"model": 0, "share": 0.05, "box": [0.8, 0.3, 0.9, 0.6]},
]


def street():
    """A wall of bricks with windows, a paved street before it, the sky, and a person: the pictures and numbers that the page sends."""
    y, x = np.mgrid[:H, :W]
    bare = np.zeros((H, W, 3))
    bare[:] = (150, 185, 225)
    bare[..., 0] += 12 * np.sin(x / 45) + y / 8
    wall, ground = (y >= 90) & (y < 250), y >= 250
    bare[wall] = (196, 172, 138)
    bare[wall & ((y % 16 < 2) | ((x + y // 16 * 16) % 32 < 2))] = (120, 98, 76)
    bare[wall & (y > 120) & (y < 190) & (x % 110 > 40) & (x % 110 < 86)] = (52, 58, 80)
    bare[ground] = (150, 146, 138)
    bare[ground & ((y % 22 < 3) | ((x + y) % 40 < 3))] = (96, 92, 84)
    full = bare.copy()
    person = (abs(x - 310) < 12) & (y > 190) & (y < 285)
    full[person] = (170, 40, 60)
    near = np.where(ground, 1 / 12 + (y - 250) / 330, np.where(wall, 1 / 12, 0))
    marks = np.where(person, 32, np.where(wall | ground, 255, 64))
    return full.astype(np.uint8), bare.astype(np.uint8), near, marks


def numbers(near, marks):
    bits = near.astype(np.float16).view(np.uint16)
    return np.stack([bits >> 8, bits & 255, marks], -1).astype(np.uint8)


@pytest.fixture
def place(tmp_path):
    folder = tmp_path / "place"
    (folder / "out").mkdir(parents=True)
    (folder / "cut").mkdir()
    (folder / "job.json").write_text(json.dumps({"id": "place", "name": "Small Harbor"}))
    (folder / "plan.json").write_text(json.dumps({"place": PLACE, "things": THINGS}))
    (folder / "marks.json").write_text(json.dumps([{"i": 1}, {"i": 2}]))
    far = {"wall": [[500, 500], [560, 500], [560, 560]], "open": []}
    (folder / "out" / "city.json").write_text(json.dumps(far))
    for i, color in ((1, (180, 60, 40, 255)), (2, (40, 60, 180, 255))):
        cut = np.zeros((120, 160, 4), np.uint8)
        cut[20:100, 20:140] = color
        Image.fromarray(cut).save(folder / "cut" / f"{i}.png")
    return folder


@pytest.fixture
def ask(place):
    """Puts a view into its folder, as the route does."""

    def put(name="view-a", limit="0.20"):
        folder = place / "views" / name
        folder.mkdir(parents=True)
        full, bare, near, marks = street()
        for file, data in (("full", full), ("bare", bare), ("depth", numbers(near, marks))):
            Image.fromarray(data).save(folder / f"{file}.png")
        camera = {"at": [1.0, 2.0, 3.0], "yaw": 0.5, "pitch": 0.0, "fov": 62.0, "w": W, "h": H}
        (folder / "take.json").write_text(json.dumps({**camera, "shows": SHOWS, "max_usd": limit}))
        return folder

    return put


def request(folder, wrong=None):
    return plate.request(folder, plate.load(folder), wrong)


def answer(folder):
    return json.loads((folder / "answer.json").read_text())


# --- What the painter is asked ------------------------------------------------


def test_the_painter_gets_the_view_and_examples_but_no_names(ask):
    folder = ask()
    got = request(folder)
    view, *examples = got["image_urls"]
    assert view.startswith("data:image/png;base64,") and len(examples) == 2
    first = np.asarray(Image.open(io.BytesIO(base64.b64decode(examples[0].split(",")[1]))))
    assert first.shape[1] == 1024 and abs(first[0, 0].astype(int) - 212).max() < 4, "alone on grey"
    middle = first[first.shape[0] // 2, first.shape[1] // 2]
    assert middle[2] > middle[0], "the largest landmark of the view comes first"
    text = got["prompt"]
    assert "At the left, cut off by the upper edge: long hall with a blue roof." in text
    assert "At the right: round stone tower with a red cap." in text
    assert "Houses: cream plaster, red clay tiles; The ground: grey paving." in text
    for name in ("Small Harbor", "River Leven", "Reed", "Castle Hill"):
        assert name not in text
    assert "keeps exactly its position, size, outline and colour" in text, (
        "else a red example makes red roofs"
    )
    assert got["image_size"] == {"width": W, "height": H}


def test_the_words_name_the_city_wall_and_water_only_where_the_view_shows_them(ask, place):
    """A painter paints what the words name, also when it is not there."""
    plan = json.loads((place / "plan.json").read_text())
    plan["place"]["wall"] = "cream stone with blue caps"
    (place / "plan.json").write_text(json.dumps(plan))
    folder = ask()
    text = request(folder)["prompt"]
    assert "city wall" not in text and "Water" not in text
    # Now the wall before the painter is a side of the city wall, and there is a pond in the street.
    near = {"wall": [[-10.8, -17.1], [24.3, 2.1], [500, 500]], "open": [1, 2]}
    (place / "out" / "city.json").write_text(json.dumps(near))
    depth = np.array(Image.open(folder / "depth.png"))
    depth[300:330, 100:300, 2] = 64
    Image.fromarray(depth).save(folder / "depth.png")
    text = request(folder)["prompt"]
    assert "The city wall: cream stone with blue caps; Water: green river;" in text
    (place / "out" / "city.json").write_text(json.dumps({**near, "open": [0, 1, 2]}))
    assert "city wall" not in request(folder)["prompt"], "an open side has no wall"


def test_the_words_leave_out_the_loose_things_of_a_part_of_town(ask, monkeypatch):
    colors = {"wall_color": "#ede6d6", "roof_color": "#4c6a85"}
    near = {"look": "white cottages, drying nets", "walls": "plaster", **colors}
    far = {"look": "stone huts", "walls": "stone", **colors}
    parts = [
        {"shape": Point(0, 0).buffer(50), **near},
        {"shape": Point(900, 0).buffer(50), **far},
    ]
    monkeypatch.setattr(plate.drafted, "planned", lambda _: True)
    monkeypatch.setattr(plate.drafted, "read", lambda _: SimpleNamespace(parts=parts))
    text = request(ask())["prompt"]
    assert "Houses: white walls (plaster), blue roofs;" in text and "nets" not in text


def test_a_color_has_the_name_that_a_painter_knows():
    names = {
        "#ede6d6": "white",
        "#f0d9a8": "cream",
        "#d9bd8f": "beige",
        "#e8c4b8": "pink",
        "#a89c8c": "grey",
        "#2c2f33": "black",
        "#b65338": "red",
        "#8f4a30": "red",
        "#c4577a": "pink",
        "#e08a2e": "orange",
        "#8b603f": "brown",
        "#e6c84a": "yellow",
        "#7f8c3f": "green",
        "#3f8c86": "teal",
        "#4c6a85": "blue",
        "#6d4c85": "purple",
    }
    assert {code: color_name(code) for code in names} == names


def test_a_planned_place_has_its_examples_in_the_painting(place):
    for file in (place / "cut").glob("*"):
        file.unlink()
    seen = np.zeros((90, 160), np.uint8)
    seen[20:60, 30:110] = 7
    seen[70:72, 5:9] = 8  # too small to show a material
    (place / "out" / "seen.bin").write_bytes(gzip.compress(seen.tobytes()))
    painting = np.full((270, 480, 3), (90, 140, 80), np.uint8)
    painting[60:180, 90:330] = (200, 190, 60)
    Image.fromarray(painting).save(place / "out" / "painting.jpg", quality=95)
    city = {"painting": {"width": 160, "height": 90}}
    (place / "out" / "city.json").write_text(json.dumps(city))
    assert plate.example(place, 1) is None
    got = np.asarray(plate.example(place, 0)).astype(int)
    assert abs(got[got.shape[0] // 2, got.shape[1] // 2] - (200, 190, 60)).max() < 6
    assert abs(got[0, 0] - 212).max() < 3 and got.shape[1] > 240


# --- What is accepted ----------------------------------------------------------


def test_a_picture_that_keeps_the_shape_becomes_paint(ask, place):
    folder = ask()
    assert mock.run(folder) == 0
    got = answer(folder)
    assert got["state"] == "painted" and got["spent_usd"] == "0.00", got
    assert got["numbers"]["still"] > 0.95 and got["numbers"]["well"] > 0.85
    full, _, near, marks = street()
    paint = np.asarray(Image.open(place / "out" / "view-a.png"))
    assert (paint[..., :2] == numbers(near, marks)[..., :2]).all(), "the distances stay exact"
    much = paint[..., 2]
    assert much[320, 100] == 255 and much[220, 30] == 255
    assert much[230, 310] == 0, "no paint where somebody stands"
    assert much[40, 100] == 0, "and none in the sky"
    picture = np.asarray(Image.open(place / "out" / "view-a.jpg")).astype(int)
    assert picture.shape == full.shape and abs(picture - full).mean() < 14


def test_a_moved_wall_is_refused_and_leaves_only_its_reason(ask, place):
    folder = ask("view-moved-wall")
    assert mock.run(folder) == 0
    got = answer(folder)
    assert got["state"] == "refused" and not got["again"]
    assert got["tries"] == 2 and "Nothing was saved" in got["message"]
    assert not list((place / "out").glob("view-*"))


def test_the_second_try_is_told_what_was_wrong_and_the_better_one_counts(ask, place):
    folder, asked = ask(), []
    full = Image.open(folder / "full.png")

    def painter(name, request):
        asked.append(request["prompt"])
        return mock.moved(full) if len(asked) == 1 else mock.brushed(full)

    assert plate.run(folder, painter) == 0
    assert len(asked) == 2 and answer(folder)["state"] == "painted"
    assert "An earlier picture was wrong" in asked[1] and "right" in asked[1]
    assert "long hall with a blue roof" in asked[1]


def test_a_new_thing_in_the_sky_goes_away_and_much_of_it_is_refused(ask):
    """The page shows the picture too, so the sky counts."""
    folder = ask()
    look = plate.load(folder)
    p = look.full.copy()
    p[20:60, 480:560] = (60, 40, 40)
    got = plate.check(look, p)
    assert got.good and got.mended > 0
    page = plate.picture(look, p, got)
    assert abs(page[40, 520].astype(int) - look.bare[40, 520]).max() < 20


def test_a_small_place_that_is_taken_back_leaves_no_mark_on_the_wall(ask):
    """The 3D view comes through in the light that the painter gave to this wall, and the paint has no hole."""
    look = plate.load(ask())
    y, x = np.mgrid[:H, :W]
    p = look.full.astype(float)
    p[90:250, :220] += 24  # a wall in the shade became lighter
    p += 34 * np.exp(-((x - 90) ** 2 + (y - 170) ** 2) / 1600)[..., None]  # one spot too much
    p = np.clip(p, 0, 255).astype(np.uint8)
    got = plate.check(look, p)
    assert got.good and not got.ok[170, 90] and got.ok[170, 200]
    light = plate.picture(look, p, got).astype(float) - look.bare
    light = nd.gaussian_filter(light.mean(-1), 12)
    assert abs(light[170, 90] - light[170, 200]) < 5, "both are plain wall beside a window"
    assert plate.paint(look, got)[170, 90, 2] == 255


def test_new_lines_on_a_wall_are_no_moved_wall():
    """The painter puts planks on a blurry wall. This piece looks like nothing in the view, so nobody knows its way. Its paint is taken back, and that is enough."""
    stands, moved, new = (0, 0, 1, 0, 0.9), (0, 0, 30, 0, 0.9), (0, 0, 30, 9, 0.2)
    assert keep.still(np.array([stands] * 9 + [new] * 3), W) == 1
    assert keep.still(np.array([stands] * 9 + [moved]), W) == 0.9
    assert keep.still(np.array([new] * 9), W) == 0


def hall(right=0, planks=False, roof=(70, 120, 120)):
    """A plain wall with small windows below two roofs, as the page draws it. planks: a painter gave the wall boards and an iron band."""
    y, x = np.mgrid[:H, :W]
    p = np.full((H, W, 3), (196, 150, 104), float)
    p[y < 90] = (70, 120, 120)
    p[(y < 90) & (x > 460)] = roof
    if planks:
        p[(y >= 90) & (x % 26 < 3)] = (96, 62, 40)
        p[(y >= 250) & (y < 266)] = (70, 68, 70)
    p[(y > 130) & (y < 190) & ((x - right) % 160 > 60) & ((x - right) % 160 < 100)] = (50, 56, 78)
    return nd.gaussian_filter(p, (1, 1, 0)).astype(np.uint8)


def kept(view, painted):
    return keep.good(view, painted, np.ones((H, W), bool), keep.steps(view, painted))


def test_new_boards_stay_on_a_wall_when_its_windows_stand_still():
    """A painter may add detail to a plain wall, also a thin dark band. What the view shows must stay where it is."""
    assert kept(hall(), hall(planks=True)).mean() > 0.99
    moved = kept(hall(), hall(right=40, planks=True))
    assert moved[130:190].mean() < 0.2


def test_a_roof_of_another_color_loses_its_paint():
    ok = kept(hall(), hall(planks=True, roof=(190, 96, 74)))
    assert not ok[20:70, 490:].any() and ok[110:].mean() > 0.95


def test_a_thing_loses_its_paint_when_more_than_half_of_it_is_wrong():
    thing = np.repeat([[0] * 10 + [1] * 10], 20, axis=0)
    bad = np.zeros((20, 20), bool)
    bad[:8, :10] = bad[:12, 10:] = True
    gone = keep.lost(bad, thing)
    assert gone[:, 10:].all() and not gone[:, :10].any()


def test_the_outline_of_a_thing_does_not_lie_on_the_wall_behind_it(ask):
    """A painter draws an outline over both sides of an edge. From another place it would be a line on the wall behind."""
    near = np.full((H, W), 1 / 20)
    near[100:200, 200:300] = 1 / 10
    behind = keep.behind(near)
    assert behind[150, 198] and behind[150, 301] and not behind[150, 201] and not behind[150, 100]
    street = np.linspace(1 / 40, 1 / 4, H)[:, None] * np.ones(W)
    assert not keep.behind(street)[4:-4].any(), "the ground comes nearer evenly"
    look = plate.load(ask())._replace(near=near)
    got = plate.Checked(1, 1, 0, look.fixed, np.zeros((H, W), bool))
    much = plate.paint(look, got)[150, :, 2]
    assert much[198] == 0 and much[201] == much[100] == 255


def test_the_paint_ends_softly_beside_a_bare_wall_and_not_below_the_sky(ask):
    """A wall with paint beside a wall without it showed a hard line."""
    look = plate.load(ask())
    lost = np.zeros((H, W), bool)
    lost[:250, 500:] = True
    much = plate.paint(look, plate.Checked(1, 1, 0, look.fixed, lost))[..., 2].astype(int)
    row = much[170]
    assert row[505] == 0 and row[470] == 255 and 0 < row[492] < 255
    assert (np.diff(row[470:505]) <= 0).all() and np.abs(np.diff(row[470:505])).max() < 50
    assert much[96, 100] == 255, "the sky is no wall"


def test_the_paint_gets_the_light_of_the_city():
    rng = np.random.default_rng(2)
    a = np.kron(rng.uniform(60, 180, (8, 8, 3)), np.ones((32, 32, 1)))
    got = keep.level(a, a * [0.9, 1.0, 1.1] + [20, -5, 3], np.ones(a.shape[:2], bool))
    assert abs(got.astype(float) - a).max() < 3


# --- Money -----------------------------------------------------------------------


class Fal:
    """A fake queue. post: what happens to an order. fetch: how the picture arrives."""

    def __init__(self, post=200, fetch=(200,)):
        self.post, self.fetch, self.sent = post, list(fetch), 0

    def __call__(self, request):
        path = request.url.path
        if path.endswith("/pricing"):
            model = request.url.params["endpoint_id"]
            price = {"endpoint_id": model, "currency": "USD", "unit": "units", "unit_price": 1}
            return httpx.Response(200, json={"prices": [price]})
        if request.method == "POST":
            self.sent += 1
            if self.post == "gone":
                raise httpx.ReadError("the line is dead")
            ticket = {"status_url": "https://q/status", "response_url": "https://q/answer"}
            return httpx.Response(self.post, json=ticket)
        if path == "/status":
            return httpx.Response(200, json={"status": "COMPLETED"})
        if path == "/answer":
            status = self.fetch.pop(0) if len(self.fetch) > 1 else self.fetch[0]
            files = {"images": [{"url": "https://q/a.png", "file_name": "a.png"}]}
            return httpx.Response(status, json=files, headers={"x-fal-billable-units": "0.07"})
        return httpx.Response(200, content=self.picture)


@pytest.fixture
def pay(monkeypatch):
    monkeypatch.setenv("FAL_KEY", "test")

    def go(folder, service):
        out = io.BytesIO()
        mock.brushed(Image.open(folder / "full.png")).save(out, "PNG")
        service.picture = out.getvalue()
        plate.run(folder, http=httpx.Client(transport=httpx.MockTransport(service)))
        return answer(folder)

    return go


def test_a_painted_view_costs_what_the_service_says(ask, pay):
    service = Fal()
    got = pay(ask(), service)
    assert got["state"] == "painted" and got["spent_usd"] == "0.07" and service.sent == 1


def test_a_lost_order_counts_as_paid_and_is_not_sent_again(ask, pay):
    folder, service = ask(), Fal(post="gone")
    got = pay(folder, service)
    assert got["state"] == "failed" and got["spent_usd"] == "0.10" and not got["again"]
    assert pay(folder, service)["state"] == "failed" and service.sent == 1


def test_a_picture_that_comes_late_is_fetched_and_not_ordered_again(ask, pay):
    folder, service = ask(), Fal(fetch=(504, 200))
    assert pay(folder, service)["again"]
    got = pay(folder, service)
    assert got["state"] == "painted" and service.sent == 1 and got["spent_usd"] == "0.07"


def test_an_order_that_was_not_taken_costs_nothing(ask, pay):
    folder, service = ask(), Fal(post=402)
    got = pay(folder, service)
    assert got["state"] == "failed" and got["spent_usd"] == "0.00" and got["again"]
    assert "money" in got["message"]


def test_the_limit_of_a_view_holds(ask, pay):
    folder, service = ask(limit="0.05"), Fal()
    got = pay(folder, service)
    assert got["state"] == "failed" and service.sent == 0 and "limit" in got["message"]


def test_a_view_without_walls_is_not_ordered(ask, pay):
    folder, service = ask(), Fal()
    depth = np.array(Image.open(folder / "depth.png"))
    depth[..., 2] = 64
    Image.fromarray(depth).save(folder / "depth.png")
    got = pay(folder, service)
    assert got["state"] == "failed" and not got["again"] and service.sent == 0
    assert "building" in got["message"]


def test_when_the_second_order_is_not_taken_the_first_one_was_still_refused(ask, monkeypatch):
    monkeypatch.setenv("FAL_KEY", "test")
    for limit, again in (("0.20", True), ("0.15", False)):
        folder, service, out = ask(f"view-{limit[2:]}", limit), Fal(), io.BytesIO()
        mock.moved(Image.open(folder / "full.png")).save(out, "PNG")
        service.picture = out.getvalue()

        def once(request, service=service):
            if request.method == "POST" and service.sent:
                service.post = 402  # the balance is empty now
            return service(request)

        plate.run(folder, http=httpx.Client(transport=httpx.MockTransport(once)))
        got = answer(folder)
        assert (got["state"], got["tries"], got["spent_usd"]) == ("refused", 1, "0.07"), got
        assert got["again"] is again, "with money for it the same view can still get its second try"


def test_a_good_second_picture_counts_even_if_the_first_one_kept_more(ask, monkeypatch):
    folder = ask()
    look = plate.load(folder)
    ok = np.ones(look.fixed.shape, bool)
    numbers = (0.90, 0.97, 0.0), (0.99, 0.90, 0.0)
    answers = iter([plate.Checked(*n, ok, ~ok) for n in numbers])
    monkeypatch.setattr(plate, "check", lambda *_: next(answers))
    plate.run(folder, lambda *_: Image.open(folder / "full.png"))
    assert answer(folder)["state"] == "painted"
