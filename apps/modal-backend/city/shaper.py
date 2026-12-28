"""3D models of the cut-out things of a painted place, from cheap picture-to-3D services."""

import base64
import io
import json
from collections.abc import Collection
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

from city.orders import NoAnswer, Orders


def data(picture: Image.Image) -> str:
    f = io.BytesIO()
    picture.save(f, "PNG")
    return "data:image/png;base64," + base64.b64encode(f.getvalue()).decode()


def frame(cut: Image.Image, share: float = 0.86, least: int = 768, most: int = 1536) -> Image.Image:
    """The thing in the middle of a square, with some air around it. Small ones are enlarged."""
    side = max(cut.size) / share
    k = min(most, max(least, side)) / side
    im = cut.resize((round(cut.width * k), round(cut.height * k)), Image.Resampling.LANCZOS)
    s = round(side * k)
    out = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    out.paste(im, ((s - im.width) // 2, (s - im.height) // 2))
    return out


def flat(picture: Image.Image, ground: tuple = (255, 255, 255)) -> Image.Image:
    out = Image.new("RGB", picture.size, ground)
    out.paste(picture, (0, 0), picture)
    return out


def request(service: str, picture: Image.Image) -> tuple[str, dict, int]:
    if service == "trellis":
        return (
            "fal-ai/trellis",
            {
                "image_url": data(picture),
                "seed": 7,
                "ss_sampling_steps": 25,
                "slat_sampling_steps": 25,
                "mesh_simplify": 0.9,
                "texture_size": 2048,
            },
            1,
        )
    if service == "sam":
        return (
            "fal-ai/sam-3/3d-objects",
            {
                "image_url": data(flat(picture)),
                "mask_urls": [data(picture.getchannel("A").point(lambda v: 255 if v > 127 else 0))],
                "seed": 7,
                "export_textured_glb": True,
            },
            1,
        )
    return (
        "tripo3d/h3.5/image-to-3d",
        {
            "image_url": data(flat(picture, (225, 225, 225))),
            "texture_quality": "standard",
            "geometry_quality": "standard",
            "pbr": False,
            "face_limit": 60000,
            "model_seed": 7,
            "texture_seed": 7,
        },
        30,
    )


def shape(folder: Path, orders: Orders, service: str, i: int) -> Path:
    name = f"3d-{service}-{i}"
    model, payload, units = request(service, frame(Image.open(folder / "cut" / f"{i}.png")))
    orders.order(name, model, payload, units=units)
    return next(
        p for p in sorted((orders.dir / name).glob("*.glb"), key=lambda p: -p.stat().st_size)
    )


def choose(plan: list, boxes: dict, have: Collection[int] = ()) -> list[int]:
    """Which things get their own body: each landmark, one of the small things that look the same, and the four largest rocks. The others borrow one (eye.like)."""

    def size(i):
        return (boxes[i][2] - boxes[i][0]) * (boxes[i][3] - boxes[i][1])

    out, looks, rocks = [], set(), 0
    for i in sorted(boxes, key=lambda i: (i not in have, -size(i))):
        look = plan[i]["kind"], plan[i]["look"]
        rocks += look[0] == "hill"
        if (
            look[0] in ("landmark", "small building", "hill")
            and look not in looks
            and (look[0] != "hill" or rocks <= 4)
        ):
            looks.add(look)
            out.append(i)
    return sorted(out)


def shapes(folder: Path, orders: Orders) -> None:
    """A cheap body for each, and a better one for the most striking building, as long as there is money for it."""
    plan, things = (json.loads((folder / f"{n}.json").read_text()) for n in ("plan", "things"))
    have = {int(f.stem.rsplit("-", 1)[1]) for f in orders.dir.glob("3d-*.done")}
    which = choose(plan["things"], {int(i): t["box"] for i, t in things.items()}, have)
    jobs = [("sam", i) for i in which]
    first = next((i for i in which if plan["things"][i]["kind"] == "landmark"), None)
    if first is not None and (
        (orders.dir / f"3d-tripo-{first}.done").exists()
        or float(orders.limit - orders.spent()) > 0.42 + 0.03 * len(set(which) - have)
    ):
        jobs.append(("tripo", first))
    (folder / "shapes.json").write_text(json.dumps(make(folder, orders, jobs), indent=1))


def make(folder: Path, orders: Orders, jobs: list) -> list:
    def one(job: tuple[str, int]) -> list | None:
        try:
            return [*job, shape(folder, orders, *job).name]
        except NoAnswer as e:  # the place can do without one body
            print(e, flush=True)
            return None

    with ThreadPoolExecutor(5) as pool:
        got = [g for g in pool.map(one, jobs) if g]
    if jobs and not got:
        raise NoAnswer("The service made no 3D model at all. Press Go on to try again.")
    print(len(got), "bodies:", ", ".join(f"{i} {s}" for s, i, _ in got), flush=True)
    return got
