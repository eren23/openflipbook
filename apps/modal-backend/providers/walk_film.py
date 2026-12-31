"""python -m providers.walk_film <folder>: makes a film from the pictures of a walk.

The web server has joined the pictures to one film, the guide. A vision model says what they show, an image model turns the first one into a real picture, and a video model gives the whole guide the look of this picture.
Each order is sent once (city/orders.py), so the same folder can run again: it goes on after the last answer.
This file is not in city/, because each change there marks every saved place as old.

take.json, guide.mp4, first.jpg, middle.jpg, last.jpg -> film.mp4, film.jpg, answer.json
"""

import json
import shutil
import sys
import time
from collections.abc import Callable, Sequence
from decimal import Decimal
from pathlib import Path
from typing import Any

import fal_client
import httpx
from PIL import Image

from city.orders import LimitReached, OrderError, Orders, Refused, png, result
from city.reader import LIST, words

READER, ASK_USD = "anthropic/claude-sonnet-5.6", "0.05"  # one question with two or three pictures
PAINTER, PICTURE_USD = "google/nano-banana-3/edit", 0.12  # its unit is a dollar. Real pictures cost 0.07 to 0.09
RENDERER, FILM_UNITS = "lightricks/ltx-2.5/layout-to-render", 6.42 * 4 / 3  # 154 pictures are 6.42 seconds, and 1080 lines cost 4/3 of the usual price
SECOND_TRY_USD = Decimal("1.46")  # one more picture, one more check, and then the film
PICTURES = ("first", "middle", "last")

WORDS = words("light", "film", look=LIST)
QUESTION = """These three pictures show one walk through a place as a simple 3D view: the first moment, the middle and the end. A film crew builds the place for real and films the same walk. Your words tell the crew what the simple shapes really are.

The place: {place}. The way: from {start} to {goal}. The time: {hour}.
The crew does not know these names, so say what a thing looks like. Large things in the first picture: {first}. In the middle: {middle}. At the end: {last}.

light: the light of the first picture in 3 to 10 words. It fits the time and the weather above, for example "warm late afternoon light" or "grey morning light with soft rain".
look: 3 to 8 short lines about the first picture only, from near to far. One line for each thing, or group of equal things, that fills much of the picture: its material, color and form, how many there are, and where it stands (left, right, in the middle, behind what). Give the number where somebody could build too many. Also say what a thing does not have if a builder would add it, for example "flat at the top, without battlements".
film: 70 to 130 words about the whole walk as one shot, in the present tense. Begin with "The camera leaves". Tell in the order of the pictures what the camera leaves, what it passes on the left and on the right, and to what it comes at the end, with materials, colors and forms. People only stand, talk and walk.
Name only what the pictures show."""

FRAME = """Turn this simple 3D view into one frame of a live-action film, photographed on location with a cinema camera in {light}.

Keep the camera, the framing and the horizon exactly. Keep every building, roof, tower, window, clock, wall, gate, chimney and person exactly where it is in the picture, with the same size, the same outline, the same number and the same basic color. Do not add, move, enlarge or leave out anything. Only the surfaces and the light change: each flat, simple surface becomes the real thing.

What the picture shows:
{look}
{wrong}
Real weathered stone, wood, slate, brick, grass and cloth. Natural depth, light haze far away, soft clouds. No text, no letters, no logos, and nothing modern that the picture does not show."""
WRONG = "\nAn earlier picture was wrong. Do not repeat these faults:\n{lines}\n"

SAME = words(wrong=LIST, same={"type": "boolean"})
CHECK = """Picture 1 is a simple 3D view of a place. Picture 2 must be a photograph of the same view, with the same things at the same spots. Go through picture 1 from the left to the right, near and far, and find each thing in picture 2.

wrong: one short line for each building, tower, roof, wall, gate, tree or person that is gone in picture 2, that is new there, or that has another spot, size, number or color there. For example: "The round tower at the right edge is gone." The worst ones first, at most 6. Real surfaces, finer detail on the same walls, and other light, shadows and clouds are not wrong.
same: true if there is no such line."""

SHOT = """A live-action film, shot on location in {light}. One smooth steadicam shot at the height of a person. {film} Real weathered materials, natural depth, soft haze far away. Steady camera, no cuts. No text."""

LATE = "The film needs more time. Press Go on to fetch it. This costs nothing more."
LOST = "The service did not finish the film. The order counts as paid and is not sent again."
UNCLEAR = "The pictures of this walk could not be put into words. Make the film again."


def _lines(texts: Sequence[str]) -> str:
    return "\n".join(f"- {t}" for t in texts)


def _question(about: dict[str, Any]) -> str:
    names = [", ".join(n) or "no landmark" for n in about["seen"]]
    start, goal = (about[end] or "a point in the streets" for end in ("start", "goal"))
    seen = dict(zip(PICTURES, names, strict=True))
    return QUESTION.format(place=about["place"] or "a town", start=start, goal=goal, hour=about["hour"] or "day", **seen)


def _faults(folder: Path, orders: Orders, n: int) -> list[str]:
    """What is wrong in the real picture. It counts as good without an answer: the order for it was strict, and it is paid."""
    pair = [folder / "first.jpg", folder / f"look-{n}.jpg"]
    try:
        got = json.loads(orders.ask(f"same-{n}", READER, CHECK, pair, schema=SAME, effort="low", reserve_usd=ASK_USD))
        return [] if got["same"] else list(got["wrong"])
    except (OrderError, httpx.HTTPError, ValueError) as error:
        print(f"no check of picture {n}: {error}", file=sys.stderr, flush=True)
        return []


def _look(folder: Path, orders: Orders, told: dict[str, Any]) -> int:
    """The first picture of the walk becomes a real one. A wrong one gets a second try that hears what was wrong. The number of the better one."""
    Image.open(folder / "first.jpg").save(folder / "first.png")
    tries: list[tuple[int, int]] = []
    wrong: list[str] = []
    for n in (1, 2):
        heard = WRONG.format(lines=_lines(wrong)) if wrong else ""
        payload = {
            "prompt": FRAME.format(light=told["light"], look=_lines(told["look"]), wrong=heard),
            "image_urls": [png(folder / "first.png")],
            "image_size": {"width": 1920, "height": 1080},
            "output_format": "png",
        }
        orders.order(f"look-{n}", PAINTER, payload, units=PICTURE_USD)
        with Image.open(result(folder, f"look-{n}", "*.png")) as real:
            real.convert("RGB").save(folder / f"look-{n}.jpg", quality=92)
        wrong = _faults(folder, orders, n)
        tries.append((len(wrong), n))
        if not wrong or orders.spent() + SECOND_TRY_USD > orders.limit:
            break
    return min(tries)[1]


def _render(orders: Orders, payload: dict[str, str]) -> None:
    """The film takes some minutes. If the line breaks for a moment in this time, the same order is asked for again."""
    for wait in (5, 30, 120):
        try:
            orders.order("film", RENDERER, payload, units=FILM_UNITS)
            return
        except httpx.HTTPError:
            if not (orders.dir / "film.ticket").exists():
                raise
            time.sleep(wait)
    orders.order("film", RENDERER, payload, units=FILM_UNITS)


def _film(folder: Path, orders: Orders, upload: Callable[[Path], str]) -> None:
    about = json.loads((folder / "take.json").read_text())["about"]
    pictures = [folder / f"{name}.jpg" for name in PICTURES]
    told = json.loads(orders.ask("words", READER, _question(about), pictures, schema=WORDS, effort="low", reserve_usd=ASK_USD))
    n = _look(folder, orders, told)
    payload: dict[str, str] = {}
    if not (orders.dir / "film.reserve").exists():  # an order that was sent has its files already
        files = {"video_url": folder / "guide.mp4", "reference_image_url": result(folder, f"look-{n}", "*.png")}
        payload = {name: upload(file) for name, file in files.items()}
    _render(orders, {**payload, "prompt": SHOT.format(**told)})
    shutil.copy(folder / f"look-{n}.jpg", folder / "film.jpg")
    shutil.copy(result(folder, "film", "*.mp4"), folder / "film.mp4")


def _why(error: Exception, orders: Orders) -> tuple[str, bool]:
    """What a person reads, and if the same film can go on without paying twice."""
    if isinstance(error, ValueError):
        return UNCLEAR, False
    if isinstance(error, LimitReached | Refused):
        return str(error), isinstance(error, Refused)
    # A check without an answer stops nothing, so it is not the order that failed.
    open_ = [r for r in orders.dir.glob("*.reserve") if not r.with_suffix(".done").exists() and not r.stem.startswith("same")]
    if any(r.with_suffix(".ticket").exists() for r in open_):
        return LATE, True
    return (LOST, False) if open_ or [*orders.dir.glob("*.lost-*")] else (str(error), True)


def _write(folder: Path, answer: dict[str, Any]) -> None:
    tmp = folder / "answer.tmp"
    tmp.write_text(json.dumps(answer))
    tmp.replace(folder / "answer.json")  # a reader never sees half a file


def run(folder: Path, http: Any = httpx, upload: Callable[[Path], str] = fal_client.upload_file) -> None:
    """Makes the film and writes the answer. No order is paid twice, also when this runs again."""
    orders = Orders(folder, json.loads((folder / "take.json").read_text())["max_usd"], http)
    message, again = "", False
    try:
        _film(folder, orders, upload)
    except (OrderError, httpx.HTTPError, ValueError) as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr, flush=True)
        message, again = _why(error, orders)
    state = "failed" if message else "filmed"
    _write(folder, {"state": state, "message": message, "again": again, "spent_usd": f"{orders.spent():.2f}"})


def free(folder: Path) -> None:
    """The way of the free test stack: the walk itself is the film, and nobody is asked or paid."""
    shutil.copy(folder / "guide.mp4", folder / "film.mp4")
    shutil.copy(folder / "first.jpg", folder / "film.jpg")
    _write(folder, {"state": "filmed", "message": "", "again": False, "spent_usd": "0.00"})


def main(argv: Sequence[str]) -> None:
    *flags, folder = argv
    (free if flags == ["--free"] else run)(Path(folder).resolve())


if __name__ == "__main__":
    main(sys.argv[1:])
