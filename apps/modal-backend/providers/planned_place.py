"""A typed place is invented once: a plan in meters, a drawing of this plan, and a painting over exactly this drawing.

The plan stays beside the builds, under the sign of the finished picture. So the app knows each place in the picture without
another question, and the walk (city/drafted.py) uses the same numbers. The drawing needs much memory for some seconds, so it
runs as its own process, as the builder does.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import os
import shutil
import sys
import time
import uuid
from pathlib import Path
from typing import Any, NamedTuple

from _env import env_flag
from obs import log
from providers import city_build, image_edit, llm, mock, spend
from providers import image as image_provider
from providers.image import GeneratedImage
from providers.llm.client import _llm_provider, _reasoning_extra, _text_model

COMMAND = [sys.executable, "-m", "city.sketch"]
MOVED = 3  # its exit code when the painter did not keep the positions
PLANNER, PAINTER = "anthropic/claude-sonnet-5.6", "google/nano-banana-3/edit"
PLAN_USD = 0.16  # measured: one plan with 13 landmarks and 5 districts
PLAN_S, DRAW_S = 240.0, 120.0  # the longest wait. Usual are 80 s and 7 s
LEFT_S = 3600  # a work folder of this age belongs to nobody any more
SIZE, TILT = (1664, 928), 38.0  # the drawing in pixels, and how far the painter looks down (city/planned.py)
TRIES = 2  # paintings


class Sketch(NamedTuple):
    folder: Path
    answer: Path  # the paid plan. It stays until somebody painted it
    page: llm.PagePlan
    wish: str  # what the painter is told
    above: bytes  # the map from straight above


def ready(tier: str | None, model: str | None, aspect_ratio: str) -> bool:
    """A person who chose a quick draft, another painter or another shape gets it. The plan needs all that the builder needs."""
    usual = tier != "fast" and not model and aspect_ratio == "16:9"
    able = image_provider.active_provider() == "fal" and city_build.able()
    return usual and able and env_flag("PLAN_PLACES_FIRST", "true")


def _planner() -> str:
    chosen = os.environ.get("PLACE_PLANNER_MODEL", "").strip()
    return chosen or (PLANNER if _llm_provider() == "openrouter" else _text_model(online=False))


async def _ask(text: str) -> dict[str, Any]:
    from city import layout

    return await llm._complete_json(
        model=_planner(),
        messages=[{"role": "system", "content": layout.WHO}, {"role": "user", "content": layout.question(text)}],
        max_tokens=24_000,
        temperature=1.0,
        schema=layout.SCHEMA,
        schema_name="place_plan",
        extra_body=_reasoning_extra("medium"),
        timeout_s=PLAN_S,
    )


async def _program(folder: Path) -> int:
    """Draws the plan, or looks at the painting that lies in the folder. Returns the exit code."""
    work = await asyncio.create_subprocess_exec(*COMMAND, str(folder), cwd=city_build.HERE)
    try:
        return await asyncio.wait_for(work.wait(), DRAW_S)
    except TimeoutError:
        return -1
    finally:
        if work.returncode is None:  # too slow, or the person went away
            with contextlib.suppress(ProcessLookupError):
                work.kill()


async def plan(text: str, style: str | None, session_id: str) -> Sketch:
    """The plan of the place and its drawing. A paid answer that nobody painted yet is used again."""
    wish = f"{text}\nThe picture is painted like this: {style}" if style else text
    plans = city_build.plans()
    for old in plans.glob("new-*"):
        if time.time() - old.stat().st_mtime > LEFT_S:
            shutil.rmtree(old, ignore_errors=True)
    answer = plans / "answers" / f"{hashlib.sha256(wish.encode()).hexdigest()}.json"
    if not answer.exists():
        got = await _ask(wish)
        spend.record(session_id, PLAN_USD)
        answer.parent.mkdir(parents=True, exist_ok=True)
        answer.write_text(json.dumps(got))
    folder = plans / f"new-{uuid.uuid4().hex}"
    folder.mkdir()
    shutil.copy(answer, folder / "layout.json")
    if code := await _program(folder):
        answer.unlink(missing_ok=True)  # else the same bad plan comes back
        raise RuntimeError(f"This plan cannot be drawn ({code}).")
    page = json.loads((folder / "page.json").read_text())
    known = llm.PagePlan(page["title"], page["text"], page["facts"], [], place=True)
    return Sketch(folder, answer, known, page["wish"], (folder / "above.jpg").read_bytes())


async def _painting(sketch: Sketch) -> GeneratedImage:
    drawing = (sketch.folder / "view.png").read_bytes()
    if mock.on():
        return GeneratedImage(drawing, "image/png", "mock/edit", "mock")
    return await image_edit.edit_image(
        image_data_url=image_provider.encode_data_url(drawing, "image/png"),
        instruction=sketch.wish,
        model_override=os.environ.get("PLACE_PAINTER_MODEL", "").strip() or PAINTER,
        image_size=SIZE,
    )


async def paint(sketch: Sketch) -> tuple[GeneratedImage, int]:
    """The painting, and the number of orders. The plan is kept only when the painting shows it."""
    folder, count, fits = sketch.folder, 0, False
    while not fits and count < TRIES:
        got = await _painting(sketch)
        count += 1
        (folder / "painted").write_bytes(got.jpeg_bytes)
        code = await _program(folder)
        if code not in (0, MOVED):
            raise RuntimeError(f"This painting cannot be read ({code}).")
        fits = code == 0
        log("info", "place.painted", order=count, fits=fits)
    data = (folder / "city.jpg").read_bytes()
    _keep(folder, hashlib.sha256(data).hexdigest() if fits else None)
    sketch.answer.unlink(missing_ok=True)
    return GeneratedImage(data, "image/jpeg", got.model, got.provider_request_id), count


def _keep(folder: Path, sign: str | None) -> None:
    if sign and not city_build.plan_of(sign):
        folder.rename(city_build.plans() / sign)
    else:
        shutil.rmtree(folder)


def places(picture: bytes) -> list[dict[str, Any]] | None:
    """The places in this picture, if it was painted after a plan."""
    known = city_build.plan_of(hashlib.sha256(picture).hexdigest())
    return json.loads((known / "page.json").read_text())["places"] if known else None
