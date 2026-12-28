"""The 3D models and the painter's camera: read a GLB, put a model at its place, and draw it as the painter sees it."""

import io
import json
import os
import struct
from collections.abc import Sequence
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

TYPES = {
    5120: np.int8,
    5121: np.uint8,
    5122: np.int16,
    5123: np.uint16,
    5125: np.uint32,
    5126: np.float32,
}
SIZES = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
WORKERS = min(4, os.cpu_count() or 1)


def workers() -> ProcessPoolExecutor:
    """Not multiprocessing.Pool: that one stops its workers with a signal, and a worker with the handler of the build (steps.py) can miss it.
    It also waits forever for a worker that died. This one ends its workers with a message, and a dead worker ends the step."""
    return ProcessPoolExecutor(WORKERS, get_context("fork"))


def unpack(b: bytes) -> tuple[dict, bytearray]:
    """A GLB file -> its description and its bytes."""
    n = struct.unpack("<I", b[12:16])[0]
    return json.loads(b[20 : 20 + n]), bytearray(b[28 + n :])


def pack(j: dict, data: bytes | bytearray) -> bytes:
    data = bytes(data) + b"\0" * (-len(data) % 4)
    j["buffers"] = [{"byteLength": len(data)}]
    head = json.dumps(j, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    start = struct.pack("<4sIIII", b"glTF", 2, 28 + len(head) + len(data), len(head), 0x4E4F534A)
    return start + head + struct.pack("<II", len(data), 0x004E4942) + data


def accessor(j: dict, data: bytes | bytearray, i: int) -> np.ndarray:
    """One list of numbers of a GLB, one row for each entry."""
    a = j["accessors"][i]
    v = j["bufferViews"][a["bufferView"]]
    t, k = TYPES[a["componentType"]], SIZES[a["type"]]
    wide = np.dtype(t).itemsize * k
    off = v.get("byteOffset", 0) + a.get("byteOffset", 0)
    step = v.get("byteStride") or wide
    got = np.frombuffer(data, np.uint8, step * (a["count"] - 1) + wide, off)
    rows = np.lib.stride_tricks.as_strided(got, (a["count"], wide), (step, 1))
    out = rows.copy().view(t).reshape(a["count"], k)
    if a.get("normalized"):  # short whole numbers stand for shares (slim.py)
        return np.maximum(out / np.iinfo(t).max, -1).astype(np.float32)
    return out


def texture(j: dict, data: bytes | bytearray, material: int) -> bytes:
    """The picture file of a material."""
    m = j["materials"][material]["pbrMetallicRoughness"]["baseColorTexture"]["index"]
    view = j["bufferViews"][j["images"][j["textures"][m]["source"]]["bufferView"]]
    at = view.get("byteOffset", 0)
    return bytes(data[at : at + view["byteLength"]])


def load(path: Path | str, raw: bool = False) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Vertices, triangles and one color for each vertex of a GLB with one picture. raw: the place in the picture in place of the color."""
    j, data = unpack(Path(path).read_bytes())
    p = j["meshes"][0]["primitives"][0]
    v = accessor(j, data, p["attributes"]["POSITION"]).astype(float)
    uv = accessor(j, data, p["attributes"]["TEXCOORD_0"]).astype(float)
    f = accessor(j, data, p["indices"]).reshape(-1, 3).astype(int)
    if raw:
        return v, f, uv
    tex = np.asarray(Image.open(io.BytesIO(texture(j, data, p.get("material", 0)))).convert("RGB"))
    h, w = tex.shape[:2]
    row, col = (
        np.clip((uv[:, 1] % 1 * h).astype(int), 0, h - 1),
        np.clip((uv[:, 0] % 1 * w).astype(int), 0, w - 1),
    )
    return v, f, tex[row, col].astype(float)


class Camera:
    """The painter's camera. The world has x to the right, y up, z to the viewer; the middle of the painting looks at (0, 0, 0). Lengths in meters."""

    def __init__(self, tilt: float, fov: float, width: int, height: int, distance: float):
        t = np.radians(tilt)
        self.w, self.h, self.f = width, height, height / 2 / np.tan(np.radians(fov) / 2)
        self.at = distance * np.array([0, np.sin(t), np.cos(t)])
        self.axes = np.array([[1, 0, 0], [0, np.cos(t), -np.sin(t)], [0, -np.sin(t), -np.cos(t)]])

    def see(self, p: np.ndarray) -> np.ndarray:
        q = (p - self.at) @ self.axes.T
        return np.stack(
            [
                self.w / 2 + self.f * q[..., 0] / q[..., 2],
                self.h / 2 - self.f * q[..., 1] / q[..., 2],
                q[..., 2],
            ],
            -1,
        )

    def ray(self, x: np.ndarray | float, y: np.ndarray | float) -> np.ndarray:
        """The direction in which the painter sees a pixel."""
        x, y = np.asarray(x, float), np.asarray(y, float)
        return (
            np.stack([(x - self.w / 2) / self.f, (self.h / 2 - y) / self.f, np.ones_like(x)], -1)
            @ self.axes
        )

    def ground(
        self, x: np.ndarray | float, y: np.ndarray | float, up: np.ndarray | float = 0.0
    ) -> np.ndarray:
        d = self.ray(x, y)
        return self.at + d * ((up - self.at[1]) / d[..., 1])[..., None]


def place(v: np.ndarray, q: Sequence[float]) -> np.ndarray:
    """q = x, z, turn (degrees), size, height factor, height of the foot"""
    a = np.radians(q[2])
    c, s = np.cos(a), np.sin(a)
    y = (v[:, 1] - v[:, 1].min()) * q[3] * q[4] + q[5]
    return np.stack(
        [(v[:, 0] * c + v[:, 2] * s) * q[3] + q[0], y, (-v[:, 0] * s + v[:, 2] * c) * q[3] + q[1]],
        1,
    )


def draw(
    cam: Camera, p: np.ndarray, col: np.ndarray, box: Sequence[float], k: float
) -> tuple[np.ndarray, np.ndarray, float]:
    """The points as a small picture of the box: k pixels for each pixel of the painting."""
    s = cam.see(p)
    w, h = int((box[2] - box[0]) * k), int((box[3] - box[1]) * k)
    x, y = ((s[:, 0] - box[0]) * k).astype(int), ((s[:, 1] - box[1]) * k).astype(int)
    ok = (x >= 0) & (y >= 0) & (x < w) & (y < h)
    o = np.argsort(-s[ok, 2])
    i = (y[ok] * w + x[ok])[o]
    im = np.full((h * w, 3), np.nan)
    im[i] = col[ok][o]
    im = im.reshape(h, w, 3)
    m = ~np.isnan(im[..., 0])
    full = ndimage.binary_closing(np.pad(m, 2), iterations=2)[2:-2, 2:-2]
    if (full & ~m).any():
        im = im[
            tuple(ndimage.distance_transform_edt(~m, return_distances=False, return_indices=True))
        ]
    return im, full, 1 - ok.mean()
