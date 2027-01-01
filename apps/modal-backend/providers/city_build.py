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
from collections.abc import Callable
from decimal import Decimal
from importlib.util import find_spec
from pathlib import Path
from typing import IO, Annotated, Any, Literal

from fastapi import APIRouter, HTTPException
from fastapi import Path as InPath
from fastapi.responses import FileResponse
from PIL import Image
from pydantic import BaseModel, Field, field_validator

from _env import env_flag

router = APIRouter(prefix="/city")
HERE = Path(__file__).resolve().parents[1]
COMMAND = [sys.executable, "-m", "city"]
VIEW_COMMAND = [sys.executable, "-m", "city.plate"]  # paints one view of a place
MOCK_COMMAND = [sys.executable, "-m", "city.mock"]
FILM_COMMAND = [sys.executable, "-m", "providers.walk_film"]  # makes a film of a walk
PACKAGES = ("numpy", "scipy", "shapely", "skimage", "cv2")
KEYS = ("FAL_KEY", "OPENROUTER_API_KEY")
TYPES = {"json": "application/json", "bin": "application/octet-stream", "jpg": "image/jpeg", "png": "image/png", "glb": "model/gltf-binary", "mp4": "video/mp4"}
FILE = re.compile(r"[a-z0-9-]{1,40}\.(json|bin|jpg|png|glb|mp4)")
SIGN = re.compile(r"^[0-9a-f]{64}$")
LONGEST = 2048  # points of the longer side. A larger picture costs more and shows no more
MAX_USD = Decimal("2.00")
ENLARGE_USD = 0.08  # for each started megapixel of the picture
VIEW_USD, VIEW_MAX_USD = Decimal("0.08"), Decimal("0.20")  # a painted view usually, and with a second try
VIEW_SIZE = (1344, 768)  # the page keeps all painted views in one texture (views.mjs)
VIEW_WAIT_S = 100  # a call waits so long for the painter. Then the same call can ask again
FILM_USD, FILM_MAX_USD = Decimal("1.75"), Decimal("2.00")  # a film usually (four real ones: 1.56 to 1.95), and with a second try for all its pictures
FILM_SIZE = (1920, 1080)

BuildId = Annotated[str, InPath(pattern=r"^[A-Za-z0-9_-]{1,120}$")]
ViewId = Annotated[str, InPath(pattern=r"^view-[a-z0-9-]{1,35}$")]  # a file name too, and no other file begins like this
FilmId = Annotated[str, InPath(pattern=r"^film-[a-z0-9-]{1,33}$")]
FILM_FILE = re.compile(r"(film-[a-z0-9-]{1,33})(-[12]\.mp4)")  # both halves of a film
Share = Annotated[float, Field(ge=0, le=1)]
_starting = threading.Lock()
# A changed builder has another sign. It can make a finished place again from the saved answers.
BUILDER = hashlib.sha256(b"".join(p.read_bytes() for p in sorted((HERE / "city").glob("*.py")))).hexdigest()[:12]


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


def _files(out: Path, only: str = "") -> list[dict[str, Any]]:
    """The files of a build. only: the pattern for the files of one painted view or one film."""
    found = [p for p in sorted(out.glob(only or "*")) if FILE.fullmatch(p.name) and (only or not p.stem.startswith("view-"))]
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
        "builder": job.get("builder", ""),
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
    again: bool = False  # makes a finished place again, and no order can leave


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
        "builder": BUILDER,
    }
    (folder / "job.json").write_text(json.dumps(job))


def _launch(folder: Path, free: bool) -> None:
    lock = _try_lock(folder)
    if not lock:
        return
    before = _read(folder / "state.json")
    fresh = {"state": "running", "step": "", "done": [], "spent_usd": "0.00", **before}
    (folder / "state.json").write_text(json.dumps({**fresh, "state": "running", "message": ""}))
    if free:
        (folder / "out" / "city.json").unlink(missing_ok=True)  # the last step makes this file, so it runs again
    _run(folder, [*COMMAND, "--free"] if free else COMMAND, lock)


def _run(folder: Path, command: list[str], lock: IO[str], free: list[str] | None = None) -> None:
    """free: what does this work in the free test stack."""
    if env_flag("MOCK_PROVIDERS"):
        command = free or MOCK_COMMAND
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
    view = {"expected_usd": f"{VIEW_USD}", "max_usd": f"{VIEW_MAX_USD}"}
    film = {"expected_usd": f"{FILM_USD}", "max_usd": f"{FILM_MAX_USD}"}
    steps = [{"id": s[0], "label": s[1]} for s in STEPS]
    return {"enabled": reason is None, "reason": reason, "builder": BUILDER, "steps": steps, "view": view, "film": film}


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
        known = _state(folder)["state"] if folder.exists() else ""
        if body.again and not known:
            raise HTTPException(409, "The saved answers of this place are gone, so it cannot be built again for free.")
        if known == "running" or (known == "ready" and not body.again):
            return _state(folder)
        if _another_runs(folder):
            raise HTTPException(409, "Another place is being built now. Try again when it is ready.")
        _write_job(folder, image, sign, body)
        _launch(folder, body.again)
    return _state(folder)


@router.get("/builds/{build_id}")
def read(build_id: BuildId) -> dict[str, Any]:
    return _state(_known(build_id))


@router.get("/builds/{build_id}/files/{name}")
def file(build_id: BuildId, name: str) -> FileResponse:
    place = _known(build_id)
    path = place / "out" / name
    if film := FILM_FILE.fullmatch(name):  # each film has its own folder
        path = place / "films" / film[1] / f"film{film[2]}"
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


def _wait_for_end(folder: Path, seconds: float = 5) -> None:
    pause = threading.Event()
    for _ in range(math.ceil(seconds / 0.05)):
        if not _alive(folder):
            return
        pause.wait(0.05)


# --- Painted views ----------------------------------------------------------


Number = Annotated[float, Field(allow_inf_nan=False)]


class Shown(BaseModel):
    """A landmark in a view: its number in city.json, its share of the picture, and the box around it."""

    model: int = Field(ge=0)
    share: Share
    box: tuple[Share, Share, Share, Share]


class Camera(BaseModel):
    at: tuple[Number, Number, Number]
    yaw: Number
    pitch: Number
    fov: float = Field(gt=5, lt=150)
    w: Literal[1344]
    h: Literal[768]


class View(Camera):
    """What the page sends as "view" (views.mjs), and the limit in dollars."""

    shows: list[Shown] = Field(max_length=200)
    full: str = Field(max_length=16_000_000)
    bare: str = Field(max_length=16_000_000)
    depth: str = Field(max_length=16_000_000)
    max_usd: Decimal = Field(gt=0, le=VIEW_MAX_USD, allow_inf_nan=False)


def _write_view(folder: Path, body: View) -> None:
    pictures = {}
    for name in ("full", "bare", "depth"):
        value = getattr(body, name)
        if not value.startswith("data:image/png;"):  # another kind loses the numbers
            raise HTTPException(400, "The pictures of a view are PNG files.")
        pictures[name], _ = _picture(value)
        if pictures[name].size != VIEW_SIZE:
            raise HTTPException(400, f"The pictures of a view have {VIEW_SIZE[0]} x {VIEW_SIZE[1]} points.")
    folder.mkdir(parents=True, exist_ok=True)
    for name, image in pictures.items():
        image.save(folder / f"{name}.png")
    take = body.model_dump(mode="json", exclude=set(pictures))
    (folder / "take.json").write_text(json.dumps({**take, "max_usd": f"{body.max_usd:.2f}"}))


def _answer(folder: Path, gone: str) -> dict[str, Any]:
    """What the worker of a view or a film says. gone: the message when it ended without an answer."""
    alive = _alive(folder)  # before the answer is read: the worker writes it, then it ends
    stopped = {"state": "failed", "again": True, "message": gone}
    got = {"state": "working", "again": False, "message": ""} if alive else _read(folder / "answer.json") or stopped
    return {"id": folder.name, "spent_usd": f"{_spent(folder):.2f}", **got}


def _view(folder: Path) -> dict[str, Any]:
    got = _answer(folder, "The painter stopped. Ask for the same view again.")
    painted = got["state"] == "painted"
    camera = {k: v for k, v in _read(folder / "take.json").items() if k in Camera.model_fields}
    return {
        "tries": 0,
        "numbers": None,
        **got,
        "plate": {"id": folder.name, **camera} if painted else None,
        "files": _files(folder.parent.parent / "out", f"{folder.name}.*") if painted else [],
    }


def _order(place: Path, folder: Path, write: Callable[[], None], command: list[str], free: list[str] | None = None) -> None:
    """Starts the work on a view or a film. write: saves what the worker needs, only once."""
    if reason := _why_off():
        raise HTTPException(503, reason)
    if _alive(place) or _read(place / "state.json").get("state") != "ready":
        raise HTTPException(409, "This place is not ready. Build it first.")
    if not (folder / "take.json").exists():
        write()
    if lock := _try_lock(folder):
        (folder / "answer.json").unlink(missing_ok=True)
        _run(folder, command, lock, free)


@router.put("/builds/{build_id}/views/{view_id}")
def paint_view(build_id: BuildId, view_id: ViewId, body: View) -> dict[str, Any]:
    """Paints what a person sees in a place. The same view id gives the saved answer: nothing is ordered twice. While the painter works, or when `again` is true, the same call asks again."""
    place = _known(build_id)
    folder = place / "views" / view_id
    with _starting:
        known = (folder / "take.json").exists() and _view(folder)
        if not known or known["again"]:
            _order(place, folder, lambda: _write_view(folder, body), VIEW_COMMAND)
    _wait_for_end(folder, VIEW_WAIT_S)
    return _view(folder)


@router.get("/builds/{build_id}/views/{view_id}")
def read_view(build_id: BuildId, view_id: ViewId) -> dict[str, Any]:
    folder = _known(build_id) / "views" / view_id
    if not (folder / "take.json").exists():
        raise HTTPException(404, "This view is not known.")
    return _view(folder)


# --- Films of a walk --------------------------------------------------------


Name = Annotated[str, Field(max_length=160)]


class About(BaseModel):
    """What the walk knows about its pictures: the place, both ends of the way, the time and the weather, and the landmarks in the first, the middle and the last picture."""

    place: Name
    start: Name
    goal: Name
    hour: Name
    seen: list[Annotated[list[Name], Field(max_length=20)]] = Field(min_length=3, max_length=3)


class Film(BaseModel):
    """The pictures of a walk, joined to two films from the middle picture to the start (back) and to the end (on), and the limit in dollars. A film that goes on needs only the limit."""

    max_usd: Decimal = Field(gt=0, le=FILM_MAX_USD, allow_inf_nan=False)
    about: About | None = None
    back: str = Field(default="", max_length=45_000_000)
    on: str = Field(default="", max_length=45_000_000)
    first: str = Field(default="", max_length=4_000_000)
    middle: str = Field(default="", max_length=4_000_000)
    last: str = Field(default="", max_length=4_000_000)


def _mp4(value: str) -> bytes:
    head, _, data = value.partition(",")
    try:
        raw = base64.b64decode(data, validate=True) if head == "data:video/mp4;base64" else b""
    except binascii.Error:
        raw = b""
    if raw[4:8] != b"ftyp":
        raise HTTPException(400, "The walk must be an MP4 file.")
    return raw


def _write_film(folder: Path, body: Film) -> None:
    if not body.about:
        raise HTTPException(409, "The pictures of this film are gone. Make the film again.")
    guides = [_mp4(body.back), _mp4(body.on)]
    pictures = {name: _picture(getattr(body, name))[0] for name in ("first", "middle", "last")}
    if any(image.size != FILM_SIZE for image in pictures.values()):
        raise HTTPException(400, f"The pictures of a film have {FILM_SIZE[0]} x {FILM_SIZE[1]} points.")
    folder.mkdir(parents=True, exist_ok=True)
    for n, guide in enumerate(guides, 1):
        (folder / f"guide-{n}.mp4").write_bytes(guide)
    for name, image in pictures.items():
        image.save(folder / f"{name}.jpg", quality=95)
    take = {"about": body.about.model_dump(), "max_usd": f"{body.max_usd:.2f}"}
    (folder / "take.json").write_text(json.dumps(take))  # the last file: from now on the film is known


def _film(folder: Path) -> dict[str, Any]:
    got = _answer(folder, "The film stopped. Press Go on.")
    files = _files(folder, "film*") if got["state"] == "filmed" else []
    return {**got, "files": [{**f, "name": f["name"].replace("film", folder.name)} for f in files]}


@router.put("/builds/{build_id}/films/{film_id}", status_code=202)
def make_film(build_id: BuildId, film_id: FilmId, body: Film) -> dict[str, Any]:
    """Makes a film from the pictures of a walk. This takes minutes, so the answer comes at once and the same address tells the end. The same film id is never ordered twice. When `again` is true, the same call goes on."""
    place = _known(build_id)
    folder = place / "films" / film_id
    with _starting:
        known = (folder / "take.json").exists() and _film(folder)
        if not known or known["again"]:
            _order(place, folder, lambda: _write_film(folder, body), FILM_COMMAND, [*FILM_COMMAND, "--free"])
    return _film(folder)


@router.get("/builds/{build_id}/films/{film_id}")
def read_film(build_id: BuildId, film_id: FilmId) -> dict[str, Any]:
    folder = _known(build_id) / "films" / film_id
    if not (folder / "take.json").exists():
        raise HTTPException(404, "This film is not known.")
    return _film(folder)
