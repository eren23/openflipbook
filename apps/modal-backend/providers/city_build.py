"""Builds a place that a person can walk in, from one picture.

The work takes some minutes and much memory, so it runs as its own process: `python -m city <folder>`.
One folder for each place keeps every paid answer, so a build that stopped goes on without paying twice.
The web tier owns the consent, the budget and the finished files.
"""

import base64
import binascii
import fcntl
import hashlib
import io
import json
import math
import os
import re
import shutil
import signal
import subprocess
import sys
import threading
from decimal import Decimal
from importlib.util import find_spec
from pathlib import Path
from typing import IO, Annotated, Any

from fastapi import APIRouter, HTTPException
from fastapi import Path as InPath
from fastapi.responses import FileResponse
from PIL import Image
from pydantic import BaseModel, Field, field_validator

from _env import env_flag

router = APIRouter(prefix="/city")
HERE = Path(__file__).resolve().parents[1]
COMMAND = [sys.executable, "-m", "city"]
MOCK_COMMAND = [sys.executable, "-m", "city.mock"]
PACKAGES = ("numpy", "scipy", "shapely", "skimage", "cv2")
KEYS = ("FAL_KEY", "OPENROUTER_API_KEY")
TYPES = {"json": "application/json", "bin": "application/octet-stream", "jpg": "image/jpeg", "glb": "model/gltf-binary"}
FILE = re.compile(r"[a-z0-9-]{1,40}\.(json|bin|jpg|glb)")
SIGN = re.compile(r"^[0-9a-f]{64}$")
LONGEST = 2048  # points of the longer side. A larger picture costs more and shows no more
MAX_USD = Decimal("2.00")
ENLARGE_USD = 0.08  # for each started megapixel of the picture

BuildId = Annotated[str, InPath(pattern=r"^[A-Za-z0-9_-]{1,120}$")]
Share = Annotated[float, Field(ge=0, le=1)]
_starting = threading.Lock()


def missing_packages() -> list[str]:
    return [name for name in PACKAGES if find_spec(name) is None]


def _why_off() -> str | None:
    if not env_flag("CITY_BUILDER", "true"):
        return "Building is switched off (CITY_BUILDER=0)."
    if env_flag("MOCK_PROVIDERS"):
        return None
    if keys := [key for key in KEYS if not os.environ.get(key)]:
        return f"Building needs {' and '.join(keys)} in the .env file."
    if packages := missing_packages():
        return f"The server has no {', '.join(packages)}. Install requirements-city.txt."
    return None


def able() -> bool:
    """This server can plan and build places. In the free test stack too, where no key is needed."""
    return _why_off() is None and not missing_packages()


# --- The folder of a place --------------------------------------------------


def _folder(build_id: str) -> Path:
    root = Path(os.environ.get("CITY_BUILDS_DIR") or HERE / ".city-builds")
    return root / build_id


def plans() -> Path:
    """The plans of the places that were planned before somebody painted them (planned_place.py)."""
    return _folder("plans")


def plan_of(sign: str) -> Path | None:
    """The plan of the picture with this SHA-256."""
    folder = plans() / sign
    return folder if SIGN.fullmatch(sign) and (folder / "draft.json").exists() else None


def _known(build_id: str) -> Path:
    folder = _folder(build_id)
    if not (folder / "job.json").exists():
        raise HTTPException(404, "This place is not known.")
    return folder


def _read(path: Path) -> dict[str, Any]:
    try:
        got = json.loads(path.read_text())
    except (OSError, ValueError):
        return {}
    return got if isinstance(got, dict) else {}


def _try_lock(folder: Path) -> IO[str] | None:
    """The builder holds this lock as long as it lives, also when the server starts again. None: it lives."""
    lock = (folder / "lock").open("a")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        lock.close()
        return None
    return lock


def _alive(folder: Path) -> bool:
    lock = _try_lock(folder)
    if lock:
        lock.close()
    return lock is None


def _files(out: Path) -> list[dict[str, Any]]:
    found = [p for p in sorted(out.glob("*")) if FILE.fullmatch(p.name)]
    return [
        {
            "name": p.name,
            "bytes": p.stat().st_size,
            "type": TYPES[p.suffix[1:]],
            "sha256": hashlib.sha256(p.read_bytes()).hexdigest(),
        }
        for p in found
    ]


def _spent(folder: Path) -> Decimal:
    """What the records of the orders say. The builder writes its sum only between two steps, so after a sudden end the records know more."""
    from city.orders import Orders

    return Orders(folder, "0").spent()


def _state(folder: Path) -> dict[str, Any]:
    alive = _alive(folder)  # before the state is read: the builder writes its last state, then it ends
    job, state = _read(folder / "job.json"), _read(folder / "state.json")
    name = state.get("state", "running")
    if name == "running" and not alive:
        name = "stopped"
    ready = name == "ready"
    spent = Decimal(state.get("spent_usd", "0"))
    return {
        "id": folder.name,
        "state": name,
        "step": state.get("step", ""),
        "done": state.get("done", []),
        "spent_usd": f"{spent if alive else max(spent, _spent(folder)):.2f}",
        "max_usd": job.get("max_usd", "0.00"),
        "message": state.get("message") or ("The build stopped. Press Go on." if name == "stopped" else ""),
        "files": _files(folder / "out") if ready else [],
    }


# --- Input ------------------------------------------------------------------


class Place(BaseModel):
    """A place that the app knows in this picture."""

    name: str = Field(max_length=160)
    box: tuple[Share, Share, Share, Share]

    @field_validator("box")
    @classmethod
    def has_size(cls, box: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
        if box[2] <= box[0] or box[3] <= box[1]:
            raise ValueError("The box is left, top, right, bottom.")
        return box


class Order(BaseModel):
    image: str = Field(max_length=24_000_000)
    name: str = Field(default="", max_length=120)
    max_usd: Decimal = Field(gt=0, le=MAX_USD, allow_inf_nan=False)
    places: list[Place] = Field(default_factory=list, max_length=60)


class Size(BaseModel):
    width: int = Field(ge=1, le=20_000)
    height: int = Field(ge=1, le=20_000)
    sha256: str = Field(default="", max_length=64)


def _picture(value: str) -> tuple[Image.Image, str]:
    """The picture, and the sign that tells it from another one."""
    head, _, data = value.partition(",")
    if not re.fullmatch(r"data:image/(jpeg|png|webp);base64", head):
        raise HTTPException(400, "Send the picture itself, not its address.")
    try:
        raw = base64.b64decode(data, validate=True)
        with Image.open(io.BytesIO(raw)) as image:
            small, large = sorted(image.size)
            if small < 400 or large > 3 * small:
                raise HTTPException(400, "The picture is too small or too narrow.")
            image.thumbnail((LONGEST, LONGEST))
            return image.convert("RGB"), hashlib.sha256(raw).hexdigest()
    except (ValueError, OSError, binascii.Error, Image.DecompressionBombError) as error:
        raise HTTPException(400, "This picture could not be read.") from error


# --- Start and stop ---------------------------------------------------------


def _same_job(folder: Path, sign: str, body: Order) -> None:
    old = _read(folder / "job.json")
    if old and (folder / "picture.sha256").read_text() != sign:
        raise HTTPException(409, "This place belongs to another picture.")
    if old and body.max_usd < Decimal(old["max_usd"]):
        raise HTTPException(409, "The limit of a place cannot get lower.")


def _write_job(folder: Path, image: Image.Image, sign: str, body: Order) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    if not (folder / "city.png").exists():
        image.save(folder / "city.png")
    (folder / "picture.sha256").write_text(sign)
    if plan := plan_of(sign):
        shutil.copy(plan / "draft.json", folder)
    job = {
        "id": folder.name,
        "name": body.name.strip(),
        "max_usd": f"{body.max_usd:.2f}",
        "places": [p.model_dump(mode="json") for p in body.places],
    }
    (folder / "job.json").write_text(json.dumps(job))


def _launch(folder: Path) -> None:
    lock = _try_lock(folder)
    if not lock:
        return
    before = _read(folder / "state.json")
    fresh = {"state": "running", "step": "", "done": [], "spent_usd": "0.00", **before}
    (folder / "state.json").write_text(json.dumps({**fresh, "state": "running", "message": ""}))
    command = MOCK_COMMAND if env_flag("MOCK_PROVIDERS") else COMMAND
    with lock, (folder / "log.txt").open("a") as log:
        # The process takes over the lock. Its own group makes it possible to stop its workers too.
        builder = subprocess.Popen(
            [*command, str(folder)], cwd=HERE, stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=True, pass_fds=[lock.fileno()]
        )
    (folder / "pid").write_text(str(builder.pid))
    threading.Thread(target=builder.wait, daemon=True).start()  # else the ended process stays in the table


def _another_runs(folder: Path) -> bool:
    # ponytail: one build at a time on one computer. Use a queue when several people build at once.
    return any(f.parent != folder and _alive(f.parent) for f in folder.parent.glob("*/job.json"))


@router.get("/capabilities")
def capabilities() -> dict[str, object]:
    from city import STEPS

    reason = _why_off()
    return {"enabled": reason is None, "reason": reason, "steps": [{"id": s[0], "label": s[1]} for s in STEPS]}


@router.post("/quote")
def quote(size: Size) -> dict[str, str | bool]:
    """What a build usually costs, and the most that it may cost. Measured on real builds: $0.86 to $1.45, and up to 8 questions about small buildings for $0.03 to $0.06 each. A place with a plan only needs a larger copy of its picture."""
    shrink = min(1.0, LONGEST / max(size.width, size.height))
    megapixels = size.width * size.height * shrink**2 / 1e6
    planned = plan_of(size.sha256) is not None
    usual = ENLARGE_USD * math.ceil(megapixels) if planned else 1.25 + 0.2 * megapixels
    most = min(MAX_USD, Decimal(f"{2 * usual:.2f}")) if planned else MAX_USD
    expected = min(most, Decimal(f"{usual:.2f}"))
    return {"expected_usd": f"{expected:.2f}", "max_usd": f"{most:.2f}", "planned": planned}


@router.get("/plans/{sign}/map")
def map_from_above(sign: Annotated[str, InPath(pattern=SIGN.pattern)]) -> FileResponse:
    plan = plan_of(sign)
    if not plan:
        raise HTTPException(404, "This picture has no plan.")
    return FileResponse(plan / "above.jpg", media_type="image/jpeg")


@router.put("/builds/{build_id}", status_code=202)
def start(build_id: BuildId, body: Order) -> dict[str, Any]:
    if reason := _why_off():
        raise HTTPException(503, reason)
    image, sign = _picture(body.image)
    folder = _folder(build_id)
    with _starting:
        _same_job(folder, sign, body)
        if folder.exists() and _state(folder)["state"] in ("running", "ready"):
            return _state(folder)
        if _another_runs(folder):
            raise HTTPException(409, "Another place is being built now. Try again when it is ready.")
        _write_job(folder, image, sign, body)
        _launch(folder)
    return _state(folder)


@router.get("/builds/{build_id}")
def read(build_id: BuildId) -> dict[str, Any]:
    return _state(_known(build_id))


@router.get("/builds/{build_id}/files/{name}")
def file(build_id: BuildId, name: str) -> FileResponse:
    path = _known(build_id) / "out" / name
    if not FILE.fullmatch(name) or not path.is_file():
        raise HTTPException(404, "This file is not known.")
    return FileResponse(path, media_type=TYPES[path.suffix[1:]])


@router.delete("/builds/{build_id}")
def stop(build_id: BuildId) -> dict[str, Any]:
    folder = _known(build_id)
    for sign in (signal.SIGTERM, signal.SIGKILL):
        if _alive(folder):
            os.killpg(int((folder / "pid").read_text()), sign)
            _wait_for_end(folder)
    state = _read(folder / "state.json")
    if state.get("state") == "running":
        (folder / "state.json").write_text(json.dumps({**state, "state": "stopped", "message": "Stopped."}))
    return _state(folder)


def _wait_for_end(folder: Path) -> None:
    pause = threading.Event()
    for _ in range(math.ceil(5 / 0.05)):
        if not _alive(folder):
            return
        pause.wait(0.05)
