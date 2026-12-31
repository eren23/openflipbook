"""python -m providers.walk_film <folder>: makes a film from the pictures of a walk.

The web server has joined the pictures to one gray film, the guide, which shows only shapes and movement. A vision model says what they show, an image model turns three of them into real pictures, and a video model gives the whole guide the look of these pictures.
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
RENDERER, FILM_UNITS = "lightricks/ltx-2.5/layout-to-render", 6.42 * 4 / 3  # 385 pictures are 6.42 seconds, and 1080 lines cost 4/3 of the usual price
TRY_USD, FILM_USD = Decimal("0.17"), Decimal("1.29")  # at most for one real picture with its check, and for the film
# The pictures that become real ones, and their seconds in the film. The video model has to invent the look of a thing that none of them shows.
PICTURES = {"first": 0.0, "middle": 3.2, "last": 6.4}

WORDS = words("light", "film", first=LIST, middle=LIST, last=LIST)
QUESTION = """These three pictures show one walk through a place as a simple 3D view: the first moment, the middle and the end. A film crew builds the place for real and films the same walk. Your words tell the crew what the simple shapes really are.

The place: {place}. The way: from {start} to {goal}. The time: {hour}.
The crew does not know these names, so say what a thing looks like. Large things in the first picture: {first}. In the middle: {middle}. At the end: {last}.

light: the light of the first picture in 3 to 10 words. It fits the time and the weather above, for example "warm late afternoon light" or "grey morning light with soft rain".
first, middle, last: 3 to 8 short lines about each picture, from near to far. One line for each thing, or group of equal things, that fills much of the picture: its material, color and form, how many there are, and where it stands (left, right, in the middle, behind what). One line for the ground. One line for the people, if there are some: what they wear and what they do. Give the number where somebody could build too many. Also say what a thing does not have if a builder would add it, for example "flat at the top, without battlements". A thing that two pictures show gets the same words in both.
film: two to four sentences with 60 to 100 words about the whole walk as one shot, in the present tense. Begin with "The camera leaves". The camera crew sees only the first picture and these sentences. So say in a few words what the camera leaves. Then tell what it passes and to what it comes, and give each large thing that comes later its material, its form, the color of each part (wall, roof, door, clock, cloth) and what lies or stands on it, as in your lines for the middle and the end. If there are people, say what they wear, that they are real people with natural faces, and that they only stand, talk and walk.
Name only what the pictures show."""

FRAME = """Turn {what} into one frame of a live-action film, photographed on location with a cinema camera in {light}.

Keep its camera, its framing and its horizon exactly. Keep every building, roof, tower, window, clock, wall, gate, chimney and person exactly where it is in the picture, with the same size, the same outline, the same number and the same basic color. Do not add, move, enlarge or leave out anything. Only the surfaces and the light change: each flat, simple surface becomes the real thing.

What it shows:
{look}
{wrong}
Real weathered stone, wood, slate, brick, grass and cloth, with small faults, dust and stains. The ground is worn and uneven, with dirt between its stones. Each simple figure becomes a real human being in the same pose, with natural proportions, a real face, real hair and real clothes with folds. Natural depth, light haze far away, soft clouds. No text, no letters, no logos, nothing modern that the picture does not show, and nothing that looks like a 3D model or a toy."""
FIRST = "this simple 3D view"
LATER = "the first picture, a simple 3D view,"
SAME_SHOT = "\n\nThe other pictures are finished frames from earlier in the same shot. Take the light, the materials and the look of the film from them. Do not copy their view."
WRONG = "\nAn earlier picture was wrong. Do not repeat these faults:\n{lines}\n"

SAME = words(wrong=LIST, same={"type": "boolean"})
CHECK = """Picture 1 is a simple 3D view of a place. Picture 2 must be a photograph of the same view, with the same things at the same spots. Go through picture 1 from the left to the right, near and far, and find each thing in picture 2.

wrong: one short line for each building, tower, roof, wall, gate, tree or near person that is gone in picture 2, that is new there, or that has another spot, size, number or color there. For example: "The round tower at the right edge is gone." The worst ones first, at most 6. Real surfaces, finer detail on the same walls, other light, shadows and clouds, and small people far away are not wrong.
same: true if there is no such line."""

# The model keeps the look of the first picture, but follows the later ones only a little. So the words name the colors and parts of what comes later. A word for the guide, like clay or 3D, would bring its look into the film.
SHOT = """A live-action film, shot on location in {light}. One smooth steadicam shot at the height of a person. {film} Real worn stone, wood and cloth. Steady camera, no cuts. No text."""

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


def _faults(folder: Path, orders: Orders, name: str, n: int) -> list[str]:
    """What is wrong in a real picture. It counts as good without an answer: the order for it was strict, and it is paid."""
    pair = [folder / f"{name}.jpg", folder / f"{name}-{n}.jpg"]
    try:
        got = json.loads(orders.ask(f"same-{name}-{n}", READER, CHECK, pair, schema=SAME, effort="low", reserve_usd=ASK_USD))
        return [] if got["same"] else list(got["wrong"])
    except (OrderError, httpx.HTTPError, ValueError) as error:
        print(f"no check of picture {name}-{n}: {error}", file=sys.stderr, flush=True)
        return []


def _look(folder: Path, orders: Orders, told: dict[str, Any], name: str, earlier: list[str], most: Decimal) -> str:
    """One picture of the walk becomes a real one that fits to the earlier ones. A wrong one gets a second try that hears what was wrong, if the film has then cost less than `most`. The name of the better one."""
    Image.open(folder / f"{name}.jpg").save(folder / f"{name}.png")
    what = LATER if earlier else FIRST
    tries: list[tuple[int, str]] = []
    wrong: list[str] = []
    for n in (1, 2):
        heard = WRONG.format(lines=_lines(wrong)) if wrong else ""
        prompt = FRAME.format(what=what, light=told["light"], look=_lines(told[name]), wrong=heard)
        payload = {
            "prompt": prompt + (SAME_SHOT if earlier else ""),
            "image_urls": [png(folder / f"{name}.png"), *(png(folder / f"{real}.jpg") for real in earlier)],
            "image_size": {"width": 1920, "height": 1080},
            "output_format": "png",
        }
        real = f"{name}-{n}"
        orders.order(real, PAINTER, payload, units=PICTURE_USD)
        with Image.open(result(folder, real, "*.png")) as image:
            image.convert("RGB").save(folder / f"{real}.jpg", quality=92)
        wrong = _faults(folder, orders, name, n)
        tries.append((len(wrong), real))
        if not wrong or orders.spent() + TRY_USD > most:
            break
    return min(tries)[1]


def _looks(folder: Path, orders: Orders, told: dict[str, Any]) -> list[str]:
    """The real pictures of the walk. Each one leaves enough money for the later ones and for the film."""
    real: list[str] = []
    for left, name in zip((2, 1, 0), PICTURES, strict=True):
        real.append(_look(folder, orders, told, name, real, orders.limit - FILM_USD - left * TRY_USD))
    return real


def _render(orders: Orders, payload: dict[str, Any]) -> None:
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
    real = _looks(folder, orders, told)
    payload: dict[str, Any] = {}
    if not (orders.dir / "film.reserve").exists():  # an order that was sent has its files already
        guide, *stills = map(upload, (folder / "guide.mp4", *(result(folder, name, "*.png") for name in real)))
        keyframes = [{"image_url": url, "time": second} for url, second in zip(stills, PICTURES.values(), strict=True)]
        payload = {"video_url": guide, "reference_image_url": stills[0], "keyframes": keyframes}
    _render(orders, {**payload, "prompt": SHOT.format(**told)})
    shutil.copy(folder / f"{real[0]}.jpg", folder / "film.jpg")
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
