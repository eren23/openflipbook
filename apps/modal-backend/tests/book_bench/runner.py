"""Make the pages of the book bench with the real models, the way the app orders them.

    uv run python -m tests.book_bench.runner out/ --depth 3 --text-only
    uv run python -m tests.book_bench.runner out/ --model google/nano-banana-3

It needs OPENROUTER_API_KEY, and FAL_KEY for pictures. One page costs about two cents
as text, and the price of one picture more. A page that exists is not ordered again.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import json
import time
from pathlib import Path
from typing import Any

QUESTIONS = json.loads((Path(__file__).parent / "questions.json").read_text())


async def make_page(out: Path, name: str, body: dict[str, Any], text_only: bool) -> dict[str, Any]:
    """One page: its events, the time of each, and the picture as a file."""
    from generate import GenerateBody, _event_stream
    from providers import image

    if text_only:
        blank = image.GeneratedImage(b"none", "image/jpeg", "none", None)

        async def no_picture(**_: Any) -> image.GeneratedImage:
            return blank

        image.generate_image = no_picture  # type: ignore[assignment]
    started, page = time.perf_counter(), {"name": name, "ask": body["query"], "times": {}}
    async for chunk in _event_stream(GenerateBody(**body), name):
        if not chunk.startswith(b"data: "):
            continue
        event = json.loads(chunk[6:])
        now = round(time.perf_counter() - started, 1)
        page["times"].setdefault(event.get("stage") or event["type"], now)
        if event.get("lesson"):
            page["times"].setdefault("words", now)
        if event["type"] == "error":
            page["error"] = event["message"]
        if event["type"] == "final":
            picture = base64.b64decode(event.pop("image_data_url").partition(",")[2])
            if not text_only:
                (out / f"{name}.jpg").write_bytes(picture)
            page |= {k: event.get(k) for k in ("page_title", "lesson", "image_model", "final_prompt")}
    (out / f"{name}.json").write_text(json.dumps(page, indent=1, ensure_ascii=False))
    return page


async def make_book(out: Path, question: dict[str, str], depth: int, model: str | None, text_only: bool) -> None:
    """The first page, and then always the first label that is new."""
    trail: list[dict[str, Any]] = []
    seen: set[str] = set()
    body: dict[str, Any] = {"query": question["ask"], "mode": "query"}
    for level in range(1, depth + 1):
        name = f"{question['id']}-{level}"
        file = out / f"{name}.json"
        body |= {"session_id": f"bench-{question['id']}", "world_mode": True, "image_model": model}
        page = json.loads(file.read_text()) if file.exists() else await make_page(out, name, body, text_only)
        lesson = page.get("lesson")
        print(name, page["times"], page.get("page_title"), "|", (lesson or {}).get("text"), "|", (lesson or {}).get("labels"))
        if not lesson:
            return
        read = [page | {"scene": ""} for page in trail[-5:]]
        trail = [*read, {"title": page["page_title"], **{key: lesson[key] for key in ("text", "labels", "scene")}}]
        word = next((x for x in lesson["labels"] if x.lower() not in seen), None)
        if word is None:
            return
        seen.add(word.lower())
        picture = out / f"{name}.jpg"
        shown = {} if text_only or not picture.exists() else {
            "condition_image_urls": ["data:image/jpeg;base64," + base64.b64encode(picture.read_bytes()).decode()],
            "condition_roles": ["page"],
        }
        body = shown | {
            "query": page["ask"], "mode": "tap", "prefetched_subject": word, "trail": trail,
            "parent_title": page["page_title"], "parent_query": page["ask"], "session_style_anchor": lesson["style"],
        }


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    parser.add_argument("--only", help="ids of questions, with commas")
    parser.add_argument("--depth", type=int, default=1)
    parser.add_argument("--model", help="the picture model, else the one of the app")
    parser.add_argument("--text-only", action="store_true")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    wanted = args.only.split(",") if args.only else [q["id"] for q in QUESTIONS]
    books = [q for q in QUESTIONS if q["id"] in wanted]
    await asyncio.gather(*(make_book(args.out, q, args.depth, args.model, args.text_only) for q in books))


if __name__ == "__main__":
    asyncio.run(main())
