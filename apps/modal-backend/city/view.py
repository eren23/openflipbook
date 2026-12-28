"""Chooses the picture that gets built.

A picture that shows a place from above at an angle stays as it is. A map with symbols, a plan or a view from the ground shows too little of the buildings. So one order paints the same place again, as a landscape.

city.png -> view.json. After a new picture, map.png is the one that the app sent, and city.png is the new one.
"""

import json
import shutil
from pathlib import Path

from PIL import Image

from city import HIGH, LAND
from city.clean import MODEL
from city.orders import OrderError, Orders, png, result

LOOKER = "google/gemini-3.7-flash"
LONG = 1664  # pixels of the longer side of a new picture
KINDS = {
    "landscape": "one place seen from above at an angle. The buildings show their roofs and also their walls, and houses, trees and hills have their true size next to each other",
    "map": "a map, a plan or a view from straight above: symbols, several towns, only roofs or outlines, or buildings that are much too large for the distance between them",
    "ground": "a place outdoors, seen from the ground or from a little above it, with a horizon",
    "inside": "a room, or another place with a ceiling",
    "none": "no place: a thing, a person, an animal, a text, a chart",
}
NO = {
    "inside": "This picture shows the inside of a place. Choose a picture that shows a place from outside.",
    "none": "This picture shows no place. Choose a map, a town or a landscape.",
}
LOOK = "Which kind of picture is this? Letters, a frame and a legend do not count.\n" + "\n".join(
    f"- {k}: {v}" for k, v in KINDS.items()
)
FORM = {
    "type": "object",
    "additionalProperties": False,
    "required": ["kind"],
    "properties": {"kind": {"type": "string", "enum": list(KINDS)}},
}
TEXT = f"""This picture shows a place or a land. Paint it again as one real landscape: the same place, {HIGH}

Position: each place stays where it is in this picture. What is left stays left, and what is at the top stays at the top. The coast, rivers, roads and bridges keep their course.
{LAND.format(style="the same way of drawing and the same colors as in this picture")}"""
NAMED = "\n\nThese places are known by name. Each one must be there, at its position, and easy to recognize:\n"


class NoPlace(OrderError):
    """Nobody can build a place from this picture."""


def middle(box: list[float]) -> tuple[float, float]:
    return (box[0] + box[2]) / 2, (box[1] + box[3]) / 2


def order(places: list[dict]) -> str:
    """The text of the order for a new picture. places: what the app knows in the old one, with boxes as shares of it."""
    lines = [
        f"- {p['name']}: {x:.0%} from the left, {y:.0%} from the top"
        for p in places
        for x, y in [middle(p["box"])]
    ]
    return TEXT + NAMED + "\n".join(lines) if lines else TEXT


def paint(folder: Path, orders: Orders, places: list[dict]) -> Path:
    im = Image.open(folder / "map.png")
    wide, high = (round(v * LONG / max(im.size)) // 16 * 16 for v in im.size)
    orders.order(
        "view",
        MODEL,
        {
            "prompt": order(places),
            "image_urls": [png(folder / "map.png")],
            "image_size": {"width": wide, "height": high},
            "output_format": "png",
            "seed": 7,
            "num_images": 1,
        },
        units=0.16,
    )
    return result(folder, "view", "*.png")


def choose(folder: Path, orders: Orders, places: list[dict]) -> None:
    """Leaves the picture that gets built in city.png."""
    old = folder / "map.png"
    seen = old if old.exists() else folder / "city.png"
    begun = any((folder / n).exists() for n in ("city-4x.png", "orders/big.reserve"))
    if begun and not old.exists():  # by an older builder: its paid answers belong to this picture
        kind = "landscape"
    else:
        kind = json.loads(
            orders.ask("look", LOOKER, LOOK, [seen], 4000, FORM, effort="low", reserve_usd="0.03")
        )["kind"]
    if kind in NO:
        raise NoPlace(NO[kind])
    if kind != "landscape":
        if not old.exists():
            shutil.copy(folder / "city.png", folder / "map.tmp")
            (folder / "map.tmp").replace(old)
        Image.open(paint(folder, orders, places)).convert("RGB").save(folder / "city.png")
    (folder / "view.json").write_text(json.dumps({"kind": kind}))


def moved(places: list[dict], things: list[dict]) -> list[list[float]]:
    """Where a known place was in the picture of the app, and where it is in the new one: x, y, x, y as shares."""
    now = {
        t["name"]: middle([v / 1000 for v in t["box"]]) for t in things if t["kind"] != "lettering"
    }
    return [
        [round(v, 3) for v in (*middle(p["box"]), *now[p["name"]])]
        for p in places
        if p["name"] in now
    ]
