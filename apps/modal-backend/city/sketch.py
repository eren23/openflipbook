"""python -m city.sketch <folder>: first the drawing of a planned place, and when a painter was there, the look at the painting.

layout.json (the answer to layout.question) -> draft.json, above.jpg, view.png, page.json
painted -> city.jpg. The exit code says if the painter kept every position.

It runs as its own process, because a drawing needs 2 GB for some seconds.
"""

import json
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from city import drafted, layout, pictures
from city.planned import Planned, draft

MOVED = 3  # exit code: the painting shows the things at other positions
FEWEST = {"landmarks": 3, "streets": 1}  # with less than this it is no place to walk in
SMALLEST = 5  # thousandths of the picture. A smaller thing is hidden


def _places(place: Planned, own: np.ndarray) -> list[dict]:
    """The named things for the list of places in the app: what they look like, and their box as shares of the picture."""
    out: dict[str, dict] = {}
    for t in drafted.things(place, own):
        x0, y0, x1, y1 = (v / 1000 for v in t["box"])
        if not t["name"] or min(x1 - x0, y1 - y0) * 1000 < SMALLEST:
            continue
        box = {"x_pct": x0, "y_pct": y0, "w_pct": x1 - x0, "h_pct": y1 - y0}
        row = {"kind": "place", "name": t["name"], "appearance": t["look"], "bbox": box}
        out.setdefault(t["name"], row)
    return list(out.values())


def _page(place: Planned, own: np.ndarray) -> dict[str, Any]:
    """What the app shows and saves with the picture."""
    plan = place.plan
    facts = [f"{m['name']}: {m['look']}" for m in place.marks]
    houses = " ".join(f"{d['name']}: {d['look']}." for d in place.parts)
    return {
        "title": plan["title"],
        "text": f"{plan['idea']}\nLandmarks: {'. '.join(facts)}.\n{houses}\nPainted as {plan['medium']}.",
        "facts": facts,
        "wish": pictures.wish(place),
        "places": _places(place, own),
    }


def draw(folder: Path) -> None:
    plan = layout.complete(json.loads((folder / "layout.json").read_text()))
    if few := [k for k, n in FEWEST.items() if len(plan[k]) < n]:
        raise ValueError(f"This plan has too few {' and '.join(few)}.")
    numbers = draft(plan)
    place = Planned(numbers)
    view, own = pictures.view(place)
    Image.fromarray(view).save(folder / "view.png")
    Image.fromarray(pictures.above(place)[0]).save(folder / "above.jpg", quality=90)
    (folder / "page.json").write_text(json.dumps(_page(place, own)))
    (folder / "draft.json").write_text(json.dumps(numbers))


def look(folder: Path) -> bool:
    """Writes the painting in the size of the drawing. True: everything stands where the drawing has it."""
    view = np.asarray(Image.open(folder / "view.png").convert("RGB"))
    with Image.open(folder / "painted") as im:
        size = view.shape[1::-1]
        picture = im.convert("RGB")
        picture = (
            picture if picture.size == size else picture.resize(size, Image.Resampling.LANCZOS)
        )
    picture.save(folder / "city.jpg", quality=95, subsampling=0)
    return pictures.kept(view, np.asarray(picture))


def main(argv: Sequence[str] = ()) -> int:
    args = list(argv) or sys.argv[1:]
    if len(args) != 1:
        print("usage: python -m city.sketch <folder>", file=sys.stderr)
        return 2
    folder = Path(args[0])
    if not (folder / "draft.json").exists():
        draw(folder)
    if (folder / "painted").exists():
        return 0 if look(folder) else MOVED
    return 0


if __name__ == "__main__":
    sys.exit(main())
