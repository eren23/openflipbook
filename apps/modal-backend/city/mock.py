"""python -m city.mock <folder>: the builder of the free test stack. The real steps do their work, and nobody is asked or paid.

A place with a plan is built from its own plan. For another picture the ready answers of a small made-up town are used.
"""

import json
import sys
from collections.abc import Sequence
from pathlib import Path

from PIL import Image

from city import drafted, small, steps


def _enlarge(folder: Path) -> None:
    """The only paid order of a place with a plan: a larger copy of its picture."""
    im = Image.open(folder / "city.png")
    im.resize((im.width * 4, im.height * 4), Image.Resampling.BICUBIC).save(folder / "city-4x.png")


def _answers(folder: Path) -> None:
    """The picture and the names that the app sent do not count: the ready answers belong to another place."""
    folder.mkdir(parents=True, exist_ok=True)
    file = folder / "job.json"
    new = {"id": folder.name, "name": "", "max_usd": "2.00"}
    job = json.loads(file.read_text()) if file.exists() else new
    file.write_text(json.dumps({**job, "places": []}))
    small.write(folder)


def run(folder: Path) -> int:
    folder = Path(folder).resolve()
    if not (folder / "out" / "city.json").exists():
        (_enlarge if drafted.planned(folder) else _answers)(folder)
    return steps.run(folder, http=None)


def main(argv: Sequence[str] = ()) -> int:
    args = list(argv) or sys.argv[1:]
    if len(args) != 1:
        print("usage: python -m city.mock <folder>", file=sys.stderr)
        return 2
    return run(Path(args[0]))


if __name__ == "__main__":
    sys.exit(main())
