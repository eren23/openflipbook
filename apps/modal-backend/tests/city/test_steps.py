"""A run that fails in the middle goes on where it stopped."""

import json
import os

from city import fit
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


def test_a_dead_worker_ends_the_step(tmp_path):
    """For example when the memory is full. A pool that waits for it would wait forever."""

    def work(place):
        with fit.workers() as pool:
            list(pool.map(os._exit, [1]))

    (tmp_path / "job.json").write_text(json.dumps({"id": "p", "max_usd": "2.00"}))
    assert run(tmp_path, [Step("a", "Doing a", "a", work)], http=None) == 1
    assert state(tmp_path)["message"] == "The builder stopped at: Doing a."
