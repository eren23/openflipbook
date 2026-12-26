"""state.json: what the app reads while a place is built. Standard library only, so that the mock needs no other package."""

import json
import os
import time
from collections.abc import Sequence
from pathlib import Path


def write(
    folder: Path, state: str, step: str, done: Sequence[str], spent_usd: str, message: str = ""
) -> None:
    """step: the id of the current step. done: the ids of the finished steps, in order."""
    body = {
        "state": state,
        "step": step,
        "done": list(done),
        "spent_usd": spent_usd,
        "message": message,
    }
    tmp = folder / f"state.json.{os.getpid()}.{time.monotonic_ns()}"
    tmp.write_text(json.dumps(body))
    tmp.replace(folder / "state.json")  # a reader never sees half a file
