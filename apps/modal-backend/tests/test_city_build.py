"""The routes that build a walkable place. A small stand-in takes the part of the real builder."""

import base64
import hashlib
import io
import json
import os
import signal
import sys
import time

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

from providers import city_build

STAND_IN = """
import json, pathlib, sys, time
folder = pathlib.Path(sys.argv[-1]); job = json.loads((folder / "job.json").read_text())
(folder / "runs").open("a").write("x")
(folder / "asked").write_text(f"{sys.argv[1:-1]} {(folder / 'out/city.json').exists()}")
def state(name, **more): (folder / "state.json").write_text(json.dumps({"state": name, "step": "shape", "done": ["read"], "spent_usd": "0.43", "message": "", **more}))
if job["name"] == "Slow": state("running"); time.sleep(60)
if job["name"] == "Dead": state("running"); sys.exit(3)
if job["name"] == "No money" and len((folder / "runs").read_text()) == 1: state("failed", message="The service has no money left."); sys.exit(1)
out = folder / "out"; out.mkdir(exist_ok=True); (out / "m0.glb").write_bytes(b"glb"); (out / "notes.txt").write_text("private")
(out / "city.json").write_text(json.dumps({"models": []}))
state("ready", done=["read", "shape"])
"""

PAINTER = """
import json, pathlib, sys, time
folder = pathlib.Path(sys.argv[1]); runs = folder / "runs"; runs.open("a").write("x")
if folder.name == "view-slow": time.sleep(60)
if folder.name == "view-dead" and runs.read_text() == "x": sys.exit(1)
late = folder.name == "view-late" and runs.read_text() == "x"
if not late:
    for kind in ("jpg", "png"): (folder.parent.parent / "out" / f"{folder.name}.{kind}").write_bytes(kind.encode())
more = {"message": "", "tries": 1, "spent_usd": "0.07", "numbers": {"still": 1, "well": 1, "mended": 0}}
(folder / "answer.json").write_text(json.dumps({"state": "failed" if late else "painted", "again": late, **more}))
"""

FILMER = """
import json, pathlib, sys, time
folder = pathlib.Path(sys.argv[-1]); runs = folder / "runs"; runs.open("a").write("x")
if folder.name == "film-slow": time.sleep(60)
if folder.name == "film-dead" and runs.read_text() == "x": sys.exit(1)
for name in ("film.jpg", "film-1.mp4", "film-2.mp4"): (folder / name).write_bytes(name.encode())
(folder / "answer.json").write_text(json.dumps({"state": "filmed", "again": False, "message": "", "spent_usd": "1.58"}))
"""


def picture(color="green", size=(800, 600), kind="JPEG"):
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, format=kind)
    return f"data:image/{kind.lower()};base64," + base64.b64encode(out.getvalue()).decode()


@pytest.fixture
def client(tmp_path, monkeypatch):
    stand_in = tmp_path / "stand_in.py"
    stand_in.write_text(STAND_IN)
    monkeypatch.setattr(city_build, "COMMAND", [sys.executable, str(stand_in)])
    painter = tmp_path / "painter.py"
    painter.write_text(PAINTER)
    monkeypatch.setattr(city_build, "VIEW_COMMAND", [sys.executable, str(painter)])
    filmer = tmp_path / "filmer.py"
    filmer.write_text(FILMER)
    monkeypatch.setattr(city_build, "FILM_COMMAND", [sys.executable, str(filmer)])
    monkeypatch.setattr(city_build, "missing_packages", list)
    monkeypatch.setenv("CITY_BUILDS_DIR", str(tmp_path / "builds"))
    for key in ("FAL_KEY", "OPENROUTER_API_KEY"):
        monkeypatch.setenv(key, "test")
    for key in ("CITY_BUILDER", "MOCK_PROVIDERS"):
        monkeypatch.delenv(key, raising=False)
    app = FastAPI()
    app.include_router(city_build.router)
    with TestClient(app) as c:
        yield c
        for folder in (tmp_path / "builds").glob("*"):
            c.delete(f"/city/builds/{folder.name}")
        for pid in (tmp_path / "builds").glob("*/*/*-slow/pid"):
            os.killpg(int(pid.read_text()), signal.SIGKILL)


def put(client, build_id="one", **more):
    body = {"image": picture(), "name": "Crescent Bay", "max_usd": "2.00", **more}
    return client.put(f"/city/builds/{build_id}", json=body)


def until(client, state, build_id="one"):
    for _ in range(200):
        got = client.get(f"/city/builds/{build_id}").json()
        if got["state"] == state:
            return got
        time.sleep(0.05)
    raise AssertionError(got)


def test_a_build_runs_and_gives_its_files(client):
    first = put(client)
    assert first.status_code == 202 and first.json()["state"] == "running"
    got = until(client, "ready")
    assert got["done"] == ["read", "shape"] and got["spent_usd"] == "0.43" and got["max_usd"] == "2.00"
    files = {f["name"]: f for f in got["files"]}
    assert set(files) == {"city.json", "m0.glb"}
    assert files["m0.glb"]["bytes"] == 3 and files["m0.glb"]["sha256"] == hashlib.sha256(b"glb").hexdigest()
    assert client.get("/city/builds/one/files/m0.glb").content == b"glb"
    for name in ("notes.txt", "..%2fjob.json", "m1.glb"):
        assert client.get(f"/city/builds/one/files/{name}").status_code == 404


def test_the_builder_gets_the_picture_and_the_places(client, tmp_path):
    places = [{"name": "Tower", "box": [0.1, 0.1, 0.4, 0.6]}]
    put(client, image=picture(size=(3000, 1500)), places=places)
    until(client, "ready")
    folder = tmp_path / "builds" / "one"
    job = json.loads((folder / "job.json").read_text())
    assert job == {"id": "one", "name": "Crescent Bay", "max_usd": "2.00", "places": places, "builder": city_build.BUILDER}
    with Image.open(folder / "city.png") as image:
        assert image.mode == "RGB" and image.size == (2048, 1024)  # larger pictures cost more and show no more


def test_the_same_call_again_changes_nothing_while_it_runs_or_when_it_is_ready(client, tmp_path):
    put(client, name="Slow")
    assert put(client, name="Slow").json()["state"] == "running"
    time.sleep(0.5)
    assert (tmp_path / "builds/one/runs").read_text() == "x"
    client.delete("/city/builds/one")
    put(client, "two")
    until(client, "ready", "two")
    assert put(client, "two").json()["state"] == "ready"
    assert (tmp_path / "builds/two/runs").read_text() == "x"


def test_a_finished_place_is_built_again_and_no_order_can_leave(client, tmp_path):
    put(client)
    assert until(client, "ready")["builder"] == client.get("/city/capabilities").json()["builder"] != ""
    assert put(client, again=True).json()["state"] == "running"
    until(client, "ready")
    assert (tmp_path / "builds/one/runs").read_text() == "xx"
    assert (tmp_path / "builds/one/asked").read_text() == "['--free'] False"


def test_a_place_without_its_saved_answers_is_not_built_again(client, tmp_path):
    got = put(client, again=True)
    assert got.status_code == 409 and "saved answers" in got.json()["detail"]
    assert not (tmp_path / "builds" / "one").exists()


def test_a_failed_build_says_why_and_goes_on(client):
    put(client, name="No money")
    assert until(client, "failed")["message"] == "The service has no money left."
    put(client, name="No money")
    until(client, "ready")


def test_a_process_that_is_gone_counts_as_stopped(client):
    put(client, name="Dead")
    got = until(client, "stopped")
    assert got["spent_usd"] == "0.43"


def test_a_process_that_is_gone_tells_what_it_really_spent(client, tmp_path):
    """It writes the sum only between two steps. The records of its orders know more."""
    put(client, name="Dead")
    until(client, "stopped")
    orders = tmp_path / "builds" / "one" / "orders"
    orders.mkdir()
    for name, usd in (("areas", "0.09"), ("3d-tripo-0", "0.61")):
        (orders / f"{name}.reserve").write_text(json.dumps({"usd": usd}))
    assert client.get("/city/builds/one").json()["spent_usd"] == "0.70"


def test_stop_ends_the_process(client):
    put(client, name="Slow")
    until(client, "running")
    assert client.delete("/city/builds/one").json()["state"] == "stopped"
    assert client.get("/city/builds/one").json()["state"] == "stopped"
    assert client.delete("/city/builds/unknown").status_code == 404


def test_another_picture_or_a_lower_limit_is_refused(client):
    put(client)
    until(client, "ready")
    assert put(client, image=picture("red")).status_code == 409
    assert put(client, max_usd="1.00").status_code == 409


def test_only_one_place_is_built_at_a_time(client):
    put(client, name="Slow")
    second = put(client, "two")
    assert second.status_code == 409 and "Another place" in second.json()["detail"]
    assert client.get("/city/builds/two").status_code == 404


@pytest.mark.parametrize(
    "more",
    [
        {"image": "https://example.com/a.jpg"},
        {"image": "data:image/jpeg;base64,AAAA"},
        {"image": picture(size=(100, 100))},
        {"image": picture(size=(3000, 400))},
        {"max_usd": "0"},
        {"max_usd": "2.01"},
        {"max_usd": "NaN"},
        {"places": [{"name": "x", "box": [0, 0, 2, 1]}]},
        {"places": [{"name": "x", "box": [0.5, 0, 0.5, 1]}]},
    ],
)
def test_bad_input_is_refused_before_anything_starts(client, tmp_path, more):
    assert put(client, **more).status_code in (400, 422)
    assert not (tmp_path / "builds" / "one").exists()


def test_the_price_is_a_limit(client):
    got = client.post("/city/quote", json={"width": 1376, "height": 768}).json()
    assert 0.5 < float(got["expected_usd"]) < float(got["max_usd"]) <= 3
    assert float(got["expected_usd"]) > 1.4, "with the questions about the small buildings"
    large = client.post("/city/quote", json={"width": 2048, "height": 2048}).json()
    assert float(large["expected_usd"]) <= float(large["max_usd"])
    assert client.post("/city/quote", json={"width": 0, "height": 768}).status_code == 422


def test_capabilities_say_what_is_missing(client, monkeypatch):
    got = client.get("/city/capabilities").json()
    assert got["enabled"] and got["reason"] is None and {"id": "read", "label": "Reading the picture"} in got["steps"]
    monkeypatch.setattr(city_build, "missing_packages", lambda: ["scipy"])
    assert "scipy" in client.get("/city/capabilities").json()["reason"]
    assert put(client).status_code == 503
    monkeypatch.setattr(city_build, "missing_packages", list)
    monkeypatch.delenv("FAL_KEY")
    assert "FAL_KEY" in client.get("/city/capabilities").json()["reason"]
    monkeypatch.setenv("MOCK_PROVIDERS", "1")
    assert client.get("/city/capabilities").json()["enabled"]
    monkeypatch.setenv("CITY_BUILDER", "0")
    assert not client.get("/city/capabilities").json()["enabled"]


@pytest.fixture
def plan(tmp_path):
    """This picture was painted after a plan."""
    raw = base64.b64decode(picture().partition(",")[2])
    folder = tmp_path / "builds" / "plans" / hashlib.sha256(raw).hexdigest()
    folder.mkdir(parents=True)
    (folder / "draft.json").write_text('{"plan": 1}')
    (folder / "above.jpg").write_bytes(b"map")
    return folder


def test_a_picture_with_a_plan_is_built_from_the_plan(client, plan, tmp_path):
    put(client)
    until(client, "ready")
    assert (tmp_path / "builds/one/draft.json").read_text() == '{"plan": 1}'
    put(client, "two", image=picture("red"))
    until(client, "ready", "two")
    assert not (tmp_path / "builds/two/draft.json").exists()


def test_a_place_with_a_plan_costs_less(client, plan):
    size = {"width": 1664, "height": 928}
    got = client.post("/city/quote", json={**size, "sha256": plan.name}).json()
    assert got == {"expected_usd": "0.16", "max_usd": "0.32", "planned": True}
    for other in ({}, {"sha256": "0" * 64}, {"sha256": "../plans"}):
        got = client.post("/city/quote", json={**size, **other}).json()
        assert not got["planned"] and float(got["expected_usd"]) > 1


def test_the_map_from_above_can_be_seen(client, plan):
    got = client.get(f"/city/plans/{plan.name}/map")
    assert got.content == b"map" and got.headers["content-type"] == "image/jpeg"
    assert client.get(f"/city/plans/{'0' * 64}/map").status_code == 404
    assert client.get("/city/plans/answers/map").status_code == 422


# --- Painted views --------------------------------------------------------------

SEEN = picture(size=(1344, 768), kind="PNG")
CAMERA = {"at": [1.5, 2.0, -3.25], "yaw": 0.5, "pitch": 0.1, "fov": 62.0, "w": 1344, "h": 768}
VIEW = {
    **CAMERA,
    "shows": [{"model": 0, "name": "Castle Hill", "share": 0.2, "box": [0.1, 0, 0.5, 0.6]}],
    **{n: SEEN for n in ("full", "bare", "depth")},
    "max_usd": "0.20",
}


@pytest.fixture
def ready(client):
    put(client)
    until(client, "ready")
    return client


def paint(client, view="view-a", build="one", **more):
    return client.put(f"/city/builds/{build}/views/{view}", json={**VIEW, **more})


def test_a_painted_view_comes_with_its_camera_and_its_files(ready, tmp_path):
    got = paint(ready).json()
    assert (got["id"], got["state"], got["spent_usd"]) == ("view-a", "painted", "0.07")
    assert got["plate"] == {"id": "view-a", **CAMERA}
    files = {f["name"]: f["type"] for f in got["files"]}
    assert files == {"view-a.jpg": "image/jpeg", "view-a.png": "image/png"}
    assert ready.get("/city/builds/one/files/view-a.png").content == b"png"
    take = json.loads((tmp_path / "builds/one/views/view-a/take.json").read_text())
    assert take["shows"][0]["model"] == 0 and take["max_usd"] == "0.20" and "full" not in take
    with Image.open(tmp_path / "builds/one/views/view-a/depth.png") as image:
        assert image.size == (1344, 768) and image.format == "PNG"
    names = {f["name"] for f in ready.get("/city/builds/one").json()["files"]}
    assert names == {"city.json", "m0.glb"}, "the files of the build stay the files of the build"


def test_the_same_view_is_never_ordered_twice(ready, tmp_path):
    first = paint(ready).json()
    assert paint(ready).json() == first
    assert ready.get("/city/builds/one/views/view-a").json() == first
    assert (tmp_path / "builds/one/views/view-a/runs").read_text() == "x"


def test_a_view_in_work_is_told_and_not_started_again(ready, tmp_path, monkeypatch):
    monkeypatch.setattr(city_build, "VIEW_WAIT_S", 0.2)
    for _ in range(2):
        got = paint(ready, "view-slow").json()
        assert got["state"] == "working" and got["files"] == [] and got["plate"] is None
    assert (tmp_path / "builds/one/views/view-slow/runs").read_text() == "x"


@pytest.mark.parametrize("view", ["view-dead", "view-late"])
def test_what_can_still_come_is_asked_for_again(ready, view):
    first = paint(ready, view).json()
    assert first["state"] == "failed" and first["again"]
    assert paint(ready, view).json()["state"] == "painted"


def test_only_a_ready_place_can_be_painted(client, tmp_path):
    assert paint(client).status_code == 404
    put(client, name="Slow")
    assert paint(client).status_code == 409
    client.delete("/city/builds/one")
    assert paint(client).status_code == 409
    assert client.get("/city/builds/one/views/view-a").status_code == 404
    assert not (tmp_path / "builds/one/views").exists()


@pytest.mark.parametrize(
    "more",
    [
        {"view": "painting"},
        {"view": "view-A"},
        {"full": picture(size=(800, 600), kind="PNG")},
        {"depth": picture(size=(1344, 768))},
        {"w": 640},
        {"at": [1, 2]},
        {"yaw": "NaN"},
        {"max_usd": "0.31"},
        {"shows": [{"model": -1, "share": 0.1, "box": [0, 0, 1, 1]}]},
    ],
)
def test_a_wrong_view_is_refused_before_it_costs(ready, tmp_path, more):
    assert paint(ready, **more).status_code in (400, 422)
    assert not (tmp_path / "builds/one/views").exists()


def test_a_view_has_a_price_too(client):
    got = client.get("/city/capabilities").json()["view"]
    assert got == {"expected_usd": "0.08", "max_usd": "0.20"}


# --- Films of a walk ------------------------------------------------------------

STILL = picture(size=(1920, 1080))
BACK, ON = b"\0\0\0\x18ftypisom back to the start", b"\0\0\0\x18ftypisom on to the end"
ABOUT = {"place": "Crescent Bay", "start": "Old Well", "goal": "Tower", "hour": "noon", "seen": [["Tower"], [], ["Tower"]]}
WALK = {
    "about": ABOUT,
    **{n: "data:video/mp4;base64," + base64.b64encode(half).decode() for n, half in (("back", BACK), ("on", ON))},
    **{n: STILL for n in ("first", "middle", "last")},
    "max_usd": "2.00",
}
REAL_FILMER = city_build.FILM_COMMAND


def order_film(client, film="film-a", build="one", **more):
    return client.put(f"/city/builds/{build}/films/{film}", json={**WALK, **more})


def filmed(client, film="film-a", state="filmed"):
    for _ in range(400):
        got = client.get(f"/city/builds/one/films/{film}").json()
        if got["state"] != "working":
            break
        time.sleep(0.05)
    assert got["state"] == state, got
    return got


def test_a_film_answers_at_once_and_tells_its_end_later(ready, tmp_path):
    first = order_film(ready)
    assert first.status_code == 202 and first.json()["state"] in ("working", "filmed")
    got = filmed(ready)
    assert (got["id"], got["spent_usd"], got["again"]) == ("film-a", "1.58", False)
    video, image = "video/mp4", "image/jpeg"
    assert {f["name"]: f["type"] for f in got["files"]} == {"film-a-1.mp4": video, "film-a-2.mp4": video, "film-a.jpg": image}
    assert got["files"][0]["sha256"] == hashlib.sha256(b"film-1.mp4").hexdigest()
    clip = ready.get("/city/builds/one/files/film-a-1.mp4")
    assert clip.content == b"film-1.mp4" and clip.headers["content-type"] == video
    for name in ("film-b-1.mp4", "film-a.mp4", "film-a-3.mp4"):
        assert ready.get(f"/city/builds/one/files/{name}").status_code == 404
    names = {f["name"] for f in ready.get("/city/builds/one").json()["files"]}
    assert names == {"city.json", "m0.glb"}, "the files of the build stay the files of the build"
    folder = tmp_path / "builds/one/films/film-a"
    assert json.loads((folder / "take.json").read_text()) == {"about": ABOUT, "max_usd": "2.00"}
    assert [(folder / f"guide-{n}.mp4").read_bytes() for n in (1, 2)] == [BACK, ON]
    with Image.open(folder / "first.jpg") as image:
        assert image.size == (1920, 1080) and image.format == "JPEG"


def test_a_film_with_the_longest_id_has_its_files_too(ready):
    film = "film-" + "a-" * 16 + "1"
    order_film(ready, film)
    names = [f["name"] for f in filmed(ready, film)["files"]]
    assert names == [f"{film}-1.mp4", f"{film}-2.mp4", f"{film}.jpg"]
    assert all(ready.get(f"/city/builds/one/files/{name}").content == name.replace(film, "film").encode() for name in names)


def test_a_film_is_never_started_twice(ready, tmp_path):
    for film in ("film-slow", "film-a"):
        order_film(ready, film)
    done = filmed(ready)
    assert order_film(ready).json() == done
    got = order_film(ready, "film-slow").json()
    assert (got["state"], got["files"]) == ("working", [])
    assert all((tmp_path / f"builds/one/films/{film}/runs").read_text() == "x" for film in ("film-slow", "film-a"))


def test_a_film_that_stopped_goes_on_without_its_pictures(ready):
    order_film(ready, "film-dead")
    got = filmed(ready, "film-dead", "failed")
    assert got["again"] and "Go on" in got["message"]
    assert ready.put("/city/builds/one/films/film-dead", json={"max_usd": "2.00"}).status_code == 202
    assert filmed(ready, "film-dead")["files"]


def test_a_film_that_nobody_knows_needs_its_pictures(ready, tmp_path):
    got = ready.put("/city/builds/one/films/film-a", json={"max_usd": "2.00"})
    assert got.status_code == 409 and "pictures" in got.json()["detail"]
    assert ready.get("/city/builds/one/films/film-a").status_code == 404
    assert not (tmp_path / "builds/one/films").exists()


def test_only_a_ready_place_can_be_filmed(client):
    assert order_film(client).status_code == 404
    put(client, name="Slow")
    assert order_film(client).status_code == 409


@pytest.mark.parametrize(
    "more",
    [
        {"film": "view-a"},
        {"film": "film-A"},
        {"film": "film-" + "a" * 34},
        {"back": "data:video/mp4;base64," + base64.b64encode(b"no film at all").decode()},
        {"on": "data:video/mp4;base64,%%%"},
        {"back": "https://example.com/walk.mp4"},
        {"on": ""},
        {"last": picture(size=(1280, 720))},
        {"first": "data:image/jpeg;base64,AAAA"},
        {"about": {**ABOUT, "seen": [["Tower"]]}},
        {"about": {**ABOUT, "goal": "x" * 200}},
        {"max_usd": "2.01"},
    ],
)
def test_a_wrong_film_is_refused_before_it_costs(ready, tmp_path, more):
    assert order_film(ready, **more).status_code in (400, 422)
    assert not (tmp_path / "builds/one/films").exists()


def test_a_film_has_a_price_too(client):
    got = client.get("/city/capabilities").json()["film"]
    assert got == {"expected_usd": "1.60", "max_usd": "2.00"}


def test_in_the_free_test_stack_the_walk_itself_is_the_film(ready, tmp_path, monkeypatch):
    monkeypatch.setattr(city_build, "FILM_COMMAND", REAL_FILMER)
    monkeypatch.setenv("MOCK_PROVIDERS", "true")
    order_film(ready)
    assert filmed(ready)["spent_usd"] == "0.00"
    assert [ready.get(f"/city/builds/one/files/film-a-{n}.mp4").content for n in (1, 2)] == [BACK, ON]
    assert not (tmp_path / "builds/one/films/film-a/orders").exists()
