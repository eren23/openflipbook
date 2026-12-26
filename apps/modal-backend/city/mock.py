"""python -m city.mock <folder>: the builder of the free test stack. The real steps build a small made-up town, and nobody is asked or paid."""

import json
import sys
from collections.abc import Sequence
from pathlib import Path

from city import small, steps


def run(folder: Path) -> int:
    """The picture and the names that the app sent do not count: the ready answers belong to another place."""
    folder = Path(folder).resolve()
    if not (folder / "out" / "city.json").exists():
        folder.mkdir(parents=True, exist_ok=True)
        file = folder / "job.json"
        new = {"id": folder.name, "name": "", "max_usd": "2.00"}
        job = json.loads(file.read_text()) if file.exists() else new
        file.write_text(json.dumps({**job, "places": []}))
        small.write(folder)
    return steps.run(folder, http=None)


def main(argv: Sequence[str] = ()) -> int:
    args = list(argv) or sys.argv[1:]
    if len(args) != 1:
        print("usage: python -m city.mock <folder>", file=sys.stderr)
        return 2
    return run(Path(args[0]))


if __name__ == "__main__":
    sys.exit(main())
