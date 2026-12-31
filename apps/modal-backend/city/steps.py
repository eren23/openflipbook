"""The steps of a build, in one process. A second run does only what is missing, and no order is paid twice."""

import json
import multiprocessing
import os
import signal
import sys
import time
import traceback
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, NamedTuple

import httpx

from city import STEPS as TEXTS
from city import (
    apart,
    areas,
    body,
    build,
    clean,
    climb,
    cutter,
    drafted,
    eye,
    finder,
    reader,
    shaper,
    sizes,
    stand,
    state,
    view,
)
from city.orders import OrderError, Orders


class Place(NamedTuple):
    folder: Path
    orders: Orders
    job: dict


@dataclass(frozen=True)
class Step:
    id: str
    text: str
    makes: str
    work: Callable[[Place], object]


def _read(p: Place) -> None:
    reader.enlarge(p.folder, p.orders)
    moved = (p.folder / "map.png").exists()
    reader.read(p.folder, p.orders, p.job.get("places") or [], moved)


def _find(p: Place) -> None:
    finder.trees(p.folder, p.orders)
    finder.houses(p.folder, p.orders)


def _stand(p: Place) -> None:
    (p.folder / "apart.json").unlink(missing_ok=True)  # it belongs to the older places
    eye.camera(p.folder)
    stand.stand(p.folder)
    climb.world(p.folder)
    body.bodies(p.folder)


def _empty(out: Path) -> Path:
    for old in out.glob("*"):  # files of an older run would stay otherwise
        if not old.name.startswith("view-"):  # somebody paid for these painted views
            old.unlink()
    return out


def _build(p: Place) -> None:
    build.build(p.folder, _empty(p.folder / "out"))


def _read_plan(p: Place) -> None:
    reader.enlarge(p.folder, p.orders)
    drafted.files(p.folder)


PLANNED = {  # what is left to do for a place that was planned before somebody painted it
    "read": _read_plan,
    "build": lambda p: build.build(p.folder, _empty(p.folder / "out"), drafted.Drafted),
}
WORK = {  # id: the file that the step makes, and what it does
    "view": ("view.json", lambda p: view.choose(p.folder, p.orders, p.job.get("places") or [])),
    "read": ("plan.json", _read),
    "areas": ("areas.png", lambda p: areas.make(p.folder, p.orders)),
    "clean": ("clean-4x.png", lambda p: clean.clean(p.folder, p.orders)),
    "cut": ("things.json", lambda p: cutter.cut(p.folder, p.orders)),
    "harbor": ("harbor.json", lambda p: cutter.harbor(p.folder, p.orders)),
    "find": ("houses.png", _find),
    "sizes": ("houses-seen.json", lambda p: sizes.measure(p.folder, p.orders)),
    "shape": ("shapes.json", lambda p: shaper.shapes(p.folder, p.orders)),
    "stand": ("colors.jpg", _stand),
    "apart": ("apart.json", lambda p: apart.apart(p.folder, p.orders)),
    "build": ("out/city.json", _build),
}
STEPS = tuple(Step(i, text, *WORK[i]) for i, text, _ in TEXTS)


class Progress:
    """state.json: what the app shows while the place is built."""

    def __init__(self, folder: Path, orders: Orders):
        self.folder, self.orders = folder, orders
        self.step, self.done = "", []

    def write(self, status: str, message: str = "") -> None:
        state.write(
            self.folder, status, self.step, self.done, f"{self.orders.spent():.2f}", message
        )


def _stop_on_signal(progress: Progress) -> None:
    main = os.getpid()

    def stop(*_: object) -> None:
        if os.getpid() == main:  # the workers of a pool have the same handler
            progress.write("stopped")
            for child in multiprocessing.active_children():
                child.kill()
        os._exit(143)

    signal.signal(signal.SIGTERM, stop)


def run(folder: Path, steps: Sequence[Step] = STEPS, http: Any = httpx) -> int:
    """Runs what is missing. Returns the exit code. http=None: no order can leave this computer."""
    folder = Path(folder).resolve()
    job = json.loads((folder / "job.json").read_text())
    orders = Orders(folder, job["max_usd"], http)
    orders.forget_lost()
    place = Place(folder, orders, job)
    progress = Progress(folder, orders)
    _stop_on_signal(progress)
    planned, text = drafted.planned(folder), ""
    works = PLANNED if planned else {s.id: s.work for s in steps}
    # A free run makes a finished place again. The landmarks of a planned place get their forms and their paint in its first step, and this step needs no new order.
    fresh = planned and http is None
    try:
        for step in steps:
            progress.step, text = step.id, step.text
            if step.id not in works:
                progress.done.append(step.id)
                continue
            fresh = fresh or not (folder / step.makes).exists()
            if fresh:
                progress.write("running")
                (folder / step.makes).unlink(
                    missing_ok=True
                )  # if this run stops in the middle, the step runs again
                began = time.time()
                works[step.id](place)
                print(
                    f"=== {step.id}: {time.time() - began:.0f} s, all orders of this place ${orders.spent():.2f}",
                    flush=True,
                )
            progress.done.append(step.id)
            if fresh:
                progress.write("running")
    except Exception as e:
        traceback.print_exc()
        progress.write(
            "failed", str(e) if isinstance(e, OrderError) else f"The builder stopped at: {text}."
        )
        return 1
    progress.write("ready")
    return 0


def main(argv: Sequence[str] = ()) -> int:
    args = list(argv) or sys.argv[1:]
    names = [a for a in args if a != "--free"]
    if len(names) != 1:
        print("usage: python -m city [--free] <folder>", file=sys.stderr)
        return 2
    # --free: only the saved answers count
    return run(Path(names[0]), http=httpx if names == args else None)
