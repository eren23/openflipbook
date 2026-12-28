"""Makes a 3D model small enough for a page: short numbers and a smaller picture. The result is a normal GLB (KHR_mesh_quantization).

The models of the services are small enough in triangles, so none are taken away.
"""

import io

import numpy as np
from PIL import Image

from city.fit import accessor, pack, texture, unpack


def read(b: bytes) -> dict:
    """The one body of a GLB: points P, directions N (None if it has none), places in the picture T, corners X, and the picture."""
    j, data = unpack(b)
    parts = [p for m in j["meshes"] for p in m["primitives"]]
    if len(parts) != 1:
        raise ValueError(f"one body expected, found {len(parts)}")
    p = parts[0]
    normal = p["attributes"].get("NORMAL")
    return {
        "P": accessor(j, data, p["attributes"]["POSITION"]).astype(np.float32),
        "N": None if normal is None else accessor(j, data, normal).astype(np.float32),
        "T": accessor(j, data, p["attributes"]["TEXCOORD_0"]).astype(np.float32),
        "X": accessor(j, data, p["indices"]).ravel().astype(np.uint32),
        "picture": texture(j, data, p.get("material", 0)),
    }


def normals(points: np.ndarray, corners: np.ndarray) -> np.ndarray:
    """Directions of a surface that came without them: the mean of all triangles that meet at a place, also across the seams of the picture."""
    _, of = np.unique(points, axis=0, return_inverse=True)
    of, f = of.ravel(), corners.reshape(-1, 3)
    a, b, c = (points[f[:, k]].astype(float) for k in range(3))
    total = np.zeros((of.max() + 1, 3))
    np.add.at(total, of[f].ravel(), np.repeat(np.cross(b - a, c - a), 3, axis=0))
    long = np.sqrt((total**2).sum(1))
    return (total / np.where(long == 0, 1, long)[:, None])[of].astype(np.float32)


def level(points: np.ndarray, sectors: int = 120) -> float:
    """A painting hides the foot of a building behind a wall or a tree, so its model can end in a torn edge. Pull the outer edge down to one level,
    for each direction from the middle. What starts higher than a fifth of the model is meant to hang, such as a floating ring.

    Changes the points. Returns how far the foot came down, as a share of the height."""
    p = points.astype(float)
    y = p[:, 1].copy()
    lo, tall = y.min(), y.max() - y.min()
    top = lo + tall * 0.3
    under = y < top
    x, z = p[under, 0].mean(), p[under, 2].mean()
    at = ((np.arctan2(p[:, 2] - z, p[:, 0] - x) / (2 * np.pi) + 1) % 1) * sectors
    out = np.hypot(p[:, 0] - x, p[:, 2] - z)
    here = np.floor(at).astype(int) % sectors
    far, low = np.zeros(sectors), np.full(sectors, np.inf)
    np.maximum.at(far, here[under], out[under])
    rim = under & (out > far[here] * 0.85)
    np.minimum.at(low, here[rim], y[rim])
    gap = np.where(low > lo + tall * 0.2, 0, low - lo)
    s = at[under] - 0.5 + sectors
    a, f = np.floor(s).astype(int) % sectors, s - np.floor(s)
    g = gap[a] * (1 - f) + gap[(a + 1) % sectors] * f
    new = np.maximum(lo, top - ((top - y[under]) * (top - lo)) / (top - lo - g))
    points[under, 1] = new
    return float(max(0.0, (y[under] - new).max(initial=0.0)) / tall)


def compact(mesh: dict) -> dict:
    """Without the points that no triangle uses, in the order in which the triangles use them."""
    used, first = np.unique(mesh["X"], return_index=True)
    keep = used[np.argsort(first)]
    new = np.zeros(len(mesh["P"]), np.uint32)
    new[keep] = np.arange(len(keep), dtype=np.uint32)
    return {
        **mesh,
        "P": mesh["P"][keep],
        "N": mesh["N"][keep],
        "T": mesh["T"][keep],
        "X": new[mesh["X"]],
    }


def _round(a: np.ndarray) -> np.ndarray:
    return np.floor(a + 0.5)


def write(mesh: dict, picture: bytes) -> bytes:
    """K: four small whole numbers for each point, which the page can read as _kind: its surface, and the usual color around it. Not all models have it."""
    p, n, t, x = (
        mesh["P"].astype(float),
        mesh["N"].astype(float),
        mesh["T"].astype(float),
        mesh["X"],
    )
    lo, hi = p.min(0), p.max(0)
    mid, half = (lo + hi) / 2, float(((hi - lo) / 2).max())
    points, ways = np.zeros((len(p), 4), np.int16), np.zeros((len(p), 4), np.int8)
    points[:, :3] = _round((p - mid) / half * 32767)
    ways[:, :3] = _round(n * 127)
    places = _round(np.clip(t, 0, 1) * 65535).astype(np.uint16)
    parts = [
        points.tobytes(),
        ways.tobytes(),
        places.tobytes(),
        x.astype(np.uint32).tobytes(),
        picture,
    ]
    views, data = [], b""
    for i, part in enumerate(parts):
        view = {"buffer": 0, "byteOffset": len(data), "byteLength": len(part)}
        if i < 3:
            view |= {"byteStride": (8, 4, 4)[i], "target": 34962}
        elif i == 3:
            view["target"] = 34963
        views.append(view)
        data += part + b"\0" * (-len(part) % 4)
    if "K" in mesh:
        kinds = mesh["K"].astype(np.uint8).tobytes()
        view = {"byteOffset": len(data), "byteLength": len(kinds), "byteStride": 4, "target": 34962}
        views.append({"buffer": 0, **view})
        data += kinds
    low, high = (_round((v - mid) / half * 32767).astype(int).tolist() for v in (lo, hi))
    short = {"normalized": True, "count": len(p)}
    j = {
        "asset": {"version": "2.0"},
        "extensionsUsed": ["KHR_mesh_quantization"],
        "extensionsRequired": ["KHR_mesh_quantization"],
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "translation": mid.tolist(), "scale": [half, half, half]}],
        "meshes": [
            {
                "primitives": [
                    {
                        "attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2},
                        "indices": 3,
                        "material": 0,
                    }
                ]
            }
        ],
        "materials": [
            {
                "pbrMetallicRoughness": {
                    "baseColorTexture": {"index": 0},
                    "metallicFactor": 0,
                    "roughnessFactor": 1,
                }
            }
        ],
        "textures": [{"source": 0}],
        "images": [{"bufferView": 4, "mimeType": "image/jpeg"}],
        "bufferViews": views,
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5122,
                "type": "VEC3",
                "min": low,
                "max": high,
                **short,
            },
            {"bufferView": 1, "componentType": 5120, "type": "VEC3", **short},
            {"bufferView": 2, "componentType": 5123, "type": "VEC2", **short},
            {"bufferView": 3, "componentType": 5125, "count": len(x), "type": "SCALAR"},
        ],
    }
    if "K" in mesh:
        kind = {"bufferView": 5, "componentType": 5121, "count": len(p), "type": "VEC4"}
        j["accessors"].append(kind)
        j["meshes"][0]["primitives"][0]["attributes"]["_KIND"] = 4
    return pack(j, data)


def _jpeg(picture: bytes, size: int) -> bytes:
    im = Image.open(io.BytesIO(picture)).convert("RGB")
    k = min(1.0, size / max(im.size))
    if k < 1:
        im = im.resize((round(im.width * k), round(im.height * k)), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    im.save(out, "JPEG", quality=88, optimize=True)
    return out.getvalue()


def slim(b: bytes, size: int = 2048) -> bytes:
    mesh = read(b)
    if mesh["N"] is None:
        mesh["N"] = normals(mesh["P"], mesh["X"])
    level(mesh["P"])
    return write(compact(mesh), _jpeg(mesh["picture"], size))
