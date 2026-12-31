"""python -m providers.walk_film <folder>: makes a film from the pictures of a walk.

The web server has joined the pictures to two gray films, the guides, which show only shapes and movement. Both start at the middle picture: guide 1 goes back to the start of the walk, guide 2 goes on to its end. A vision model says what the walk shows, an image model turns three of its pictures into real ones, and a video model gives both guides the look of these pictures. At the end the web server turns the first half around and joins the halves.
Each order is sent once (city/orders.py), so the same folder can run again: it goes on after the last answer.
This file is not in city/, because each change there marks every saved place as old.

take.json, guide-1.mp4, guide-2.mp4, first.jpg, middle.jpg, last.jpg -> film-1.mp4, film-2.mp4, film.jpg, answer.json
"""

import json
import shutil
import sys
import time
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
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
RENDERER, HALF_UNITS = "lightricks/ltx-2.5/layout-to-render", 3.22 * 4 / 3  # 193 pictures are 3.22 seconds, and 1080 lines cost 4/3 of the usual price
TRY_USD, FILM_USD = Decimal("0.17"), Decimal("1.29")  # at most for one real picture with its check, and for both halves of the film
PICTURES = ("first", "middle", "last")  # these pictures of the walk become real ones
# The video model holds only the look of the picture that it starts from. What comes later gets new colors and parts. So both halves start in the middle, where nothing is far away, and end after 3.2 seconds. Their words, and the picture at their end:
HALVES, END = {1: ("back", "first"), 2: ("on", "last")}, 3.2

WORDS = words("light", "back", "on", first=LIST, middle=LIST, last=LIST)
QUESTION = """These three pictures show one walk through a place as a simple 3D view: the first moment, the middle and the end. A film crew builds the place for real and films the same walk. Your words tell the crew what the simple shapes really are.

The place: {place}. The way: from {start} to {goal}. The time: {hour}.
The crew does not know these names, so say what a thing looks like. Large things in the first picture: {first}. In the middle: {middle}. At the end: {last}.

light: the light of the first picture in 3 to 10 words. It fits the time and the weather above, for example "warm late afternoon light" or "grey morning light with soft rain".
first, middle, last: 3 to 8 short lines about each picture, from near to far. One line for each thing, or group of equal things, that fills much of the picture: its material, color and form, how many there are, and where it stands (left, right, in the middle, behind what). One line for the ground. One line for the people, if there are some: what they wear and what they do. Give the number where somebody could build too many. Also say what a thing does not have if a builder would add it, for example "flat at the top, without battlements". A thing that two pictures show gets the same words in both.
back, on: the crew films the walk in two shots. Both start at the middle picture, and the camera crew sees only this picture and your sentences. back goes from the middle back to the start of the walk, and the camera moves backward, so the things of the first picture come into view from both sides, near the camera. Begin it with "The camera moves slowly backward, away from". on goes from the middle to the end. Begin it with "The camera moves on". Each one has two to four sentences with 60 to 100 words, in the present tense. First say in a few words what the middle shows. Then give each large thing that comes into view later its material, its form, the color of each part (wall, roof, door, clock, cloth) and what lies or stands on it, as in your lines for the first picture (back) or the last one (on). If there are people, say what they wear, that they are real people with natural faces, and that they only stand, talk and walk.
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

# The model follows the picture at the end only a little. So the words name the colors and parts of what comes into view. A word for the guide, like clay or 3D, would bring its look into the film.
SHOT = """A live-action film, shot on location in {light}. One smooth steadicam shot at the height of a person. {way} Real worn stone, wood and cloth. Steady camera, no cuts. No text."""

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


def _looks(folder: Path, orders: Orders, told: dict[str, Any]) -> dict[str, str]:
    """The real pictures of the walk. Each one leaves enough money for the later ones and for the film."""
    real: dict[str, str] = {}
    for left, name in zip((2, 1, 0), PICTURES, strict=True):
        real[name] = _look(folder, orders, told, name, [*real.values()], orders.limit - FILM_USD - left * TRY_USD)
    return real


def _render(orders: Orders, name: str, payload: dict[str, Any]) -> None:
    """A half of the film takes some minutes. If the line breaks for a moment in this time, the same order is asked for again."""
    for wait in (5, 30, 120):
        try:
            orders.order(name, RENDERER, payload, units=HALF_UNITS)
            return
        except httpx.HTTPError:
            if not (orders.dir / f"{name}.ticket").exists():
                raise
            time.sleep(wait)
    orders.order(name, RENDERER, payload, units=HALF_UNITS)


def _half(folder: Path, orders: Orders, upload: Callable[[Path], str], told: dict[str, Any], real: dict[str, str], n: int) -> None:
    name, (way, end) = f"film-{n}", HALVES[n]
    payload: dict[str, Any] = {}
    if not (orders.dir / f"{name}.reserve").exists():  # an order that was sent has its files already
        pictures = (result(folder, real[picture], "*.png") for picture in ("middle", end))
        guide, middle, last = map(upload, (folder / f"guide-{n}.mp4", *pictures))
        keyframes = [{"image_url": middle, "time": 0.0}, {"image_url": last, "time": END}]
        payload = {"video_url": guide, "reference_image_url": middle, "keyframes": keyframes}
    _render(orders, name, {**payload, "prompt": SHOT.format(light=told["light"], way=told[way])})
    shutil.copy(result(folder, name, "*.mp4"), folder / f"{name}.mp4")


def _film(folder: Path, orders: Orders, upload: Callable[[Path], str]) -> None:
    about = json.loads((folder / "take.json").read_text())["about"]
    pictures = [folder / f"{name}.jpg" for name in PICTURES]
    told = json.loads(orders.ask("words", READER, _question(about), pictures, schema=WORDS, effort="low", reserve_usd=ASK_USD))
    real = _looks(folder, orders, told)
    shutil.copy(folder / f"{real['first']}.jpg", folder / "film.jpg")
    with ThreadPoolExecutor() as pool:  # at the same time, because each half takes minutes
        halves = [pool.submit(_half, folder, orders, upload, told, real, n) for n in HALVES]
    for half in halves:
        half.result()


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
    for n in HALVES:
        shutil.copy(folder / f"guide-{n}.mp4", folder / f"film-{n}.mp4")
    shutil.copy(folder / "first.jpg", folder / "film.jpg")
    _write(folder, {"state": "filmed", "message": "", "again": False, "spent_usd": "0.00"})


def main(argv: Sequence[str]) -> None:
    *flags, folder = argv
    (free if flags == ["--free"] else run)(Path(folder).resolve())


if __name__ == "__main__":
    main(sys.argv[1:])
