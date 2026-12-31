"""The worker that makes a film of a walk. The services are fakes: nothing leaves this computer."""

import base64
import io
import json
import threading
import time
from pathlib import Path

import httpx
import pytest
from PIL import Image

from providers import walk_film

ABOUT = {
    "place": "Harbor Town",
    "start": "Old Well",
    "goal": "Stone Tower",
    "hour": "eight o'clock in the evening, rain",
    "seen": [["Stone Tower", "Long Hall"], ["Stone Tower"], ["Stone Tower"]],
}
LOOKS = {
    "first": ["In front: wet grey cobblestones.", "Behind: one round tower of brown stone with a red cone."],
    "middle": ["On the left: one long hall of yellow stone."],
    "last": ["In the middle: the round tower, now close, with one door."],
}
BACK, ON = "The camera moves slowly backward, away from the hall, to the well.", "The camera moves on to the tower."
WORDS = {"light": "cold evening light with rain", **LOOKS, "back": BACK, "on": ON}
GOOD, BAD = {"same": True, "wrong": []}, {"same": False, "wrong": ["The tower is gone.", "The hall is blue."]}
PICTURE, FILM = "google/nano-banana-3/edit", "lightricks/ltx-2.5/layout-to-render"
ORDERS = [PICTURE] * 3 + [FILM] * 2


def picture(color, kind="JPEG", size=(1920, 1080)):
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, kind)
    return out.getvalue()


class Services:
    """The two paid services. checks: what the second look at each picture finds, good after these. down: how often the way to a film is broken while it is made. film: what happens to the orders of the film. late: the guide of a half that does not get ready."""

    def __init__(self, checks=(), film=200, down=0, late=""):
        self.checks, self.film, self.down, self.late = list(checks), film, down, late
        self.sent, self.asked, self.uploads = [], [], []
        self.one = threading.Lock()  # both halves of a film are ordered at the same time

    def upload(self, path):
        self.uploads.append(path.name)
        return f"https://store/{path.name}"

    def question(self, body):
        words = "on" in body["response_format"]["json_schema"]["schema"]["properties"]
        self.asked.append(body["messages"][0]["content"])
        got = WORDS if words else self.checks.pop(0) if self.checks else GOOD
        if got is None:
            raise httpx.ReadError("the line is dead")
        text = got if isinstance(got, str) else json.dumps(got)
        use = {"cost": 0.03, "prompt_tokens": 1, "completion_tokens": 1}
        return httpx.Response(200, json={"choices": [{"message": {"content": text}}], "usage": use})

    def order(self, model, body):
        with self.one:
            self.sent.append((model, body))
            n = len(self.sent)
        if model == FILM and self.film == "gone":
            raise httpx.ReadError("the line is dead")
        ticket = {"status_url": f"https://q/status/{n}", "response_url": f"https://q/answer/{n}"}
        return httpx.Response(self.film if model == FILM else 200, json=ticket)

    def answer(self, n):
        model, body = self.sent[n - 1]
        if model == FILM:
            return {"video": {"url": f"https://q/files/{Path(body['video_url']).name}", "file_name": "layout-to-render.mp4"}}
        return {"images": [{"url": f"https://q/files/{n}.png", "file_name": f"{n}.png"}]}

    def __call__(self, request):
        path = request.url.path
        if path.endswith("/chat/completions"):
            return self.question(json.loads(request.content))
        if path.endswith("/pricing"):
            model = request.url.params["endpoint_id"]
            if model == FILM and self.film == "no price":
                return httpx.Response(503)
            price = {"endpoint_id": model, "currency": "USD", "unit": "seconds", "unit_price": 0.15 if model == FILM else 1}
            return httpx.Response(200, json={"prices": [price]})
        if request.method == "POST":
            return self.order(path.removeprefix("/"), json.loads(request.content))
        what, name = path.rsplit("/", 2)[1:]
        if what == "status":
            model, body = self.sent[int(name) - 1]
            with self.one:
                broken = model == FILM and (self.down > 0 or (bool(self.late) and self.late in body["video_url"]))
                self.down -= broken
            if broken:
                raise httpx.ConnectError("no way there")
            return httpx.Response(200, json={"status": "COMPLETED"})
        if what == "answer":
            return httpx.Response(200, json=self.answer(int(name)))
        return httpx.Response(200, content=b"a film of " + name.encode() if name.endswith("mp4") else picture((int(name[0]), 90, 90), "PNG"))


@pytest.fixture
def film(tmp_path, monkeypatch):
    monkeypatch.setattr(time, "sleep", lambda _: None)
    for key in ("FAL_KEY", "OPENROUTER_API_KEY"):
        monkeypatch.setenv(key, "test")
    folder = tmp_path / "film-a"
    folder.mkdir()
    for n in (1, 2):
        (folder / f"guide-{n}.mp4").write_bytes(b"half %d of the walk" % n)
    for name, color in zip(("first", "middle", "last"), ("red", "green", "blue"), strict=True):
        (folder / f"{name}.jpg").write_bytes(picture(color))

    def go(services, limit="2.00"):
        (folder / "take.json").write_text(json.dumps({"about": ABOUT, "max_usd": limit}))
        http = httpx.Client(transport=httpx.MockTransport(services))
        walk_film.run(folder, http, services.upload)
        return json.loads((folder / "answer.json").read_text())

    go.folder = folder
    return go


def models(services):
    return [model for model, _ in services.sent]


def colors(body):
    """The first point of each picture that an order shows."""
    points = []
    for address in body["image_urls"]:
        with Image.open(io.BytesIO(base64.b64decode(address.split(",")[1]))) as image:
            assert image.size == (1920, 1080)
            points.append(image.convert("RGB").getpixel((9, 9)))
    return points


def near(points, *want):
    return len(points) == len(want) and all(abs(a - b) < 4 for p, q in zip(points, want, strict=True) for a, b in zip(p, q, strict=True))


RED, GREEN, BLUE = (255, 0, 0), (0, 128, 0), (0, 0, 255)  # the simple first, middle and last picture


def real(n):
    """The answer to the order number n."""
    return (n, 90, 90)


def test_a_walk_becomes_a_film(film):
    services = Services()
    got = film(services)
    assert (got["state"], got["message"], got["again"]) == ("filmed", "", False)
    assert models(services) == ORDERS
    # 4 questions, three pictures at their upper price, and two halves of 3.22 seconds with 1080 lines
    assert got["spent_usd"] == f"{0.03 * 4 + 0.12 * 3 + 2 * 3.22 * 4 / 3 * 0.15:.2f}" == "1.77"
    assert [(film.folder / f"film-{n}.mp4").read_bytes() for n in (1, 2)] == [b"a film of guide-1.mp4", b"a film of guide-2.mp4"]
    with Image.open(film.folder / "film.jpg") as still:
        assert still.format == "JPEG" and still.size == (1920, 1080) and near([still.getpixel((9, 9))], real(1))


def test_the_model_sees_the_walk_and_hears_what_the_walk_knows(film):
    services = Services()
    film(services)
    (text, *pictures), *checks = services.asked
    (check, *pair) = checks[0]
    assert len(pictures) == 3 and len(pair) == 2 and len(checks) == 3
    for word in ("Harbor Town", "Old Well", "Stone Tower", "Long Hall", "eight o'clock in the evening, rain"):
        assert word in text["text"]
    assert "gone" in check["text"]


def test_each_real_picture_is_ordered_with_its_own_things_in_one_light(film):
    services = Services()
    film(services)
    for name, (_, body) in zip(LOOKS, services.sent, strict=False):
        assert "cold evening light with rain" in body["prompt"] and "fantasy" not in body["prompt"]
        assert [line for look in LOOKS.values() for line in look if f"- {line}" in body["prompt"]] == LOOKS[name]
        assert "Keep every building" in body["prompt"] and "No text" in body["prompt"]
        assert body["image_size"] == {"width": 1920, "height": 1080} and body["output_format"] == "png"


def test_a_later_picture_sees_the_earlier_real_ones(film):
    services = Services()
    film(services)
    first, middle, last = (body for _, body in services.sent[:3])
    assert near(colors(first), RED)
    assert near(colors(middle), GREEN, real(1))
    assert near(colors(last), BLUE, real(1), real(2))
    assert "finished frames" not in first["prompt"]
    assert "finished frames" in middle["prompt"] and "finished frames" in last["prompt"]


def halves(services):
    """The orders of the film, by the number of their guide."""
    return {int(Path(body["video_url"]).stem[-1]): body for model, body in services.sent if model == FILM}


def test_both_halves_start_at_the_middle_picture_where_you_see_the_most(film):
    services = Services()
    film(services)
    got = halves(services)
    for n, end, words, others in ((1, 1, BACK, ON), (2, 3, ON, BACK)):
        body = got[n]
        assert body["video_url"] == f"https://store/guide-{n}.mp4" and body["reference_image_url"] == "https://store/2.png"
        assert body["keyframes"] == [{"image_url": "https://store/2.png", "time": 0.0}, {"image_url": f"https://store/{end}.png", "time": 3.2}]
        assert words in body["prompt"] and others not in body["prompt"] and "cold evening light with rain" in body["prompt"]
        assert body["prompt"].endswith("Steady camera, no cuts. No text.")


def test_a_half_that_is_there_waits_for_the_other_one(film):
    services = Services(late="guide-2")
    got = film(services)
    assert (got["state"], got["again"], got["spent_usd"]) == ("failed", True, "1.77")
    services.late = ""
    assert film(services)["state"] == "filmed"
    assert models(services) == ORDERS and len(services.uploads) == 6


@pytest.mark.parametrize(("second", "taken"), [(GOOD, 2), ({"same": False, "wrong": ["a", "b", "c"]}, 1)])
def test_a_wrong_picture_gets_one_more_try_and_the_better_one_counts(film, second, taken):
    services = Services(checks=(BAD, second))
    assert film(services)["state"] == "filmed"
    assert models(services) == [PICTURE] * 4 + [FILM] * 2
    again = services.sent[1][1]["prompt"]
    assert "- The tower is gone." in again and "- The hall is blue." in again
    assert "The tower is gone." not in services.sent[0][1]["prompt"]
    assert near(colors(services.sent[2][1]), GREEN, real(taken))
    assert [halves(services)[n]["keyframes"][1]["image_url"] for n in (1, 2)] == [f"https://store/{taken}.png", "https://store/4.png"]


@pytest.mark.parametrize("check", [None, "no JSON"])
def test_a_check_without_an_answer_does_not_stop_the_film(film, check):
    services = Services(checks=(check,))
    assert film(services)["state"] == "filmed" and models(services) == ORDERS


def test_a_lost_check_is_not_taken_for_a_lost_film(film):
    services = Services(checks=(None,), film="no price")
    got = film(services)
    assert (got["state"], got["again"]) == ("failed", True) and models(services) == [PICTURE] * 3
    services.film = 200
    assert film(services)["state"] == "filmed"


def test_the_same_film_is_never_ordered_twice(film):
    services = Services()
    first = film(services)
    assert film(services) == first
    assert models(services) == ORDERS and len(services.asked) == 4 and len(services.uploads) == 6


def test_a_lost_order_counts_as_paid_and_is_not_sent_again(film):
    services = Services(film="gone")
    for _ in range(2):
        got = film(services)
        assert (got["state"], got["again"], got["spent_usd"]) == ("failed", False, "1.77")
        assert "not sent again" in got["message"]
    assert models(services) == ORDERS


def test_a_short_loss_of_the_line_does_not_end_the_film(film):
    services = Services(down=3)
    assert film(services)["state"] == "filmed" and models(services) == ORDERS


def test_a_film_that_comes_late_is_fetched_and_not_ordered_again(film):
    services = Services(down=9)
    got = film(services)
    assert got["state"] == "failed" and got["again"] and got["spent_usd"] == "1.77"
    services.down = 0
    assert film(services)["state"] == "filmed"
    assert models(services) == ORDERS and len(services.uploads) == 6


def test_an_order_that_was_not_taken_costs_nothing_and_the_film_goes_on_there(film):
    services = Services(film=402)
    got = film(services)
    assert (got["state"], got["again"], got["spent_usd"]) == ("failed", True, "0.48")
    assert "money" in got["message"]
    services.film = 200
    assert film(services)["state"] == "filmed"
    assert models(services) == [PICTURE] * 3 + [FILM] * 4 and len(services.asked) == 4


def test_the_limit_holds(film):
    services = Services()
    got = film(services, limit="1.00")
    assert (got["state"], got["again"]) == ("failed", False) and "limit" in got["message"]
    assert models(services) == [PICTURE] * 3


def test_a_second_picture_never_takes_the_money_of_the_film(film):
    services = Services(checks=(BAD, BAD, BAD))
    assert film(services, limit="1.80")["state"] == "filmed"
    assert models(services) == ORDERS


def test_the_highest_price_is_enough_for_a_second_try(film):
    services = Services(checks=(BAD, GOOD, BAD, GOOD))
    assert film(services)["state"] == "filmed"
    assert models(services) == [PICTURE] * 4 + [FILM] * 2  # these fakes take the upper price for each picture. The real ones cost less, and leave room for more


def test_words_that_nobody_can_read_end_the_film_before_it_costs_much(film, monkeypatch):
    monkeypatch.setitem(globals(), "WORDS", "Here is your film:")
    services = Services()
    got = film(services)
    assert (got["state"], got["again"], got["spent_usd"]) == ("failed", False, "0.03") and got["message"]
    assert not services.sent


def test_the_free_way_asks_nobody(film):
    walk_film.main(["--free", str(film.folder)])
    got = json.loads((film.folder / "answer.json").read_text())
    assert (got["state"], got["spent_usd"]) == ("filmed", "0.00")
    assert [(film.folder / f"film-{n}.mp4").read_bytes() for n in (1, 2)] == [b"half 1 of the walk", b"half 2 of the walk"]
    assert (film.folder / "film.jpg").read_bytes() == (film.folder / "first.jpg").read_bytes()
    assert not (film.folder / "orders").exists()
