"""Pure 2.5D projection: (world map + observer pose) -> per-frame entity layout.

A flat-ground bearing/size approximation, NOT a full 3D camera. Output is coarse
*bins* (h_pos/v_pos/size) plus 0..1 normalized rects — what prompts and the VLM
judge consume (honest: bins, not pixels). Models the vertical axis via entity
`height` + base `elevation` and observer `eye_height` + `pitch` (look up/down).
LIMITS: still a flat-ground pinhole — no terrain mesh, no camera roll, no
interiors / occlusion-by-walls.

Kept line-for-line identical to the TS port apps/web/lib/world-geometry.ts; the
P1 parity gate (a shared golden fixture both must reproduce) guards drift.

World coords: origin top-left, +x east, +y south. Observer gaze is a heading in
radians (0 = +x / east); fov is the horizontal field of view in radians.
"""
from __future__ import annotations

import math
from typing import TypedDict

# --- Wire shapes (mirror apps/web/lib/world-geometry.ts ↔ packages/config) -----
# These TypedDicts pin the dict shapes the projector reads/returns to the exact
# field names + value types of the TS witness (WorldVec2, ProjectInput,
# ObserverPose, MapCrop, ProjectedEntity, Neighbor). The data is still plain
# JSON-decoded dicts at runtime — TypedDict is a type-checker-only annotation, so
# the golden-vector parity check is unaffected. `total=False` marks the optional
# fields the TS reads with `?? 0` (elevation, pitch).


class WorldVec2(TypedDict):
    x: float
    y: float


class _Footprint(TypedDict):
    w: float
    d: float


class ProjectInput(TypedDict, total=False):
    # Required at runtime; `total=False` lets callers also omit the optional
    # `label`/`elevation` (read via `.get(...)`), mirroring TS `?? ` reads.
    id: str
    pos: WorldVec2
    height: float
    footprint: _Footprint
    label: str
    elevation: float


class ObserverPose(TypedDict, total=False):
    pos: WorldVec2
    eye_height: float
    gaze: float
    fov: float
    pitch: float  # optional, read via `.get("pitch", 0.0)`


class ProjectedEntity(TypedDict):
    id: str
    label: str
    x_pct: float
    y_pct: float
    w_pct: float
    h_pct: float
    depth: float
    h_pos: str
    v_pos: str
    size: str


class MapCrop(TypedDict):
    x: float
    y: float
    w: float
    h: float


class Neighbor(TypedDict):
    id: str
    bearing: float
    dist: float


_TWO_PI = 2.0 * math.pi
_HALF_PI = math.pi / 2.0


def _norm_angle(a: float) -> float:
    while a > math.pi:
        a -= _TWO_PI
    while a < -math.pi:
        a += _TWO_PI
    return a


def _h_pos(x: float) -> str:
    if x < 0.2:
        return "far-left"
    if x < 0.4:
        return "left"
    if x < 0.6:
        return "center"
    if x < 0.8:
        return "right"
    return "far-right"


def _v_pos(y: float) -> str:
    if y < 0.4:
        return "top"
    if y < 0.66:
        return "mid"
    return "bottom"


def _size_bin(s: float) -> str:
    if s < 0.08:
        return "tiny"
    if s < 0.18:
        return "small"
    if s < 0.35:
        return "medium"
    if s < 0.6:
        return "large"
    return "huge"


def _project_vertical(
    entity: ProjectInput,
    observer: ObserverPose,
    dist: float,
    t_half: float,
    aspect: float,
) -> tuple[float, float] | None:
    """Project an entity's vertical span (base to top) into normalized frame y."""
    # Vertical FOV from the aspect ratio (width / height).
    half_vfov = math.atan(t_half / aspect)
    tv = math.tan(half_vfov)
    eye = observer["eye_height"]
    pitch = observer.get("pitch", 0.0)
    elev = entity.get("elevation", 0.0)
    # Angle (relative to the camera's optical axis) to the entity's base + top:
    # base at world-z = elev, top at elev + height; the camera is tilted by pitch.
    th_base = math.atan((elev - eye) / dist) - pitch
    th_top = math.atan((elev + entity["height"] - eye) / dist) - pitch
    # Vertical frustum: past ±pi/2 the point is behind the image plane (only
    # reachable under pitch / extreme elevation) — cull, mirroring the h-FOV cull.
    if th_top >= _HALF_PI or th_base <= -_HALF_PI:
        return None
    y_base = 0.5 - math.tan(th_base) / (2.0 * tv)
    y_top = 0.5 - math.tan(th_top) / (2.0 * tv)
    # Vertical-FOV cull: an entity entirely above or below the frame isn't visible.
    # Without it, an unbounded y_pct/h_pct lets off-image boxes leak into the
    # projection golden and the grounding diff.
    if max(y_top, y_base) < 0.0 or min(y_top, y_base) > 1.0:
        return None
    return (y_top + y_base) / 2.0, abs(y_base - y_top)


def project(
    entity: ProjectInput, observer: ObserverPose, aspect: float
) -> ProjectedEntity | None:
    """Project one entity into the observer's frame, or None if not visible."""
    if aspect <= 0:
        return None  # degenerate frame — no vertical frustum
    ex, ey = entity["pos"]["x"], entity["pos"]["y"]
    ox, oy = observer["pos"]["x"], observer["pos"]["y"]
    dx, dy = ex - ox, ey - oy
    dist = math.hypot(dx, dy)
    if dist < 1e-6:
        return None  # degenerate: entity sits on the observer
    half_fov = observer["fov"] / 2.0
    rel = _norm_angle(math.atan2(dy, dx) - observer["gaze"])
    if abs(rel) >= half_fov:
        return None  # outside the horizontal field of view
    t_half = math.tan(half_fov)
    x_pct = 0.5 + math.tan(rel) / (2.0 * t_half)
    vertical = _project_vertical(entity, observer, dist, t_half, aspect)
    if vertical is None:
        return None
    y_pct, h_pct = vertical
    w_pct = (entity["footprint"]["w"] / dist) / (2.0 * t_half)
    return {
        "id": entity["id"],
        "label": entity.get("label", ""),
        "x_pct": x_pct,
        "y_pct": y_pct,
        "w_pct": w_pct,
        "h_pct": h_pct,
        "depth": dist,
        "h_pos": _h_pos(x_pct),
        "v_pos": _v_pos(y_pct),
        "size": _size_bin(max(w_pct, h_pct)),
    }


def project_scene(
    entities: list[ProjectInput], observer: ObserverPose, aspect: float
) -> list[ProjectedEntity]:
    """Project all in-frame entities, nearest first (reverse for painter's draw)."""
    out = [p for e in entities if (p := project(e, observer, aspect)) is not None]
    out.sort(key=lambda p: (p["depth"], p["id"]))
    return out


def project_top_down(
    entities: list[ProjectInput], frame_w: float, frame_h: float
) -> list[ProjectedEntity]:
    """Top-down map projection — a line-for-line port of world-geometry.ts
    projectTopDown (the map IS the image: screen position linear in the frame,
    no observer). Lets the view eval compute CORRECT expected bins for
    top_down/oblique arms instead of piping a perspective camera (the V1
    red-team's invalid-probe finding); the TS twin remains the client's."""
    out: list[ProjectedEntity] = []
    for e in entities:
        x_pct = e["pos"]["x"] / frame_w
        y_pct = e["pos"]["y"] / frame_h
        w_pct = e["footprint"]["w"] / frame_w
        h_pct = e["footprint"]["d"] / frame_h
        out.append(
            {
                "id": e["id"],
                "label": e.get("label", ""),
                "x_pct": x_pct,
                "y_pct": y_pct,
                "w_pct": w_pct,
                "h_pct": h_pct,
                # +y = south; list north-first for a stable reading order.
                "depth": e["pos"]["y"],
                "h_pos": _h_pos(x_pct),
                "v_pos": _v_pos(y_pct),
                "size": _size_bin(max(w_pct, h_pct)),
            }
        )
    out.sort(key=lambda p: (p["depth"], p["id"]))
    return out


def crop_entities(
    entities: list[ProjectInput], crop: MapCrop
) -> list[ProjectInput]:
    """Entities whose map position falls inside a world-coord window (sub-map)."""
    x0, y0 = crop["x"], crop["y"]
    x1, y1 = x0 + crop["w"], y0 + crop["h"]
    return [
        e
        for e in entities
        if x0 <= e["pos"]["x"] <= x1 and y0 <= e["pos"]["y"] <= y1
    ]


def neighbors_of(
    entities: list[ProjectInput], entity_id: str, k: int
) -> list[Neighbor]:
    """The k nearest entities to `entity_id`, with bearing + distance (anchors)."""
    src = next((e for e in entities if e["id"] == entity_id), None)
    if src is None:
        return []
    sx, sy = src["pos"]["x"], src["pos"]["y"]
    others: list[Neighbor] = []
    for e in entities:
        if e["id"] == entity_id:
            continue
        dx, dy = e["pos"]["x"] - sx, e["pos"]["y"] - sy
        others.append(
            {
                "id": e["id"],
                "bearing": math.atan2(dy, dx),
                "dist": math.hypot(dx, dy),
            }
        )
    others.sort(key=lambda o: (o["dist"], o["id"]))
    return others[:k]
