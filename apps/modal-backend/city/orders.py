"""One paid order at a time: live price first, a record on disk, one limit for the place, and each order is sent once.

A name is used once. If an order has a .reserve but no .ticket, nobody knows if the service got it: this run never sends it again.
The next run counts it as paid (.lost-1) and may send a new one, as long as the limit allows it.
"""

import base64
import fcntl
import hashlib
import json
import mimetypes
import os
import sys
import threading
import time
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path
from typing import Any

import httpx

FAL = "https://api.fal.ai/v1/models/pricing"
NO = (400, 401, 402, 403, 404, 413, 422, 429)  # a clear no: the service did not take the order
LATER = (408, 429, 502, 503, 504)  # the result can still come
WHY = {
    401: "{at} did not accept the key.",
    402: "There is no money left at {at}. Top up the balance there, then press Go on.",
    403: "{at} did not allow the order. Check the key and the balance there, then press Go on.",
    429: "{at} is busy. Wait a minute, then press Go on.",
}


class OrderError(Exception):
    """A paid order did not work. The message is for a person."""


class Refused(OrderError):
    pass


class LimitReached(OrderError):
    pass


class NoAnswer(OrderError):
    pass


def router() -> str:
    """The address for questions to a language model: OpenRouter, or the same models at another service (LLM_BASE_URL). Another LLM_PROVIDER does not have these models."""
    same = os.environ.get("LLM_PROVIDER", "").strip().lower() in ("", "openrouter")
    other = os.environ.get("LLM_BASE_URL", "").strip() if same else ""
    return (other or "https://openrouter.ai/api/v1").rstrip("/") + "/chat/completions"


def site(request: httpx.Request) -> str:
    """The name of the service that got this request. A person can have an account at more than one."""
    host = request.url.host
    return "fal.ai" if host.endswith("fal.run") else host


def key(name: str) -> str:
    got = os.environ.get(name, "").strip()
    if not got:
        raise Refused(f"{name} is not set.")
    return got


def png(path: Path | str) -> str:
    """A file as a data address, so that nothing has to be uploaded first."""
    p = Path(path)
    kind = mimetypes.guess_type(p.name)[0] or "image/png"
    return f"data:{kind};base64," + base64.b64encode(p.read_bytes()).decode()


def result(folder: Path, name: str, pattern: str) -> Path:
    """A file of an answer that is already there."""
    return next(p for p in sorted((Path(folder) / "orders" / name).glob(pattern)))


def once(path: Path, body: Any) -> None:
    with open(path, "x") as f:
        json.dump(body, f, indent=1)
        f.flush()
        os.fsync(f.fileno())


def _files(answer: Any) -> Iterator[tuple[str, str]]:
    if isinstance(answer, dict):
        if str(answer.get("url", "")).startswith("http"):
            yield answer["url"], answer.get("file_name") or answer["url"].rsplit("/", 1)[-1]
        answer = list(answer.values())
    if isinstance(answer, list):
        for v in answer:
            yield from _files(v)


def _sha(body: Any) -> str:
    return hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()


class Orders:
    """The paid orders of one place. Their records lie in <folder>/orders."""

    def __init__(self, folder: Path | str, limit: Decimal | str, http: Any = httpx):
        self.folder = Path(folder)
        self.dir = self.folder / "orders"
        self.limit = Decimal(str(limit))
        self.http = http
        self.prices: dict[str, tuple[float, dict]] = {}
        self.one = threading.Lock()

    @contextmanager
    def alone(self) -> Iterator[None]:
        """Only one order at a time writes its records or adds up all of them. Else it can read a record that is half written."""
        self.dir.mkdir(parents=True, exist_ok=True)
        with open(self.dir / ".lock", "a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    def spent(self) -> Decimal:
        """Money that is gone or promised: the real cost if it is known, else the reserve. A lost order counts too."""
        if not self.dir.exists():
            return Decimal(0)
        with self.alone():
            return self._sum()

    def _sum(self) -> Decimal:
        total = Decimal(0)
        for r in (*self.dir.glob("*.reserve"), *self.dir.glob("*.lost-*")):
            done = r.with_suffix(".done")
            total += Decimal(
                json.loads(done.read_text())["cost"]
                if r.suffix == ".reserve" and done.exists()
                else json.loads(r.read_text())["usd"]
            )
        return total

    def _lose(self, name: str, why: str) -> None:
        """No result, but maybe paid: the price stays counted, and a new order may take the name."""
        old, ticket = self.dir / f"{name}.reserve", self.dir / f"{name}.ticket"
        n = len(list(self.dir.glob(f"{name}.lost-*"))) + 1
        sent = json.loads(ticket.read_text()) if ticket.exists() else None
        with self.alone():
            once(
                self.dir / f"{name}.lost-{n}",
                {**json.loads(old.read_text()), "why": why, "ticket": sent},
            )
            old.unlink()
            ticket.unlink(missing_ok=True)
        print(f"{name}: {why}", file=sys.stderr, flush=True)

    def forget_lost(self) -> None:
        """For the start of a run, when no order can be on its way."""
        for r in sorted(self.dir.glob("*.reserve")):
            if not any(r.with_suffix(s).exists() for s in (".ticket", ".done")):
                self._lose(r.stem, "no answer is known")

    def reserve(self, name: str, model: str, usd: Decimal, why: str, sha: str) -> None:
        with self.alone():
            if not usd > 0:
                raise NoAnswer(f"{name}: the service gives no price for this order.")
            if self._sum() + usd > self.limit:
                raise LimitReached(
                    f"The next step costs ${usd:.2f}, and that would pass the limit of ${self.limit} for this place."
                )
            record = {
                "model": model,
                "usd": str(usd),
                "price": why,
                "request": sha,
                "at": time.strftime("%F %T"),
            }
            once(self.dir / f"{name}.reserve", record)

    def refused(self, name: str, r: httpx.Response) -> None:
        """The order was not taken: it costs nothing, and it can be sent later. The record keeps the reason."""
        old, status, text = self.dir / f"{name}.reserve", r.status_code, r.text[:400]
        n = len(list(self.dir.glob(f"{name}.refused-*"))) + 1
        with self.alone():
            once(
                self.dir / f"{name}.refused-{n}",
                dict(json.loads(old.read_text()), status=status, reason=text),
            )
            old.unlink()
        print(f"{name}: refused ({status}): {text}", file=sys.stderr, flush=True)
        why = WHY.get(status, f"{{at}} refused an order ({status}).")
        raise Refused(why.format(at=site(r.request)) + f" [{name}]")

    def _head(self, word: str, name: str) -> dict:
        """What a service needs to take an order. Without it nothing gets reserved."""
        if self.http is None:
            raise Refused("No order can leave this computer.")
        return {"Authorization": f"{word} {key(name)}"}

    def price(self, model: str, head: dict) -> dict:
        """The live price, read at most ten minutes ago. Many orders at the same time ask for it only once."""
        with self.one:
            at, p = self.prices.get(model, (0, None))
            for wait in (0, 5, 15, 30):
                if p and time.time() - at < 600:
                    return p
                time.sleep(wait)
                r = self.http.get(FAL, headers=head, params={"endpoint_id": model}, timeout=60)
                if r.status_code != 429:
                    p, at = r.raise_for_status().json()["prices"][0], time.time()
                    self.prices[model] = at, p
        raise NoAnswer("The service gives no live price now. Wait a minute, then press Go on.")

    def _cost_of(
        self, model: str, payload: dict, units: float | None, head: dict
    ) -> tuple[Decimal, str]:
        # A fixed price for each call needs no estimate, and pictures as data addresses make the estimate slow.
        if not units:
            body = {"items": [{"endpoint_id": model, "input": payload}]}
            r = self.http.post(FAL + "/estimate", headers=head, timeout=60, json=body)
            q = r.json() if r.status_code == 200 else {}
            if q.get("status") == "complete" and q.get("currency") == "USD":
                return Decimal(str(q["cost_total"])), "estimate of fal"
        p = self.price(model, head)
        if p["currency"] != "USD" or p["endpoint_id"] != model:
            raise NoAnswer(f"The price of {model} is not clear.")
        if not units:
            raise NoAnswer(
                f"fal gives no estimate. Its unit is {p['unit']} at ${p['unit_price']}: pass units="
            )
        if p["unit"] == "credits" and Decimal(str(units)) < 5:
            raise NoAnswer("units are credits of one cent here, not dollars")
        usd = Decimal(str(p["unit_price"])) * Decimal(str(units))
        return usd, f"{units} x {p['unit']} at {p['unit_price']}"

    def _send(self, name: str, model: str, payload: dict, units: float | None, head: dict) -> None:
        if (self.dir / f"{name}.reserve").exists():
            raise NoAnswer(
                f"{name}: reserved, but no answer from the service is known. Not sent again."
            )
        usd, why = self._cost_of(model, payload, units, head)
        self.reserve(name, model, usd, why, _sha(payload))
        r = self.http.post(
            "https://queue.fal.run/" + model,
            json=payload,
            timeout=180,
            headers={
                **head,
                "X-Fal-No-Retry": "1",
                "X-Fal-Store-IO": "0",
                "X-Fal-Object-Lifecycle-Preference": '{"expiration_duration_seconds": 86400}',
            },
        )
        if r.status_code in NO:
            self.refused(name, r)
        r.raise_for_status()
        once(self.dir / f"{name}.ticket", r.json())
        print(name, "ordered,", why, f"${usd}", flush=True)

    def _wait(self, name: str, ticket: dict, head: dict) -> None:
        for _ in range(600):
            s = (
                self.http.get(ticket["status_url"], headers=head, timeout=60)
                .raise_for_status()
                .json()
            )
            if s["status"] == "COMPLETED":
                return
            time.sleep(3)
        raise NoAnswer(f"{name}: the service did not finish in time. Press Go on to ask again.")

    def order(
        self,
        name: str,
        model: str,
        payload: dict,
        units: float | None = None,
        cost: str | None = None,
    ) -> Any:
        """Returns the answer. Files land in orders/<name>/. `units` is for models whose price fal cannot estimate."""
        out = self.dir / name
        if (self.dir / f"{name}.done").exists():
            return json.loads((out / "answer.json").read_text())
        head = self._head("Key", "FAL_KEY")
        ticket = self.dir / f"{name}.ticket"
        if not ticket.exists():
            self._send(name, model, payload, units, head)
        t = json.loads(ticket.read_text())
        self._wait(name, t, head)
        a = self.http.get(t["response_url"], headers=head, timeout=180)
        out.mkdir(exist_ok=True)
        (out / "answer.json").write_text(a.text)
        if a.status_code != 200:
            if a.status_code not in LATER:
                self._lose(name, f"{a.status_code}: {a.text[:400]}")
            raise NoAnswer(f"The service could not do the work ({a.status_code}). [{name}]")
        body = a.json()
        for url, file in _files(body):
            got = self.http.get(url, timeout=300, follow_redirects=True).raise_for_status().content
            (out / Path(file).name).write_bytes(got)
        self._done(name, a.headers.get("x-fal-billable-units"), body, cost)
        return body

    def _done(self, name: str, units: str | None, body: Any, cost: str | None) -> None:
        r = json.loads((self.dir / f"{name}.reserve").read_text())
        rate = r["price"].rpartition(" at ")[2]
        counted = (
            Decimal(units) * Decimal(rate) if units and " x " in r["price"] else None
        )  # the units that fal really billed
        real = str((body.get("usage") or {}).get("cost") or cost or counted or r["usd"])
        files = sorted(p.name for p in (self.dir / name).iterdir())
        with self.alone():
            once(self.dir / f"{name}.done", {"cost": real, "units": units, "files": files})
        print(name, "done, $" + real, f"| all ${self.spent()} of ${self.limit}", flush=True)

    def ask(
        self,
        name: str,
        model: str,
        text: str,
        images: Sequence[Path] = (),
        max_tokens: int = 6000,
        schema: dict | None = None,
        effort: str | None = None,
        reserve_usd: str = "0.15",
    ) -> str:
        """One question to a vision model at OpenRouter. The real cost comes with the answer."""
        out = self.dir / f"{name}.txt"
        if (self.dir / f"{name}.done").exists():
            return out.read_text()
        if (self.dir / f"{name}.reserve").exists():
            raise NoAnswer(f"{name}: reserved, but no answer is known. Not sent again.")
        pictures = [{"type": "image_url", "image_url": {"url": png(i)}} for i in images]
        body = {
            "model": model,
            "max_tokens": max_tokens,
            "usage": {"include": True},
            "provider": {"data_collection": "deny"},
            "messages": [{"role": "user", "content": [{"type": "text", "text": text}, *pictures]}],
        }
        if schema:
            body["response_format"] = {
                "type": "json_schema",
                "json_schema": {"name": "answer", "strict": True, "schema": schema},
            }
        if effort:
            body["reasoning"] = {"effort": effort}
        head = self._head("Bearer", "OPENROUTER_API_KEY")
        self.reserve(name, model, Decimal(reserve_usd), "upper limit for one question", _sha(body))
        r = self.http.post(router(), json=body, timeout=600, headers=head)
        if r.status_code in NO:
            self.refused(name, r)
        d = r.json()
        if r.status_code != 200 or not d.get("choices"):
            print(f"{name}: {r.status_code} {json.dumps(d)[:400]}", file=sys.stderr, flush=True)
            raise NoAnswer(
                f"The model gave no answer ({r.status_code}). Press Go on to ask again. [{name}]"
            )
        first, use = d["choices"][0], d["usage"]
        out.write_text(first["message"]["content"] or "")
        cost = str(round(Decimal(str(use.get("cost") or reserve_usd)), 5))
        tokens = [use["prompt_tokens"], use["completion_tokens"]]
        with self.alone():
            once(
                self.dir / f"{name}.done",
                {"cost": cost, "finish": first.get("finish_reason"), "tokens": tokens},
            )
        print(name, "answered, $" + cost, f"| all ${self.spent()} of ${self.limit}", flush=True)
        return out.read_text()
