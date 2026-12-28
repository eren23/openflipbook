"""Prepares the 3D model that a service made: takes off the plate of ground under it, and gives it the colors of the painting.

marks.json, the models, the cut-outs -> slim/m<i>.glb, colors.jpg (cut-out, model before, model after)
"""

import io
import json
from collections.abc import Callable
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage as nd

from city.fit import Camera, load, pack, place, texture, unpack, workers
from city.masks import K
from city.slim import slim

cv2.setNumThreads(0)  # the pools fork: a child of a process with threads can hang


def repaint(b: bytes, change: Callable) -> bytes:
    """The same model with a changed picture. change: rows of colors 0-255 -> rows of colors."""
    j, data = unpack(b)
    material = j["meshes"][0]["primitives"][0].get("material", 0)
    a = np.asarray(Image.open(io.BytesIO(texture(j, data, material))).convert("RGB"))
    out = io.BytesIO()
    Image.fromarray(
        change(a.reshape(-1, 3).astype(np.float32)).reshape(a.shape).clip(0, 255).astype(np.uint8)
    ).save(out, "PNG", compress_level=1)
    data += b"\0" * (-len(data) % 4)
    j["bufferViews"].append(
        {"buffer": 0, "byteOffset": len(data), "byteLength": len(out.getvalue())}
    )
    index = j["materials"][material]["pbrMetallicRoughness"]["baseColorTexture"]["index"]
    j["images"][j["textures"][index]["source"]].update(
        bufferView=len(j["bufferViews"]) - 1, mimeType="image/png"
    )
    return pack(j, data + out.getvalue())


# ---- the plate
def plate(v: np.ndarray, f: np.ndarray, low: float = 0.12, least: float = 0.2) -> np.ndarray:
    """The triangles of a plate of ground around a building: low, and outside the ground plan of all that is higher."""
    lo, size = v.min(0), np.ptp(v, 0)
    mid, top, n = v[f].mean(1), (v[f][:, :, 1].max(1) - lo[1]) / size[1], 160
    s = max(size[0], size[2]) / n

    def at(p):
        return ((p[..., [0, 2]] - lo[[0, 2]]) / s).astype(int).clip(0, n - 1) + 3

    cell = at(mid)[:, ::-1]

    def plan(k):
        g = np.zeros((n + 6, n + 6), np.uint8)
        for t in at(v)[f[k]].astype(np.int32):
            cv2.fillConvexPoly(g, t, 1)
        return nd.binary_fill_holes(nd.binary_closing(g > 0, iterations=2))

    body = nd.binary_dilation(plan(top > low), iterations=2)
    flat = plan(np.ones(len(f), bool)) & ~body
    return (
        (top <= low) & ~body[tuple(cell.T)]
        if flat.sum() > least * body.sum()
        else np.zeros(len(f), bool)
    )


def trim(b: bytes, path: Path | str) -> float:
    """Writes the model without its plate."""
    Path(path).write_bytes(b)
    v, f, _ = load(path)
    keep = f[~plate(v, f)]
    if len(keep) == len(f):
        return 0.0
    j, data = unpack(b)
    a = j["accessors"][j["meshes"][0]["primitives"][0]["indices"]]
    view = j["bufferViews"][a["bufferView"]]
    at, kind = (
        view.get("byteOffset", 0) + a.get("byteOffset", 0),
        {5123: np.uint16, 5125: np.uint32}[a["componentType"]],
    )
    new = keep.astype(kind).tobytes()
    data[at : at + len(new)] = new
    a["count"] = keep.size
    Path(path).write_bytes(pack(j, data))
    return 1 - len(keep) / len(f)


# ---- the colors
def paint(
    cam: Camera, p: np.ndarray, f: np.ndarray, col: np.ndarray, box: list, k: float
) -> tuple[np.ndarray, np.ndarray]:
    """The model from the painter's place, with solid surfaces. k pixels for each pixel of the painting."""
    s = cam.see(p)
    w, h = round((box[2] - box[0]) * k), round((box[3] - box[1]) * k)
    im = np.full((h, w, 3), -1, np.float32)
    xy = np.round((s[:, :2] - box[:2]) * k * 16).astype(np.int32)[f]
    c = col[f].mean(1)
    for i in np.argsort(-s[f, 2].mean(1)):
        cv2.fillConvexPoly(im, xy[i], c[i].tolist(), cv2.LINE_8, 4)
    return im, im[..., 0] >= 0


def spread(c: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    m = c.mean(0)
    return m, np.cov((c - m).T) + np.eye(3) * 9.0  # 3 steps of color are noise


def power(m: np.ndarray, e: float) -> np.ndarray:
    w, v = np.linalg.eigh(m)
    return (v * np.maximum(w, 1e-6) ** e) @ v.T


def move(a: np.ndarray, b: np.ndarray) -> Callable:
    """The linear change that gives the colors a the mean and the spread of the colors b, with the smallest change of each color.

    It knows nothing about a color that a hardly has, such as the one of a door: such a color only gets the light of the painting."""
    (ma, ca), (mb, cb) = spread(a), spread(b)
    r, back = power(ca, 0.5), power(ca, -0.5)
    u, s, v = np.linalg.svd(back @ power(r @ cb @ r, 0.5) @ back)
    m = ((u * s.clip(0.4, 2.6)) @ v).astype(np.float32)
    light = np.clip(mb / np.maximum(ma, 1), 0.4, 2.6).astype(np.float32)
    ma, mb, back = (x.astype(np.float32) for x in (ma, mb, back))

    def change(c: np.ndarray) -> np.ndarray:
        rare = np.linalg.norm((c - ma) @ back, axis=1, keepdims=True)  # 1: one usual spread away
        known = np.clip((5 - rare) / 2.5, 0, 1)
        return ((c - ma) @ m.T + mb) * known + c * light * (1 - known)

    return change


def tint(job: dict) -> tuple:
    """Where the model and its cut-out cover the same pixels, they get the same colors."""
    cam, (v, f, col) = Camera(**job["camera"]), load(job["model"])
    box = [c / K for c in job["box"]]
    k = min(4.0, 420 / max(box[2] - box[0], box[3] - box[1]))
    im, m = paint(cam, place(v, job["q"]), f, col, box, k)
    ref = np.asarray(
        Image.open(job["cut"]).resize((im.shape[1], im.shape[0]), Image.Resampling.LANCZOS)
    ).astype(np.float32)
    both = nd.binary_erosion(m & (ref[..., 3] > 200), iterations=2)
    brush = np.ones((round(2.4 * k) | 1,) * 2, np.uint8)

    def lines(a):  # thin dark lines of the pen are not the material
        return cv2.morphologyEx(a, cv2.MORPH_CLOSE, brush)[both]

    change = move(lines(im), lines(ref[..., :3]))
    glb = slim(repaint(Path(job["model"]).read_bytes(), change), job["size"])
    Path(job["out"]).write_bytes(glb)
    after = change(im.reshape(-1, 3)).reshape(im.shape).clip(0, 255)
    look = np.concatenate(
        [
            np.where(ref[..., 3:] > 127, ref[..., :3], 200),
            np.where(m[..., None], im, 200),
            np.where(m[..., None], after, 200),
        ],
        1,
    )
    said = f"{Path(job['out']).name}: {len(glb) / 1e6:.1f} MB"
    return (
        job["i"],
        im[both].mean(0).round().tolist(),
        ref[both][:, :3].mean(0).round().tolist(),
        said,
        Image.fromarray(look.astype(np.uint8)),
    )


def detail(box: list, camera: dict) -> int:
    """A thing that fills a large part of the painting gets a finer picture."""
    return 2048 if (box[2] - box[0]) / K > 0.18 * camera["width"] else 1024


def bodies(folder: Path) -> None:
    camera, marks, things = (
        json.loads((folder / f"{n}.json").read_text()) for n in ("camera", "marks", "things")
    )
    (folder / "slim").mkdir(exist_ok=True)
    first = {}
    for m in marks:  # equal statues share one model: the file has the number of the first one, the colors come from the one that fits best
        n = first.setdefault(m["model"], {"out": m["i"], "best": m})
        n["best"] = min(n["best"], m, key=lambda g: g["loss"])
    jobs = []
    for n in first.values():
        best, i = n["best"], n["best"]["i"]
        box = things[str(i)]["box"]
        out = str(folder / "slim" / f"m{n['out']}.glb")
        jobs.append(
            {
                **best,
                "camera": camera["camera"],
                "box": box,
                "cut": str(folder / "cut" / f"{i}.png"),
                "out": out,
                "size": detail(box, camera["camera"]),
            }
        )
    with workers() as pool:
        got = list(pool.map(tint, jobs))
    for i, a, b, said, _ in got:
        print(f"{i:3d} color {a} -> {b} | {said}")
    sheet = Image.new("RGB", (3 * 560, 210 * max(1, -(-len(got) // 3))), (120, 120, 120))
    for n, (*_, look) in enumerate(got):
        look.thumbnail((555, 205))
        sheet.paste(look, (n % 3 * 560, n // 3 * 210))
    sheet.save(folder / "colors.jpg", quality=88)
