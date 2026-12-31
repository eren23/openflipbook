"""A run that fails in the middle goes on where it stopped."""

import json
import os
from pathlib import Path

import httpx

from city import fit
from city import steps as program
from city.orders import LimitReached
from city.steps import Step, run


def make(folder, ran, broken):
    def step(name):
        def work(place):
            ran.append(name)
            if name in broken:
                raise broken.pop(name)
            (place.folder / name).write_text("done")

        return Step(name, f"Doing {name}", name, work)

    (folder / "job.json").write_text(json.dumps({"id": "p", "max_usd": "2.00"}))
    return [step("a"), step("b"), step("c")]


def state(folder):
    return json.loads((folder / "state.json").read_text())


def test_a_failed_run_goes_on(tmp_path):
    ran = []
    broken = {"b": ValueError("inner detail")}
    steps = make(tmp_path, ran, broken)
    assert run(tmp_path, steps) == 1
    got = state(tmp_path)
    assert got["state"] == "failed" and got["message"] == "The builder stopped at: Doing b."
    assert got["step"] == "b" and got["done"] == ["a"] and got["spent_usd"] == "0.00"
    assert run(tmp_path, steps) == 0
    assert ran == ["a", "b", "b", "c"]
    assert state(tmp_path) == {
        "state": "ready",
        "step": "c",
        "done": ["a", "b", "c"],
        "spent_usd": "0.00",
        "message": "",
    }


def test_a_step_runs_again_when_a_step_before_it_ran(tmp_path):
    ran = []
    steps = make(tmp_path, ran, {})
    run(tmp_path, steps)
    (tmp_path / "b").unlink()
    run(tmp_path, steps)
    assert ran == ["a", "b", "c", "b", "c"]


def test_an_order_error_says_its_own_message(tmp_path):
    steps = make(tmp_path, [], {"a": LimitReached("No money.")})
    assert run(tmp_path, steps) == 1
    assert state(tmp_path)["message"] == "No money."


def test_a_free_run_has_no_way_to_send_an_order(monkeypatch):
    seen = []
    monkeypatch.setattr(program, "run", lambda folder, http: seen.append((folder, http)) or 0)
    assert program.main(["--free", "here"]) == program.main(["here"]) == 0
    assert seen == [(Path("here"), None), (Path("here"), httpx)]
    assert program.main(["--free"]) == 2


def test_a_free_run_makes_the_landmarks_of_a_planned_place_again(tmp_path, monkeypatch):
    """They get their forms and their paint in the first step. An old place kept its old ones."""
    ran = []

    def does(name, file):
        return lambda place: (ran.append(name), (place.folder / file).write_text("{}"))

    work = {"read": does("read", "plan.json"), "build": does("build", "out/city.json")}
    monkeypatch.setattr(program, "PLANNED", work)
    (tmp_path / "out").mkdir()
    (tmp_path / "draft.json").write_text("{}")
    (tmp_path / "job.json").write_text(json.dumps({"id": "p", "max_usd": "2.00"}))
    assert run(tmp_path) == run(tmp_path) == 0 and ran == ["read", "build"]
    assert run(tmp_path, http=None) == 0 and ran == ["read", "build"] * 2


def test_a_new_build_keeps_the_painted_views(tmp_path):
    for name in ("city.json", "m0.glb", "view-a.jpg", "view-a.png"):
        (tmp_path / name).touch()
    assert sorted(p.name for p in program._empty(tmp_path).iterdir()) == [
        "view-a.jpg",
        "view-a.png",
    ]


def test_a_dead_worker_ends_the_step(tmp_path):
    """For example when the memory is full. A pool that waits for it would wait forever."""

    def work(place):
        with fit.workers() as pool:
            list(pool.map(os._exit, [1]))

    (tmp_path / "job.json").write_text(json.dumps({"id": "p", "max_usd": "2.00"}))
    assert run(tmp_path, [Step("a", "Doing a", "a", work)], http=None) == 1
    assert state(tmp_path)["message"] == "The builder stopped at: Doing a."
