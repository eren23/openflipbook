"""python -m city.mock <folder>: the builder of the free test stack. The real steps do their work, and nobody is asked or paid.

A place with a plan is built from its own plan. For another picture the ready answers of a small made-up town are used.
The folder of a view (plate.py) gets a painter with a brush. In a place or a view that is called "moved wall" this painter moves a wall.
"""

import json
import sys
from collections.abc import Sequence
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as nd

from city import drafted, plate, small, steps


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


def brushed(view: Image.Image) -> Image.Image:
    """The view with the strokes of a brush."""
    p = nd.median_filter(np.asarray(view.convert("RGB")), (3, 3, 1)).astype(float)
    strokes = nd.gaussian_filter(np.random.default_rng(7).normal(size=p.shape[:2]), (1, 5))
    return Image.fromarray(np.clip(p + 25 * strokes[..., None], 0, 255).astype(np.uint8))


def moved(view: Image.Image) -> Image.Image:
    """A painter who does not keep the shape: the right half stands somewhere else."""
    p = np.array(brushed(view))
    half = p[:, p.shape[1] // 2 :]
    half[:] = np.roll(half, p.shape[1] // 40, axis=1)
    return Image.fromarray(p)


def _view(folder: Path) -> int:
    job = json.loads((folder.parent.parent / "job.json").read_text())
    names = f"{job['name']} {folder.name}".lower().replace("-", " ")
    work = moved if "moved wall" in names else brushed
    return plate.run(folder, lambda *_: work(Image.open(folder / "full.png")))


def run(folder: Path) -> int:
    folder = Path(folder).resolve()
    if (folder / "take.json").exists():
        return _view(folder)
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
