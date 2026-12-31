"""One question to a vision model about a painted place: what stands where, which names are written in the picture, and how the usual house looks.

city.png -> city-4x.png (one order), then plan.json (one question).
Everything that a special place needs comes from this answer. No code knows a single place.
"""

import json
import math
import shutil
from pathlib import Path

from PIL import Image

from city.cutter import same
from city.orders import Orders, png, result

MODEL = "anthropic/claude-opus-5.6"
KINDS = {
    "landmark": "each large or striking building, at most 12, the most striking first. Buildings that stand together inside one outline are one entry",
    "wall tower": "each tower of the city wall, one entry for each, also towers at the front that have the same color as the wall",
    "gate": "each opening in the city wall for a road or for water",
    "bridge": "each bridge",
    "stall": "each market stall, tent or awning, one entry for each",
    "square": "a paved or open place between the houses with its own shape",
    "small building": "a small special building or thing that is no ordinary house: kiosk, small tower, fountain, statue, well, crane",
    "terrace": "a garden or field that rises in steps",
    "park": "a lawn, a garden or a group of trees with a clear edge",
    "hill": "a hill, rock or cliff with buildings on it, or a rock in the water",
    "boat": "each boat or ship",
    "pier": "each pier, jetty, wharf, mole or breakwater, also the one that a building stands on",
    "district": "a part of the town that has a name in the picture, or whose houses look clearly different from the others (color, density, state)",
    "village": "a group of houses outside the city wall",
    "field": "fields or farm land",
    "lettering": "printed on the picture and no part of the place: each label, legend, banner, compass, frame",
}
LIKE = [
    "tower",
    "lighthouse",
    "windmill",
    "dome hall",
    "town hall",
    "temple",
    "church",
    "market hall",
    "theater",
    "library",
    "hall",
    "glasshouse",
    "castle",
    "bath house",
    "aqueduct",
    "warehouse",
    "garden",
    "shipyard",
    "crane",
    "fountain",
    "well",
    "gatehouse",
    "statue",
    "none",
]
STYLES = [
    "old town",
    "villas",
    "court",
    "temples",
    "counting houses",
    "halls",
    "by the wall",
    "harbor",
    "market",
    "works",
    "farms",
    "playhouses",
    "town",
    "weavers",
    "riverside",
    "damp",
    "cottages",
    "slum",
    "sunny",
]
SIDES = ["down", "left", "right", "up", "unclear"]
TREES = ["round", "pointed", "palms", "mixed", "none"]
BOX = {
    "type": "array",
    "items": {"type": "integer"},
    "description": "left, top, right, bottom, each from 0 to 1000",
}
TEXT_ = {"type": "string"}
LIST = {"type": "array", "items": TEXT_}


def words(*names: str, **more: dict) -> dict:
    return {
        "type": "object",
        "additionalProperties": False,
        "required": [*names, *more],
        "properties": {**dict.fromkeys(names, TEXT_), **more},
    }


def one_of(values: list) -> dict:
    return {"type": "string", "enum": values}


SHOPS = [  # the page has rooms for these (inside.mjs)
    "baker",
    "potter",
    "chandler",
    "tailor",
    "smith",
    "tavern",
    "butcher",
    "cobbler",
    "bookseller",
    "grocer",
    "clockmaker",
    "candle maker",
]
NAMES = words(
    first=LIST,
    last=LIST,
    streets=LIST,
    trades={"type": "array", "items": words("name", like=one_of(SHOPS))},
    talk=LIST,
)
FOLK = """trades: 12 kinds of shops that fit this place, its ground, water and climate. name: what people call the keeper, 1 to 3 words in small letters, for example "net mender". like: the usual shop that has the same things in it.
talk: 24 short sentences that the people here say to a visitor, each with at most 12 words: about the weather, their work, the landmarks, a worry, a small secret. Each one fits only this place. No names of persons."""
SCHEMA = words(
    things={
        "type": "array",
        "items": words(
            kind=one_of(list(KINDS)),
            name=TEXT_,
            look=TEXT_,
            like=one_of(LIKE),
            style=one_of([*STYLES, "none"]),
            front=one_of(SIDES),
            call=TEXT_,
            box=BOX,
        ),
    },
    circles={"type": "array", "items": words("what", box=BOX)},
    houses={"type": "array", "items": BOX},
    trees={"type": "array", "items": BOX},
    mountains={"type": "array", "items": BOX},
    place=words(
        "title",
        "intro",
        "wall",
        "water",
        "house_walls",
        "house_roofs",
        "streets",
        view=one_of(["straight down", "at an angle", "from the street"]),
        drawn=one_of(["ink drawing on paper", "painting", "photo or 3d picture"]),
        wall_kind=one_of(["closed ring", "wall with open sides", "none"]),
        wall_top=one_of(["battlements", "roof", "plain", "none"]),
        water_kind=one_of(["river", "sea", "lake", "river and sea", "none"]),
        style=one_of(STYLES),
        floors={"type": "integer"},
        roof_shape=one_of(["pitched", "flat"]),
        street_ground=one_of(["stone", "sand or earth", "grass", "bare paper"]),
        outside=one_of(["fields", "sea", "forest", "desert", "bare paper", "clouds"]),
        inside=BOX,
        tree_shape=one_of(TREES),
        forest_shape=one_of(TREES),
        sun_from=one_of(["left", "right", "behind the viewer", "ahead", "unclear"]),
        hour={"type": "integer"},
    ),
    names=NAMES,
)
TEXT = (
    """This is a picture of a whole place. A program will build it as a 3D world, so it needs every special thing with its place in the picture. Do not list ordinary houses, single trees or streets.

Kinds of things:
"""
    + "\n".join(f"- {k}: {v}" for k, v in KINDS.items())
    + """

For each thing:
- box: tight around the visible part of the thing itself, without its label. The box of a building holds the building alone, not the wharf, quay, terrace or garden that it stands on. left, top, right, bottom, as whole numbers from 0 to 1000 of the width and the height of the picture.
- name: the name that is written for it in the picture, in normal upper and lower case, else an empty string. For lettering: the text itself.
- look: shape, material and colors in at most 12 words, without the name.
- like: the usual kind of building that is nearest to it, for landmarks and small buildings, else "none".
- style: for districts and villages the style of the houses that fits best, else "none".
- front: the side of the picture that its main entrance looks to, else "unclear".
- call: for each landmark, gate, bridge, square, park, district and village without a written name: what the people there call it, in at most 3 words. The name says what the thing is, like "Gull Bridge" for a bridge. Else an empty string.
Go around the picture once in the order of a clock for the towers of the wall, so that none is missing and none is there twice. Do not invent anything that you cannot see.

circles: up to 8 things that are round in the world and lie flat (round plaza, rim of a round building, round tower top, pond), with the box of the whole ellipse. Not the compass or other lettering.
houses: the boxes of 10 single ordinary houses whose foot nobody hides: 5 from the far part of the place and 5 from the near part.
trees: the boxes of up to 6 single trees of the usual size, each from its foot to its top: from the edge of the dense forest when there is one. An empty list when no tree can be seen alone.
mountains: up to 40 boxes, one for each single mountain, peak or hill without buildings, from its foot to its top, the nearest first. An empty list when the land is flat.

place:
- title: the name of the whole place when the picture gives it, else a plain name of 2 to 4 words for what you see. intro: one sentence of at most 22 words that makes a visitor curious, only from what you see.
- wall, water, house_walls, house_roofs, streets: material and color of each in at most 8 words, "none" if there is none.
- inside: the box of the painted land itself: without a painted frame, paper edge or title bar around it, and without sky above it. 0, 0, 1000, 1000 when the picture has none of these.
- tree_shape: the shape of single trees in and near the town. forest_shape: the shape of the trees in the dense forest. "none" when there are no such trees.
- floors: floors of the usual house. roof_shape: "flat" only when most of the usual houses have a flat roof that one can stand on. hour: the hour of the day (0 to 23) that fits the light, 13 when the picture has no special light.

names: for the people and the streets of this place. They fit its climate, its buildings and the names that are written in the picture, and they come from no book, film or game.
- first: 40 first names. last: 30 family names. streets: 24 names of streets, the main street first.
"""
    + FOLK
)


KNOWN = """

People already know these places of the picture by name. Each one that you can see must be in your answer once, as its own entry, with exactly this name:
"""


MOVED = "The picture was painted after a map. The boxes are from the map, and each place can have moved a little.\n"


def question(places: list[dict], moved: bool = False) -> str:
    """places: what the app knows in this picture, with boxes as shares of it. moved: the boxes belong to the map that the picture was painted after."""
    lines = [f"- {p['name']}: {[round(v * 1000) for v in p['box']]}" for p in places]
    return TEXT + KNOWN + MOVED * moved + "\n".join(lines) if lines else TEXT


def named(things: list[dict], places: list[dict], least: float = 0.35) -> list[dict]:
    """The app and the builder must call a place by the same name: a thing in the box of a known place takes its name. The best pair comes first. A thing without a name gets the one that the model made for it."""
    used = {t["name"] for t in things}
    pairs = [
        (same(t["box"], [v * 1000 for v in p["box"]]), i, p["name"])
        for p in places
        for i, t in enumerate(things)
        if t["kind"] != "lettering" and p["name"] not in used
    ]
    new: dict[int, str] = {}
    for share, i, name in sorted(pairs, reverse=True):
        if share >= least and i not in new and name not in new.values():
            new[i] = name
    return [
        {k: v for k, v in t.items() if k != "call"}
        | {"name": new.get(i) or t["name"] or t.get("call", "")}
        for i, t in enumerate(things)
    ]


def enlarge(folder: Path, orders: Orders) -> tuple[int, int]:
    """Four times the size without a change of form, and smaller copies for the questions."""
    big = folder / "city-4x.png"
    if not big.exists():
        with Image.open(folder / "city.png") as small:
            started = math.ceil(small.width * small.height / 1e6)  # megapixels that are billed
        orders.order(
            "big",
            "bria/upscale/image/exact",
            {"image_url": png(folder / "city.png"), "upscale_factor": 4, "output_format": "png"},
            units=started,
        )
        shutil.copy(result(folder, "big", "*.png"), big)
    im = Image.open(big).convert("RGB")
    for wide, file in ((2576, "city-2k.jpg"),):
        if not (folder / file).exists():
            im.resize((wide, round(im.height * wide / im.width)), Image.Resampling.LANCZOS).save(
                folder / file, quality=93
            )
    return im.size


def read(folder: Path, orders: Orders, places: list[dict], moved: bool = False) -> None:
    """The answer of the model goes to plan.json."""
    answer = orders.ask(
        "plan",
        MODEL,
        question(places, moved),
        [folder / "city-2k.jpg"],
        max_tokens=24000,
        schema=SCHEMA,
        effort="medium",
        reserve_usd="0.45",
    )
    plan = json.loads(answer)
    plan["things"] = named(plan["things"], places)
    (folder / "plan.json").write_text(json.dumps(plan, indent=1))
