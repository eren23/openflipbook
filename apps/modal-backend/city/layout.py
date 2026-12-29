"""The plan of a new place, made before anybody paints it: one question to a language model, and the answer has every wall, street and building with its position in meters.

x: meters to the east, y: meters to the north, [0, 0]: the middle of the place. The painter hangs in the south and looks north and down.
"""

import math
from typing import Any

from city.reader import LIST, STYLES, TEXT_, one_of, words

GROUNDS = {
    "grass": "#9db36a",
    "sand": "#e3c792",
    "earth": "#b99a70",
    "snow": "#eef2f5",
    "stone": "#c9bda6",
    "rock": "#a39687",
    "field": "#cdbb62",
    "garden": "#86ab5b",
    "forest": "#5f7d4a",
    "palms": "#a9ad68",
    "firs": "#4f6f57",
}
STEEP = {
    "gentle": 0.35,
    "steep": 0.9,
    "cliff": 5.0,
}  # meters up on each meter from the foot to the top
FORMS = {
    "box": "a block with a flat top",
    "gable": "a roof with a ridge along its longer side",
    "pyramid": "a roof or a body with four sides and one point",
    "cylinder": "round, as wide at the top as at the foot",
    "cone": "round, with one point",
    "dome": "half of a ball",
    "arch": "a wall with one arched opening in the middle of its width",
    "steps": "stairs over the whole width. They rise from the front to the back",
}
WILD = {  # what no mason builds (wild.py)
    "crown": "the leaves or the blossoms of a tree as one round cloud. Its trunk is a cylinder below it",
    "rock": "a natural stone that nobody cut: a boulder, a standing stone, a cliff",
    "needles": "a bunch of sharp points of different heights: ice, crystals, thorns",
    "rings": "a round body of steps that get narrower to its top",
    "flag": "a pole with a cloth at its top. width: of the cloth, height: of the pole",
    "lamp": "a glass body with a light in it, that shines by day and by night",
    "disk": "a round disk that stands upright and looks to the front: a clock, a round window",
    "wheel": "a mill wheel with spokes. It stands upright and looks to the front",
    "sails": "the four sails of a windmill around one axle. They stand upright and look to the front. width, height: from tip to tip",
    "ball": "a whole ball",
    "beast": "a statue of an animal that stands on four legs and looks to the front: a lion, a horse, a bull. depth: its length",
    "figure": "a statue of a person who stands and looks to the front",
}
FLAT = {
    "door": "a door or a gate, flat on a wall of a box, a cylinder or a dome, 1.4 to 5 m wide and 2.4 to 6 m high"
}
NUMBER = {"type": "number"}
LONG = {"x, y": 2, "width, depth, height": 3}  # lists that have this many numbers
MANY, FAR = 400, 2000.0  # no other list is longer than this, and no number is larger
AT = {"type": "array", "items": NUMBER, "description": "x, y"}
LINE = {"type": "array", "items": AT}


def many(*names: str, **more: dict) -> dict:
    return {"type": "array", "items": words(*names, **more)}


SCHEMA = words(
    "idea",
    "title",
    "intro",
    "medium",
    ground=one_of(list(GROUNDS)),
    waters=many(
        "name",
        "look",
        "color",
        kind=one_of(["sea", "lake", "river"]),
        line=LINE,
        wide=NUMBER,
    ),
    hills=many(
        "name",
        "look",
        ground=one_of(list(GROUNDS)),
        outline=LINE,
        high=NUMBER,
        side=one_of(list(STEEP)),
    ),
    zones=many(kind=one_of(list(GROUNDS)), outline=LINE),
    walls=many(
        "name",
        "look",
        "color",
        line=LINE,
        closed={"type": "boolean"},
        high=NUMBER,
        gates=many("name", at=AT, wide=NUMBER),
    ),
    streets=many("name", line=LINE, wide=NUMBER),
    squares=many("name", outline=LINE),
    landmarks=many(
        "name",
        at=AT,
        turn=NUMBER,
        parts=many(
            "color",
            form=one_of([*FORMS, *WILD, *FLAT]),
            at=AT,
            size={"type": "array", "items": NUMBER, "description": "width, depth, height"},
            up=NUMBER,
            turn=NUMBER,
        ),
        look=TEXT_,  # after the parts, because it describes them
    ),
    districts=many(
        "name",
        "look",
        "wall_color",
        "roof_color",
        style=one_of(STYLES),
        walls=one_of(["plaster", "timber beams", "stone", "brick", "planks"]),
        outline=LINE,
        floors=NUMBER,
        roof=one_of(["pitched", "flat", "dome"]),
        dense=NUMBER,
    ),
    bridges=many("name", "look", "color", ends=LINE, wide=NUMBER),
    piers=many(ends=LINE, wide=NUMBER),
    ships=many(at=AT, turn=NUMBER, long=NUMBER),
    names=words(first=LIST, last=LIST, streets=LIST),
    style=one_of(STYLES),
    street_ground=one_of(["stone", "sand or earth", "grass"]),
    house_walls=TEXT_,
    house_roofs=TEXT_,
)
WHO = "You plan places before somebody paints them."
TEXT = """A painter paints this place exactly after your plan, and then people walk through it. So plan it like a real place, as a map from straight above, with each position in meters.

The place: {text}

Positions
- x: meters to the east. y: meters to the north. [0, 0] is the middle of the place.
- The painter hangs in a balloon in the south and looks north and down at 38 degrees. The picture shows about 310 m of the width at the front (y = -140), 400 m in the middle and 550 m at the back (y = 250).
- All that people built lies together between x = -170 and 170 and between y = -115 and 190. Land, water, hills, forests and deserts go on beyond the picture: draw them until x = -400 and 400, and until y = -300 and 600.
- Outlines and lines are lists of points. An outline is closed by itself. Use enough points for shapes that look grown and not like a grid: a coast has 8 to 20 points, a city wall 7 to 14.

Sizes: a house is 7 to 11 m wide, and each floor is 3 m high. A main street is 7 to 10 m wide, a square 25 to 50 m. The largest building is 30 to 70 m wide, and its highest part is 35 to 70 m high. A small special thing (well, fountain, statue, lamp, market stall) is 2 to 8 m wide.

Plan in this order
1. idea: two sentences. What is this place, why did people settle at this spot (water, trade, defense), and what will a visitor never forget? Choose one strong idea and not the first cliche.
2. The land: ground (what lies nearly everywhere), waters, hills, then zones on it (the later one lies on top). A sea or a lake has an outline in "line" and wide = 0. A river has its middle line and its width. A hill has its foot as its outline, and high is the height of its flat top above the land around it. Its side is gentle, steep or a cliff. A mountain is a large outline with a great height: its sides meet before they reach it. A hill in the water is an island. Zones do not repeat the hills.
3. Walls, when the place needs one: the line of its middle. A tower stands at each point of the line. Each gate lies on the line between two points, where a street goes through.
4. Streets and squares: each gate, square, bridge, pier and landmark lies at a street. All streets hang together. They bend a little, as old streets do. The most important street leads from the main gate or from the harbor to the main landmark. A street climbs a hill in long bends: it needs 5 m of way for each meter up.
5. Landmarks: 8 to 14, each with another outline against the sky, the main one first. Small special things count too. at: the middle of its foot. turn: 0 = its front looks south to the painter, 90 = east, 180 = north, 270 = west. Most fronts look south, southeast or southwest, so that the painter sees them. It stands on a square or beside a street, never on it, and never in water.
   parts: 3 to 14 simple bodies that together give its true outline, from large to small. at and turn are counted from the middle of the landmark, before the landmark itself is turned: x to its right side when you look at it from the front as the painter does, y to its back. up: height of the lower side of the part above the ground. A roof lies exactly on the block under it: its up is the up of the block plus the height of the block, and it is as wide as the block. Trees, natural stones, ice, lamps, flags, mill wheels, sails and statues have forms of their own: never build them from blocks or balls. A castle or a palace carries flags. Each building that people can enter has a door at the foot of its front wall, also when an arch, a porch or stairs lead to it: visitors walk through it into a hall.
   look: at most 40 words, written after the parts. The painter gets your blocks as a picture, and these words. He believes the words more than the blocks, so both must say the same: what each part is, where it is, its material and its color, and the way in. Name nothing that has no part. Use no word that can mean another form: from "an open-air wardrobe" he paints open doors, and from "a round-cosy porch" a round door. Say it when a door is closed or a roof is flat.
6. Districts: 2 to 6 outlines that fill all land between the streets with ordinary houses. They may lie over streets, squares and landmarks: the houses keep free of them. dense: 0.3 for loose houses with gardens to 1 for closed rows. walls: what most walls of its houses are made of. Mud, clay and lime are plaster. Brick is only burnt red brick.
7. bridges: one for each place where a street crosses water, with its two ends on land. piers begin on land and end in the water. ships lie in the water.

What the painter sees: a thing hides the ground directly north of it, for 1.3 times its height. So high things stand in the north or have free ground or low houses in the south of them. No landmark stands in front of another one.

Colors are codes like "#d8b27a". look: shape, material and colors, without the name. Only a landmark needs more than 16 words. Neighbors have different colors.
house_walls, house_roofs: material and color of the usual house, at most 8 words. style: the kind of houses that fits best.
medium: how the picture is painted, at most 14 words. When the text above says it, it stays so.
title: the name of the place, 1 to 3 words. intro: one sentence of at most 22 words that makes a visitor curious.
names: for the people and streets of this place. first: 30 first names. last: 24 family names. streets: 20 more names of streets.
When the text above names a thing, it keeps this name. A place that people know keeps its landmarks, their names and what makes them recognizable. All other names are your own. Each of these says what the thing is, for example "Heron Gate".

The forms of the parts: {forms}."""


def question(text: str) -> str:
    return TEXT.format(
        text=text, forms=". ".join(f"{k}: {v}" for k, v in {**FORMS, **WILD, **FLAT}.items())
    )


def complete(value: Any, shape: dict = SCHEMA) -> Any:
    """The answer of a language model, in the shape of the question. A part that is missing or that has another type becomes empty."""
    kind = shape["type"]
    if kind == "object":
        had = value if isinstance(value, dict) else {}
        return {k: complete(had.get(k), one) for k, one in shape["properties"].items()}
    if kind == "array":
        rows, long = (
            value if isinstance(value, list) else [],
            LONG.get(shape.get("description", "")),
        )
        out = [complete(v, shape["items"]) for v in rows[: long or MANY]]
        return out + [0.0] * ((long or 0) - len(out))
    if kind == "number":
        number = isinstance(value, int | float) and math.isfinite(value)
        return max(-FAR, min(FAR, float(value))) if number else 0.0
    if kind == "boolean":
        return value is True
    text = value if isinstance(value, str) else ""
    return text if text in shape.get("enum", (text,)) else shape["enum"][0]
