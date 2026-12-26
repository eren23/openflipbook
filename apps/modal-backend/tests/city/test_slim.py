"""The models for the page: the torn foot becomes level, and a written file reads back with the same points."""

import io
import math

import numpy as np
from PIL import Image

from city import fit, slim


def test_a_torn_foot_becomes_level_and_what_floats_stays():
    # a round tower with a piece torn out of its foot, and a ring that floats beside it
    points = []
    for i in range(360):
        a = (i / 180) * math.pi
        foot = 0.14 if 40 < i < 90 else 0
        points += [(math.cos(a), y, math.sin(a)) for y in (foot, 0.5, 1)]
        points.append((2 * math.cos(a), 0.6, 2 * math.sin(a)))
    p = np.array(points, np.float32)
    down = slim.level(p)
    torn = p[::4, 1][41:90]
    assert torn.mean() < 0.015 and abs(down - 0.14) < 0.01 and abs(p[3, 1] - 0.6) < 1e-6


def test_a_written_file_reads_back_with_the_same_points():
    points = np.array(
        [[0, 0, 0], [2, 0, 0], [0, 4, 0], [0, 0, 2], [9, 9, 9]], np.float32
    )  # the last one is in no triangle
    corners = np.array([0, 1, 2, 0, 3, 1], np.uint32)
    mesh = {"P": points, "N": slim.normals(points, corners), "T": points[:, :2] / 9, "X": corners}
    picture = io.BytesIO()
    Image.new("RGB", (8, 8), (200, 100, 50)).save(picture, "JPEG")
    small = slim.compact(mesh)
    glb = slim.write(small, picture.getvalue())
    j, _ = fit.unpack(glb)
    back = slim.read(glb)
    node = j["nodes"][0]
    there = back["P"][:, :3] * node["scale"][0] + node["translation"]
    assert (
        len(back["P"]) == 4
        and np.allclose(there, small["P"], atol=1e-3)
        and back["X"].tolist() == small["X"].tolist()
        and np.allclose(back["N"], small["N"], atol=0.01)
        and np.allclose(back["T"], small["T"], atol=1e-4)
    )
    assert slim.slim(glb, 4)[:4] == b"glTF"


def test_a_small_file_keeps_the_colors(tmp_path):
    """Its places in the picture are short whole numbers. They must not count as 0."""
    points = np.array([[0, 0, 0], [2, 0, 0], [0, 4, 0]], np.float32)
    corners = np.array([0, 1, 2], np.uint32)
    places = np.array([[0.1, 0.1], [0.9, 0.1], [0.9, 0.9]], np.float32)
    mesh = {"P": points, "N": slim.normals(points, corners), "T": places, "X": corners}
    picture = Image.new("RGB", (64, 64), (250, 0, 0))
    picture.paste((0, 0, 250), (32, 0, 64, 64))
    file = io.BytesIO()
    picture.save(file, "PNG")
    (tmp_path / "small.glb").write_bytes(slim.write(slim.compact(mesh), file.getvalue()))
    _, _, color = fit.load(tmp_path / "small.glb")
    assert color.tolist() == [[250, 0, 0], [0, 0, 250], [0, 0, 250]]
