"""Paint one view on Apple Silicon. Read and write JSON through standard I/O."""

import base64
import io
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

WIDTH, HEIGHT = 1008, 576


def swap_mb():
    stats = subprocess.check_output(
        ["/usr/sbin/sysctl", "-n", "vm.swapusage"], text=True
    )
    return float(re.search(r"used =\s*([0-9.]+)M", stats).group(1))


def unpack(url):
    raw = base64.b64decode(url.removeprefix("data:image/png;base64,"), validate=True)
    with Image.open(io.BytesIO(raw), formats=["PNG"]) as image:
        if image.size != (WIDTH, HEIGHT):
            raise ValueError("Check the dimensions of the paint guide.")
        return np.asarray(image.convert("RGB")).copy()


def paint(data):
    start = swap_mb()
    from painter import Painter, lines, mx

    mx.set_cache_limit(128 * 1024 * 1024)

    def guard(*_):
        if swap_mb() - start >= 4096:
            raise MemoryError("The painter stopped because swap use increased by 4 GB.")

    rgb = unpack(data["view"])
    edges = lines(unpack(data["geometry"]), 60, 160)
    raw = base64.b64decode(data["mask"], validate=True)
    levels = np.frombuffer(raw, np.uint8).reshape((HEIGHT, WIDTH))
    if not np.isin(levels, [0, 6, 8]).all() or not levels.any():
        raise ValueError("Check the paint mask.")
    root = Path(os.environ["LOCAL_PAINTER_HOME"])
    painter = Painter(str(root / "model"), str(root / "notes"))
    words = painter.words(
        "Fantasy illustration in rich gouache. Preserve every architectural silhouette, "
        "door, window, wall and street. Warm golden hour, carved wood, weathered stone, "
        "luminous windows, glazed tiles, amber highlights, deep blue shadows, "
        "fine hand-painted brushwork. No people, lettering or added buildings."
    )
    painter.quiet()
    guard()
    result = painter.paint(
        rgb, levels.astype(np.float32) / 10, [(edges, 0.6)], words, 10, tell=guard
    )
    result[levels == 0] = rgb[levels == 0]
    buf = io.BytesIO()
    Image.fromarray(result).save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


if __name__ == "__main__":
    from contextlib import redirect_stdout

    with redirect_stdout(sys.stderr):
        output = paint(json.load(sys.stdin))
    print(json.dumps({"image": output}))
