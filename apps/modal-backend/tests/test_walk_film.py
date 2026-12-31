"""The worker that makes a film of a walk. The services are fakes: nothing leaves this computer."""

import base64
import io
import json
import time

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
LOOK = ["In front: wet grey cobblestones.", "Behind: one round tower of brown stone with a red cone."]
WORDS = {"light": "cold evening light with rain", "look": LOOK, "film": "The camera leaves the well and glides toward the tower."}
GOOD, BAD = {"same": True, "wrong": []}, {"same": False, "wrong": ["The tower is gone.", "The hall is blue."]}
PICTURE, FILM = "google/nano-banana-3/edit", "lightricks/ltx-2.5/layout-to-render"


def picture(color, kind="JPEG", size=(1920, 1080)):
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, kind)
    return out.getvalue()


class Services:
    """The two paid services. checks: what the second look at each picture finds. down: how often the way to a film is broken while it is made. film: what happens to the order of the film."""

    def __init__(self, checks=(GOOD,), film=200, down=0):
        self.checks, self.film, self.down = list(checks), film, down
        self.sent, self.asked, self.uploads = [], [], []

    def upload(self, path):
        self.uploads.append(path.name)
        return f"https://store/{path.name}"

    def question(self, body):
        words = "look" in body["response_format"]["json_schema"]["schema"]["properties"]
        self.asked.append(body["messages"][0]["content"])
        got = WORDS if words else self.checks.pop(0)
        if got is None:
            raise httpx.ReadError("the line is dead")
        text = got if isinstance(got, str) else json.dumps(got)
        use = {"cost": 0.03, "prompt_tokens": 1, "completion_tokens": 1}
        return httpx.Response(200, json={"choices": [{"message": {"content": text}}], "usage": use})

    def order(self, model, body):
        self.sent.append((model, body))
        if model == FILM and self.film == "gone":
            raise httpx.ReadError("the line is dead")
        n = len(self.sent)
        ticket = {"status_url": f"https://q/status/{n}", "response_url": f"https://q/answer/{n}"}
        return httpx.Response(self.film if model == FILM else 200, json=ticket)

    def answer(self, n):
        if self.sent[n - 1][0] == FILM:
            return {"video": {"url": "https://q/files/film.mp4", "file_name": "layout-to-render.mp4"}}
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
            if self.sent[int(name) - 1][0] == FILM and self.down:
                self.down -= 1
                raise httpx.ConnectError("no way there")
            return httpx.Response(200, json={"status": "COMPLETED"})
        if what == "answer":
            return httpx.Response(200, json=self.answer(int(name)))
        return httpx.Response(200, content=b"a film" if name == "film.mp4" else picture((int(name[0]), 90, 90), "PNG"))


@pytest.fixture
def film(tmp_path, monkeypatch):
    monkeypatch.setattr(time, "sleep", lambda _: None)
    for key in ("FAL_KEY", "OPENROUTER_API_KEY"):
        monkeypatch.setenv(key, "test")
    folder = tmp_path / "film-a"
    folder.mkdir()
    (folder / "guide.mp4").write_bytes(b"the walk")
    for name, color in zip(("first", "middle", "last"), ("red", "green", "blue"), strict=True):
        (folder / f"{name}.jpg").write_bytes(picture(color))

    def go(services, limit="1.70"):
        (folder / "take.json").write_text(json.dumps({"about": ABOUT, "max_usd": limit}))
        http = httpx.Client(transport=httpx.MockTransport(services))
        walk_film.run(folder, http, services.upload)
        return json.loads((folder / "answer.json").read_text())

    go.folder = folder
    return go


def models(services):
    return [model for model, _ in services.sent]


def test_a_walk_becomes_a_film(film):
    services = Services()
    got = film(services)
    assert (got["state"], got["message"], got["again"]) == ("filmed", "", False)
    assert models(services) == [PICTURE, FILM]
    # 2 questions, one picture at its upper price, and 6.42 seconds with 1080 lines
    assert got["spent_usd"] == f"{0.03 * 2 + 0.12 + 6.42 * 4 / 3 * 0.15:.2f}" == "1.46"
    assert (film.folder / "film.mp4").read_bytes() == b"a film"
    with Image.open(film.folder / "film.jpg") as still:
        assert still.format == "JPEG" and still.size == (1920, 1080) and abs(still.getpixel((9, 9))[1] - 90) < 4


def test_the_model_sees_the_walk_and_hears_what_the_walk_knows(film):
    services = Services()
    film(services)
    (text, *pictures), (check, *pair) = services.asked
    assert len(pictures) == 3 and len(pair) == 2
    for word in ("Harbor Town", "Old Well", "Stone Tower", "Long Hall", "eight o'clock in the evening, rain"):
        assert word in text["text"]
    assert "gone" in check["text"]


def test_the_first_picture_is_ordered_with_its_own_light_and_things(film):
    services = Services()
    film(services)
    body = services.sent[0][1]
    assert "cold evening light with rain" in body["prompt"] and "fantasy" not in body["prompt"]
    assert all(f"- {line}" in body["prompt"] for line in LOOK)
    assert "Keep every building" in body["prompt"] and "No text" in body["prompt"]
    assert body["image_size"] == {"width": 1920, "height": 1080} and body["output_format"] == "png"
    (address,) = body["image_urls"]
    with Image.open(io.BytesIO(base64.b64decode(address.split(",")[1]))) as image:
        assert image.format == "PNG" and image.size == (1920, 1080) and image.getpixel((9, 9))[0] > 250


def test_the_film_follows_the_walk_and_begins_with_the_real_picture(film):
    services = Services()
    film(services)
    body = services.sent[1][1]
    assert services.uploads == ["guide.mp4", "1.png"]
    assert body["video_url"] == "https://store/guide.mp4" and body["reference_image_url"] == "https://store/1.png"
    assert WORDS["film"] in body["prompt"] and "cold evening light with rain" in body["prompt"]
    assert body["prompt"].endswith("Steady camera, no cuts. No text.")


@pytest.mark.parametrize(("second", "taken"), [(GOOD, "2.png"), ({"same": False, "wrong": ["a", "b", "c"]}, "1.png")])
def test_a_wrong_picture_gets_one_more_try_and_the_better_one_counts(film, second, taken):
    services = Services(checks=(BAD, second))
    assert film(services)["state"] == "filmed"
    assert models(services) == [PICTURE, PICTURE, FILM]
    again = services.sent[1][1]["prompt"]
    assert "- The tower is gone." in again and "- The hall is blue." in again
    assert "The tower is gone." not in services.sent[0][1]["prompt"]
    assert services.uploads == ["guide.mp4", taken]


@pytest.mark.parametrize("check", [None, "no JSON"])
def test_a_check_without_an_answer_does_not_stop_the_film(film, check):
    services = Services(checks=(check,))
    assert film(services)["state"] == "filmed" and models(services) == [PICTURE, FILM]


def test_a_lost_check_is_not_taken_for_a_lost_film(film):
    services = Services(checks=(None,), film="no price")
    got = film(services)
    assert (got["state"], got["again"]) == ("failed", True) and models(services) == [PICTURE]
    services.film = 200
    assert film(services)["state"] == "filmed"


def test_the_same_film_is_never_ordered_twice(film):
    services = Services()
    first = film(services)
    assert film(services) == first
    assert models(services) == [PICTURE, FILM] and len(services.asked) == 2 and len(services.uploads) == 2


def test_a_lost_order_counts_as_paid_and_is_not_sent_again(film):
    services = Services(film="gone")
    for _ in range(2):
        got = film(services)
        assert (got["state"], got["again"], got["spent_usd"]) == ("failed", False, "1.46")
        assert "not sent again" in got["message"]
    assert models(services) == [PICTURE, FILM]


def test_a_short_loss_of_the_line_does_not_end_the_film(film):
    services = Services(down=3)
    assert film(services)["state"] == "filmed" and models(services) == [PICTURE, FILM]


def test_a_film_that_comes_late_is_fetched_and_not_ordered_again(film):
    services = Services(down=9)
    got = film(services)
    assert got["state"] == "failed" and got["again"] and got["spent_usd"] == "1.46"
    services.down = 0
    assert film(services)["state"] == "filmed"
    assert models(services) == [PICTURE, FILM] and len(services.uploads) == 2


def test_an_order_that_was_not_taken_costs_nothing_and_the_film_goes_on_there(film):
    services = Services(film=402)
    got = film(services)
    assert (got["state"], got["again"], got["spent_usd"]) == ("failed", True, "0.18")
    assert "money" in got["message"]
    services.film = 200
    assert film(services)["state"] == "filmed"
    assert models(services) == [PICTURE, FILM, FILM] and len(services.asked) == 2


def test_the_limit_holds(film):
    services = Services()
    got = film(services, limit="1.00")
    assert (got["state"], got["again"]) == ("failed", False) and "limit" in got["message"]
    assert models(services) == [PICTURE]


def test_a_second_picture_never_takes_the_money_of_the_film(film):
    services = Services(checks=(BAD,))
    assert film(services, limit="1.50")["state"] == "filmed"
    assert models(services) == [PICTURE, FILM]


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
    assert (film.folder / "film.mp4").read_bytes() == b"the walk"
    assert (film.folder / "film.jpg").read_bytes() == (film.folder / "first.jpg").read_bytes()
    assert not (film.folder / "orders").exists()
